import type { StoredReport } from '@/lib/storage/report-storage';
import { dataFile, readJson, writeJson } from './data-files';
import { getDatabase, lockCollection, transaction } from './database';
import { readReportRows, saveReportRows } from './report-rows';

export const reportCategories = ['weekly', 'monthly', 'aging'] as const;

function archiveFile(category: StoredReport['type']) {
  return dataFile(category, 'archive.json');
}

export async function readArchive(category: StoredReport['type']) {
  const db = getDatabase();
  return db ? readReportRows<StoredReport>(db, 'archived_reports', category)
    : readJson<StoredReport[]>(archiveFile(category), []);
}

export async function listArchive() {
  return (await Promise.all(reportCategories.map(readArchive))).flat().sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}

function mergeArchive(existing: StoredReport[], incoming: StoredReport[], importLegacy: boolean, expectedSavedAt?: string) {
  const records = new Map(existing.map((report) => [report.id, report]));
  if (expectedSavedAt !== undefined && records.get(incoming[0].id)?.savedAt !== expectedSavedAt) return null;
  for (const report of incoming) {
    if (!importLegacy || !records.has(report.id)) records.set(report.id, report);
  }
  return Array.from(records.values());
}

export async function storeArchive(reports: StoredReport[], importLegacy: boolean, expectedSavedAt?: string): Promise<boolean> {
  const db = getDatabase();
  if (db) {
    return transaction(db, async connection => {
      const categories = reportCategories.filter(category => reports.some(report => report.type === category));
      for (const category of categories) {
        await lockCollection(connection, `archive-${category}`);
      }
      for (const category of categories) {
        const incoming = reports.filter(report => report.type === category);
        const existing = await readReportRows<StoredReport>(connection, 'archived_reports', category);
        const updated = mergeArchive(existing, incoming, importLegacy, expectedSavedAt);
        if (!updated) return false;
        await saveReportRows(connection, 'archived_reports', category, existing, updated);
      }
      return true;
    });
  }
  for (const category of reportCategories) {
    const incoming = reports.filter((report) => report.type === category);
    if (!incoming.length) continue;
    const updated = mergeArchive(readJson<StoredReport[]>(archiveFile(category), []), incoming, importLegacy, expectedSavedAt);
    if (!updated) return false;
    writeJson(archiveFile(category), updated);
  }
  return true;
}

export async function removeFromArchive(category: StoredReport['type'], id: string) {
  const db = getDatabase();
  if (db) {
    return transaction(db, async connection => {
      await lockCollection(connection, `archive-${category}`);
      await lockCollection(connection, `published-${category}`);

      // Remove the publication before the archive trigger can delete it.
      const publishedReports = await readReportRows<StoredReport>(connection, 'published_reports', category);
      const publishedRemaining = publishedReports.filter(report => report.id !== id);
      const removedFromPublished = publishedRemaining.length !== publishedReports.length;
      if (removedFromPublished) {
        await saveReportRows(connection, 'published_reports', category, publishedReports, publishedRemaining);
      }

      const archiveReports = await readReportRows<StoredReport>(connection, 'archived_reports', category);
      const archiveRemaining = archiveReports.filter(report => report.id !== id);
      const removedFromArchive = archiveRemaining.length !== archiveReports.length;
      if (removedFromArchive) {
        await saveReportRows(connection, 'archived_reports', category, archiveReports, archiveRemaining);
      }

      return removedFromArchive || removedFromPublished;
    });
  }

  // File-based storage: remove from both archive and published files
  const archiveReports = readJson<StoredReport[]>(archiveFile(category), []);
  const archiveRemaining = archiveReports.filter((report) => report.id !== id);
  const removedFromArchive = archiveRemaining.length !== archiveReports.length;
  if (removedFromArchive) {
    writeJson(archiveFile(category), archiveRemaining);
  }

  // Cascade: also remove from published file
  const publishedFile = dataFile(category, `${category}-reports.json`);
  const publishedReports = readJson<Record<string, unknown>[]>(publishedFile, []);
  const publishedRemaining = publishedReports.filter(report => String(report.id) !== id);
  const removedFromPublished = publishedRemaining.length !== publishedReports.length;
  if (removedFromPublished) {
    writeJson(publishedFile, publishedRemaining);
  }

  return removedFromArchive || removedFromPublished;
}

export function isReportCategory(value: unknown): value is StoredReport['type'] {
  return reportCategories.some((category) => category === value);
}

export function isStoredReport(value: unknown): value is StoredReport {
  if (!value || typeof value !== 'object') return false;
  const report = value as Partial<StoredReport>;
  return isReportCategory(report.type) &&
    typeof report.id === 'string' && report.id.length > 0 && report.id.length <= 300 &&
    typeof report.title === 'string' && typeof report.period === 'string' &&
    typeof report.savedAt === 'string' && Number.isFinite(Date.parse(report.savedAt)) &&
    typeof report.savedAtFormatted === 'string' &&
    (report.privateOnly === undefined || typeof report.privateOnly === 'boolean') &&
    !!report.reportData && typeof report.reportData === 'object' && !Array.isArray(report.reportData) &&
    (report.routedIncidents === undefined || Array.isArray(report.routedIncidents));
}
