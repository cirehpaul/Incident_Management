import type { Incident, RequestKind } from '@/types/incident';

const WAREHOUSE_REQUISITION_FORM = 'warehouse requisition form';
const SERVICE_REQUEST_LABEL = /^(?:sr|service requests?)(?:\s*\(sr\))?$/i;

function getRequestTemplate(ticket: Incident): string {
  const entry = Object.entries(ticket.rawData ?? {}).find(([header]) => /^template$/i.test(header.trim()));
  return String(entry?.[1] ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function getRequestKind(ticket: Incident): RequestKind {
  if (ticket.requestKind === 'ir' || ticket.requestKind === 'sr') return ticket.requestKind;
  const prefix = /^(IR|SR)(?=[\s_:#-]*\d|[\s_:#-]+)/i.exec(String(ticket.requestId ?? '').trim())?.[1]?.toLowerCase();
  if (prefix === 'sr' || prefix === 'ir') return prefix;

  for (const [header, value] of Object.entries(ticket.rawData ?? {})) {
    if (!/^(?:request|ticket)[\s_-]*type:?$/i.test(header.trim())) continue;
    const label = String(value ?? '').trim();
    if (SERVICE_REQUEST_LABEL.test(label)) return 'sr';
    if (/^(?:ir|incidents?(?: requests?)?)(?:\s*\(ir\))?$/i.test(label)) return 'ir';
  }
  const template = getRequestTemplate(ticket);
  if (template === WAREHOUSE_REQUISITION_FORM || SERVICE_REQUEST_LABEL.test(template)) return 'sr';
  return 'ir';
}

export function getAutomaticServiceRequestTechnician(ticket: Incident, kind?: RequestKind): string | undefined {
  const category = ticket.category?.trim().replace(/\s+/g, ' ').toLowerCase();
  const isWarehouseRequisition = category === WAREHOUSE_REQUISITION_FORM || getRequestTemplate(ticket) === WAREHOUSE_REQUISITION_FORM;
  if (isWarehouseRequisition && (kind ?? getRequestKind(ticket)) === 'sr') return 'ECS HRAD ADMIN';
}

export function splitRequests(tickets: Incident[]): Record<RequestKind, Incident[]> {
  const groups: Record<RequestKind, Incident[]> = { ir: [], sr: [] };
  for (const ticket of tickets) groups[getRequestKind(ticket)].push(ticket);
  return groups;
}
