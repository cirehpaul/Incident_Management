import { NextResponse } from 'next/server';
import { requireAdmin, getAdminSession } from '@/lib/server/auth';
import { recordAudit } from '@/lib/server/audit';
import { listServiceRequestReports, publishServiceRequestReport, saveTransferredServiceRequest } from '@/lib/server/service-request-reports';
import { normalizeServiceRequest, SR_UPLOAD_BYTES } from '@/lib/sr-analytics/records';

export const dynamic = 'force-dynamic';

const errorResponse = (error: string, status: number) => NextResponse.json({ error }, { status });

export async function GET() {
  const denied = await requireAdmin();
  if (denied) return denied;
  try {
    return NextResponse.json({ reports: await listServiceRequestReports() }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return errorResponse('Could not load Service Request reports.', 500);
  }
}

export async function POST(request: Request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  const raw = await request.text();
  if (Buffer.byteLength(raw) > SR_UPLOAD_BYTES) return errorResponse('The Service Request records exceed the 8 MB upload limit.', 413);

  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return errorResponse('Enter a valid Service Request report.', 400);
  }

  if (body?.transfer !== true) {
    return errorResponse('Use Monthly Review to upload a combined IR and SR workbook.', 400);
  }
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const record = Array.isArray(body.records) && body.records.length === 1 ? normalizeServiceRequest(body.records[0]) : null;
  if (!title || title.length > 200 || !record?.requestId || record.requestId.length > 300) {
    return errorResponse('An IR transfer requires a valid title and one Request ID.', 400);
  }
  try {
    const report = await saveTransferredServiceRequest(title, { ...record, requestId: record.requestId });
    await recordAudit(await getAdminSession(), 'report.sr_transferred',
      { type: 'analytics', id: record.requestId, count: report.count });
    return NextResponse.json({ report });
  } catch {
    return errorResponse('Could not save the Service Request report.', 500);
  }
}

export async function PATCH(request: Request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  const body = await request.json().catch(() => null);
  if (typeof body?.id !== 'string' || !/^[a-f0-9]{64}$/.test(body.id)) return errorResponse('Choose a valid Service Request report.', 400);
  try {
    const result = await publishServiceRequestReport(body.id);
    if (!result) return errorResponse('Service Request report not found.', 404);
    if (result.published) await recordAudit(await getAdminSession(), 'report.sr_published', { type: 'analytics', id: body.id });
    return NextResponse.json({ report: result.report });
  } catch {
    return errorResponse('Could not publish the Service Request report.', 500);
  }
}
