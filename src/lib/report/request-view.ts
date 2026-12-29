import type { AgingReportData, RemarksTableData } from '@/types/aging';
import type { Incident, RequestKind } from '@/types/incident';
import type { PreviousWeekSLA, WeeklyReportData } from '@/types/sla';
import { refreshAgingTotals } from '@/lib/aging/calculator';
import { refreshWeeklyTicketTotals } from '@/lib/sla/calculator';
import { getRequestKind } from './request-kind';
import { normalizeReportRequestId } from './ticket-edits';

const NO_PREVIOUS_WEEK: PreviousWeekSLA = {
  firstResponse: {}, resolutionTime: {}, firstResponseTotal: null, resolutionTimeTotal: null,
};

export function initialReportRequestKind(tickets?: Incident[]): RequestKind {
  return tickets?.length && tickets.every(ticket => getRequestKind(ticket) === 'sr') ? 'sr' : 'ir';
}

export function weeklyRequestView(data: WeeklyReportData, kind: RequestKind, tickets: Incident[], allTickets: Incident[]): WeeklyReportData {
  if (kind === 'ir' && tickets.length === allTickets.length) return data;
  return {
    ...refreshWeeklyTicketTotals(data, tickets),
    reportTitle: `Weekly ${kind.toUpperCase()} SLA Report`,
    previousWeek: kind === 'sr' ? data.previousWeek.serviceRequests ?? NO_PREVIOUS_WEEK : data.previousWeek,
  };
}

export function agingRequestView(data: AgingReportData, kind: RequestKind, tickets: Incident[], allTickets: Incident[]): AgingReportData {
  if (kind === 'ir' && tickets.length === allTickets.length) return data;
  const ids = new Set(tickets.map(ticket => normalizeReportRequestId(ticket.requestId)));
  return {
    ...refreshAgingTotals(data, tickets),
    reportTitle: `Aging ${kind.toUpperCase()} SLA Report`,
    previousWeek: kind === 'sr' ? data.previousWeek.serviceRequests ?? { teamTotals: {}, grandTotal: null } : data.previousWeek,
    remarksTable: selectAgingRemarks(data.remarksTable, ids),
    highImpactIncidents: data.highImpactIncidents?.filter(ticket => ids.has(normalizeReportRequestId(ticket.requestId))),
  };
}

export function selectAgingRemarks(table: RemarksTableData | undefined, ids?: ReadonlySet<string>): RemarksTableData | undefined {
  if (!table || !ids) return table;
  const rows = table.rows.filter(row => ids.has(normalizeReportRequestId(row.requestId)));
  return { ...table, rows, totalRecords: rows.length };
}
