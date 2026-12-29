import { isAdmin, type Account } from '@/lib/auth';
import type { Incident, RequestKind } from '@/types/incident';
import type { RoutingConfig } from '@/types/routing';
import { applyRouting } from '@/lib/routing/routing-engine';
import { getAutomaticServiceRequestTechnician, getRequestKind } from './request-kind';
import { getIncidentTeam } from './teams';

export type ReportTicketAction = 'transfer-to-sr' | 'convert-to-ir' | 'convert-to-sr' | 'accept-first-response' | 'transfer';

export interface ReportTicketEdit {
  requestId: string;
  approval?: Incident['acceptableFirstResponseApproval'];
  technician?: string;
  requestKind?: RequestKind;
}

export function normalizeReportRequestId(requestId: string): string {
  return requestId.trim().toLowerCase();
}

export function findReportTicket(incidents: Incident[], requestId: string): Incident {
  const id = normalizeReportRequestId(requestId);
  if (!id) throw new Error('Enter a Request ID.');
  const ticket = incidents.find((incident) => normalizeReportRequestId(incident.requestId) === id);
  if (!ticket) throw new Error('Request ID was not found in this report.');
  return ticket;
}

export function findAcceptableFRCandidate(
  incidents: Incident[],
  requestId: string,
  isFailed: (incident: Incident) => boolean,
  isAccepted: (incident: Incident) => boolean = (incident) => Boolean(incident.acceptableFirstResponseApproval)
): Incident {
  const ticket = findReportTicket(incidents, requestId);
  if (isAccepted(ticket)) throw new Error('This Request ID is already in Acceptable First Response.');
  if (!isFailed(ticket)) throw new Error('This ticket already passed First Response and does not need an exception.');
  return ticket;
}

export function createReportTicketEdit(
  incidents: Incident[],
  requestId: string,
  action: ReportTicketAction,
  account: Account | null,
  isFailed: (incident: Incident) => boolean,
  technician?: string
): ReportTicketEdit {
  if (!account || !isAdmin(account)) throw new Error('Admin access is required.');
  if (action === 'transfer-to-sr') return { requestId: findReportTicket(incidents, requestId).requestId };
  if (action === 'convert-to-ir' || action === 'convert-to-sr') {
    const ticket = findReportTicket(incidents, requestId);
    const requestKind = action === 'convert-to-sr' ? 'sr' : 'ir';
    if (getRequestKind(ticket) === requestKind) throw new Error(`This request is already ${requestKind.toUpperCase()}.`);
    return { requestId: ticket.requestId, requestKind };
  }

  if (action === 'transfer') return createReportTicketTransfer(incidents, requestId, technician, account);

  const ticket = findAcceptableFRCandidate(incidents, requestId, isFailed);
  return { requestId: ticket.requestId, approval: { approvedBy: account.name, approvedAt: new Date().toISOString() } };
}

export function createReportTicketTransfer(
  incidents: Incident[],
  requestId: string,
  technician: string | undefined,
  account: Account | null,
  getTechnician = getIncidentTeam
): ReportTicketEdit {
  if (!isAdmin(account)) throw new Error('Admin access is required.');
  const ticket = findReportTicket(incidents, requestId);
  const destination = technician?.trim().replace(/\s+/g, ' ');
  if (!destination || destination.length > 300) throw new Error('Enter a technician name of 1 to 300 characters.');
  const current = getTechnician(ticket).trim().replace(/\s+/g, ' ');
  if (destination.toLowerCase() === current.toLowerCase()) throw new Error('Choose a different technician.');
  return { requestId: ticket.requestId, technician: destination };
}

export function applyReportTicketEdit(
  incidents: Incident[], { requestId, approval, technician, requestKind }: ReportTicketEdit, routingConfig?: RoutingConfig
): Incident[] {
  const id = normalizeReportRequestId(requestId);
  const matches = (incident: Incident) => normalizeReportRequestId(incident.requestId) === id;
  if (requestKind) {
    return incidents.map(incident => {
      if (!matches(incident)) return incident;
      const converted = { ...incident, requestKind };
      if (!routingConfig || converted.reportTechnician ||
        getAutomaticServiceRequestTechnician(incident) === getAutomaticServiceRequestTechnician(converted)) return converted;
      return applyRouting([converted], routingConfig).routedIncidents[0];
    });
  }
  if (technician) {
    return incidents.map((incident) => matches(incident) ? {
      ...incident,
      assignedTeam: technician,
      reportTechnician: technician,
      routingReason: 'Transferred by a report administrator',
      wasReassigned: technician.toLowerCase() !== incident.sourceTeam?.trim().toLowerCase(),
    } : incident);
  }
  return approval
    ? incidents.map((incident) => matches(incident) ? { ...incident, acceptableFirstResponseApproval: approval } : incident)
    : incidents.filter((incident) => !matches(incident));
}
