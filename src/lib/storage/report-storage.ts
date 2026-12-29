import { appPath } from '@/lib/app-path';
import type { Incident } from '@/types/incident';
import type { WeeklyReportData } from '@/types/sla';
import type { AgingReportData } from '@/types/aging';
import type { MonthlyReportData } from '@/types/monthly';

const STORAGE_KEY = 'smac_incident_stored_reports';

export interface StoredReport {
  id: string;
  type: 'weekly' | 'aging' | 'monthly';
  title: string;
  period: string;
  savedAt: string;
  savedAtFormatted: string;
  author?: string;
  privateOnly?: boolean;
  reportData: WeeklyReportData | AgingReportData | MonthlyReportData;
  routedIncidents?: Incident[];
}

export function getLegacyStoredReports(): StoredReport[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed;
    }
    return [];
  } catch (err) {
    console.error('Failed to load stored reports:', err);
    return [];
  }
}

async function archiveRequest(method: string, body?: unknown) {
  const response = await fetch(appPath('/api/reports/archive'), {
    method,
    cache: 'no-store',
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) {
    const result = await response.json().catch(() => null);
    throw new Error(result?.error || 'The report archive is unavailable.');
  }
  return response;
}

let migration: Promise<void> | undefined;

export function migrateLegacyReports() {
  migration ??= (async () => {
    const legacy = getLegacyStoredReports();
    for (let index = 0; index < legacy.length; index += 10) {
      const reports = legacy.slice(index, index + 10).map((report) => ({
        ...report,
        type: report.type || ('currentWeek' in report.reportData ? 'weekly' :
          'agingRows' in report.reportData ? 'aging' : 'monthly'),
      }));
      await archiveRequest('POST', { reports, importLegacy: true });
    }
    if (legacy.length) localStorage.removeItem(STORAGE_KEY);
  })().finally(() => { migration = undefined; });
  return migration;
}

export async function getStoredReports(): Promise<StoredReport[]> {
  await migrateLegacyReports();
  const response = await archiveRequest('GET');
  const { reports } = await response.json() as { reports: StoredReport[] };
  return reports.map((report) => ({
    ...report,
    ...(report.type === 'aging' ? { reportData: { ...report.reportData, reportId: report.id } } : {}),
    routedIncidents: report.routedIncidents?.map((incident) => ({
      ...incident,
      createdTime: incident.createdTime ? new Date(incident.createdTime) : undefined,
      respondedDate: incident.respondedDate ? new Date(incident.respondedDate) : undefined,
      completedTime: incident.completedTime ? new Date(incident.completedTime) : undefined,
    })),
  }));
}

export async function saveReport(params: {
  id?: string;
  type: 'weekly' | 'aging' | 'monthly';
  title: string;
  period: string;
  author?: string;
  privateOnly?: boolean;
  reportData: WeeklyReportData | AgingReportData | MonthlyReportData;
  routedIncidents?: Incident[];
  expectedSavedAt?: string;
  weeklyPublication?: true;
  monthlyPublication?: 'publish' | 'update';
}): Promise<StoredReport & { publication?: 'updated' | 'unchanged' | 'failed' }> {
  const previousSave = params.expectedSavedAt ? Date.parse(params.expectedSavedAt) : 0;
  const now = new Date(Math.max(Date.now(), previousSave + 1));
  const formattedDate = now.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const reportId = params.id || `report-${params.type}-${now.getTime()}-${Math.random().toString(36).slice(2)}`;

  const record: StoredReport = {
    id: reportId,
    type: params.type,
    title: params.title,
    period: params.period,
    savedAt: now.toISOString(),
    savedAtFormatted: formattedDate,
    author: params.author,
    privateOnly: params.privateOnly,
    reportData: params.reportData,
    routedIncidents: params.routedIncidents || [],
  };

  const response = await archiveRequest('POST', {
    reports: [record],
    expectedSavedAt: params.expectedSavedAt,
    weeklyPublication: params.weeklyPublication,
    monthlyPublication: params.monthlyPublication,
  });
  if (params.weeklyPublication || params.monthlyPublication) {
    const { publication } = await response.json() as { publication: 'updated' | 'unchanged' | 'failed' };
    return { ...record, publication };
  }
  return record;
}

export async function deleteStoredReport(report: StoredReport): Promise<void> {
  await archiveRequest('DELETE', { id: report.id, type: report.type });
}

import { REPORT_TEAMS } from '@/lib/routing/routing-engine';
import type { PreviousWeekSLA } from '@/types/sla';
import type { PreviousWeekAging } from '@/types/aging';
import { ECS_SDS, ECS_ISS, agingTeamDistribution, agingTeamSlaRows, classifySlaReport, summarizeTeamMetric, weeklyTeamBreakdown, type ReportTeamParent } from '@/lib/report/team-groups';
import { splitRequests } from '@/lib/report/request-kind';
import { agingRequestView, weeklyRequestView } from '@/lib/report/request-view';

export function extractWeeklySLAFromStored(report: StoredReport): PreviousWeekSLA {
  const data = report.reportData as WeeklyReportData;
  const incidents = report.routedIncidents ?? [];
  const { ir, sr } = splitRequests(incidents);
  if (!sr.length) return weeklyComparison(data, incidents);
  return {
    ...weeklyComparison(weeklyRequestView(data, 'ir', ir, incidents), ir),
    serviceRequests: weeklyComparison(weeklyRequestView(data, 'sr', sr, incidents), sr),
  };
}

function weeklyComparison(data: WeeklyReportData, incidents: Incident[]): PreviousWeekSLA {
  const firstResponse: Record<string, number | null> = {};
  const resolutionTime: Record<string, number | null> = {};

  const currentWeek = data.currentWeek && classifySlaReport(data.currentWeek, incidents);
  const teams = new Set([...REPORT_TEAMS, ...(data.teamOrder ?? []), ...(currentWeek?.firstResponse ?? []).map((row) => row.teamName),
    ...(currentWeek?.resolutionTime ?? []).map((row) => row.teamName)]);
  for (const team of Array.from(teams)) {
    const frItem = currentWeek?.firstResponse?.find((t) => t.teamName === team);
    const rtItem = currentWeek?.resolutionTime?.find((t) => t.teamName === team);
    firstResponse[team] = frItem?.slaPassRate !== undefined ? frItem.slaPassRate : null;
    resolutionTime[team] = rtItem?.slaPassRate !== undefined ? rtItem.slaPassRate : null;
  }

  function compareGroup(parent: ReportTeamParent) {
    if (!currentWeek) return undefined;
    const group = weeklyTeamBreakdown({ ...data, currentWeek }, incidents, parent);
    return Object.fromEntries((['firstResponse', 'resolutionTime'] as const).map((metric) => [metric,
      Object.fromEntries([summarizeTeamMetric(parent, group[metric]), ...group[metric]].map((row) => [row.teamName, row.slaPassRate]))]));
  }
  return {
    firstResponse,
    resolutionTime,
    firstResponseTotal: data.currentWeek?.firstResponseTotal?.slaPassRate ?? null,
    resolutionTimeTotal: data.currentWeek?.resolutionTimeTotal?.slaPassRate ?? null,
    ecsSds: compareGroup(ECS_SDS),
    ecsIss: compareGroup(ECS_ISS),
  };
}

export function getPriorAgingReports(reports: StoredReport[], beforeGeneratedAt?: Date | string): StoredReport[] {
  const cutoff = beforeGeneratedAt ? new Date(beforeGeneratedAt).getTime() : Infinity;
  const extractedAt = (report: StoredReport) => new Date(report.reportData.generatedAt || report.savedAt).getTime();
  return reports.filter((report) => report.type === 'aging' && extractedAt(report) < cutoff)
    .sort((a, b) => extractedAt(b) - extractedAt(a) || Date.parse(b.savedAt) - Date.parse(a.savedAt));
}

export function extractAgingFromStored(report: StoredReport): PreviousWeekAging {
  const data = report.reportData as AgingReportData;
  const incidents = report.routedIncidents ?? [];
  const { ir, sr } = splitRequests(incidents);
  if (!sr.length) return agingComparison(report, data, incidents);
  return {
    ...agingComparison(report, agingRequestView(data, 'ir', ir, incidents), ir),
    serviceRequests: agingComparison(report, agingRequestView(data, 'sr', sr, incidents), sr),
  };
}

function agingComparison(report: StoredReport, data: AgingReportData, incidents: Incident[]): PreviousWeekAging {
  const teamTotals: Record<string, number | null> = {};
  const firstResponse: Record<string, number | null> = {};
  const resolutionTime: Record<string, number | null> = {};

  const aging = agingTeamDistribution(data.agingRows ?? [], incidents);
  const sla = agingTeamSlaRows(data.slaRows ?? [], incidents);
  const issAging = agingTeamDistribution(data.agingRows ?? [], incidents, ECS_ISS);
  const issSla = agingTeamSlaRows(data.slaRows ?? [], incidents, ECS_ISS);
  const teams = new Set([...REPORT_TEAMS, ...(data.teamOrder || []), ...sla.rows.map((row) => row.teamName), ...aging.rows.map((row) => row.teamName)]);
  for (const team of Array.from(teams)) {
    const row = aging.rows.find((r) => r.teamName === team);
    teamTotals[team] = row !== undefined ? row.totalAging : null;
    const slaRow = sla.rows.find((r) => r.teamName === team);
    firstResponse[team] = slaRow?.firstResponse.slaPassRate ?? null;
    resolutionTime[team] = slaRow?.resolutionTime.slaPassRate ?? null;
  }

  const slaGroups = [sla.summary, ...sla.children];
  const issSlaGroups = [issSla.summary, ...issSla.children];
  return {
    teamTotals,
    grandTotal: data.agingGrandTotal ?? null,
    sourcePeriod: report.period || data.reportPeriod,
    sourceReportId: report.id,
    ecsSdsTeamTotals: Object.fromEntries([aging.summary, ...aging.children].map((row) => [row.teamName, row.totalAging])),
    ecsIssTeamTotals: Object.fromEntries([issAging.summary, ...issAging.children].map((row) => [row.teamName, row.totalAging])),
    sla: {
      firstResponse,
      resolutionTime,
      firstResponseTotal: data.slaTotals?.firstResponse.slaPassRate ?? null,
      resolutionTimeTotal: data.slaTotals?.resolutionTime.slaPassRate ?? null,
      ecsSds: {
        firstResponse: Object.fromEntries(slaGroups.map((row) => [row.teamName, row.firstResponse.slaPassRate])),
        resolutionTime: Object.fromEntries(slaGroups.map((row) => [row.teamName, row.resolutionTime.slaPassRate])),
      },
      ecsIss: {
        firstResponse: Object.fromEntries(issSlaGroups.map((row) => [row.teamName, row.firstResponse.slaPassRate])),
        resolutionTime: Object.fromEntries(issSlaGroups.map((row) => [row.teamName, row.resolutionTime.slaPassRate])),
      },
    },
  };
}
