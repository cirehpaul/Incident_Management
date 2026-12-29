// Publish the latest saved copy of each stored weekly period.
// Dry run by default. In file mode, --apply backs up the existing publication file first.
const fs = require('node:fs');
const path = require('node:path');
const { loadCoreEnvironment } = require('../database/connection.cjs');
loadCoreEnvironment();
process.env.SMAC_DATA_DIR ||= path.resolve(__dirname, '../data');
require('./register-typescript.cjs');

const { readArchive } = require('../src/lib/server/archive.ts');
const { getDatabase } = require('../src/lib/server/database.ts');
const { isWeeklyReportData, toPublicWeeklyReport, toPublicWeeklyRequestViews } = require('../src/lib/report/weekly-publication.ts');
const { saveServerStoredWeeklyReport } = require('../src/lib/server/storage.ts');
const { toWeeklyRequestAnalytics } = require('../src/lib/server/weekly-request-analytics.ts');

async function main() {
  const db = getDatabase();
  const apply = process.argv.includes('--apply');
  try {
    const archive = await readArchive('weekly');
    const periods = new Map();
    for (const record of archive.sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt))) {
      if (record.type !== 'weekly' || record.privateOnly) continue;
      if (!isWeeklyReportData(record.reportData)) throw new Error(`Invalid stored weekly report: ${record.period}. No reports were published.`);
      const period = record.period || record.reportData.reportPeriod;
      if (!periods.has(period)) periods.set(period, record);
    }

    const publishedFile = path.join(process.env.SMAC_DATA_DIR, 'weekly', 'weekly-reports.json');
    if (!db && apply && fs.existsSync(publishedFile)) {
      fs.copyFileSync(publishedFile, `${publishedFile}.before-stored-weekly-${Date.now()}.bak`, fs.constants.COPYFILE_EXCL);
    }

    for (const record of Array.from(periods.values()).reverse()) {
      console.log(JSON.stringify({ period: record.period, firstResponseIRs: record.reportData.currentWeek.firstResponseTotal.total, resolutionIRs: record.reportData.currentWeek.resolutionTimeTotal.total }));
      if (apply) await saveServerStoredWeeklyReport({
        id: `weekly-${record.period.toLowerCase().replace(/[^a-z0-9]/g, '-')}`, title: record.title, period: record.period,
        reportData: toPublicWeeklyReport(record.reportData, record.routedIncidents), savedAt: record.savedAt,
        requestViews: toPublicWeeklyRequestViews(record.reportData, record.routedIncidents),
        requestAnalytics: toWeeklyRequestAnalytics(record.reportData, record.routedIncidents),
      });
    }
    console.log(`${apply ? 'Published' : 'Would publish'} ${periods.size} stored weekly periods.`);
  } finally {
    if (db) await db.end();
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
