import { toValidDate } from '@/lib/aging/calculator';
import { calculateMonthlyReport } from '@/lib/monthly/calculator';
import { findReportTicket, normalizeReportRequestId } from '@/lib/report/ticket-edits';
import { getRequestKind, splitRequests } from '@/lib/report/request-kind';
import type { Incident, RequestKind } from '@/types/incident';
import type { MonthlyReportData } from '@/types/monthly';

export function monthlyRequestRows(data: { allTickets?: Incident[] } | undefined, routedIncidents?: Incident[]): Incident[] {
  if (Array.isArray(routedIncidents) && routedIncidents.length) return routedIncidents;
  return Array.isArray(data?.allTickets) ? data.allTickets : [];
}

export interface MonthlyRequestSnapshot {
  reportData?: { generatedAt?: Date | string; allTickets?: Incident[] };
  routedIncidents?: Incident[];
  serverSavedAt?: string;
  savedAt?: string;
}

export function latestMonthlyRequestRows(snapshots: MonthlyRequestSnapshot[]): Incident[] {
  const latest = new Map<string, Incident>();
  const timestamp = (source: MonthlyRequestSnapshot) =>
    (toValidDate(source.serverSavedAt) ?? toValidDate(source.savedAt) ?? toValidDate(source.reportData?.generatedAt))?.getTime() ?? 0;
  for (const source of [...snapshots].sort((a, b) => timestamp(b) - timestamp(a))) {
    for (const ticket of monthlyRequestRows(source.reportData, source.routedIncidents)) {
      if (!ticket || typeof ticket.requestId !== 'string') continue;
      const id = normalizeReportRequestId(ticket.requestId);
      if (id && !latest.has(id)) latest.set(id, ticket);
    }
  }
  return Array.from(latest.values());
}

export function moveMonthlyRequestToSR(tickets: Incident[], requestId: string): Incident[] {
  const ticket = findReportTicket(tickets, requestId);
  return tickets.map(row => row === ticket ? { ...row, requestKind: 'sr' } : row);
}

export function monthlyRequestView(data: MonthlyReportData, kind: RequestKind, routedIncidents?: Incident[]): MonthlyReportData {
  const rows = monthlyRequestRows(data, routedIncidents);
  const tickets = splitRequests(rows)[kind];
  if (kind === 'ir' && tickets.length === rows.length && !data.allTickets?.some(ticket => getRequestKind(ticket) === 'sr')) return data;
  const calculated = calculateMonthlyReport(tickets, data.reportPeriod, data.teamOrder, toValidDate(data.generatedAt) ?? undefined);
  return { ...data, ...calculated, reportTitle: data.reportTitle, generatedAt: data.generatedAt };
}
