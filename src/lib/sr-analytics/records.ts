import { serviceRequestTimestamp } from './dates';

export const SR_FIELDS = {
  subject: 'Subject',
  createdBy: 'Created By',
  department: 'Department',
  requestType: 'Type of Request',
  expectedPublicationDate: 'Expected Publication Date',
  documentCategory: 'Document Category',
  documentClassification: 'Document Classification',
  documentDistribution: 'Document Distribution',
  documentNumberAndName: 'Document Number and Name',
  documentNumber: 'Document Number',
  documentType: 'Document Type',
  description: 'Description',
  hasAttachments: 'Has Attachments',
  requestStatus: 'Request Status',
  createdTime: 'Created Time',
  respondedDate: 'Responded Date',
  resolvedTime: 'Resolved Time',
  resolvedBy: 'Resolved By',
  completedTime: 'Completed Time',
  completedByDenial: 'Completed by Denial',
} as const;

export const SR_MONTHLY_FIELDS = {
  template: 'Template',
  technician: 'Technician',
  category: 'Category',
  subCategory: 'Sub Category',
  item: 'Item',
  priority: 'Priority',
  occurredAt: 'Date/Time Occurred:',
  assignedTime: 'Assigned Time',
  firstResponseOverdue: 'First Response Overdue Status',
  resolutionOverdue: 'Overdue Status',
} as const;
export type SRMonthlyField = keyof typeof SR_MONTHLY_FIELDS;
export const SR_MONTHLY_FIELD_KEYS = Object.keys(SR_MONTHLY_FIELDS) as SRMonthlyField[];

export type SRField = keyof typeof SR_FIELDS;
export const SR_FIELD_KEYS = Object.keys(SR_FIELDS) as SRField[];
export type ServiceRequest = Record<SRField, string> & Partial<Record<SRMonthlyField, string>> & { requestId?: string };

export interface ServiceRequestReport {
  id: string;
  title: string;
  importedAt: string;
  publishedAt: string | null;
  count: number;
}

export interface ServiceRequestDataset {
  revision: string;
  records: ServiceRequest[];
}

export const SR_UPLOAD_BYTES = 8 * 1024 * 1024;
export const SR_REPORT_PATH = '/api/reports/service-requests';
export const SR_ADMIN_PATH = '/api/admin/service-request-reports';

export function normalizeServiceRequestHeader(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function normalizeLabel(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function normalizeServiceRequest(value: unknown): ServiceRequest | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const entries: [SRField, string][] = [];
  for (const key of SR_FIELD_KEYS) {
    if (typeof row[key] !== 'string') return null;
    entries.push([key, row[key].trim()]);
  }
  const requestId = typeof row.requestId === 'string' ? row.requestId.trim() : '';
  if (!requestId && entries.every(([, text]) => !text)) return null;
  const monthly = Object.fromEntries(SR_MONTHLY_FIELD_KEYS.flatMap(key => {
    const text = row[key];
    return typeof text === 'string' && text.trim() ? [[key, text.trim()]] : [];
  }));
  return { ...Object.fromEntries(entries) as Record<SRField, string>, ...monthly, ...(requestId ? { requestId } : {}) };
}

export function serviceRequestKey(row: ServiceRequest): string {
  if (row.requestId) return 'id:' + normalizeLabel(row.requestId);
  const time = serviceRequestTimestamp(row.createdTime);
  const identity = [time === null ? row.createdTime : String(time), row.createdBy, row.subject, row.department, row.documentNumber || row.documentNumberAndName];
  return JSON.stringify((row.subject && row.createdTime ? identity : SR_FIELD_KEYS.map(key => row[key])).map(normalizeLabel));
}

export function uniqueServiceRequests(records: ServiceRequest[]): ServiceRequest[] {
  const unique = new Map<string, ServiceRequest>();
  for (const record of records) {
    const key = serviceRequestKey(record);
    if (!unique.has(key)) unique.set(key, record);
  }
  return Array.from(unique.values());
}
