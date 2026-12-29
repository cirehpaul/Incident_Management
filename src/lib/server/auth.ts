import { appPath } from '@/lib/app-path';
import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { readdirSync, unlinkSync } from 'node:fs';
import { cookies, headers } from 'next/headers';
import { NextResponse } from 'next/server';
import type { Account, ManagedAccount } from '@/lib/auth';
import { dataFile, readJson, writeJson } from './data-files';
import { getDatabase, transaction, type Database } from './database';

interface Credentials extends Account {
  salt: string;
  hash: string;
  sessionKey: string;
  failedSignInAttempts?: number;
}

const credentialColumns = `a.account_id AS id, a.username, a.display_name AS name, a.role,
  c.password_salt AS salt, c.password_hash AS hash, c.session_key AS sessionKey,
  c.failed_sign_in_attempts AS failedSignInAttempts`;
const credentialTables = 'accounts a JOIN account_credentials c ON c.account_id = a.account_id';

const cookieName = 'smac_admin_session';
const duration = 8 * 60 * 60;
const maxFailedSignInAttempts = 3;
const superAdminFile = dataFile('users', 'super-admin.json');
let attempts = 0;
let windowEnd = 0;
let verifying = false;

export function isUsername(value: string) {
  return /^[a-z0-9._-]{3,64}$/.test(value);
}

function accountFile(id: string) {
  return dataFile('users', id === 'super-admin' ? 'super-admin.json' : `admin-${id}.json`);
}

function fileSuperAdmin() {
  return readJson<Credentials | null>(superAdminFile, null);
}

function fileCredentials(username: string) {
  const superAdmin = fileSuperAdmin();
  if (username === superAdmin?.username) return superAdmin;
  return readJson<Credentials | null>(dataFile('users', `admin-${username}.json`), null);
}

async function databaseCredentials(db: Database, username: string, lock = false) {
  const [account] = await db.execute<Credentials[]>(
    `SELECT ${credentialColumns} FROM ${credentialTables} WHERE a.username = ?${lock ? ' FOR UPDATE' : ''}`,
    [username],
  );
  return account ?? null;
}

export async function getSuperAdmin() {
  const db = getDatabase();
  if (!db) return fileSuperAdmin();
  const [account] = await db.query<Credentials[]>(`SELECT ${credentialColumns} FROM ${credentialTables} WHERE a.super_admin_slot = 1`);
  return account ?? null;
}

export async function getCredentials(username: string) {
  if (!isUsername(username)) return null;
  const db = getDatabase();
  return db ? databaseCredentials(db, username) : fileCredentials(username);
}

async function editCredentials<T>(
  username: string,
  edit: (current: Credentials | null, save: (updated: Credentials) => Promise<void>) => Promise<T>,
): Promise<T> {
  const db = getDatabase();
  if (!db) {
    return edit(fileCredentials(username), async updated => writeJson(accountFile(updated.id), updated));
  }
  return transaction(db, async connection => {
    const current = await databaseCredentials(connection, username, true);
    return edit(current, async updated => {
      await connection.execute(`UPDATE account_credentials SET password_salt = ?, password_hash = ?, session_key = ?,
        failed_sign_in_attempts = ? WHERE account_id = ?`, [updated.salt, updated.hash, updated.sessionKey,
        updated.failedSignInAttempts ?? 0, updated.id]);
    });
  });
}

export function accountFor(credentials: Account): Account {
  const { id, name, role, username } = credentials;
  return { id, name, role, username };
}

function isLocked(credentials: Pick<Credentials, 'failedSignInAttempts'>) {
  return (credentials.failedSignInAttempts ?? 0) >= maxFailedSignInAttempts;
}

function sign(payload: string, credentials: Credentials) {
  return createHmac('sha256', credentials.sessionKey).update(payload).digest('base64url');
}

export function isUatVpnRequest() {
  return process.env.SMAC_UAT === 'true' && headers().get('x-smac-uat-vpn') === '1';
}

export async function getAdminSession(): Promise<Account | null> {
  const token = cookies().get(cookieName)?.value;
  if (!token) return null;
  const [encodedUsername, expiry, signature, extra] = token.split('.');
  if (!signature || extra !== undefined || !/^\d{10,13}$/.test(expiry) || Number(expiry) <= Date.now()) return null;
  const username = Buffer.from(encodedUsername, 'base64url').toString();
  const credentials = await getCredentials(username);
  if (!credentials || isLocked(credentials) || (credentials.role === 'super-admin' && isUatVpnRequest())) return null;
  const expected = Buffer.from(sign(`${encodedUsername}.${expiry}`, credentials));
  const actual = Buffer.from(signature);
  return actual.length === expected.length && timingSafeEqual(actual, expected) ? accountFor(credentials) : null;
}

export function writeSession(request: Request, credentials: Credentials | null) {
  const expiry = String(Date.now() + duration * 1000);
  const payload = credentials ? `${Buffer.from(credentials.username).toString('base64url')}.${expiry}` : '';
  cookies().set(cookieName, credentials ? `${payload}.${sign(payload, credentials)}` : '', {
    httpOnly: true,
    secure: new URL(request.url).protocol === 'https:' || process.env.SMAC_SECURE_COOKIES === 'true',
    sameSite: 'strict',
    path: appPath('') || '/',
    maxAge: credentials ? duration : 0,
  });
}

export function sameOrigin(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  try {
    const url = new URL(origin);
    return url.host === request.headers.get('host') && url.origin === origin;
  } catch {
    return false;
  }
}

export async function requireAdmin(request?: Request) {
  if (request && !sameOrigin(request)) {
    return NextResponse.json({ error: 'Invalid request origin.' }, { status: 403 });
  }
  return await getAdminSession() ? null : NextResponse.json({ error: 'Sign in to continue.' }, { status: 401 });
}

function hashPassword(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 64, { N: 2 ** 17, maxmem: 160 * 1024 ** 2 }, (error, hash) => {
      if (error) reject(error);
      else resolve(hash);
    });
  });
}

export async function authenticate(credentials: Credentials | null, password: string) {
  if (Date.now() >= windowEnd) {
    attempts = 0;
    windowEnd = Date.now() + 60_000;
  }
  if (verifying || attempts >= 8) return 'limited';
  attempts += 1;
  verifying = true;
  try {
    const actual = await hashPassword(password, credentials?.salt || 'smac-unknown-account');
    const expected = credentials ? Buffer.from(credentials.hash, 'hex') : Buffer.alloc(64);
    if (!timingSafeEqual(actual, expected) || !credentials) {
      return 'invalid';
    }
    attempts = 0;
    return 'valid';
  } finally {
    verifying = false;
  }
}

type SignInResult =
  | { status: 'valid'; account: Account }
  | { status: 'invalid' | 'limited' | 'locked' | 'changed' };

export async function signIn(request: Request, credentials: Credentials | null, password: string): Promise<SignInResult> {
  if (credentials && isLocked(credentials)) return { status: 'locked' };
  const result = await authenticate(credentials, password);
  if (result === 'limited') return { status: result };
  if (!credentials) return { status: 'invalid' };

  // Reload after hashing and serialize the mutation with resets and other sign-ins.
  const signedIn = await editCredentials(credentials.username, async (current, save): Promise<{ status: 'valid'; credentials: Credentials } | Exclude<SignInResult, { status: 'valid' }>> => {
    if (current && isLocked(current)) return { status: 'locked' };
    if (current?.sessionKey !== credentials.sessionKey) return { status: 'changed' };
    if (result === 'invalid') {
      const failedSignInAttempts = (current.failedSignInAttempts ?? 0) + 1;
      const locked = failedSignInAttempts >= maxFailedSignInAttempts;
      await save({ ...current, failedSignInAttempts, sessionKey: locked ? randomBytes(32).toString('hex') : current.sessionKey });
      return { status: locked ? 'locked' : 'invalid' };
    }
    if (current.failedSignInAttempts) await save({ ...current, failedSignInAttempts: 0 });
    return { status: 'valid', credentials: current };
  });
  if (signedIn.status !== 'valid') return signedIn;
  writeSession(request, signedIn.credentials);
  return { status: 'valid', account: accountFor(signedIn.credentials) };
}

export async function changePassword(credentials: Credentials, password: string) {
  const salt = randomBytes(16).toString('hex');
  const hash = (await hashPassword(password, salt)).toString('hex');
  return editCredentials(credentials.username, async (current, save) => {
    if (current?.sessionKey !== credentials.sessionKey) return null;
    const updated = { ...current, salt, hash, sessionKey: randomBytes(32).toString('hex'), failedSignInAttempts: 0 };
    await save(updated);
    return updated;
  });
}

export async function listAccounts(): Promise<ManagedAccount[]> {
  const db = getDatabase();
  const accounts = db
    ? await db.query<(Account & Pick<Credentials, 'failedSignInAttempts'>)[]>(`SELECT a.account_id AS id, a.username,
        a.display_name AS name, a.role, c.failed_sign_in_attempts AS failedSignInAttempts FROM ${credentialTables}`)
    : readdirSync(dataFile('users', ''))
      .filter(file => file === 'super-admin.json' || /^admin-[a-z0-9._-]{3,64}\.json$/.test(file))
      .flatMap(file => {
        const credentials = readJson<Credentials | null>(dataFile('users', file), null);
        return credentials ? [credentials] : [];
      });
  return accounts.map(account => ({ ...accountFor(account), locked: isLocked(account) }))
    .sort((a, b) => a.role === b.role ? a.username.localeCompare(b.username) : a.role === 'super-admin' ? -1 : 1);
}

export async function createAdmin(username: string, name: string, password: string) {
  const salt = randomBytes(16).toString('hex');
  const hash = (await hashPassword(password, salt)).toString('hex');
  if (username === 'super-admin') return null;
  const credentials: Credentials = {
    id: username, username, name, role: 'admin', salt, hash, sessionKey: randomBytes(32).toString('hex'),
  };
  const db = getDatabase();
  if (db) {
    try {
      await transaction(db, async connection => {
        await connection.execute('INSERT INTO accounts (account_id, username, display_name, role) VALUES (?, ?, ?, ?)',
          [credentials.id, credentials.username, credentials.name, credentials.role]);
        await connection.execute('INSERT INTO account_credentials (account_id, password_salt, password_hash, session_key) VALUES (?, ?, ?, ?)',
          [credentials.id, credentials.salt, credentials.hash, credentials.sessionKey]);
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'ER_DUP_ENTRY') return null;
      throw error;
    }
  } else {
    if (fileCredentials(username)) return null;
    writeJson(accountFile(credentials.id), credentials);
  }
  return { account: { ...accountFor(credentials), locked: false } };
}

export function unlockAccount(credentials: Credentials) {
  return editCredentials(credentials.username, async (current, save) => {
    if (current?.sessionKey !== credentials.sessionKey || !isLocked(current)) return false;
    await save({ ...current, failedSignInAttempts: 0 });
    return true;
  });
}

export async function deleteAdmin(account: Account) {
  if (account.role !== 'admin' || !isUsername(account.id)) return false;
  const db = getDatabase();
  if (db) {
    const result = await db.execute<{ affectedRows: number }>(
      "DELETE FROM accounts WHERE account_id = ? AND role = 'admin'", [account.id],
    );
    return result.affectedRows === 1;
  }
  try { unlinkSync(accountFile(account.id)); return true; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
}
