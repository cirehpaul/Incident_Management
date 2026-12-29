import { NextResponse } from 'next/server';
import { changePassword, createAdmin, deleteAdmin, getAdminSession, getCredentials, isUsername, listAccounts, requireAdmin, unlockAccount } from '@/lib/server/auth';
import { recordAudit } from '@/lib/server/audit';
import { isValidPassword, PASSWORD_REQUIREMENTS } from '@/lib/users/password-policy';

export const dynamic = 'force-dynamic';

async function requireSuperAdmin(request?: Request) {
  return await requireAdmin(request) || ((await getAdminSession())?.role !== 'super-admin'
    ? NextResponse.json({ error: 'Super admin access is required.' }, { status: 403 })
    : null);
}

export async function GET() {
  const denied = await requireSuperAdmin();
  if (denied) return denied;
  return NextResponse.json({ accounts: await listAccounts() }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  const denied = await requireSuperAdmin(request);
  if (denied) return denied;
  const body = await request.json().catch(() => null);
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const username = typeof body?.username === 'string' ? body.username.trim().toLowerCase() : '';
  if (!name || name.length > 100 || !isUsername(username)) {
    await recordAudit(await getAdminSession(), 'account.created', { type: 'account' }, 'failure', 'invalid_input');
    return NextResponse.json({ error: 'Enter a name and a username of 3 to 64 letters, numbers, periods, underscores, or hyphens.' }, { status: 400 });
  }
  if (!isValidPassword(body?.password)) {
    await recordAudit(await getAdminSession(), 'account.created', { type: 'account', id: username }, 'failure', 'invalid_input');
    return NextResponse.json({ error: PASSWORD_REQUIREMENTS }, { status: 400 });
  }
  const created = await createAdmin(username, name, body.password);
  if (!created) {
    await recordAudit(await getAdminSession(), 'account.created', { type: 'account', id: username }, 'failure', 'username_unavailable');
    return NextResponse.json({ error: 'That username is unavailable.' }, { status: 409 });
  }
  await recordAudit(await getAdminSession(), 'account.created', { type: 'account', id: created.account.username });
  return NextResponse.json(created, { status: 201, headers: { 'Cache-Control': 'no-store' } });
}

export async function PATCH(request: Request) {
  const denied = await requireSuperAdmin(request);
  if (denied) return denied;
  const actor = await getAdminSession();
  const body = await request.json().catch(() => null);
  const unlocking = body?.action === 'unlock';
  if (typeof body?.id !== 'string') {
    return NextResponse.json({ error: 'Choose an account to update.' }, { status: 400 });
  }
  if (!unlocking && !isValidPassword(body.password)) {
    return NextResponse.json({ error: PASSWORD_REQUIREMENTS }, { status: 400 });
  }
  const account = (await listAccounts()).find(item => item.id === body.id);
  if (!account) return NextResponse.json({ error: 'The account no longer exists.' }, { status: 404 });
  if (account.role !== 'admin' && account.role !== 'super-admin') return NextResponse.json({ error: 'Invalid account role.' }, { status: 403 });
  const credentials = await getCredentials(account.username);
  if (!credentials) return NextResponse.json({ error: 'The account no longer exists.' }, { status: 404 });
  if (unlocking) {
    if (await unlockAccount(credentials)) await recordAudit(actor, 'account.unlocked', { type: 'account', id: account.username });
    return new NextResponse(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
  }
  const updated = await changePassword(credentials, body.password);
  if (!updated) return NextResponse.json({ error: 'The account changed. Refresh the account list and try again.' }, { status: 409 });
  await recordAudit(actor, 'account.password_reset', { type: 'account', id: account.username });
  return new NextResponse(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
}

export async function DELETE(request: Request) {
  const denied = await requireSuperAdmin(request);
  if (denied) return denied;
  const body = await request.json().catch(() => null);
  if (typeof body?.id !== 'string') return NextResponse.json({ error: 'Choose an account to delete.' }, { status: 400 });
  const account = (await listAccounts()).find(item => item.id === body.id);
  if (!account) return NextResponse.json({ error: 'The account no longer exists.' }, { status: 404 });
  if (account.role !== 'admin') return NextResponse.json({ error: 'The super-admin account cannot be deleted.' }, { status: 403 });
  if (!await deleteAdmin(account)) return NextResponse.json({ error: 'The account no longer exists.' }, { status: 404 });
  await recordAudit(await getAdminSession(), 'account.deleted', { type: 'account', id: account.username });
  return new NextResponse(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
}
