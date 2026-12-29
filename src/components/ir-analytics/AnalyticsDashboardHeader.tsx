'use client';

import { useRef, type ReactNode } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { appPath } from '@/lib/app-path';
import { AnalyticsClearButton } from '@/components/ui/AnalyticsClearButton';

export function AnalyticsDashboardHeader({
  title = 'IR Analytics Dashboard',
  countLabel = 'Total Incidents',
  switcher,
  filterId = 'analytics-advanced-filters',
  incidentCount,
  hasIncidents,
  onClear,
  showFilters,
  onToggleFilters,
  activeFilterCount,
}: {
  title?: string;
  countLabel?: string;
  switcher?: ReactNode;
  filterId?: string;
  incidentCount: number | null;
  hasIncidents: boolean;
  onClear?: () => void;
  showFilters: boolean;
  onToggleFilters: () => void;
  activeFilterCount: number;
}) {
  const filtersButton = useRef<HTMLButtonElement>(null);

  return (
    <div className="analytics-report-header">
      <div className="analytics-report-brand">
        <span className="analytics-report-mark"><img src={appPath('/images/DASH.png')} alt="" /></span>
        <div className="analytics-report-title">
          <h2>{title}</h2>
          <span className="analytics-report-count">{incidentCount?.toLocaleString() ?? '—'} {countLabel}</span>
        </div>
      </div>

      <div className="analytics-report-actions">
        {hasIncidents && (
          <button ref={filtersButton} type="button" className="analytics-filter-toggle" aria-expanded={showFilters}
            aria-controls={filterId} onClick={onToggleFilters}>
            <SlidersHorizontal size={15} aria-hidden="true" />
            Filters{activeFilterCount > 0 ? ' (' + activeFilterCount + ')' : ''}
          </button>
        )}
        <AnalyticsClearButton onClear={onClear} restoreFocus={() => filtersButton.current?.focus()} />
        {switcher}
      </div>
    </div>
  );
}

