import { SR_FIELD_KEYS, SR_FIELDS, SR_MONTHLY_FIELDS, SR_MONTHLY_FIELD_KEYS, normalizeLabel, serviceRequestKey, type ServiceRequest } from './records';
import { serviceRequestDay, serviceRequestTimestamp } from './dates';

export const SR_FILTER_FIELDS = ['department', 'category', 'subCategory', 'item', 'priority', 'technician', 'requestType', 'documentCategory', 'documentClassification',
  'documentDistribution', 'documentType', 'requestStatus', 'createdBy', 'hasAttachments'] as const;
export type SRFilterField = typeof SR_FILTER_FIELDS[number];
export type SRFilters = Partial<Record<SRFilterField | 'dateFrom' | 'dateTo' | 'search' | 'createdMonth' | 'publicationMonth', string>>;

const MONTH_FORMAT = new Intl.DateTimeFormat('en', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const YES = /^(?:true|yes|y|1|attached|has attachments)$/i;
const NO = /^(?:false|no|n|0|none|no attachments)$/i;
const UNASSIGNED_LABEL = /^(?:not assign(?:ed)?|unassigned|not specified)?$/;
const ECS_CLIENTS_TERMINAL_FORM = /^ecs clients\s*[-–—]\s*terminal and peripheral request form$/;
const SMAC = 'ECS SMAC';
const HRAD = 'ECS HRAD';
const HRAD_ADMIN = 'ECS HRAD (ADMIN)';
const CATEGORY_DEPARTMENTS = [
  { pattern: /^warehouse\b|\bwarehouse requisition forms?\b/, category: 'Warehouse Requisition Form', department: HRAD_ADMIN },
  { pattern: /\b(?:rdi forms?|request for documented information)\b/, category: 'Request for Documented Information (RDI)', department: SMAC, groupTechnician: true },
  { pattern: /\bcabs\b/, category: 'CABS', department: SMAC },
  { pattern: /\bsanitization\b/, category: 'Asset Disposal and Media Sanitization', department: SMAC, groupTechnician: true },
  { pattern: /\becs change management\b/, category: 'ECS Change Management', department: SMAC, groupTechnician: true },
];
const HANDLING_TEAMS = [
  { pattern: /^(?:ecs )?(?:hrad (?:admin|\(admin\))|admin)$/, department: HRAD_ADMIN },
  { pattern: /^(?:ecs )?hrad$/, department: HRAD },
  { pattern: /^(?:ecs )?hr$/, department: 'ECS HR' },
  { pattern: /^(?:ecs )?smac$/, department: SMAC },
  { pattern: /^(?:ecs )?iss(?: binondo| makati| mt)?$/, department: 'ECS ISS' },
  { pattern: /^(?:ecs )?sds(?: deployment| fintech(?: team)?| health tech(?: team)?)?$/, department: 'ECS SDS' },
  { pattern: /^(?:ecs )?isms(?: support)?$/, department: 'ECS ISMS Support' },
  { pattern: /^(?:ecs )?psd$/, department: 'ECS PSD' },
];
const STATUS_GROUPS = {
  active: ['open', 'pending', 'inProgress', 'otherActive'],
  completed: ['completed', 'denied'],
} as const;

type SRStatus = typeof STATUS_GROUPS.active[number] | typeof STATUS_GROUPS.completed[number] | 'canceled';

function requestStatus(record: ServiceRequest, resolved: number | null, completed: number | null): SRStatus {
  const status = normalizeLabel(record.requestStatus);
  if (YES.test(record.completedByDenial) || /\b(denied|denial|rejected)\b/.test(status)) return 'denied';
  if (/\b(cancell?ed|void|withdrawn|invalid)\b/.test(status)) return 'canceled';
  if (/\b(completed|closed|resolved|fulfilled|published)\b/.test(status)) return 'completed';
  if (/\b(?:in[- ]progress|ongoing|processing)\b/.test(status)) return 'inProgress';
  if (/\b(?:pending|on hold|waiting|awaiting)\b/.test(status)) return 'pending';
  if (/\bopen\b/.test(status)) return 'open';
  if (!status && (completed !== null || resolved !== null)) return 'completed';
  return 'otherActive';
}

export function requestAttachmentLabel(value: string): string {
  if (YES.test(value)) return 'Yes';
  if (NO.test(value)) return 'No';
  return value || 'Not specified';
}

function classifyRequest(record: ServiceRequest) {
  const category = normalizeLabel(record.category ?? '');
  const candidates = [category, record.template, record.requestType];
  if (category === 'requested item' || UNASSIGNED_LABEL.test(category)) candidates.push(record.subject);

  for (const value of candidates) {
    const label = normalizeLabel(value ?? '');
    const match = CATEGORY_DEPARTMENTS.find(({ pattern }) => pattern.test(label));
    if (match) return match;
  }
}

function knownHandlingDepartment(value?: string): string | undefined {
  const label = normalizeLabel(value ?? '');
  return HANDLING_TEAMS.find(({ pattern }) => pattern.test(label))?.department;
}

function sharedReportingTeam(record: ServiceRequest): string | undefined {
  const template = record.template?.trim();
  const form = normalizeLabel(template || record.category || '');
  if (ECS_CLIENTS_TERMINAL_FORM.test(form)) return HRAD;
  const classification = template ? CATEGORY_DEPARTMENTS.find(({ pattern }) => pattern.test(form)) : classifyRequest(record);
  return classification?.groupTechnician ? classification.department : undefined;
}

export function requestFilterLabel(record: ServiceRequest, field: SRFilterField): string {
  if (field === 'hasAttachments') return requestAttachmentLabel(record[field]);
  if (field === 'technician' || field === 'department') {
    const team = sharedReportingTeam(record);
    if (team) return team;
  }
  if (field === 'category') {
    const template = record.template?.trim();
    if (template) return template;
    const category = record.category?.trim() ?? '';
    return classifyRequest(record)?.category || (UNASSIGNED_LABEL.test(normalizeLabel(category)) ? 'Unclassified' : category);
  }
  if (field === 'department') {
    const department = record.department?.trim() ?? '';
    return classifyRequest(record)?.department || knownHandlingDepartment(record.technician) || knownHandlingDepartment(department) ||
      (UNASSIGNED_LABEL.test(normalizeLabel(department)) ? 'Unassigned' : department);
  }
  return record[field] || (field === 'requestStatus' ? 'No status' : 'Not specified');
}

function monthKey(timestamp: number | null): string {
  return timestamp === null ? '' : serviceRequestDay(timestamp).slice(0, 7);
}

export function prepareServiceRequests(records: ServiceRequest[]) {
  return records.map(record => {
    const created = serviceRequestTimestamp(record.createdTime);
    const responded = serviceRequestTimestamp(record.respondedDate);
    const resolved = serviceRequestTimestamp(record.resolvedTime);
    const completed = serviceRequestTimestamp(record.completedTime);
    const publication = serviceRequestTimestamp(record.expectedPublicationDate);
    const labels = Object.fromEntries(SR_FILTER_FIELDS.map(field => [field, normalizeLabel(requestFilterLabel(record, field))])) as Record<SRFilterField, string>;
    return {
      key: serviceRequestKey(record), record, labels, created, responded, resolved, completed, publication,
      createdDay: created === null ? '' : serviceRequestDay(created),
      createdMonth: monthKey(created), publicationMonth: monthKey(publication),
      status: requestStatus(record, resolved, completed),
      search: [record.requestId, ...[...SR_FIELD_KEYS, ...SR_MONTHLY_FIELD_KEYS].map(key => record[key])].filter(Boolean).join(' ').toLowerCase(),
    };
  });
}

export type PreparedServiceRequest = ReturnType<typeof prepareServiceRequests>[number];

export function filterServiceRequests(rows: PreparedServiceRequest[], filters: SRFilters): PreparedServiceRequest[] {
  const terms = (filters.search?.trim().toLowerCase() ?? '').split(/\s+/).filter(Boolean);
  const matches = SR_FILTER_FIELDS.flatMap(field => filters[field] ? [[field, normalizeLabel(filters[field])] as const] : []);
  return rows.filter(row =>
    (!filters.dateFrom || Boolean(row.createdDay && row.createdDay >= filters.dateFrom)) &&
    (!filters.dateTo || Boolean(row.createdDay && row.createdDay <= filters.dateTo)) &&
    (!filters.createdMonth || row.createdMonth === filters.createdMonth) &&
    (!filters.publicationMonth || row.publicationMonth === filters.publicationMonth) &&
    matches.every(([field, value]) => row.labels[field] === value) &&
    terms.every(term => row.search.includes(term)));
}

function distribution(labels: string[]) {
  const grouped = new Map<string, { label: string; value: number }>();
  for (const label of labels) {
    const key = normalizeLabel(label);
    const group = grouped.get(key);
    if (group) group.value += 1;
    else grouped.set(key, { label, value: 1 });
  }
  return Array.from(grouped.values()).sort((left, right) => right.value - left.value || left.label.localeCompare(right.label));
}

export function requestDistribution(rows: PreparedServiceRequest[], field: SRFilterField) {
  return distribution(rows.map(({ record }) => requestFilterLabel(record, field)));
}

function monthlyTrend(rows: PreparedServiceRequest[], dateField: 'createdMonth' | 'publicationMonth') {
  const months = distribution(rows.map(row => row[dateField]).filter(Boolean)).sort((a, b) => a.label.localeCompare(b.label));
  if (!months.length) return [];
  const values = new Map(months.map(({ label, value }) => [label, value]));
  const first = new Date(months[0].label + '-01T00:00:00Z');
  const end = new Date(months[months.length - 1].label + '-01T00:00:00Z');
  const span = (end.getUTCFullYear() - first.getUTCFullYear()) * 12 + end.getUTCMonth() - first.getUTCMonth();
  if (span > 120) return months.map(({ label, value }) => ({ month: label, label: MONTH_FORMAT.format(new Date(label + '-01T00:00:00Z')), value }));
  const trend: { month: string; label: string; value: number }[] = [];
  for (const month = first; month <= end; month.setUTCMonth(month.getUTCMonth() + 1)) {
    const key = month.toISOString().slice(0, 7);
    trend.push({ month: key, label: MONTH_FORMAT.format(month), value: values.get(key) ?? 0 });
  }
  return trend;
}

function averageDuration(dates: [number | null, number | null][]) {
  let total = 0;
  let count = 0;
  for (const [start, end] of dates) {
    if (start !== null && end !== null && end >= start) {
      total += end - start;
      count++;
    }
  }
  return { hours: count ? total / count / 3_600_000 : null, count };
}

export function summarizeServiceRequests(rows: PreparedServiceRequest[], now = Date.now()) {
  const counts = { open: 0, pending: 0, inProgress: 0, otherActive: 0, completed: 0, denied: 0, canceled: 0 };
  let pastPublications = 0;
  let upcomingPublications = 0;
  const today = serviceRequestDay(now);
  for (const row of rows) {
    counts[row.status]++;
    if (row.publication === null) continue;
    if (serviceRequestDay(row.publication) < today) pastPublications++;
    else upcomingPublications++;
  }
  const active = STATUS_GROUPS.active.reduce((total, status) => total + counts[status], 0);
  const completed = STATUS_GROUPS.completed.reduce((total, status) => total + counts[status], 0);
  const completedStatuses = new Set<string>(STATUS_GROUPS.completed);
  const completions = rows.filter(row => completedStatuses.has(row.status));
  return {
    total: rows.length, counts, active, completed, pastPublications, upcomingPublications,
    completionRate: rows.length ? completed / rows.length * 100 : null,
    completedBreakdown: distribution(completions.map(row => row.record.requestStatus || (row.status === 'denied' ? 'Completed by Denial' : 'Completed'))),
    processing: [
      { label: 'Created to response', ...averageDuration(rows.map(row => [row.created, row.responded])) },
      { label: 'Created to resolution', ...averageDuration(rows.map(row => [row.created, row.resolved])) },
      { label: 'Response to resolution', ...averageDuration(rows.map(row => [row.responded, row.resolved])) },
    ],
    averageCompletion: averageDuration(completions.map(row => [row.created, row.completed ?? row.resolved])).hours,
    created: monthlyTrend(rows, 'createdMonth'),
    publication: monthlyTrend(rows, 'publicationMonth'),
  };
}

export function availableServiceRequestFilterFields(rows: PreparedServiceRequest[]): SRFilterField[] {
  return SR_FILTER_FIELDS.filter(field => field === 'category' || field === 'department'
    ? rows.length > 0 : rows.some(({ record }) => record[field] || (field === 'technician' && sharedReportingTeam(record))));
}

export function serviceRequestFilterOptions(rows: PreparedServiceRequest[]) {
  const labels = { ...SR_FIELDS, ...SR_MONTHLY_FIELDS };
  return availableServiceRequestFilterFields(rows).map(field => ({
    field, label: field === 'department' ? 'Handling Department' : labels[field],
    choices: requestDistribution(rows, field).map(({ label }) => label).sort((a, b) => a.localeCompare(b)),
  }));
}
