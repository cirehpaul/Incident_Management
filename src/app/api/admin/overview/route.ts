import { NextResponse } from 'next/server';
import { toValidDate } from '@/lib/aging/calculator';
import { normalizeStatus } from '@/lib/ir-analytics/engine';
import { monthlyRequestRows, type MonthlyRequestSnapshot } from '@/lib/monthly/request-view';
import { getRequestKind } from '@/lib/report/request-kind';
import { normalizeReportRequestId } from '@/lib/report/ticket-edits';
import { sdpDisplayId } from '@/lib/sdp/request-id';
import { requireAdmin } from '@/lib/server/auth';
import { listArchive } from '@/lib/server/archive';
import { listLegacyPublishedServiceRequests } from '@/lib/server/service-request-reports';
import { getServerStoredAgingReports, getServerStoredMonthlyReports, getServerStoredWeeklyReports } from '@/lib/server/storage';
import { serviceRequestDay, serviceRequestTimestamp } from '@/lib/sr-analytics/dates';
import { uniqueServiceRequests, type ServiceRequest } from '@/lib/sr-analytics/records';
import type { Incident, TicketCounts } from '@/types/incident';

export const dynamic = 'force-dynamic';

function overviewRequestId(requestId: string) {
  return sdpDisplayId(requestId) ?? normalizeReportRequestId(requestId);
}

function snapshotTime(report: MonthlyRequestSnapshot) {
  return (toValidDate(report.savedAt) ?? toValidDate(report.serverSavedAt) ?? toValidDate(report.reportData?.generatedAt))?.getTime() ?? 0;
}

function emptySummary() {
  const counts: TicketCounts = { total: 0, open: 0, closed: 0 };
  return { counts, statuses: new Map<string, { label: string | null; count: number }>(), months: new Map<string, number>() };
}

function addTicket(summary: ReturnType<typeof emptySummary>, status: unknown, month?: string) {
  const label = String(status ?? '').trim();
  const key = label.toLowerCase();
  const entry = summary.statuses.get(key);
  if (entry) entry.count++;
  else summary.statuses.set(key, { label: label || null, count: 1 });

  summary.counts.total++;
  if (key === 'open' || key === 'closed') summary.counts[key]++;
  if (month) summary.months.set(month, (summary.months.get(month) ?? 0) + 1);
}

function recentTrend(counts: Map<string, number>) {
  const latest = Array.from(counts.keys()).sort().at(-1);
  if (!latest) return [];
  return Array.from({ length: 6 }, (_, index) => {
    const month = new Date(`${latest}-01T00:00:00Z`);
    month.setUTCMonth(month.getUTCMonth() - (5 - index));
    return {
      label: month.toLocaleDateString('en', { month: 'short', year: 'numeric', timeZone: 'UTC' }),
      value: counts.get(month.toISOString().slice(0, 7)) ?? 0,
    };
  });
}

export async function GET() {
  const denied = await requireAdmin();
  if (denied) return denied;

  const [archive, weekly, aging, monthly, legacyServiceRequests] = await Promise.all([
    listArchive(), getServerStoredWeeklyReports(), getServerStoredAgingReports(), getServerStoredMonthlyReports(),
    listLegacyPublishedServiceRequests(),
  ]);
  const reports = [...archive, ...weekly, ...aging, ...monthly] as MonthlyRequestSnapshot[];
  reports.sort((a, b) => snapshotTime(b) - snapshotTime(a));
  const tickets = new Map<string, Incident>();
  for (const { reportData, routedIncidents } of reports) {
    for (const row of monthlyRequestRows(reportData, routedIncidents)) {
      if (typeof row?.requestId !== 'string') continue;
      const id = overviewRequestId(row.requestId);
      if (id && !tickets.has(id)) tickets.set(id, row);
    }
  }

  const ir = emptySummary();
  const sr = emptySummary();
  function addServiceRequest(request: Pick<Incident | ServiceRequest, 'requestStatus' | 'createdTime'>) {
    const date = request.createdTime;
    const timestamp = typeof date === 'string' ? serviceRequestTimestamp(date) : toValidDate(date)?.getTime() ?? null;
    addTicket(sr, request.requestStatus, timestamp === null ? undefined : serviceRequestDay(timestamp).slice(0, 7));
  }

  const legacyRequests = new Map<string, ServiceRequest>();
  for (const request of uniqueServiceRequests(legacyServiceRequests)) {
    const id = request.requestId ? overviewRequestId(request.requestId) : '';
    if (!id) addServiceRequest(request);
    else if (!legacyRequests.has(id)) legacyRequests.set(id, request);
  }

  const irTickets: Incident[] = [];
  tickets.forEach((ticket, id) => {
    if (getRequestKind(ticket) === 'sr') {
      addServiceRequest(ticket);
      legacyRequests.delete(id);
    } else if (!legacyRequests.has(id)) {
      irTickets.push(ticket);
    }
  });
  legacyRequests.forEach(addServiceRequest);

  let open = 0;
  let pending = 0;
  let closed = 0;
  let unknown = 0;
  let resolutionDays = 0;
  let resolutions = 0;
  for (const incident of irTickets) {
    const imported = String(incident.requestStatus ?? '').trim();
    const status = normalizeStatus(imported);
    const created = toValidDate(incident.createdTime);
    const completed = toValidDate(incident.completedTime);
    addTicket(ir, imported, created?.toISOString().slice(0, 7));
    if (status === 'closed' || status === 'resolved') {
      closed += 1;
      if (created && completed && completed >= created) {
        resolutionDays += (completed.getTime() - created.getTime()) / 86_400_000;
        resolutions += 1;
      }
    } else if (status === 'pending') pending += 1;
    else if (status === 'unknown') unknown += 1;
    else open += 1;
  }

  return NextResponse.json({
    total: ir.counts.total,
    totalServiceRequests: sr.counts.total,
    totalTickets: ir.counts.total + sr.counts.total,
    ticketCounts: { ir: ir.counts, sr: sr.counts },
    open, closed, pending, unknown,
    trend: recentTrend(ir.months),
    importedStatuses: Array.from(ir.statuses.values()),
    serviceRequests: { trend: recentTrend(sr.months), statuses: Array.from(sr.statuses.values()) },
    averageDays: resolutions ? resolutionDays / resolutions : null,
  }, { headers: { 'Cache-Control': 'no-store' } });
}
