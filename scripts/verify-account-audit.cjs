const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHmac } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const Module = require('node:module');
const directory = fs.mkdtempSync(path.join(process.cwd(), '.test-account-audit-'));
process.env.CORE_STORAGE = 'file';
process.env.SMAC_DATA_DIR = directory;
require('./register-typescript.cjs');
const cookieJar = new Map();
const load = Module._load;
Module._load = function(name, ...args) {
  if (name === 'next/headers') return { cookies: () => ({ get: key => cookieJar.has(key) ? { value: cookieJar.get(key) } : undefined, set: (key, value) => cookieJar.set(key, value) }) };
  return load.call(this, name, ...args);
};
const auth = require('../src/lib/server/auth.ts');
const users = require('../src/app/api/admin/users/route.ts');
const sessions = require('../src/app/api/auth/session/route.ts');
const auditRoute = require('../src/app/api/admin/audit/route.ts');
const archive = require('../src/app/api/reports/archive/route.ts');
const { recordAudit, readAudit } = require('../src/lib/server/audit.ts');
const { dataFile, writeJson } = require('../src/lib/server/data-files.ts');
const owner = { id: 'super-admin', name: 'Test Owner', username: 'test.owner', role: 'super-admin', salt: 'test-salt', hash: '00'.repeat(64), sessionKey: 'owner-test-session-secret' };
function signIn(credentials) {
  const payload = `${Buffer.from(credentials.username).toString('base64url')}.${Date.now() + 60_000}`;
  cookieJar.set('smac_admin_session', `${payload}.${createHmac('sha256', credentials.sessionKey).update(payload).digest('base64url')}`);
}
const base = 'http://localhost:4317';
function request(method, body) { return new Request(`${base}/api/admin/users`, { method, headers: { 'Content-Type': 'application/json', origin: base, host: 'localhost:4317' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); }
const auditRequest = (query = '') => new Request(`${base}/api/admin/audit${query}`);

async function main() {
  writeJson(dataFile('users', 'super-admin.json'), owner);
  assert.equal((await auditRoute.GET(auditRequest())).status, 401);
  assert.equal((await users.POST(request('POST', { name: 'Test Administrator', username: 'test.admin' }))).status, 401);
  signIn(owner);
  assert.equal((await users.POST(request('POST', { name: 'Test Administrator', username: 'test.admin' }))).status, 400);
  assert.equal((await users.POST(request('POST', { name: 'Test Administrator', username: 'test.admin', password: 'short' }))).status, 400);
  assert.equal((await users.POST(request('POST', { name: 'Test Administrator', username: 'test.admin', password: 'Abcdefgh' }))).status, 400);
  assert.equal((await users.POST(request('POST', { name: 'Test Administrator', username: 'test.admin', password: '1234567!' }))).status, 400);
  assert.equal(await auth.getCredentials('test.admin'), null, 'invalid passwords must not create an account');
  const initialPassword = 'First!23';
  const createdResponse = await users.POST(request('POST', { name: 'Test Administrator', username: 'test.admin', password: initialPassword }));
  assert.equal(createdResponse.status, 201);
  const created = await createdResponse.json();
  assert.equal(created.account.name, 'Test Administrator');
  assert.equal(created.account.username, 'test.admin');
  assert.equal(created.password, undefined, 'creation response must not echo the password');
  assert.equal((await users.POST(request('POST', { name: 'Duplicate', username: 'test.admin', password: initialPassword }))).status, 409);
  assert.equal((await users.DELETE(request('DELETE', { id: 'super-admin' }))).status, 403);
  assert.equal((await users.PATCH(request('PATCH', { id: 'test.admin', password: 'short' }))).status, 400);
  assert.equal((await users.PATCH(request('PATCH', { id: 'test.admin', password: 'LettersOnlyPassword' }))).status, 400);
  const loginResponse = await sessions.POST(request('POST', { username: 'test.admin', password: initialPassword }));
  assert.equal(loginResponse.status, 200, 'account must accept the exact password chosen by the super admin');
  assert.equal((await loginResponse.json()).account.name, 'Test Administrator');

  const beforeReset = await auth.getCredentials('test.admin');
  signIn(beforeReset);
  const oldCookie = cookieJar.get('smac_admin_session');
  assert.equal((await users.GET()).status, 403);
  assert.equal((await auditRoute.GET(auditRequest())).status, 403);
  assert.equal((await users.PATCH(request('PATCH', { id: 'test.admin', password: 'test-forbidden-reset-password' }))).status, 403);
  assert.equal((await users.DELETE(request('DELETE', { id: 'test.admin' }))).status, 403);

  signIn(owner);
  const newPassword = 'Reset!23';
  assert.equal((await users.PATCH(request('PATCH', { id: 'test.admin', password: newPassword }))).status, 204);
  cookieJar.set('smac_admin_session', oldCookie);
  assert.equal(await auth.getAdminSession(), null, 'password reset must revoke existing sessions');
  assert.equal((await sessions.POST(request('POST', { username: 'test.admin', password: initialPassword }))).status, 401);
  assert.equal((await sessions.POST(request('POST', { username: 'test.admin', password: newPassword }))).status, 200);
  assert.equal((await auth.getCredentials('test.admin')).failedSignInAttempts, 0, 'successful sign-in clears prior failures');
  assert.equal((await sessions.PATCH(request('PATCH', { currentPassword: newPassword, password: 'LettersOnlyPassword' }))).status, 400);
  const ownPassword = 'Ownpass!';
  assert.equal((await sessions.PATCH(request('PATCH', { currentPassword: newPassword, password: ownPassword }))).status, 204);
  const adminCookie = cookieJar.get('smac_admin_session');

  const report = { id: 'test-weekly', type: 'weekly', title: 'Synthetic report', period: 'Test period', savedAt: new Date().toISOString(), savedAtFormatted: 'Test', reportData: {} };
  assert.equal((await archive.POST(request('POST', { reports: [report] }))).status, 204);
  assert.equal((await archive.DELETE(request('DELETE', { type: 'weekly', id: report.id }))).status, 204);
  signIn(owner);
  assert.equal((await archive.DELETE(request('DELETE', { type: 'weekly', id: report.id }))).status, 204);
  assert.equal((await archive.DELETE(request('DELETE', { type: 'weekly', id: report.id }))).status, 204);
  assert.equal((await readAudit()).entries.filter(entry => entry.action === 'report.deleted').length, 1, 'no deletion event for an absent report');
  assert.equal((await users.DELETE(request('DELETE', { id: 'test.admin' }))).status, 204);
  cookieJar.set('smac_admin_session', adminCookie);
  assert.equal(await auth.getAdminSession(), null, 'deleting account must revoke its sessions');
  assert.equal((await users.DELETE(request('DELETE', { id: 'test.admin' }))).status, 401);
  signIn(owner);
  assert.equal((await users.DELETE(request('DELETE', { id: 'test.admin' }))).status, 404);

  const response = await auditRoute.GET(auditRequest());
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const page = await response.json();
  assert.ok(page.entries.some(entry => entry.actor?.name === 'Test Administrator' && entry.actor?.username === 'test.admin'), 'audit entries must preserve the display name separately from the username');
  for (const action of ['account.created', 'account.password_reset', 'account.password_changed', 'account.deleted', 'auth.sign_in', 'report.archived', 'report.deleted']) assert.ok(page.entries.some(entry => entry.action === action), action);
  assert.ok(page.entries.some(entry => entry.outcome === 'failure'));
  assert.equal((await auditRoute.GET(auditRequest('?group=unknown'))).status, 400);
  assert.equal((await auditRoute.GET(auditRequest('?cursor=../../secret'))).status, 400);
  const failed = await (await auditRoute.GET(auditRequest('?outcome=failure&group=auth'))).json();
  assert.ok(failed.entries.length);
  assert.ok(failed.entries.every(entry => entry.outcome === 'failure' && entry.action.startsWith('auth.')));

  await recordAudit({ ...owner, password: 'actor-password-must-not-log' }, 'report.archived', { type: 'reports', count: 2, token: 'target-token-must-not-log' });
  for (let i = 0; i < 60; i++) await recordAudit(owner, 'report.archived', { type: 'reports', id: `synthetic-${i}` });
  const first = await readAudit({ limit: 25 });
  assert.equal(first.entries.length, 25); assert.ok(first.nextCursor);
  await recordAudit(owner, 'report.archived', { type: 'reports', id: 'new-after-first-page' });
  const second = await readAudit({ limit: 25, cursor: first.nextCursor });
  assert.equal(second.entries.length, 25);
  assert.ok(second.entries.every(entry => !first.entries.some(other => other.id === entry.id)));
  assert.equal((await readAudit({ query: 'synthetic-59' })).entries.length, 1);
  const file = dataFile('audit', `events-${new Date().toISOString().slice(0, 10)}.jsonl`);
  const persisted = fs.readFileSync(file, 'utf8');
  for (const secret of [initialPassword, newPassword, ownPassword, owner.sessionKey, owner.hash, 'actor-password-must-not-log', 'target-token-must-not-log']) assert.ok(!persisted.includes(secret), 'audit must exclude credentials');
  fs.appendFileSync(file, '{malformed-line}\n');
  fs.appendFileSync(file, `${JSON.stringify({ ...first.entries[0], timestamp: 'invalid-date' })}\n`);
  fs.appendFileSync(file, `${JSON.stringify({ ...first.entries[0], actor: { name: 42 } })}\n`);
  assert.equal((await readAudit()).storageWarning, true);
  assert.ok((await readAudit()).entries.length);

  await verifyLockout();
  console.log('Account/audit integration passed: create, reset, delete, three-attempt lockout, session revocation, super-admin recovery, audit filtering, persistence, and credential exclusion. All data was isolated in a temporary directory.');
}

async function verifyLockout() {
  const username = 'lock.admin';
  const password = 'Lockout!23';
  const login = (attempt, name = username) => sessions.POST(request('POST', { username: name, password: attempt }));
  const unlock = () => users.PATCH(request('PATCH', { id: username, action: 'unlock' }));
  signIn(owner);
  assert.equal((await users.POST(request('POST', { name: 'Lockout Test', username, password }))).status, 201);
  assert.equal((await login(password)).status, 200);
  const oldSession = cookieJar.get('smac_admin_session');
  assert.equal((await unlock()).status, 403, 'ordinary admins cannot unlock accounts');
  assert.equal((await login('Wrong!23', 'unknown.admin')).status, 401);

  const overlapping = await Promise.all([login('Wrong!23'), login('Wrong!23')]);
  assert.deepEqual(overlapping.map(response => response.status).sort(), [401, 429]);
  assert.equal((await auth.getCredentials(username)).failedSignInAttempts, 1, 'only verified failures count');
  assert.equal((await login('Wrong!23', ' LOCK.ADMIN ')).status, 401);
  assert.equal((await auth.getAdminSession())?.username, username, 'the account is active before the third failure');
  const locked = await login('Wrong!23');
  assert.equal(locked.status, 423);
  assert.match((await locked.json()).error, /locked.*contact your super admin/i);
  assert.equal((await login(password)).status, 423);
  assert.equal(await auth.getAdminSession(), null, 'lockout revokes existing sessions');
  assert.equal((await unlock()).status, 401);

  const stored = JSON.parse(fs.readFileSync(dataFile('users', 'admin-lock.admin.json'), 'utf8'));
  assert.equal(stored.failedSignInAttempts, 3, 'the lock is persisted with the credentials');
  signIn(owner);
  const managed = (await (await users.GET()).json()).accounts.find(account => account.username === username);
  assert.deepEqual(managed, { id: username, name: 'Lockout Test', role: 'admin', username, locked: true });
  assert.equal((await unlock()).status, 204);
  assert.equal((await unlock()).status, 204, 'repeated unlock requests are harmless');
  assert.ok((await readAudit({ group: 'auth', query: username })).entries.some(entry => entry.reason === 'account_locked'));
  const unlockEvents = (await readAudit({ group: 'account', query: username })).entries.filter(entry => entry.action === 'account.unlocked');
  assert.equal(unlockEvents.length, 1);
  assert.equal(unlockEvents[0].actor.username, owner.username);
  cookieJar.set('smac_admin_session', oldSession);
  assert.equal(await auth.getAdminSession(), null, 'unlock does not restore a revoked session');
  assert.equal((await login('Wrong!23')).status, 401, 'unlock starts a fresh attempt count');
  assert.equal((await login(password)).status, 200, 'unlock retains the account password');

  for (const status of [401, 401, 423]) assert.equal((await login('Wrong!23')).status, status);
  signIn(owner);
  assert.equal((await users.PATCH(request('PATCH', { id: username, password: 'NewLockout!23' }))).status, 204);
  assert.equal((await login('NewLockout!23')).status, 200, 'a super-admin password reset clears the lock');

  signIn(owner);
  const ownerPassword = 'TestOwner!23';
  assert.equal((await users.PATCH(request('PATCH', { id: owner.id, password: ownerPassword }))).status, 204);
  assert.equal((await login(ownerPassword, owner.username)).status, 200);
  for (const status of [401, 401, 423]) assert.equal((await login('Wrong!23', owner.username)).status, status);
  assert.equal((await login(ownerPassword, owner.username)).status, 423);
  assert.equal(await auth.getAdminSession(), null);

  const recovery = execFileSync(process.execPath, [path.join(__dirname, 'setup-admin.mjs'), '--reset', owner.username], { encoding: 'utf8' });
  const recoveredPassword = recovery.match(/^Generated password: (\S+)$/m)?.[1];
  assert.ok(recoveredPassword, 'host-side recovery generates a new password');
  assert.equal((await login(recoveredPassword, owner.username)).status, 200);
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  const absolute = path.resolve(directory);
  if (path.dirname(absolute) !== path.resolve(process.cwd()) || !path.basename(absolute).startsWith('.test-account-audit-')) throw new Error('Refusing to remove an unexpected test path');
  fs.rmSync(absolute, { recursive: true, force: true });
});
