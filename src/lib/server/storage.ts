import { dataFile, readCategory, writeJson } from './data-files';
import { sqlUtcDate } from '../../../database/connection.cjs';
import { getDatabase, lockCollection, transaction, type Database } from './database';
import { readReportRows, saveReportRows } from './report-rows';
import { formatWeeklyReportRange } from '@/lib/report/weekly-period';
import type { StoredReport } from '@/lib/storage/report-storage';
import { type DepartmentMappingConfig, DEFAULT_DEPARTMENT_MAPPINGS } from '@/lib/departments/mappings';

export type { DepartmentMappingConfig };
export { DEFAULT_DEPARTMENT_MAPPINGS };

const mappingsFilename = 'department-mappings.json';
const assignmentsFilename = 'incident-assignments.json';
const analyticsFilename = 'ir-analytics.json';

export interface StoredIncidentAssignment {
  requestId: string;
  department: string;
  responsibleOrDependency: string;
  recentUpdate?: string;
  updatedAt: string;
  updatedBy: string;
}

export interface StoredIncidentAssignmentsMap {
  [requestId: string]: StoredIncidentAssignment;
}

export async function getDepartmentMappings(): Promise<DepartmentMappingConfig> {
  const db = getDatabase();
  if (db) {
    const rows = await db.execute<{ department: string; allowed_teams: string }[]>(
      'SELECT department, allowed_teams FROM department_mappings WHERE is_override = TRUE',
    );
    return { ...DEFAULT_DEPARTMENT_MAPPINGS, ...Object.fromEntries(rows.map(row => [row.department, JSON.parse(row.allowed_teams)])) };
  }
  const mappings = readCategory<Partial<DepartmentMappingConfig>>('configuration', mappingsFilename, {});
  return { ...DEFAULT_DEPARTMENT_MAPPINGS, ...mappings } as DepartmentMappingConfig;
}

export async function saveDepartmentMappings(mappings: DepartmentMappingConfig): Promise<void> {
  const db = getDatabase();
  if (db) {
    return transaction(db, async connection => {
      await lockCollection(connection, 'department-mappings');
      await connection.query('DELETE FROM department_mappings');
      const records = Object.entries({ ...DEFAULT_DEPARTMENT_MAPPINGS, ...mappings });
      await connection.batch('INSERT INTO department_mappings (department, allowed_teams, is_override) VALUES (?, ?, ?)',
        records.map(([department, teams]) => [department, JSON.stringify(teams), Object.hasOwn(mappings, department)]));
    });
  }
  writeJson(dataFile('configuration', mappingsFilename), mappings);
}

function fileAssignments(): StoredIncidentAssignmentsMap {
  return readCategory('follow-ups', assignmentsFilename, {});
}

export async function getStoredAssignments(): Promise<StoredIncidentAssignmentsMap> {
  const db = getDatabase();
  if (!db) return fileAssignments();
  const rows = await db.execute<{ request_id: string; payload: string }[]>('SELECT request_id, payload FROM incident_assignments');
  return Object.fromEntries(rows.map(row => [row.request_id, JSON.parse(row.payload)]));
}

export async function saveAssignment(assignment: StoredIncidentAssignment): Promise<StoredIncidentAssignment> {
  return (await saveAssignmentsBulk([assignment]))[0];
}

export async function saveAssignmentsBulk(assignments: StoredIncidentAssignment[]): Promise<StoredIncidentAssignment[]> {
  const now = new Date().toISOString();
  const db = getDatabase();
  if (db) {
    return transaction(db, async connection => {
      await lockCollection(connection, 'assignments');
      const saved: StoredIncidentAssignment[] = [];
      for (const item of assignments) {
        const [row] = await connection.execute<{ payload: string }[]>(
          'SELECT payload FROM incident_assignments WHERE request_id = ?', [item.requestId],
        );
        const updated: StoredIncidentAssignment = { ...(row ? JSON.parse(row.payload) : {}), ...item, updatedAt: now };
        await connection.execute(`INSERT INTO incident_assignments
          (request_id, department, responsible_or_dependency, recent_update, updated_at, updated_by, payload)
          VALUES (?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE department = VALUES(department),
          responsible_or_dependency = VALUES(responsible_or_dependency), recent_update = VALUES(recent_update),
          updated_at = VALUES(updated_at), updated_by = VALUES(updated_by), payload = VALUES(payload)`,
          [updated.requestId, updated.department, updated.responsibleOrDependency, updated.recentUpdate ?? null,
            sqlUtcDate(now), updated.updatedBy, JSON.stringify(updated)]);
        saved.push(updated);
      }
      return saved;
    });
  }
  const existing = new Map(Object.entries(fileAssignments()));
  const saved = assignments.map(item => {
    const updated = { ...existing.get(item.requestId), ...item, updatedAt: now };
    existing.set(item.requestId, updated);
    return updated;
  });
  writeJson(dataFile('follow-ups', assignmentsFilename), Object.fromEntries(existing));
  return saved;
}

type PublishedReport = Record<string, unknown>;
type Category = StoredReport['type'];
type ArchiveVersion = Pick<StoredReport, 'id' | 'savedAt'>;

function normalizeAgingReports(reports: PublishedReport[]): PublishedReport[] {
  return reports.map(report => ({
    ...report,
    ...(report.id && report.reportData && typeof report.reportData === 'object'
      ? { reportData: { ...report.reportData, reportId: String(report.id) } }
      : {}),
  }));
}

async function readPublished(category: Category) {
  const db = getDatabase();
  const reports = db ? await readReportRows<PublishedReport>(db, 'published_reports', category)
    : readCategory<PublishedReport[]>(category, `${category}-reports.json`, []);
  return category === 'aging' ? normalizeAgingReports(reports) : reports;
}

async function updatePublished(category: Category, update: (existing: PublishedReport[]) => PublishedReport[] | null, archiveVersion?: ArchiveVersion) {
  const db = getDatabase();
  if (db) {
    return transaction(db, async connection => {
      if (archiveVersion) await lockCollection(connection, `archive-${category}`);
      await lockCollection(connection, `published-${category}`);
      if (archiveVersion) {
        const [current] = await connection.execute<{ saved_at: string }[]>(
          "SELECT JSON_VALUE(payload, '$.savedAt') AS saved_at FROM archived_reports WHERE report_type = ? AND report_id = ?",
          [category, archiveVersion.id],
        );
        if (current?.saved_at !== archiveVersion.savedAt) return false;
      }
      const existing = await readReportRows<PublishedReport>(connection, 'published_reports', category);
      const updated = update(existing);
      if (updated === null) return false;
      await saveReportRows(connection, 'published_reports', category, existing, updated);
      return true;
    });
  }
  const filename = `${category}-reports.json`;
  const reports = readCategory<PublishedReport[]>(category, filename, []);
  const updated = update(category === 'aging' ? normalizeAgingReports(reports) : reports);
  if (updated === null) return false;
  writeJson(dataFile(category, filename), updated);
  return true;
}

export function getServerStoredWeeklyReports() {
  return readPublished('weekly');
}

function weeklyReportDate(report: PublishedReport): number {
  const end = formatWeeklyReportRange(String(report.period ?? '')).to;
  const parts = /^(\d{2})-(\d{2})-(\d{4})/.exec(end ?? '');
  if (parts) return Date.UTC(Number(parts[3]), Number(parts[1]) - 1, Number(parts[2]));
  const generatedAt = (report.reportData as { generatedAt?: string } | undefined)?.generatedAt;
  const timestamp = Date.parse(generatedAt ?? '');
  return Number.isFinite(timestamp) ? timestamp : 0;
}

export function saveServerStoredWeeklyReport(report: PublishedReport, archiveVersion?: ArchiveVersion) {
  const id = String(report.id || `weekly-${Date.now()}`);
  const period = String(report.period || '');
  return updatePublished('weekly', existing => {
    const matchesPeriod = (item: PublishedReport) => Boolean(period) && String(item.period) === period;
    const previous = existing.find(matchesPeriod) ?? existing.find(item => String(item.id) === id);
    const updated = { ...report, id: previous?.id || id, serverSavedAt: new Date().toISOString() };
    const reports = existing.filter(item => item === previous || (!matchesPeriod(item) && String(item.id) !== id));
    if (previous) {
      reports[reports.indexOf(previous)] = updated;
    } else {
      const date = weeklyReportDate(report);
      const index = reports.findIndex(item => weeklyReportDate(item) <= date);
      reports.splice(index === -1 ? reports.length : index, 0, updated);
    }
    return reports;
  }, archiveVersion);
}

export function getServerStoredAgingReports() {
  return readPublished('aging');
}

export function saveServerStoredAgingReport(report: PublishedReport) {
  const reportId = String(report.id || `aging-${Date.now()}`);
  return updatePublished('aging', existing => {
    const previous = existing.find(item => String(item.id) === reportId);
    const updated = { ...report, id: reportId, serverSavedAt: new Date().toISOString() };
    return previous ? existing.map(item => item === previous ? updated : item) : [updated, ...existing];
  });
}

export function getServerStoredMonthlyReports() {
  return readPublished('monthly');
}

export function saveServerStoredMonthlyReport(report: PublishedReport, existingOnly = false, archiveVersion?: ArchiveVersion) {
  const reportId = String(report.id || `monthly-${Date.now()}`);
  const reportPeriod = String(report.period || '');
  return updatePublished('monthly', existing => {
    const previous = existing.find(item => String(item.id) === reportId) ??
      existing.find(item => reportPeriod !== '' && String(item.period) === reportPeriod);
    if (existingOnly && !previous) return null;
    const updated = { ...previous, ...report, id: previous?.id || reportId, serverSavedAt: new Date().toISOString() };
    return previous ? existing.map(item => item === previous ? updated : item) : [updated, ...existing];
  }, archiveVersion);
}

async function analyticsRows(connection: Database, table: 'ir_import_batches' | 'ir_tickets') {
  const rows = await connection.query<{ payload: string }[]>(`SELECT payload FROM ${table} ORDER BY source_order`);
  return rows.map(row => JSON.parse(row.payload));
}

export async function getServerStoredIRAnalytics(): Promise<Record<string, unknown> | null> {
  const db = getDatabase();
  if (!db) return readCategory('analytics', analyticsFilename, null);
  return transaction(db, async connection => {
    // Hold the settings row in a consistent snapshot with its batches and tickets.
    const [state] = await connection.query<{ metadata: string }[]>('SELECT metadata FROM ir_analytics_state WHERE singleton = TRUE');
    if (!state) return null;
    const batches = await analyticsRows(connection, 'ir_import_batches');
    const tickets = await analyticsRows(connection, 'ir_tickets');
    return { ...JSON.parse(state.metadata), batches, tickets };
  });
}

export async function saveServerStoredIRAnalytics(data: Record<string, unknown>): Promise<void> {
  const serverSavedAt = new Date().toISOString();
  const db = getDatabase();
  if (!db) {
    writeJson(dataFile('analytics', analyticsFilename), { ...data, serverSavedAt });
    return;
  }
  const { batches = [], tickets = [], ...metadata } = data;
  if (!Array.isArray(batches) || !Array.isArray(tickets)) throw new Error('Invalid IR analytics data.');
  const batchValues = batches.map((batch, index) => [batch.id, sqlUtcDate(batch.importedAt), index + 1, JSON.stringify(batch)]);
  const ticketValues = tickets.map((ticket, index) => [ticket.rowKey, ticket.importBatchId, ticket.irId, ticket.ticketId,
    ticket.statusCategory, index + 1, JSON.stringify(ticket)]);
  await transaction(db, async connection => {
    await lockCollection(connection, 'ir-analytics');
    await connection.query('DELETE FROM ir_tickets');
    await connection.query('DELETE FROM ir_import_batches');
    if (batchValues.length) await connection.batch(
      'INSERT INTO ir_import_batches (batch_id, imported_at, source_order, payload) VALUES (?, ?, ?, ?)', batchValues,
    );
    if (ticketValues.length) await connection.batch(
      'INSERT INTO ir_tickets (row_key, batch_id, ir_id, ticket_id, status_category, source_order, payload) VALUES (?, ?, ?, ?, ?, ?, ?)', ticketValues,
    );
    await connection.execute(`INSERT INTO ir_analytics_state (singleton, server_saved_at, metadata) VALUES (TRUE, ?, ?)
      ON DUPLICATE KEY UPDATE server_saved_at = VALUES(server_saved_at), metadata = VALUES(metadata)`,
      [sqlUtcDate(serverSavedAt), JSON.stringify({ ...metadata, serverSavedAt })]);
  });
}
