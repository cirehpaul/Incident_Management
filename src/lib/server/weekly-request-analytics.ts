import { getRequestKind } from '@/lib/report/request-kind';
import { hasCompleteWeeklyRequestRows, isWeeklyReportData, toPublicWeeklyReport } from '@/lib/report/weekly-publication';
import { incidentToServiceRequest } from '@/lib/sr-analytics/incident-transfer';
import type { ServiceRequest } from '@/lib/sr-analytics/records';
import type { StoredReport } from '@/lib/storage/report-storage';
import type { Incident } from '@/types/incident';
import type { WeeklyReportData } from '@/types/sla';
import { readArchive } from './archive';

export interface PublishedRequestRow {
  requestId: string;
  serviceRequest?: ServiceRequest;
}

export function toRequestAnalyticsRows(incidents: Incident[]): PublishedRequestRow[] {
  return incidents.flatMap(ticket => typeof ticket?.requestId === 'string' ? [{
    requestId: ticket.requestId,
    serviceRequest: getRequestKind(ticket) === 'sr' ? incidentToServiceRequest(ticket) : undefined,
  }] : []);
}

export function toWeeklyRequestAnalytics(data: WeeklyReportData, incidents?: Incident[]): PublishedRequestRow[] | undefined {
  return hasCompleteWeeklyRequestRows(data, incidents) ? toRequestAnalyticsRows(incidents) : undefined;
}

interface WeeklyPublication {
  period?: string;
  savedAt?: string;
  reportData?: unknown;
  requestAnalytics?: PublishedRequestRow[];
}

function publishedWeeklyVersion(report: WeeklyPublication): string | undefined {
  if (!report.savedAt || !report.period || !isWeeklyReportData(report.reportData)) return undefined;
  return JSON.stringify([report.period, report.savedAt, String(report.reportData.generatedAt)]);
}

export async function indexPublishedWeeklyArchives(published: WeeklyPublication[]): Promise<Map<string, StoredReport[]>> {
  const versions = new Set(published.filter(report => !Array.isArray(report.requestAnalytics)).map(publishedWeeklyVersion));
  versions.delete(undefined);
  const matches = new Map<string, StoredReport[]>();
  if (!versions.size) return matches;
  const archive = await readArchive('weekly').catch(error => {
    console.warn('Weekly archive is unavailable for Service Request analytics.', error);
    return [];
  });
  for (const report of archive) {
    const version = report.privateOnly ? undefined : publishedWeeklyVersion(report);
    if (version && versions.has(version)) matches.set(version, [...(matches.get(version) ?? []), report]);
  }
  return matches;
}

export function weeklyRequestAnalytics(report: WeeklyPublication, archives: Map<string, StoredReport[]>): PublishedRequestRow[] {
  if (Array.isArray(report.requestAnalytics)) return report.requestAnalytics;

  const version = publishedWeeklyVersion(report);
  const matching = version ? archives.get(version) : undefined;
  if (matching?.length !== 1 || !isWeeklyReportData(report.reportData)) return [];
  const archived = matching[0];
  if (!isWeeklyReportData(archived.reportData)) return [];

  const { incidentIds, total } = report.reportData.currentWeek.firstResponseTotal;
  if (incidentIds.length !== total) return [];
  const publishedIds = [...incidentIds].sort();
  const archivedIds = toPublicWeeklyReport(archived.reportData).currentWeek.firstResponseTotal.incidentIds.sort();
  if (publishedIds.length !== archivedIds.length || publishedIds.some((id, index) => id !== archivedIds[index])) return [];
  return toWeeklyRequestAnalytics(archived.reportData, archived.routedIncidents) ?? [];
}
