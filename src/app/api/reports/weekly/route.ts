import { NextResponse } from 'next/server';
import { getAdminSession, requireAdmin } from '@/lib/server/auth';
import { recordAudit } from '@/lib/server/audit';
import { getServerStoredWeeklyReports, saveServerStoredWeeklyReport } from '@/lib/server/storage';
import { isWeeklyPublication, isWeeklyReportData, toPublicWeeklyReport, toPublicWeeklyRequestViews } from '@/lib/report/weekly-publication';
import { classifySlaReport } from '@/lib/report/team-groups';
import type { Incident } from '@/types/incident';
import type { SLAReport, WeeklyReportData } from '@/types/sla';
import { readArchive } from '@/lib/server/archive';
import { toWeeklyRequestAnalytics } from '@/lib/server/weekly-request-analytics';

export const dynamic = 'force-dynamic';

function ticketSignature(report: SLAReport): string | undefined {
  const totals = [report.firstResponseTotal, report.resolutionTimeTotal];
  if (totals.some(row => row.incidentIds.length !== row.total ||
    row.passedIncidentIds.length !== row.passed || row.failedIncidentIds.length !== row.failed)) return undefined;

  return JSON.stringify(totals.map(row => [
    [...row.incidentIds].sort(), [...row.passedIncidentIds].sort(), [...row.failedIncidentIds].sort(),
  ]));
}

export async function GET() {
  try {
    const published = await getServerStoredWeeklyReports();
    let archive: Awaited<ReturnType<typeof readArchive>> = [];
    if (published.some(report => isWeeklyReportData(report.reportData))) {
      try { archive = await readArchive('weekly'); } catch { console.warn('Weekly archive is unavailable for team breakdowns.'); }
    }
    const reports = published.map(({ requestAnalytics: _requestAnalytics, ...report }) => {
      const data = report.reportData;
      if (!isWeeklyReportData(data)) return report;
      const needsBreakdown = !data.ecsIss || !data.ecsSds;
      const currentWeek = toPublicWeeklyReport(data).currentWeek;
      const signature = ticketSignature(currentWeek);
      const matching = archive.filter((snapshot) => {
        if (snapshot.privateOnly || snapshot.period !== report.period || !Array.isArray(snapshot.routedIncidents) || !snapshot.routedIncidents.length ||
          !isWeeklyReportData(snapshot.reportData) || String(snapshot.reportData.generatedAt) !== String(data.generatedAt)) return false;
        const archivedWeek = toPublicWeeklyReport(snapshot.reportData).currentWeek;
        // The report can place the same tickets under different teams after reclassification.
        return (signature !== undefined && ticketSignature(archivedWeek) === signature) ||
          JSON.stringify(archivedWeek) === JSON.stringify(currentWeek);
      });
      if (matching.length !== 1) return report;
      const incidents = matching[0].routedIncidents;
      const reportData = needsBreakdown || classifySlaReport(data.currentWeek, incidents) !== data.currentWeek
        ? toPublicWeeklyReport(data, incidents) : data;
      const snapshot = matching[0];
      const requestViews = report.requestViews ?? (snapshot.savedAt === report.savedAt
        ? toPublicWeeklyRequestViews(snapshot.reportData as WeeklyReportData, incidents) : undefined);
      return { ...report, reportData, requestViews };
    });
    return NextResponse.json({ success: true, reports }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Could not read published weekly SLA reports:', error);
    return NextResponse.json({ success: false, error: 'Could not load published weekly reports.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  const body = await request.json().catch(() => null);
  if (!isWeeklyPublication(body)) {
    return NextResponse.json({ success: false, error: 'Invalid weekly report. Check the report totals and SLA percentages.' }, { status: 400 });
  }
  try {
    const incidents = body.routedIncidents as Incident[] | undefined;
    await saveServerStoredWeeklyReport({ id: body.id, title: body.title, period: body.period,
      reportData: toPublicWeeklyReport({ ...body.reportData, ecsSds: undefined, ecsIss: undefined }, incidents),
      requestViews: toPublicWeeklyRequestViews(body.reportData, incidents),
      requestAnalytics: toWeeklyRequestAnalytics(body.reportData, incidents), savedAt: new Date().toISOString() });
    await recordAudit(await getAdminSession(), 'report.published', { type: 'weekly', id: typeof body.id === 'string' ? body.id : undefined });
    return NextResponse.json({ success: true, message: 'Weekly SLA published to the public dashboard.' });
  } catch (error) {
    console.error('Could not persist published weekly SLA summaries:', error);
    return NextResponse.json({ success: false, error: 'Could not publish the weekly report.' }, { status: 500 });
  }
}
