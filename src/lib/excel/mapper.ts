import type { RawIncidentRow, ColumnMapping, Incident } from '@/types/incident';
import { toValidDate } from '@/lib/aging/calculator';
import { getAutomaticServiceRequestTechnician } from '@/lib/report/request-kind';
import { isStatusOverdue } from '@/lib/sla/status';


export function autoDetectMapping(columns: string[]): Partial<ColumnMapping> {
  const mapping: Partial<ColumnMapping> = {};
  const affectedDepartment = columns.find(column => /^affected\s+client\s*\/\s*department:?$/i.test(column.trim()));
  if (affectedDepartment) mapping.department = affectedDepartment;

  const matchers: { field: keyof ColumnMapping; patterns: RegExp[] }[] = [
    { field: 'requestId', patterns: [/^(?:(?:request|incident|ticket|ir)[\s_-]*)?id$/i, /^sr[\s_-]*no\.?$/i] },
    { field: 'technician', patterns: [/technician/i, /^assigned[\s_-]*(?:to|team)$/i, /^tech(?: name)?$/i, /^agent(?: name)?$/i] },
    { field: 'priority', patterns: [/priority/i, /severity/i, /urgency/i] },
    { field: 'requestStatus', patterns: [/request\s*status/i, /^status$/i, /ticket\s*status/i] },
    { field: 'createdTime', patterns: [/created\s*time/i, /created\s*date/i, /created\s*at/i, /open\s*date/i] },
    { field: 'respondedDate', patterns: [/responded\s*date/i, /response\s*date/i, /first\s*respond/i] },
    { field: 'firstResponseOverdueStatus', patterns: [/first\s*response\s*overdue/i, /fr\s*overdue/i, /first\s*response\s*sla/i] },
    { field: 'completedTime', patterns: [/completed\s*time/i, /completed\s*date/i, /resolved\s*time/i, /closed\s*time/i, /resolved\s*date/i] },
    { field: 'overdueStatus', patterns: [/^overdue\s*status$/i, /resolution\s*(?:time\s*)?(overdue|sla|status)/i, /^overdue$/i] },
    { field: 'category', patterns: [/^category$/i, /incident\s*category/i, /^type$/i] },
    { field: 'subCategory', patterns: [/sub\s*category/i, /^subcategory$/i, /sub-category/i, /sub_category/i] },
    { field: 'item', patterns: [/^item$/i, /^items$/i, /item\s*name/i, /asset\s*item/i, /^item\s*description$/i] },
    { field: 'department', patterns: [/department/i, /^dept$/i, /^dept\b/i] },
    { field: 'requester', patterns: [/requester/i, /requested\s*by/i, /^created\s*by$/i, /caller/i, /reported\s*by/i] },
    { field: 'description', patterns: [/^description$/i, /incident\s*description/i, /^subject$/i, /^summary$/i, /short\s*description/i, /^details$/i] },
    { field: 'recentUpdate', patterns: [/^recent\s*update/i, /^latest\s*update/i, /^remarks$/i, /^update$/i, /^notes$/i] },
  ];

  for (const col of columns) {
    for (const matcher of matchers) {
      if (!mapping[matcher.field]) {
        for (const pattern of matcher.patterns) {
          if (pattern.test(col.trim())) {
            mapping[matcher.field] = col;
            break;
          }
        }
      }
    }
  }

  return mapping;
}


function parseDate(value: string | number | Date | undefined): Date | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  return toValidDate(value) ?? undefined;
}

function isOverdue(value: string | number | undefined): boolean {
  if (value === undefined || value === null) return false;
  const str = String(value).toLowerCase().trim();
  return isStatusOverdue(str) ?? false;
}

export function mapRowToIncident(
  row: RawIncidentRow,
  mapping: ColumnMapping
): { incident: Incident; errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];

  const requestId = String(row[mapping.requestId] || '').trim();
  if (!requestId) {
    errors.push('Missing Request ID');
  }

  const technician = String(row[mapping.technician] || '').trim();

  const category = String(row[mapping.category] || '').trim();
  if (!category) {
    warnings.push('Missing Category');
  }

  const subCategory = mapping.subCategory ? String(row[mapping.subCategory] || '').trim() : undefined;
  const item = mapping.item ? String(row[mapping.item] || '').trim() : undefined;

  const department = mapping.department ? String(row[mapping.department] || '').trim() : undefined;

  let description = mapping.description ? String(row[mapping.description] || '').trim() : '';
  if (!description) {
    const descKey = Object.keys(row).find((k) => /^(description|subject|summary|incident\s*description)$/i.test(k.trim()));
    if (descKey) description = String(row[descKey] || '').trim();
  }

  let recentUpdate = mapping.recentUpdate ? String(row[mapping.recentUpdate] || '').trim() : '';
  if (!recentUpdate) {
    const updateKey = Object.keys(row).find((k) => /^(recent\s*update|latest\s*update|remarks)$/i.test(k.trim()));
    if (updateKey) recentUpdate = String(row[updateKey] || '').trim();
  }

  const createdTime = parseDate(row[mapping.createdTime]);
  const respondedDate = parseDate(row[mapping.respondedDate]);
  const completedTime = parseDate(row[mapping.completedTime]);

  if (!createdTime) {
    warnings.push('Missing or invalid Created Time');
  }

  const rawFirstResponseStatus = row[mapping.firstResponseOverdueStatus];
  const rawResolutionStatus = row[mapping.overdueStatus];

  if (isStatusOverdue(rawFirstResponseStatus) === null) warnings.push('Missing or invalid First Response Overdue Status; SLA will be calculated from timestamps.');
  if (isStatusOverdue(rawResolutionStatus) === null) warnings.push('Missing or invalid Resolution Overdue Status; SLA will be calculated from timestamps.');

  const firstResponseOverdue = isOverdue(row[mapping.firstResponseOverdueStatus]);
  const resolutionOverdue = isOverdue(row[mapping.overdueStatus]);

  const incident: Incident = {
    requestId,
    sourceTeam: technician,
    category,
    subCategory: subCategory || undefined,
    item: item || undefined,
    department: department || undefined,
    description: description || undefined,
    recentUpdate: recentUpdate || undefined,
    assignedTeam: technician,
    routingReason: 'Default assignment',
    wasReassigned: false,
    priority: String(row[mapping.priority] || '').trim() || undefined,
    requestStatus: String(row[mapping.requestStatus] || '').trim() || undefined,
    createdTime,
    respondedDate,
    completedTime,
    firstResponseOverdue,
    resolutionOverdue,
    rawFirstResponseStatus,
    rawResolutionStatus,
    rawData: row,
  };

  if (!technician && !getAutomaticServiceRequestTechnician(incident)) warnings.unshift('Missing Technician');

  return { incident, errors, warnings };
}


export function mapAllRows(
  rows: RawIncidentRow[],
  mapping: ColumnMapping
): { incidents: Incident[]; validationSummary: import('@/types/incident').ValidationSummary } {
  const incidents: Incident[] = [];
  const allErrors: { requestId: string; messages: string[] }[] = [];
  const allWarnings: { requestId: string; messages: string[] }[] = [];
  const sourceTeams = new Set<string>();
  const categories = new Set<string>();
  const subCategories = new Set<string>();
  const items = new Set<string>();

  for (const row of rows) {
    const { incident, errors, warnings } = mapRowToIncident(row, mapping);

    if (incident.sourceTeam) sourceTeams.add(incident.sourceTeam);
    if (incident.category) categories.add(incident.category);
    if (incident.subCategory) subCategories.add(incident.subCategory);
    if (incident.item) items.add(incident.item);

    if (errors.length > 0) {
      allErrors.push({ requestId: incident.requestId || 'Unknown', messages: errors });
    }
    if (warnings.length > 0) {
      allWarnings.push({ requestId: incident.requestId || 'Unknown', messages: warnings });
    }

    if (incident.requestId) {
      incidents.push(incident);
    }
  }

  const columns = rows.length > 0 ? Object.keys(rows[0]) : [];

  return {
    incidents,
    validationSummary: {
      totalRecords: rows.length,
      validRecords: incidents.length,
      invalidRecords: rows.length - incidents.length,
      errors: allErrors,
      warnings: allWarnings,
      detectedColumns: columns,
      detectedSourceTeams: Array.from(sourceTeams),
      detectedCategories: Array.from(categories),
      detectedSubCategories: Array.from(subCategories),
      detectedItems: Array.from(items),
    },
  };
}
