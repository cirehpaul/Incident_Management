import type { Incident } from '@/types/incident';
import { getAutomaticServiceRequestTechnician } from '@/lib/report/request-kind';
import {
  normalizeServiceRequestHeader, SR_FIELDS, SR_FIELD_KEYS, SR_MONTHLY_FIELDS, SR_MONTHLY_FIELD_KEYS, type SRField, type ServiceRequest,
} from './records';

function incidentDate(value?: Date | string): string {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : '';
  return typeof value === 'string' ? value : '';
}

export function incidentToServiceRequest(ticket: Incident): ServiceRequest {
  const raw = new Map(Object.entries(ticket.rawData ?? {}).map(([label, value]) =>
    [normalizeServiceRequestHeader(label), String(value ?? '').trim()]));
  const fields = Object.fromEntries(SR_FIELD_KEYS.map(key => [key, raw.get(normalizeServiceRequestHeader(SR_FIELDS[key])) ?? ''])) as Record<SRField, string>;
  const monthly = Object.fromEntries(SR_MONTHLY_FIELD_KEYS.flatMap(key => {
    const value = raw.get(normalizeServiceRequestHeader(SR_MONTHLY_FIELDS[key]));
    return value ? [[key, value]] : [];
  }));
  const assignedTechnician = getAutomaticServiceRequestTechnician(ticket, 'sr');
  const description = fields.description || ticket.description || '';
  return {
    ...fields,
    ...monthly,
    category: monthly.category || ticket.category?.trim() || undefined,
    ...(assignedTechnician ? { technician: ticket.reportTechnician?.trim() || assignedTechnician } : {}),
    requestId: ticket.requestId,
    subject: fields.subject || raw.get('requestsubject') || description.split(/\r?\n/, 1)[0].slice(0, 160) || `Request ${ticket.requestId}`,
    createdBy: fields.createdBy || raw.get('requester') || raw.get('requestername') || '',
    department: raw.get('affectedclientdepartment') || fields.department || ticket.department?.trim() || '',
    description,
    requestStatus: fields.requestStatus || ticket.requestStatus || '',
    createdTime: fields.createdTime || incidentDate(ticket.createdTime),
    respondedDate: fields.respondedDate || incidentDate(ticket.respondedDate),
    completedTime: fields.completedTime || incidentDate(ticket.completedTime),
  };
}
