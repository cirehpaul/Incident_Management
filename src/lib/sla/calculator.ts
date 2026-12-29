import type { Incident } from '@/types/incident';
import type { TeamSLAResult, SLAReport, WeeklyCompletion, WeeklyReportData } from '@/types/sla';
import { REPORT_TEAMS } from '@/lib/routing/routing-engine';
import { toValidDate, isCreatedOutsideOfficeHours, isISSTeam } from '@/lib/aging/calculator';
import { getImportedSLAStatus } from './status';
import { getReportTeamOrder, groupReportIncidentsByTeam } from '@/lib/report/teams';
export { isStatusOverdue } from './status';


export type PriorityLevel = 'P1' | 'P2' | 'P3' | 'P4';

export function parsePriority(priorityStr?: string | number | null): PriorityLevel {
  if (priorityStr === undefined || priorityStr === null) return 'P3';
  const str = String(priorityStr).trim().toLowerCase();

  if (
    str.includes('p1') ||
    str.includes('critical') ||
    str === '1' ||
    str.startsWith('1 ') ||
    str.startsWith('1-')
  ) {
    return 'P1';
  }
  if (
    str.includes('p2') ||
    str.includes('high') ||
    str.includes('urgent') ||
    str === '2' ||
    str.startsWith('2 ') ||
    str.startsWith('2-')
  ) {
    return 'P2';
  }
  if (
    str.includes('p4') ||
    str.includes('low') ||
    str === '4' ||
    str.startsWith('4 ') ||
    str.startsWith('4-')
  ) {
    return 'P4';
  }
  if (
    str.includes('p3') ||
    str.includes('medium') ||
    str.includes('normal') ||
    str === '3' ||
    str.startsWith('3 ') ||
    str.startsWith('3-')
  ) {
    return 'P3';
  }

  return 'P3';
}

export const SLA_THRESHOLDS = {
  firstResponse: {
    P1: 15,
    P2: 30,
    P3: 4 * 60,
    P4: 8 * 60,
    default: 4 * 60,
  },
  resolution: {
    P1: 4 * 60,
    P2: 24 * 60,
    P3: 3 * 24 * 60,   // 3 days = 72 hours (4,320 mins)
    P4: 5 * 24 * 60,   // 5 days = 120 hours (7,200 mins)
    default: 3 * 24 * 60, // 3 days
  },
} as const;

export function getSLAThreshold(
  priority: string | undefined,
  type: 'firstResponse' | 'resolution'
): number {
  if (!priority) return SLA_THRESHOLDS[type].default;
  const p = parsePriority(priority);
  return SLA_THRESHOLDS[type][p];
}

export function getBusinessMinutes(start: Date, end: Date): number {
  if (start >= end) return 0;

  let totalMinutes = 0;
  const current = new Date(start.getTime());

  while (current.getTime() < end.getTime()) {
    const day = current.getDay();
    // 0 = Sunday, 6 = Saturday (Exclude Weekends)
    if (day !== 0 && day !== 6) {
      const startOfDay = new Date(current.getFullYear(), current.getMonth(), current.getDate(), 8, 30, 0);
      const endOfDay = new Date(current.getFullYear(), current.getMonth(), current.getDate(), 17, 30, 0);

      const effectiveStart = current > startOfDay ? current : startOfDay;
      const effectiveEnd = end < endOfDay ? end : endOfDay;

      if (effectiveStart < effectiveEnd) {
        totalMinutes += (effectiveEnd.getTime() - effectiveStart.getTime()) / 60000;
      }
    }
    current.setDate(current.getDate() + 1);
    current.setHours(0, 0, 0, 0);
  }
  return totalMinutes;
}

/**
 * Evaluates First Response SLA for an incident.
 * For non-ISS teams: if the ticket was created outside office hours (before 8:30 AM or after 5:30 PM)
 * or on a weekend, it is excused under the acceptable hours policy and NOT considered failed.
 * For ISS teams (24/7): no after-hours exception applies.
 */
export function evaluateFirstResponseOverdue(
  inc: Incident,
  teamName: string,
  referenceDate: Date = new Date()
): boolean {
  if (inc.acceptableFirstResponseApproval) return false;

  const iss = isISSTeam(teamName, inc);

  // For non-ISS teams: tickets created outside office hours or on weekends
  // have acceptable hours exception — they must NOT be counted as failed!
  if (!iss && isCreatedOutsideOfficeHours(inc)) {
    return false;
  }

  const rawStatus = getImportedSLAStatus(inc, 'firstResponse');
  if (rawStatus !== null) {
    return rawStatus;
  }

  const created = toValidDate(inc.createdTime);
  if (!created) return false;

  const thresholdMins = getSLAThreshold(inc.priority, 'firstResponse');
  const end = toValidDate(inc.respondedDate) || toValidDate(inc.completedTime) || toValidDate(referenceDate) || new Date();
  let elapsedMins = 0;

  if (iss) {
    // 24/7 SLA
    elapsedMins = (end.getTime() - created.getTime()) / 60000;
  } else {
    // Office Hours (8:30 AM - 5:30 PM, Mon-Fri)
    elapsedMins = getBusinessMinutes(created, end);
  }

  return elapsedMins > thresholdMins;
}

export function evaluateResolutionOverdue(
  inc: Incident,
  referenceDate: Date = new Date()
): boolean {
  const rawStatus = getImportedSLAStatus(inc, 'resolution');
  if (rawStatus !== null) {
    return rawStatus;
  }

  const created = toValidDate(inc.createdTime);
  if (!created) return false;

  const thresholdMins = getSLAThreshold(inc.priority, 'resolution');
  const end = toValidDate(inc.completedTime) || toValidDate(referenceDate) || new Date();
  const elapsedMins = (end.getTime() - created.getTime()) / 60000;

  return elapsedMins > thresholdMins;
}

function calculateFirstResponseSLA(teamName: string, incidents: Incident[], referenceDate: Date): TeamSLAResult {
  const total = incidents.length;
  const failedIncidentIds: string[] = [];
  const passedIncidentIds: string[] = [];

  for (const inc of incidents) {
    const isOverdue = evaluateFirstResponseOverdue(inc, teamName, referenceDate);

    if (isOverdue) {
      failedIncidentIds.push(inc.requestId);
    } else {
      passedIncidentIds.push(inc.requestId);
    }
  }

  const failed = failedIncidentIds.length;
  const passed = passedIncidentIds.length;
  const slaPassRate = total > 0 ? (passed / total) * 100 : null;

  return {
    teamName,
    total,
    failed,
    passed,
    slaPassRate,
    incidentIds: incidents.map((i) => i.requestId),
    failedIncidentIds,
    passedIncidentIds,
  };
}

function calculateResolutionSLA(teamName: string, incidents: Incident[], referenceDate: Date): TeamSLAResult {
  const total = incidents.length;
  const failedIncidentIds: string[] = [];
  const passedIncidentIds: string[] = [];

  for (const inc of incidents) {
    const isOverdue = evaluateResolutionOverdue(inc, referenceDate);

    if (isOverdue) {
      failedIncidentIds.push(inc.requestId);
    } else {
      passedIncidentIds.push(inc.requestId);
    }
  }

  const failed = failedIncidentIds.length;
  const passed = passedIncidentIds.length;
  const slaPassRate = total > 0 ? (passed / total) * 100 : null;

  return {
    teamName,
    total,
    failed,
    passed,
    slaPassRate,
    incidentIds: incidents.map((i) => i.requestId),
    failedIncidentIds,
    passedIncidentIds,
  };
}

function calculateTotalRow(teamResults: TeamSLAResult[]): TeamSLAResult {
  let totalIncidents = 0;
  let totalFailed = 0;
  let totalPassed = 0;
  const allIncidentIds: string[] = [];
  const allFailedIds: string[] = [];
  const allPassedIds: string[] = [];

  for (const result of teamResults) {
    totalIncidents += result.total;
    totalFailed += result.failed;
    totalPassed += result.passed;
    for (const id of result.incidentIds) allIncidentIds.push(id);
    for (const id of result.failedIncidentIds) allFailedIds.push(id);
    for (const id of result.passedIncidentIds) allPassedIds.push(id);
  }

  const slaPassRate = totalIncidents > 0 ? (totalPassed / totalIncidents) * 100 : null;

  return {
    teamName: 'Total',
    total: totalIncidents,
    failed: totalFailed,
    passed: totalPassed,
    slaPassRate,
    incidentIds: allIncidentIds,
    failedIncidentIds: allFailedIds,
    passedIncidentIds: allPassedIds,
  };
}

export function calculateSLAReport(
  incidents: Incident[],
  teamOrder: string[] = REPORT_TEAMS,
  referenceDate: Date = new Date()
): SLAReport {
  const grouped = groupReportIncidentsByTeam(incidents);

  const firstResponse: TeamSLAResult[] = [];
  const resolutionTime: TeamSLAResult[] = [];

  for (const team of getReportTeamOrder(incidents, teamOrder)) {
    const teamIncidents = grouped.get(team) ?? [];
    firstResponse.push(calculateFirstResponseSLA(team, teamIncidents, referenceDate));
    resolutionTime.push(calculateResolutionSLA(team, teamIncidents, referenceDate));
  }

  const firstResponseTotal = calculateTotalRow(firstResponse);
  const resolutionTimeTotal = calculateTotalRow(resolutionTime);

  return {
    firstResponse,
    resolutionTime,
    firstResponseTotal,
    resolutionTimeTotal,
  };
}

export function formatSLAPercentage(value: number | null): string {
  if (value === null) return 'N/A';
  return `${value.toFixed(2)}%`;
}

export function splitIncidentsByWeek(
  incidents: Incident[]
): { currentWeek: Incident[]; previousWeek: Incident[] } {
  let maxDate = new Date(0);
  for (const inc of incidents) {
    const d = inc.completedTime || inc.createdTime;
    if (d && d > maxDate) {
      maxDate = d;
    }
  }

  if (maxDate.getTime() === 0) {
    return { currentWeek: incidents, previousWeek: [] };
  }

  const day = maxDate.getDay();
  const diff = maxDate.getDate() - day + (day === 0 ? -6 : 1);
  const currentWeekStart = new Date(maxDate);
  currentWeekStart.setDate(diff);
  currentWeekStart.setHours(0, 0, 0, 0);

  const previousWeekStart = new Date(currentWeekStart);
  previousWeekStart.setDate(previousWeekStart.getDate() - 7);

  const nextWeekStart = new Date(currentWeekStart);
  nextWeekStart.setDate(nextWeekStart.getDate() + 7);

  const currentWeek: Incident[] = [];
  const previousWeek: Incident[] = [];

  for (const inc of incidents) {
    const d = inc.completedTime || inc.createdTime;
    if (!d) continue;

    if (d >= currentWeekStart && d < nextWeekStart) {
      currentWeek.push(inc);
    } else if (d >= previousWeekStart && d < currentWeekStart) {
      previousWeek.push(inc);
    }
  }

  return { currentWeek, previousWeek };
}

export function calculateWeeklyCompletion(
  incidents: Incident[],
  referenceDate: Date = new Date()
): WeeklyCompletion {
  if (incidents.length === 0) {
    return {
      firstResponse: { passed: 0, failed: 0, slaPassRate: null, passedIncidentIds: [], failedIncidentIds: [] },
      resolution: { passed: 0, failed: 0, slaPassRate: null, passedIncidentIds: [], failedIncidentIds: [] },
    };
  }

  const frPassedIds: string[] = [];
  const frFailedIds: string[] = [];
  const rtPassedIds: string[] = [];
  const rtFailedIds: string[] = [];

  for (const inc of incidents) {
    const frOverdue = evaluateFirstResponseOverdue(inc, inc.assignedTeam || inc.sourceTeam, referenceDate);
    if (frOverdue) {
      frFailedIds.push(inc.requestId);
    } else {
      frPassedIds.push(inc.requestId);
    }

    const rtOverdue = evaluateResolutionOverdue(inc, referenceDate);
    if (rtOverdue) {
      rtFailedIds.push(inc.requestId);
    } else {
      rtPassedIds.push(inc.requestId);
    }
  }

  const frTotal = frPassedIds.length + frFailedIds.length;
  const frRate = frTotal > 0 ? (frPassedIds.length / frTotal) * 100 : null;

  const rtTotal = rtPassedIds.length + rtFailedIds.length;
  const rtRate = rtTotal > 0 ? (rtPassedIds.length / rtTotal) * 100 : null;

  return {
    firstResponse: {
      passed: frPassedIds.length,
      failed: frFailedIds.length,
      slaPassRate: frRate,
      passedIncidentIds: frPassedIds,
      failedIncidentIds: frFailedIds,
    },
    resolution: {
      passed: rtPassedIds.length,
      failed: rtFailedIds.length,
      slaPassRate: rtRate,
      passedIncidentIds: rtPassedIds,
      failedIncidentIds: rtFailedIds,
    },
  };
}

export function refreshWeeklyTicketTotals(data: WeeklyReportData, incidents: Incident[]): WeeklyReportData {
  const referenceDate = toValidDate(data.generatedAt) ?? undefined;
  const currentWeek = calculateSLAReport(incidents, data.teamOrder, referenceDate);
  return {
    ...data,
    currentWeek,
    ecsSds: undefined,
    ecsIss: undefined,
    weeklyCompletion: calculateWeeklyCompletion(incidents, referenceDate),
    teamOrder: currentWeek.firstResponse.map((row) => row.teamName),
  };
}
