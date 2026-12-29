'use client';

import { CalendarDays, ChevronDown, Plus } from 'lucide-react';
import { useEffect, useId, useState, type ReactNode, type SelectHTMLAttributes } from 'react';
import { appPath } from '@/lib/app-path';
import {
  DEFAULT_LAST_MONTHLY_REPORT_YEAR, FIRST_MONTHLY_REPORT_YEAR, MONTHLY_REPORT_MONTHS,
  type MonthlyReportYearRange
} from '@/lib/monthly/period';

const yearsUrl = appPath('/api/admin/monthly-report-years');

export interface MonthlyPeriodSelection {
  month: string;
  year: string;
}

interface MonthlyPeriodPickerProps {
  value: MonthlyPeriodSelection;
  onChange: (value: MonthlyPeriodSelection) => void;
  disabled: boolean;
  canManageYears: boolean;
}

export function MonthlySetupSelect({ icon, children, ...props }: SelectHTMLAttributes<HTMLSelectElement> & { icon?: ReactNode }) {
  return (
    <div className="monthly-setup-select" data-leading-icon={icon ? true : undefined}>
      {icon && <span className="monthly-setup-select-icon" aria-hidden="true">{icon}</span>}
      <select {...props}>{children}</select>
      <ChevronDown className="monthly-setup-select-arrow" size={18} aria-hidden="true" />
    </div>
  );
}

export function MonthlyPeriodPicker({ value, onChange, disabled, canManageYears }: MonthlyPeriodPickerProps) {
  const id = useId();
  const [range, setRange] = useState<MonthlyReportYearRange>({ lastYear: DEFAULT_LAST_MONTHLY_REPORT_YEAR, canAddNextYear: false });
  const [adding, setAdding] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const nextYear = range.lastYear + 1;
  const feedbackError = error || loadError;

  useEffect(() => {
    if (!canManageYears || adding) return;
    let pending: AbortController | undefined;
    async function loadYears() {
      pending?.abort();
      const controller = new AbortController();
      pending = controller;
      try {
        const response = await fetch(yearsUrl, { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error();
        const latest = await response.json() as MonthlyReportYearRange;
        if (controller.signal.aborted) return;
        setRange(latest);
        setLoadError('');
      } catch {
        if (!controller.signal.aborted) setLoadError('Could not load additional report years.');
      }
    }
    void loadYears();
    window.addEventListener('focus', loadYears);
    return () => {
      window.removeEventListener('focus', loadYears);
      pending?.abort();
    };
  }, [canManageYears, adding]);

  async function addYear() {
    if (disabled || adding || !canManageYears || nextYear > 9999) return;
    setAdding(true);
    setError('');
    setLoadError('');
    setMessage('');
    try {
      const response = await fetch(yearsUrl, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ year: nextYear }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result) {
        if (response.status === 409 && result) setRange(result);
        throw new Error(result?.error || 'Could not add the report year.');
      }
      setRange(result);
      setMessage(result.lastYear === nextYear ? `${nextYear} is now available.` : `Report years are available through ${result.lastYear}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not add the report year.');
    } finally {
      setAdding(false);
    }
  }

  return (
    <div className="monthly-period-fields">
      <div className="report-setup-field">
        <label htmlFor={`${id}-month`}>Report month</label>
        <MonthlySetupSelect id={`${id}-month`} icon={<CalendarDays size={20} />} value={value.month} disabled={disabled || adding} onChange={(event) => onChange({ ...value, month: event.target.value })}>
          <option value="">Select month</option>
          {MONTHLY_REPORT_MONTHS.map((month) => <option key={month}>{month}</option>)}
        </MonthlySetupSelect>
      </div>
      <div className="report-setup-field">
        <label htmlFor={`${id}-year`}>Report year</label>
        <MonthlySetupSelect id={`${id}-year`} value={value.year} disabled={disabled || adding} onChange={(event) => onChange({ ...value, year: event.target.value })}>
          <option value="">Select year</option>
          {Array.from({ length: range.lastYear - FIRST_MONTHLY_REPORT_YEAR + 1 }, (_, index) => {
            const year = FIRST_MONTHLY_REPORT_YEAR + index;
            return <option key={year}>{year}</option>;
          })}
        </MonthlySetupSelect>
      </div>
      {canManageYears && (
        <div className="monthly-add-year" title={range.canAddNextYear ? `Add ${nextYear}` : 'Check whether the next report year is available'}>
          <button type="button" className="btn btn-secondary" disabled={disabled || adding || nextYear > 9999} onClick={addYear}>
            <Plus size={19} aria-hidden="true" /> {adding ? 'Adding…' : 'Add Year'}
          </button>
        </div>
      )}
      {feedbackError && <p className="monthly-year-feedback admin-error" role="alert">{feedbackError}</p>}
      {message && <p className="monthly-year-feedback" role="status">{message}</p>}
    </div>
  );
}
