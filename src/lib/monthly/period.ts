export const FIRST_MONTHLY_REPORT_YEAR = 2023;
export const DEFAULT_LAST_MONTHLY_REPORT_YEAR = 2030;

export interface MonthlyReportYearRange {
  lastYear: number;
  canAddNextYear: boolean;
}

export const MONTHLY_REPORT_MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export function monthlyPeriodOrder(period: unknown): number | undefined {
  if (typeof period !== 'string') return undefined;
  const match = /^([a-z]+)\s+(\d{4})$/i.exec(period.trim());
  if (!match) return undefined;

  const month = MONTHLY_REPORT_MONTHS.findIndex(name => name.toLowerCase() === match[1].toLowerCase());
  return month === -1 ? undefined : Number(match[2]) * 12 + month;
}
