import { toValidDate } from '@/lib/aging/calculator';

const taipeiOffset = 8 * 3600 * 1000;

export function serviceRequestTimestamp(value: string): number | null {
  if (!/\b\d{4}\b/.test(value) && !/^\d{5}(?:\.\d+)?$/.test(value)) return null;
  const date = toValidDate(value);
  if (!date) return null;
  if (/(?:z|[+-]\d{2}:?\d{2}|\b(?:utc|gmt))$/i.test(value.trim())) return date.getTime();
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds(), date.getMilliseconds()) - taipeiOffset;
}

export function serviceRequestDay(timestamp: number): string {
  return new Date(timestamp + taipeiOffset).toISOString().slice(0, 10);
}

export function formatServiceRequestDuration(hours: number) {
  return hours >= 24 ? `${(hours / 24).toFixed(1)} days` : `${hours.toFixed(1)} hours`;
}
