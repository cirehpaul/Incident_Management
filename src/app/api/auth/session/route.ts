import { NextResponse } from 'next/server';
import { APP_NAME } from '@/lib/branding';
import { recordAudit } from '@/lib/server/audit';
import { isValidPassword, PASSWORD_REQUIREMENTS } from '@/lib/users/password-policy';
import {
  accountFor, authenticate, changePassword, getAdminSession, getCredentials, getSuperAdmin, isUatVpnRequest, isUsername, requireAdmin, sameOrigin, signIn, writeSession,
} from '@/lib/server/auth';

export const dynamic = 'force-dynamic';

function error(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers: { 'Cache-Control': 'no-store' } });
}

function sessionEndpoint(handler: (request: Request) => Promise<NextResponse>) {
  return async (request: Request) => {
    try {
      return await handler(request);
    } catch (cause) {
      const { code, sqlState } = (cause ?? {}) as { code?: string; sqlState?: string };
      if (sqlState?.startsWith('08') || code === 'ER_GET_CONNECTION_TIMEOUT' || code === 'ER_POOL_NO_CONNECTION') {
        console.error(`[${APP_NAME}] Session database connection failed (${code ?? sqlState}).`);
        return error('Sign-in is temporarily unavailable. Try again in a moment.', 503);
      }
      throw cause;
    }
  };
}

export const GET = sessionEndpoint(async () => {
  return NextResponse.json({ account: await getAdminSession() }, { headers: { 'Cache-Control': 'no-store' } });
});

export const POST = sessionEndpoint(async request => {
  if (!sameOrigin(request)) return error('Invalid request origin.', 403);
  const body = await request.json().catch(() => null);
  if (typeof body?.username !== 'string' || body.username.length > 64 ||
      typeof body?.password !== 'string' || body.password.length > 256) {
    return error('Enter your username and password.', 400);
  }
  if (!await getSuperAdmin()) return error('The super admin account must be set up before signing in.', 503);
  const username = body.username.trim().toLowerCase();
  const credentials = await getCredentials(username);
  if (credentials?.role === 'super-admin' && isUatVpnRequest()) {
    return error('Use a QA admin account at this address. For super-admin sign-in, open the local management page on the UAT computer.', 403);
  }
  const result = await signIn(request, credentials, body.password);
  if (result.status === 'valid') {
    await recordAudit(result.account, 'auth.sign_in', { type: 'session' });
    return NextResponse.json({ account: result.account }, { headers: { 'Cache-Control': 'no-store' } });
  }
  if (result.status === 'changed') return error('Sign in again.', 409);

  const failures = {
    invalid: { reason: 'invalid_credentials', message: 'Incorrect username or password.', status: 401 },
    limited: { reason: 'rate_limited', message: 'Too many attempts. Try again in a minute.', status: 429 },
    locked: { reason: 'account_locked', message: 'This account is locked after three failed sign-in attempts. Contact your super admin to regain access.', status: 423 },
  } as const;
  const failure = failures[result.status];
  await recordAudit(null, 'auth.sign_in', { type: 'account', ...(isUsername(username) ? { id: username } : {}) }, 'failure', failure.reason);
  return error(failure.message, failure.status);
});

export const DELETE = sessionEndpoint(async request => {
  if (!sameOrigin(request)) return error('Invalid request origin.', 403);
  const account = await getAdminSession();
  writeSession(request, null);
  if (account) await recordAudit(account, 'auth.sign_out', { type: 'session' });
  return new NextResponse(null, { status: 204 });
});

export const PATCH = sessionEndpoint(async request => {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  const body = await request.json().catch(() => null);
  if (typeof body?.currentPassword !== 'string' || body.currentPassword.length > 256 ||
      !isValidPassword(body?.password) ||
      body.password === body.currentPassword) {
    return error(`${PASSWORD_REQUIREMENTS} Choose a different password from your current one.`, 400);
  }
  const account = await getAdminSession();
  const credentials = account ? await getCredentials(account.username) : null;
  if (!credentials) return error('Sign in again.', 401);
  const result = await authenticate(credentials, body.currentPassword);
  if (result === 'limited' || result === 'invalid') {
    await recordAudit(account, 'account.password_changed', { type: 'account', id: credentials.username }, 'failure', result === 'limited' ? 'rate_limited' : 'invalid_credentials');
    return result === 'limited' ? error('Too many attempts. Try again in a minute.', 429) : error('Incorrect current password.', 401);
  }
  const updated = await changePassword(credentials, body.password);
  if (!updated) return error('The password already changed. Sign in again.', 409);
  writeSession(request, updated);
  await recordAudit(accountFor(updated), 'account.password_changed', { type: 'account', id: updated.username });
  return new NextResponse(null, { status: 204 });
});
