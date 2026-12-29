import { DEFAULT_LAST_MONTHLY_REPORT_YEAR, monthlyPeriodOrder, type MonthlyReportYearRange } from '@/lib/monthly/period';
import { readArchive } from './archive';
import { getDatabase } from './database';
import { dataFile, readJson, writeJson } from './data-files';
import { getServerStoredMonthlyReports } from './storage';

const maxYear = 9999;
const yearFile = dataFile('configuration', 'monthly-report-years.json');

async function latestMonthlyPeriod(): Promise<number> {
  const db = getDatabase();
  const reports = db
    ? await db.execute<{ period: string }[]>(`
        SELECT period FROM archived_reports WHERE report_type = 'monthly'
        UNION
        SELECT period FROM published_reports WHERE report_type = 'monthly'`)
    : (await Promise.all([readArchive('monthly'), getServerStoredMonthlyReports()])).flat();

  return reports.reduce((latest, { period }) => Math.max(latest, monthlyPeriodOrder(period) ?? -1), -1);
}

function yearRange(lastYear: number, latestPeriod: number): MonthlyReportYearRange {
  return {
    lastYear,
    canAddNextYear: lastYear < maxYear && latestPeriod >= lastYear * 12 + 11,
  };
}

function readLastYear(): number {
  const { lastYear } = readJson(yearFile, { lastYear: DEFAULT_LAST_MONTHLY_REPORT_YEAR });
  if (!Number.isInteger(lastYear) || lastYear < DEFAULT_LAST_MONTHLY_REPORT_YEAR || lastYear > maxYear) {
    throw new Error('Invalid stored monthly report year.');
  }
  return lastYear;
}

export async function getMonthlyReportYearRange(): Promise<MonthlyReportYearRange> {
  const latestPeriod = await latestMonthlyPeriod();
  return yearRange(readLastYear(), latestPeriod);
}

export async function addMonthlyReportYear(year: number) {
  const latestPeriod = await latestMonthlyPeriod();
  const range = yearRange(readLastYear(), latestPeriod);
  if (year <= range.lastYear) return { status: 'existing', range } as const;
  if (year !== range.lastYear + 1 || !range.canAddNextYear) return { status: 'unavailable', range } as const;

  writeJson(yearFile, { lastYear: year });
  return { status: 'added', range: yearRange(year, latestPeriod) } as const;
}
