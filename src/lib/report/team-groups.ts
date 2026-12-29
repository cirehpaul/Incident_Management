import { AGING_BUCKET_ORDER, type AgingSLARow, type TeamAgingResult } from '@/types/aging';
import type { Incident } from '@/types/incident';
import type { PreviousWeekSLA, SLAReport, TeamSLAResult, WeeklyReportData } from '@/types/sla';
import { normalizeReportRequestId } from './ticket-edits';

export const ECS_SDS = 'ECS SDS';
export const ECS_ISS = 'ECS ISS';
export const ECS_HRAD = 'ECS HRAD';
const ECS_SDS_FINTECH = 'ECS SDS Fintech';
const ECS_SDS_HEALTH_TECH = 'ECS SDS Health Tech';
const EQUITABLE_BANK_LABEL = /\b(?:equitable[\s-]+bank|eqb)\b/i;
const EQUITABLE_BANK_FIELDS = /^(?:(?:affected )?(?:dept|department|client|account)(?: name| department)?|category|sub ?category|item(?: name| description)?|(?:(?:assigned|assignment|support) )?(?:team|group)|(?:assigned )?technician(?: name)?|system application server name)$/i;
const HEALTH_TECH_PRODUCT = /\b(?:myhealth|emedcore|usqp)\b/i;
const HEALTH_TECH_FIELDS = /^(?:affected client department|system application server name|subject|description)$/i;
export const SDS_UNCLASSIFIED = 'Other ECS SDS';
export const SDS_SUBTEAMS = ['ISMS', 'Fintech', 'Health Tech', SDS_UNCLASSIFIED] as const;
export const ISS_UNCLASSIFIED = 'Other ECS ISS';
export const ISS_SUBTEAMS = ['Makati', 'Binondo', ISS_UNCLASSIFIED] as const;
export const HRAD_SUBTEAMS = ['HR', 'Admin'] as const;
export type ReportTeamParent = typeof ECS_SDS | typeof ECS_ISS | typeof ECS_HRAD;
type SdsSubteam = typeof SDS_SUBTEAMS[number];
type Metric = 'firstResponse' | 'resolutionTime';

function explicitSubteam(value?: string): SdsSubteam | undefined {
  const label = value?.trim() ?? '';
  if (/\bisms\b/i.test(label)) return 'ISMS';
  if (/\bfin[\s-]*tech\b/i.test(label)) return 'Fintech';
  if (/\bhealth[\s-]*tech\b/i.test(label)) return 'Health Tech';
}

function teamSubgroup(team: string): SdsSubteam | undefined {
  const label = team.trim().replace(/[-_/]+/g, ' ');
  if (/^(?:ecs\s+)?sds$|^other ecs sds$/i.test(label)) return SDS_UNCLASSIFIED;
  if (/^(?:(?:ecs|sds)\s+)*(?:isms|fin[\s-]*tech|health[\s-]*tech)(?:\s+(?:support|group|team))*$/i.test(label)) {
    return explicitSubteam(label);
  }
}

function issTeamSubgroup(team: string) {
  const label = team.trim().replace(/[-_/()]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (/^(?:ecs )?iss$|^other ecs iss$/i.test(label)) return ISS_UNCLASSIFIED;
  if (/^(?:(?:ecs )?iss )?binondo$/i.test(label)) return 'Binondo';
  if (/^(?:(?:ecs )?iss )?makati$|^(?:ecs )?iss mt$/i.test(label)) return 'Makati';
}

function hradTeamSubgroup(team: string): 'HR' | 'Admin' | undefined {
  const label = team.replace(/[-_/()]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  if (label === 'ecs hr' || label === 'hr' || label === 'hr issue' || label === 'hr issues') return 'HR';
  if (label === 'ecs admin' || label === 'admin' || label === 'ecs hrad' || label === 'hrad' || label === 'ecs hrad group' || /^(?:ecs )?hrad admin$/.test(label)) return 'Admin';
}

const REPORT_TEAMS = {
  [ECS_SDS]: { subgroup: teamSubgroup, subteams: SDS_SUBTEAMS, unclassified: SDS_UNCLASSIFIED },
  [ECS_ISS]: { subgroup: issTeamSubgroup, subteams: ISS_SUBTEAMS, unclassified: ISS_UNCLASSIFIED },
  [ECS_HRAD]: { subgroup: hradTeamSubgroup, subteams: HRAD_SUBTEAMS, unclassified: 'Admin' as const },
};

export function isSdsReportTeam(team: string) {
  return teamSubgroup(team) !== undefined;
}
export function isIssReportTeam(team: string) {
  return issTeamSubgroup(team) !== undefined;
}
export function isHradReportTeam(team: string) {
  return hradTeamSubgroup(team) !== undefined;
}

function subteamsByRequest(incidents: Incident[], parent: ReportTeamParent) {
  const groups = new Map<string, string>();
  const identifiesBranch = (value: unknown) => {
    const branch = typeof value === 'string' ? issTeamSubgroup(value) : undefined;
    return branch === ISS_UNCLASSIFIED ? undefined : branch;
  };
  const identifiesHrad = (value: unknown) => {
    return typeof value === 'string' ? hradTeamSubgroup(value) : undefined;
  };
  for (const incident of incidents) {
    if (typeof incident?.requestId !== 'string' || incident.reportTechnician) continue;
    const subteam = parent === ECS_ISS
      ? identifiesBranch(incident.assignedTeam) ?? identifiesBranch(incident.sourceTeam) ??
        Object.entries(incident.rawData ?? {}).flatMap(([key, value]) => /^(?:group|technician|assignment group)$/i.test(key.trim()) ? [identifiesBranch(value)] : []).find(Boolean)
      : parent === ECS_HRAD
        ? identifiesHrad(incident.assignedTeam) ?? identifiesHrad(incident.sourceTeam) ??
          Object.entries(incident.rawData ?? {}).flatMap(([key, value]) => /^(?:group|technician|assignment group)$/i.test(key.trim()) ? [identifiesHrad(value)] : []).find(Boolean)
        : [incident.sourceTeam, incident.item, incident.subCategory, incident.category, incident.department]
          .flatMap((value) => typeof value === 'string' ? [explicitSubteam(value)] : []).find(Boolean);
    if (subteam) groups.set(normalizeReportRequestId(incident.requestId), subteam);
  }
  return groups;
}

function equitableBankRequests(incidents: Incident[]) {
  const labelMatches = (value: unknown) => typeof value === 'string' && EQUITABLE_BANK_LABEL.test(value.replace(/_/g, ' '));
  return new Set(incidents.filter((incident) => {
    if (typeof incident?.requestId !== 'string' || incident.reportTechnician) return false;
    if ([incident.department, incident.subCategory, incident.category, incident.item, incident.assignedTeam, incident.sourceTeam].some(labelMatches)) return true;
    return Object.entries(incident.rawData ?? {}).some(([key, value]) => {
      const field = key.replace(/[:_\s/-]+/g, ' ').trim();
      return EQUITABLE_BANK_FIELDS.test(field) && labelMatches(value);
    });
  }).map(({ requestId }) => normalizeReportRequestId(requestId)));
}

function healthTechRequests(incidents: Incident[]) {
  const matchesProduct = (value: unknown) => typeof value === 'string' && HEALTH_TECH_PRODUCT.test(value.replace(/_/g, ' '));
  return new Set(incidents.filter((incident) => {
    if (typeof incident?.requestId !== 'string' || incident.reportTechnician) return false;
    if ([incident.department, incident.category, incident.subCategory, incident.item, incident.description].some(matchesProduct)) return true;
    return Object.entries(incident.rawData ?? {}).some(([key, value]) =>
      HEALTH_TECH_FIELDS.test(key.replace(/[:_\s/-]+/g, ' ').trim()) && matchesProduct(value));
  }).map(({ requestId }) => normalizeReportRequestId(requestId)));
}

function reportTeamRequests(incidents: Incident[]) {
  const healthTechIds = healthTechRequests(incidents);
  const fintechIds = equitableBankRequests(incidents);
  healthTechIds.forEach((id) => fintechIds.delete(id));
  return { healthTechIds, fintechIds };
}

export function groupedReportOrder<T extends { teamName: string }>(rows: T[], summaries: Partial<Record<ReportTeamParent, T>>): T[] {
  const belongsTo = (name: string) => isSdsReportTeam(name) ? ECS_SDS : isIssReportTeam(name) ? ECS_ISS : isHradReportTeam(name) ? ECS_HRAD : undefined;
  const anchor = (parent: ReportTeamParent) => rows.find((row) => row.teamName.trim().toLowerCase() === parent.toLowerCase())
    ?? rows.find((row) => belongsTo(row.teamName) === parent);
  const sds = anchor(ECS_SDS);
  const iss = anchor(ECS_ISS);
  const hrad = anchor(ECS_HRAD);
  return rows.flatMap((row) => {
    if (row === sds) return summaries[ECS_SDS] ? [summaries[ECS_SDS]!] : [];
    if (row === iss) return summaries[ECS_ISS] ? [summaries[ECS_ISS]!] : [];
    if (row === hrad) return summaries[ECS_HRAD] ? [summaries[ECS_HRAD]!] : [];
    return belongsTo(row.teamName) ? [] : [row];
  });
}

function percentage(passed: number, total: number) {
  return total > 0 ? passed / total * 100 : null;
}

export function summarizeTeamMetric(teamName: string, rows: TeamSLAResult[]): TeamSLAResult {
  const total = rows.reduce((sum, row) => sum + row.total, 0);
  const passed = rows.reduce((sum, row) => sum + row.passed, 0);
  return {
    teamName, total, passed, failed: rows.reduce((sum, row) => sum + row.failed, 0), slaPassRate: percentage(passed, total),
    incidentIds: rows.flatMap((row) => row.incidentIds ?? []), passedIncidentIds: rows.flatMap((row) => row.passedIncidentIds ?? []),
    failedIncidentIds: rows.flatMap((row) => row.failedIncidentIds ?? []),
  };
}

function splitTeamMetric(rows: TeamSLAResult[], byRequest: ReadonlyMap<string, string>, parent: ReportTeamParent): TeamSLAResult[] {
  const { subgroup, subteams, unclassified } = REPORT_TEAMS[parent];
  const parts: TeamSLAResult[] = [];
  for (const row of rows) {
    const subteam = subgroup(row.teamName);
    if (!subteam) continue;
    const whole = { ...row, teamName: subteam };
    if (subteam !== unclassified || !byRequest.size || row.incidentIds?.length !== row.total ||
      row.passedIncidentIds?.length !== row.passed || row.failedIncidentIds?.length !== row.failed) {
      parts.push(whole);
      continue;
    }
    const belongsTo = (name: string) => (id: string) => (byRequest.get(normalizeReportRequestId(id)) ?? subteam) === name;
    const split = subteams.map((teamName) => {
      const match = belongsTo(teamName);
      const incidentIds = row.incidentIds.filter(match);
      const passedIncidentIds = row.passedIncidentIds.filter(match);
      const failedIncidentIds = row.failedIncidentIds.filter(match);
      return {
        teamName, incidentIds, passedIncidentIds, failedIncidentIds, total: incidentIds.length,
        passed: passedIncidentIds.length, failed: failedIncidentIds.length, slaPassRate: percentage(passedIncidentIds.length, incidentIds.length),
      };
    });
    parts.push(...(split.every((part) => part.total === part.passed + part.failed) ? split : [whole]));
  }
  return subteams.map((name) => summarizeTeamMetric(name, parts.filter((row) => row.teamName === name)));
}

function moveSlaRows(rows: TeamSLAResult[], matches: (id: string) => boolean, targetTeam: string) {
  const targetSubteam = teamSubgroup(targetTeam);
  const transferred: TeamSLAResult[] = [];
  const remaining = rows.map((row) => {
    if (teamSubgroup(row.teamName) === targetSubteam) return row;
    const incidentIds = (row.incidentIds ?? []).filter(matches);
    if (!incidentIds.length) return row;
    const failedIncidentIds = (row.failedIncidentIds ?? []).filter(matches);
    const passedIncidentIds = (row.passedIncidentIds ?? []).filter(matches);
    const total = incidentIds.length;
    const failed = failedIncidentIds.length;
    const passed = passedIncidentIds.length;
    const recordedIds = new Set(incidentIds);
    if (total !== passed + failed || recordedIds.size !== total ||
      new Set([...passedIncidentIds, ...failedIncidentIds]).size !== total ||
      [...passedIncidentIds, ...failedIncidentIds].some((id) => !recordedIds.has(id)) ||
      total > row.total || passed > row.passed || failed > row.failed) return row;
    transferred.push({ teamName: targetTeam, incidentIds, failedIncidentIds, passedIncidentIds, total, passed, failed, slaPassRate: percentage(passed, total) });
    const keep = (id: string) => !matches(id);
    return {
      ...row, incidentIds: (row.incidentIds ?? []).filter(keep),
      failedIncidentIds: (row.failedIncidentIds ?? []).filter(keep), passedIncidentIds: (row.passedIncidentIds ?? []).filter(keep),
      total: row.total - total, failed: row.failed - failed, passed: row.passed - passed,
      slaPassRate: percentage(row.passed - passed, row.total - total),
    };
  });
  if (!transferred.length) return rows;
  const targetIndex = remaining.findIndex((row) => row.teamName === targetTeam);
  if (targetIndex < 0) return [...remaining, summarizeTeamMetric(targetTeam, transferred)];
  remaining[targetIndex] = summarizeTeamMetric(targetTeam, [remaining[targetIndex], ...transferred]);
  return remaining;
}

type SlaTeamRows = Pick<SLAReport, 'firstResponse' | 'resolutionTime'>;

function moveSlaRequests<T extends SlaTeamRows>(report: T, requestIds: ReadonlySet<string>, targetTeam: string): T {
  if (!requestIds.size) return report;
  const matches = (id: string) => requestIds.has(normalizeReportRequestId(id));
  const firstResponse = moveSlaRows(report.firstResponse ?? [], matches, targetTeam);
  const resolutionTime = moveSlaRows(report.resolutionTime ?? [], matches, targetTeam);
  return firstResponse === report.firstResponse && resolutionTime === report.resolutionTime
    ? report : { ...report, firstResponse, resolutionTime };
}

export function classifySlaReport<T extends SlaTeamRows>(report: T, incidents: Incident[] = []): T {
  const { healthTechIds, fintechIds } = reportTeamRequests(incidents);
  const withFintech = moveSlaRequests(report, fintechIds, ECS_SDS_FINTECH);
  return moveSlaRequests(withFintech, healthTechIds, ECS_SDS_HEALTH_TECH);
}

export function splitTeamSlaReport(classified: SlaTeamRows, incidents: Incident[], parent: ReportTeamParent = ECS_SDS) {
  const byRequest = subteamsByRequest(incidents, parent);
  return {
    firstResponse: splitTeamMetric(classified.firstResponse ?? [], byRequest, parent),
    resolutionTime: splitTeamMetric(classified.resolutionTime ?? [], byRequest, parent),
  };
}

export function weeklyTeamBreakdown(data: WeeklyReportData, incidents: Incident[] = [], parent: ReportTeamParent = ECS_SDS) {
  const stored = parent === ECS_ISS ? data.ecsIss : parent === ECS_HRAD ? (data as any).ecsHrad : data.ecsSds;
  return !incidents.length && stored ? stored : splitTeamSlaReport(classifySlaReport(data.currentWeek, incidents), incidents, parent);
}

export function agingTeamSlaRows(rows: AgingSLARow[], incidents: Incident[] = [], parent: ReportTeamParent = ECS_SDS) {
  const byRequest = subteamsByRequest(incidents, parent);
  const forMetric = (metric: Metric) => rows.map((row) => ({
    teamName: row.teamName, total: row.totalIRs, incidentIds: row.incidentIds,
    passed: row[metric].passed, failed: row[metric].failed, slaPassRate: row[metric].slaPassRate,
    passedIncidentIds: row[metric].passedIds, failedIncidentIds: row[metric].failedIds,
  }));
  const source = { firstResponse: forMetric('firstResponse'), resolutionTime: forMetric('resolutionTime') };
  const moved = classifySlaReport(source, incidents);
  const resolutionByTeam = new Map(moved.resolutionTime.map((row) => [row.teamName, row]));
  // Aging uses the same incident population for both metrics.
  const aligned = moved.firstResponse.length === moved.resolutionTime.length &&
    moved.firstResponse.every((row) => row.total === resolutionByTeam.get(row.teamName)?.total);
  const classified = aligned ? moved : source;
  let firstResponse = splitTeamMetric(classified.firstResponse, byRequest, parent);
  let resolutionTime = splitTeamMetric(classified.resolutionTime, byRequest, parent);
  if (firstResponse.some((row, index) => row.total !== resolutionTime[index].total)) {
    // Both metrics share the same incident population in Aging.
    firstResponse = splitTeamMetric(classified.firstResponse, new Map(), parent);
    resolutionTime = splitTeamMetric(classified.resolutionTime, new Map(), parent);
  }
  const toAging = (fr: TeamSLAResult, rt: TeamSLAResult): AgingSLARow => ({
    teamName: fr.teamName, totalIRs: fr.total, incidentIds: fr.incidentIds,
    firstResponse: { failed: fr.failed, passed: fr.passed, slaPassRate: fr.slaPassRate, failedIds: fr.failedIncidentIds, passedIds: fr.passedIncidentIds },
    resolutionTime: { failed: rt.failed, passed: rt.passed, slaPassRate: rt.slaPassRate, failedIds: rt.failedIncidentIds, passedIds: rt.passedIncidentIds },
  });
  return {
    rows: classified.firstResponse.map((row, index) => toAging(row, classified.resolutionTime[index])),
    summary: toAging(summarizeTeamMetric(parent, firstResponse), summarizeTeamMetric(parent, resolutionTime)),
    children: firstResponse.map((row, index) => toAging(row, resolutionTime[index])),
  };
}

function summarizeAging(teamName: string, rows: TeamAgingResult[]): TeamAgingResult {
  const buckets = {} as TeamAgingResult['buckets'];
  const bucketIncidentIds = {} as TeamAgingResult['bucketIncidentIds'];
  for (const bucket of AGING_BUCKET_ORDER) {
    buckets[bucket] = rows.reduce((sum, row) => sum + (row.buckets[bucket] ?? 0), 0);
    bucketIncidentIds[bucket] = rows.flatMap((row) => row.bucketIncidentIds?.[bucket] ?? []);
  }
  return {
    teamName, buckets, bucketIncidentIds, incidentIds: rows.flatMap((row) => row.incidentIds ?? []),
    totalAging: rows.reduce((sum, row) => sum + row.totalAging, 0),
  };
}

function moveAgingRequests(rows: TeamAgingResult[], requestIds: ReadonlySet<string>, targetTeam: string) {
  if (!requestIds.size) return rows;
  const matches = (id: string) => requestIds.has(normalizeReportRequestId(id));
  const targetSubteam = teamSubgroup(targetTeam);
  const transferred: TeamAgingResult[] = [];
  const classified = rows.map((row) => {
    if (teamSubgroup(row.teamName) === targetSubteam) return row;
    const incidentIds = (row.incidentIds ?? []).filter(matches);
    if (!incidentIds.length || incidentIds.length > row.totalAging) return row;
    const selectedRow = { ...summarizeAging(targetTeam, []), incidentIds, totalAging: incidentIds.length };
    const remaining = { ...row, incidentIds: row.incidentIds.filter((id) => !matches(id)), totalAging: row.totalAging - incidentIds.length,
      buckets: { ...row.buckets }, bucketIncidentIds: { ...row.bucketIncidentIds } };
    for (const bucket of AGING_BUCKET_ORDER) {
      const ids = row.bucketIncidentIds?.[bucket] ?? [];
      const selected = ids.filter(matches);
      if (selected.length > row.buckets[bucket]) return row;
      selectedRow.bucketIncidentIds[bucket] = selected;
      selectedRow.buckets[bucket] = selected.length;
      remaining.buckets[bucket] -= selected.length;
      remaining.bucketIncidentIds[bucket] = ids.filter((id) => !matches(id));
    }
    const bucketIds = Object.values(selectedRow.bucketIncidentIds).flat();
    if (bucketIds.length !== incidentIds.length || new Set(bucketIds).size !== incidentIds.length ||
      bucketIds.some((id) => !incidentIds.includes(id))) return row;
    transferred.push(selectedRow);
    return remaining;
  });
  if (transferred.length) {
    const targetIndex = classified.findIndex((row) => row.teamName === targetTeam);
    if (targetIndex < 0) classified.push(summarizeAging(targetTeam, transferred));
    else classified[targetIndex] = summarizeAging(targetTeam, [classified[targetIndex], ...transferred]);
  }
  return classified;
}

export function agingTeamDistribution(rows: TeamAgingResult[], incidents: Incident[] = [], parent: ReportTeamParent = ECS_SDS) {
  const byRequest = subteamsByRequest(incidents, parent);
  const { subgroup, subteams, unclassified } = REPORT_TEAMS[parent];
  const { healthTechIds, fintechIds } = reportTeamRequests(incidents);
  const withFintech = moveAgingRequests(rows, fintechIds, ECS_SDS_FINTECH);
  const classified = moveAgingRequests(withFintech, healthTechIds, ECS_SDS_HEALTH_TECH);
  const parts: TeamAgingResult[] = [];
  for (const row of classified) {
    const subteam = subgroup(row.teamName);
    if (!subteam) continue;
    if (subteam !== unclassified || !byRequest.size || row.incidentIds?.length !== row.totalAging ||
      AGING_BUCKET_ORDER.some((bucket) => (row.bucketIncidentIds?.[bucket]?.length ?? 0) !== row.buckets[bucket])) {
      parts.push({ ...row, teamName: subteam });
      continue;
    }
    for (const teamName of subteams) {
      const match = (id: string) => (byRequest.get(normalizeReportRequestId(id)) ?? subteam) === teamName;
      const part = summarizeAging(teamName, []);
      part.incidentIds = row.incidentIds.filter(match);
      part.totalAging = part.incidentIds.length;
      for (const bucket of AGING_BUCKET_ORDER) {
        part.bucketIncidentIds[bucket] = (row.bucketIncidentIds?.[bucket] ?? []).filter(match);
        part.buckets[bucket] = part.bucketIncidentIds[bucket].length;
      }
      parts.push(part);
    }
  }
  return {
    rows: classified,
    summary: summarizeAging(parent, parts),
    children: subteams.map((name) => summarizeAging(name, parts.filter((row) => row.teamName === name))),
  };
}

export function previousTeamRate(previous: PreviousWeekSLA | undefined, metric: Metric, name: string, child = false, parent: ReportTeamParent = ECS_SDS) {
  if (!previous) return null;
  const grouped = (parent === ECS_ISS ? previous.ecsIss : parent === ECS_HRAD ? (previous as any).ecsHrad : previous.ecsSds)?.[metric];
  if (grouped && name in grouped) return grouped[name];
  const { subgroup } = REPORT_TEAMS[parent];
  const rates = Object.entries(previous[metric]).filter(([team, value]) =>
    value != null && (child ? subgroup(team) === name : subgroup(team) !== undefined));
  // A legacy comparison can contain percentages without denominators.
  return rates.length === 1 ? rates[0][1] : null;
}

export function previousTeamAgingCount(counts: Record<string, number | null>, grouped: Record<string, number | null> | undefined, name: string, child = false, parent: ReportTeamParent = ECS_SDS) {
  if (grouped && name in grouped) return grouped[name];
  const { subgroup } = REPORT_TEAMS[parent];
  const values = Object.entries(counts).flatMap(([team, value]) =>
    value != null && (child ? subgroup(team) === name : subgroup(team) !== undefined) ? [value] : []);
  return values.length ? values.reduce((sum, value) => sum + value, 0) : null;
}
