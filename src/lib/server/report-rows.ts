import type { StoredReport } from '@/lib/storage/report-storage';
import { sqlUtcDate } from '../../../database/connection.cjs';
import type { Database, PoolConnection } from './database';

type ReportTable = 'archived_reports' | 'published_reports';
type ReportType = StoredReport['type'];
type Report = { id?: unknown; period?: unknown; title?: unknown; savedAt?: unknown; serverSavedAt?: unknown };

export async function readReportRows<T>(db: Database, table: ReportTable, category: ReportType): Promise<T[]> {
  const rows = await db.execute<{ payload: string }[]>(
    `SELECT payload FROM ${table} WHERE report_type = ? ORDER BY source_order`, [category],
  );
  return rows.map(({ payload }) => JSON.parse(payload));
}

export async function saveReportRows<T extends Report>(
  connection: PoolConnection, table: ReportTable, category: ReportType, before: T[], after: T[],
) {
  const rows = await connection.execute<{ report_id: string; source_order: number }[]>(
    `SELECT report_id, source_order FROM ${table} WHERE report_type = ?`, [category],
  );
  const reportsById = new Map(before.map(report => [String(report.id), report]));
  const byId = new Map(rows.map(row => [row.report_id, { report: reportsById.get(row.report_id), order: row.source_order }]));
  const remainingIds = new Set(after.map(report => String(report.id)));
  const moved = after.some((report, index) => {
    const previous = byId.get(String(report.id));
    return previous !== undefined && previous.order !== index + 1;
  });

  for (const id of Array.from(byId.keys())) {
    if (!remainingIds.has(id)) {
      await connection.execute(`DELETE FROM ${table} WHERE report_type = ? AND report_id = ?`, [category, id]);
    }
  }
  if (moved) {
    // Shift high values first so gaps left by earlier deletions cannot cause unique-key collisions.
    await connection.execute(`UPDATE ${table} SET source_order = source_order + ? WHERE report_type = ? ORDER BY source_order DESC`,
      [after.length, category]);
  }

  for (let index = 0; index < after.length; index++) {
    const report = after[index];
    const id = String(report.id);
    const previous = byId.get(id);
    const order = index + 1;
    if (previous?.report === report) {
      if (moved) await connection.execute(`UPDATE ${table} SET source_order = ? WHERE report_type = ? AND report_id = ?`, [order, category, id]);
      continue;
    }

    const published = table === 'published_reports';
    const columns = ['period', 'title', 'saved_at', 'source_order', 'payload'];
    const values: (string | number | null)[] = [String(report.period ?? ''), String(report.title ?? ''),
      sqlUtcDate(String(report.savedAt ?? report.serverSavedAt)), order, JSON.stringify(report)];
    if (published) {
      columns.push('server_saved_at');
      values.push(report.serverSavedAt == null ? null : sqlUtcDate(String(report.serverSavedAt)));
    }
    if (previous) {
      await connection.execute(`UPDATE ${table} SET ${columns.map(column => `${column} = ?`).join(', ')} WHERE report_type = ? AND report_id = ?`,
        [...values, category, id]);
    } else {
      await connection.execute(`INSERT INTO ${table} (report_type, report_id, ${columns.join(', ')}) VALUES (?, ?, ${columns.map(() => '?').join(', ')})`,
        [category, id, ...values]);
    }
  }
}
