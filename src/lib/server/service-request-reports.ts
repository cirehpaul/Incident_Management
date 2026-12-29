import { createHash } from 'node:crypto';
import { sqlUtcDate } from '../../../database/connection.cjs';
import { toValidDate } from '@/lib/aging/calculator';
import { monthlyRequestRows, type MonthlyRequestSnapshot } from '@/lib/monthly/request-view';
import { normalizeReportRequestId } from '@/lib/report/ticket-edits';
import { sdpDisplayId } from '@/lib/sdp/request-id';
import { getServerStoredAgingReports, getServerStoredMonthlyReports, getServerStoredWeeklyReports } from './storage';
import { indexPublishedWeeklyArchives, toRequestAnalyticsRows, weeklyRequestAnalytics, type PublishedRequestRow } from './weekly-request-analytics';
import { getDatabase } from './database';
import { dataFile, readJson, writeJson } from './data-files';
import { uniqueServiceRequests, type ServiceRequest, type ServiceRequestDataset, type ServiceRequestReport } from '@/lib/sr-analytics/records';

interface StoredServiceRequestReport extends ServiceRequestReport {
  records: ServiceRequest[];
}

interface ReportRow {
  report_id: string;
  title: string;
  imported_at: string;
  published_at: string | null;
  record_count: number;
}

const reportFile = dataFile('analytics', 'sr-reports.json');
const summaryColumns = 'report_id, title, imported_at, published_at, record_count';
const reportOrder = ' ORDER BY imported_at DESC, report_id DESC';
const fileReports = () => readJson<StoredServiceRequestReport[]>(reportFile, []);
const dateFromSql = (value: string) => new Date(value.replace(' ', 'T') + 'Z').toISOString();

function rowSummary(row: ReportRow): ServiceRequestReport {
  return {
    id: row.report_id, title: row.title, importedAt: dateFromSql(row.imported_at),
    publishedAt: row.published_at ? dateFromSql(row.published_at) : null, count: row.record_count,
  };
}

function reportSummary({ id, title, importedAt, publishedAt, count }: StoredServiceRequestReport): ServiceRequestReport {
  return { id, title, importedAt, publishedAt, count };
}

export async function listServiceRequestReports(): Promise<ServiceRequestReport[]> {
  const db = getDatabase();
  if (!db) return fileReports().map(reportSummary);
  const rows = await db.execute<ReportRow[]>(`SELECT ${summaryColumns} FROM sr_reports${reportOrder}`);
  return rows.map(rowSummary);
}

export async function listLegacyPublishedServiceRequests(): Promise<ServiceRequest[]> {
  const db = getDatabase();
  if (!db) return fileReports().filter(report => report.publishedAt).flatMap(report => report.records);
  try {
    const rows = await db.execute<{ payload: string }[]>(`SELECT payload FROM sr_reports WHERE published_at IS NOT NULL${reportOrder}`);
    return rows.flatMap(row => JSON.parse(row.payload) as ServiceRequest[]);
  } catch (error) {
    if ((error as { code?: string }).code === 'ER_NO_SUCH_TABLE') return [];
    throw error;
  }
}

export async function listPublishedServiceRequests(): Promise<ServiceRequest[]> {
  const [monthly, aging, weekly, legacy] = await Promise.all([
    getServerStoredMonthlyReports(), getServerStoredAgingReports(), getServerStoredWeeklyReports(), listLegacyPublishedServiceRequests(),
  ]);
  type Source = MonthlyRequestSnapshot & { privateOnly?: boolean; period?: string; requestAnalytics?: PublishedRequestRow[] };
  const weeklySources = (weekly as Source[]).filter(report => !report.privateOnly);
  const weeklyArchives = await indexPublishedWeeklyArchives(weeklySources);
  const sources = [
    ...([...monthly, ...aging] as Source[]).filter(report => !report.privateOnly)
      .map(report => ({ report, rows: () => toRequestAnalyticsRows(monthlyRequestRows(report.reportData, report.routedIncidents)) })),
    ...weeklySources.map(report => ({ report, rows: () => weeklyRequestAnalytics(report, weeklyArchives) })),
  ];
  const time = (report: Source) =>
    (toValidDate(report.serverSavedAt) ?? toValidDate(report.savedAt) ?? toValidDate(report.reportData?.generatedAt))?.getTime() ?? 0;
  const savedTime = (report: Source) => toValidDate(report.savedAt)?.getTime() ?? 0;
  const requestKey = (id: string) => sdpDisplayId(id) ?? normalizeReportRequestId(id);
  const latest = new Map<string, ServiceRequest | undefined>();
  for (const source of sources.sort((a, b) => time(b.report) - time(a.report) || savedTime(b.report) - savedTime(a.report))) {
    for (const row of source.rows()) {
      const id = requestKey(row.requestId);
      if (!id) continue;
      if (!latest.has(id)) {
        latest.set(id, row.serviceRequest);
      } else {
        const current = latest.get(id);
        if (current && !current.template && row.serviceRequest?.template) {
          latest.set(id, { ...current, template: row.serviceRequest.template });
        }
      }
    }
  }
  const records = Array.from(latest.values()).filter((record): record is ServiceRequest => !!record);
  return uniqueServiceRequests([...records, ...legacy.filter(record => !record.requestId || !latest.get(requestKey(record.requestId)))]);
}

export async function readPublishedServiceRequests(): Promise<ServiceRequestDataset> {
  const records = await listPublishedServiceRequests();
  return { revision: createHash('sha256').update(JSON.stringify(records)).digest('hex'), records };
}

export async function saveTransferredServiceRequest(title: string, request: ServiceRequest & { requestId: string }): Promise<ServiceRequestReport> {
  const records = [request];
  const json = JSON.stringify(records);
  const id = createHash('sha256').update('ir-transfer\0').update(request.requestId.trim().toLowerCase()).digest('hex');
  const importedAt = new Date().toISOString();
  const db = getDatabase();
  if (db) {
    await db.execute(`INSERT INTO sr_reports (report_id, title, imported_at, record_count, payload)
      VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE report_id = VALUES(report_id)`, [id, title, sqlUtcDate(importedAt), records.length, json]);
    const [row] = await db.execute<ReportRow[]>(`SELECT ${summaryColumns} FROM sr_reports WHERE report_id = ?`, [id]);
    return rowSummary(row);
  }
  const reports = fileReports();
  const previous = reports.find(report => report.id === id);
  if (previous) return reportSummary(previous);
  const report = { id, title, importedAt, publishedAt: null, count: records.length, records };
  writeJson(reportFile, [report, ...reports]);
  return reportSummary(report);
}

export async function publishServiceRequestReport(id: string): Promise<{ report: ServiceRequestReport; published: boolean } | null> {
  const publishedAt = new Date().toISOString();
  const db = getDatabase();
  if (db) {
    const { affectedRows } = await db.execute<{ affectedRows: number }>(
      'UPDATE sr_reports SET published_at = ? WHERE report_id = ? AND published_at IS NULL', [sqlUtcDate(publishedAt), id]);
    const [row] = await db.execute<ReportRow[]>(`SELECT ${summaryColumns} FROM sr_reports WHERE report_id = ?`, [id]);
    return row ? { report: rowSummary(row), published: affectedRows === 1 } : null;
  }
  const reports = fileReports();
  const report = reports.find(item => item.id === id);
  if (!report) return null;
  if (report.publishedAt) return { report: reportSummary(report), published: false };
  report.publishedAt = publishedAt;
  writeJson(reportFile, reports);
  return { report: reportSummary(report), published: true };
}
