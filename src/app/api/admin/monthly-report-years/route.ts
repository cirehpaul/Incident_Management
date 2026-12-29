import { NextResponse } from 'next/server';
import { getAdminSession, requireAdmin, sameOrigin } from '@/lib/server/auth';
import { recordAudit } from '@/lib/server/audit';
import { DEFAULT_LAST_MONTHLY_REPORT_YEAR } from '@/lib/monthly/period';
import { addMonthlyReportYear, getMonthlyReportYearRange } from '@/lib/server/monthly-report-years';

export const dynamic = 'force-dynamic';

export async function GET() {
  const denied = await requireAdmin();
  if (denied) return denied;
  try {
    return NextResponse.json(await getMonthlyReportYearRange(), { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'Could not load report years.' }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'Invalid request origin.' }, { status: 403 });
  const account = await getAdminSession();
  if (!account) return NextResponse.json({ error: 'Sign in to continue.' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const year = body?.year;
  if (typeof year !== 'number' || !Number.isInteger(year) || year <= DEFAULT_LAST_MONTHLY_REPORT_YEAR || year > 9999) {
    return NextResponse.json({ error: 'Enter a valid additional report year.' }, { status: 400 });
  }
  try {
    const { status, range } = await addMonthlyReportYear(year);
    if (status === 'unavailable') {
      return NextResponse.json({ ...range, error: 'Save a monthly report for December of the latest available year to add the next year.' },
        { status: 409 });
    }
    if (status === 'added') await recordAudit(account, 'report.year_added', { type: 'monthly', id: String(year) });
    return NextResponse.json(range);
  } catch {
    return NextResponse.json({ error: 'Could not add the report year.' }, { status: 500 });
  }
}
