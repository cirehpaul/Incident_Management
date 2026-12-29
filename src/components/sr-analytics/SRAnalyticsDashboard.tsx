'use client';

import { Activity, CalendarDays, ChartNoAxesCombined, CheckCircle2, ChevronDown, Filter, Ticket } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { AnalyticsDashboardHeader } from '@/components/ir-analytics/AnalyticsDashboardHeader';
import { BarChart } from '@/components/ir-analytics/Charts';
import { SRBreakdown } from './SRBreakdown';
import { KpiCard } from '@/components/ir-analytics/SummaryCards';
import { IncidentOverviewCharts } from '@/components/ui/IncidentOverviewCharts';
import { serviceRequestJson } from '@/lib/sr-analytics/client';
import { SR_REPORT_PATH, type ServiceRequestDataset } from '@/lib/sr-analytics/records';
import { formatServiceRequestDuration } from '@/lib/sr-analytics/dates';
import { filterServiceRequests, prepareServiceRequests, requestDistribution, serviceRequestFilterOptions, summarizeServiceRequests,
  type SRFilterField, type SRFilters } from '@/lib/sr-analytics/metrics';

const EMPTY_DATA: ServiceRequestDataset = { revision: '', records: [] };
const DISTRIBUTIONS = [
  ['technician', 'Requests by Technician'],
  ['department', 'Requests by Handling Department'],
  ['category', 'Requests by Category'],
  ['priority', 'Requests by Priority'],
] as const;

function Filters({ id, options, filters, onApply, onReset }: {
  id: string;
  options: ReturnType<typeof serviceRequestFilterOptions>;
  filters: SRFilters;
  onApply: (filters: SRFilters) => void;
  onReset: () => void;
}) {
  const [draft, setDraft] = useState(filters);
  const [invalidDates, setInvalidDates] = useState(false);
  return (
    <form id={id} className="analytics-chart-card sr-filter-panel"
      onSubmit={event => {
        event.preventDefault();
        const invalid = Boolean(draft.dateFrom && draft.dateTo && draft.dateFrom > draft.dateTo);
        setInvalidDates(invalid);
        if (!invalid) onApply(draft);
      }}>
      <div className="sr-filter-grid">
        {(['dateFrom', 'dateTo'] as const).map(field => (
          <label key={field} className="sr-filter-field">{field === 'dateFrom' ? 'Created from' : 'Created through'}
            <input type="date" value={draft[field] ?? ''} onChange={event => setDraft({ ...draft, [field]: event.target.value })} />
          </label>
        ))}
        {options.map(({ field, label, choices }) => (
          <label key={field} className="sr-filter-field">{label}
            <select value={draft[field] ?? ''} onChange={event => setDraft({ ...draft, [field]: event.target.value })}>
              <option value="">All</option>
              {choices.map(value => <option key={value}>{value}</option>)}
            </select>
          </label>
        ))}
      </div>
      {invalidDates && <p role="alert">The end date must be on or after the start date.</p>}
      <div className="sr-filter-actions">
        <button type="submit" className="btn btn-primary sr-compact-button">Apply filters</button>
        <button type="button" className="btn btn-secondary sr-compact-button"
          onClick={() => { setInvalidDates(false); setDraft({}); onReset(); }}>Reset filters</button>
      </div>
    </form>
  );
}

function BreakdownSelect({ label, all, choices, value, onChange }: {
  label: string;
  all: string;
  choices: string[];
  value?: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="sr-panel-select">
      <select className="sr-panel-control" aria-label={label} value={value ?? ''} onChange={event => onChange(event.target.value)}>
        <option value="">{all}</option>
        {choices.map(choice => <option key={choice}>{choice}</option>)}
      </select>
      <ChevronDown size={14} aria-hidden="true" />
    </div>
  );
}

function DepartmentFilter({ value, choices, onChange }: {
  value?: string;
  choices: string[];
  onChange: (value: string) => void;
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  return (
    <details className="sr-panel-menu" ref={menu}>
      <summary className="sr-panel-control sr-panel-icon" aria-label="Filter handling department" title="Filter handling department">
        <Filter size={16} aria-hidden="true" />
      </summary>
      <div className="sr-panel-popup sr-department-popup">
        <BreakdownSelect label="Handling department" all="All Departments" choices={choices} value={value} onChange={next => {
          onChange(next);
          if (menu.current) menu.current.open = false;
        }} />
      </div>
    </details>
  );
}

function PriorityDatePeriod({ dateFrom, dateTo, onChange }: {
  dateFrom?: string;
  dateTo?: string;
  onChange: (dateFrom: string, dateTo: string) => void;
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  const [invalid, setInvalid] = useState(false);
  function apply(from: string, to: string) {
    onChange(from, to);
    setInvalid(false);
    if (menu.current) menu.current.open = false;
  }

  return (
    <details className="sr-panel-menu" ref={menu}>
      <summary className="sr-panel-control" data-active={!!(dateFrom || dateTo)}>
        <CalendarDays size={15} aria-hidden="true" /> Date period <ChevronDown size={14} aria-hidden="true" />
      </summary>
      <form className="sr-panel-popup sr-date-popup" key={`${dateFrom ?? ''}:${dateTo ?? ''}`}
        onChange={() => setInvalid(false)} onSubmit={event => {
          event.preventDefault();
          const values = new FormData(event.currentTarget);
          const from = String(values.get('dateFrom') ?? '');
          const to = String(values.get('dateTo') ?? '');
          if (from && to && from > to) setInvalid(true);
          else apply(from, to);
        }}>
        <label className="sr-filter-field">Created from <input type="date" name="dateFrom" defaultValue={dateFrom} /></label>
        <label className="sr-filter-field">Created through <input type="date" name="dateTo" defaultValue={dateTo} /></label>
        {invalid && <p role="alert">The end date must be on or after the start date.</p>}
        <div className="sr-filter-actions">
          <button type="submit" className="sr-panel-control">Apply</button>
          <button type="button" className="sr-panel-control" onClick={() => apply('', '')}>Clear</button>
        </div>
      </form>
    </details>
  );
}

export function SRAnalyticsDashboard({ dashboardSwitcher }: { dashboardSwitcher: ReactNode }) {
  const id = useId();
  const [dataset, setDataset] = useState(EMPTY_DATA);
  const [filters, setFilters] = useState<SRFilters>({});
  const [showFilters, setShowFilters] = useState(false);
  const [loadStatus, setLoadStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const refresh = useCallback(() => setReload(value => value + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort('timeout'), 20_000);
    serviceRequestJson<ServiceRequestDataset>(SR_REPORT_PATH, { signal: controller.signal })
      .then(data => {
        if (controller.signal.aborted) return;
        setDataset(current => current.revision === data.revision ? current : data);
        setLoadStatus('ready');
        setError('');
      })
      .catch(error => {
        if (controller.signal.aborted && controller.signal.reason !== 'timeout') return;
        setLoadStatus('error');
        setError(controller.signal.aborted ? 'Loading Service Request reports took too long.' : error.message);
      })
      .finally(() => window.clearTimeout(timeout));
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [reload]);

  useEffect(() => {
    const focus = () => { if (document.visibilityState === 'visible') refresh(); };
    window.addEventListener('focus', focus);
    const interval = window.setInterval(focus, 60_000);
    let channel: BroadcastChannel | undefined;
    try {
      channel = new BroadcastChannel('smac_report_updates');
      channel.onmessage = event => {
        if (['sr', 'weekly', 'aging', 'monthly'].includes(event.data?.reportType)) refresh();
      };
    } catch { }
    return () => { window.removeEventListener('focus', focus); window.clearInterval(interval); channel?.close(); };
  }, [refresh]);

  const rows = useMemo(() => prepareServiceRequests(dataset.records), [dataset.records]);
  const matching = useMemo(() => filterServiceRequests(rows, filters), [rows, filters]);
  const summary = useMemo(() => summarizeServiceRequests(matching), [matching]);
  const filterOptions = useMemo(() => serviceRequestFilterOptions(rows), [rows]);
  const distributions = useMemo(() => DISTRIBUTIONS.filter(([field]) => filterOptions.some(option => option.field === field)).map(([field, title]) => ({
    field, title, data: requestDistribution(matching, field),
  })), [filterOptions, matching]);
  const statuses = useMemo(() => requestDistribution(matching, 'requestStatus').map(({ label, value }) => ({ label, count: value })), [matching]);

  const activeFilterCount = Object.values(filters).filter(Boolean).length;
  function toggleFilter(field: SRFilterField | 'createdMonth', value: string) {
    setFilters(current => ({ ...current, [field]: current[field] === value ? '' : value }));
  }

  const clear = () => setFilters({});
  const average = summary.averageCompletion;
  return (
    <div id="sr-analytics-container" className="sr-analytics">
      <AnalyticsDashboardHeader title="SR Analytics Dashboard" countLabel="Total Service Requests" incidentCount={rows.length || loadStatus === 'ready' ? summary.total : null}
        hasIncidents={rows.length > 0} filterId={id} showFilters={showFilters}
        onToggleFilters={() => setShowFilters(value => !value)} activeFilterCount={activeFilterCount} onClear={activeFilterCount ? clear : undefined}
        switcher={dashboardSwitcher} />
      {loadStatus === 'loading' && !rows.length && <p className="public-report-state sr-state" role="status">Loading Service Request analytics…</p>}
      {loadStatus === 'error' && <div className="public-report-load-notice" role="alert">
        <span>{error}</span><button type="button" onClick={() => { setLoadStatus('loading'); refresh(); }}>Try again</button>
      </div>}
      {loadStatus === 'ready' && !rows.length && <div className="public-report-state sr-state">
        <h3>No published Service Request reports</h3>
          <p>Service requests appear here when a Weekly, Aging, or Monthly report with SR records is published.</p>
      </div>}
      {rows.length > 0 && (
        <>
          {showFilters && <Filters id={id} key={JSON.stringify(filters)} options={filterOptions} filters={filters}
            onApply={setFilters} onReset={clear} />}
          <section className="analytics-kpi-grid sr-kpi-grid" aria-label="Service Request summary">
            <KpiCard label="Total Service Requests" Icon={Ticket} value={summary.total} detail="Total unique service requests tracked." />
            <KpiCard label="Active Workload" Icon={Activity} tone="info" value={summary.active}
              detail={`${summary.counts.open} Open · ${summary.counts.pending} Pending · ${summary.counts.inProgress} In progress · ${summary.counts.otherActive} Other active`} />
            <KpiCard label="Total Completed" Icon={CheckCircle2} tone="success" value={summary.completed}
              detail={summary.completedBreakdown.map(({ label, value }) => `${value} ${label}`).join(' · ') || 'No completed service requests'} />
            <KpiCard label="Completion Rate" Icon={ChartNoAxesCombined} tone="info"
              value={summary.completionRate === null ? '—' : summary.completionRate.toFixed(1) + '%'}
              comparison={average === null ? undefined : 'Avg ' + formatServiceRequestDuration(average)}
              detail="Completed requests out of all service requests" />
          </section>
          {distributions.length > 0 && <h2 className="analytics-section-title">Performance &amp; Department Distribution</h2>}
          {distributions.length > 0 && (
            <div className="sr-breakdown-grid">
              {distributions.map(({ title, field, data }) => {
                const selectedLabel = filters[field];
                const onSelect = (label: string) => toggleFilter(field, label);
                const onClear = selectedLabel ? () => onSelect(selectedLabel) : undefined;
                return field === 'category' ? (
                  <div key={field} className="sr-category-breakdown">
                    <BarChart title={title} data={data} height={210} showCountBadges showAllBars
                      emptyMessage="No matching service requests to chart." selectedLabel={selectedLabel} onBarClick={onSelect} onClear={onClear} />
                  </div>
                ) : (
                  <SRBreakdown key={field} field={field} title={title} data={data}
                    selectedLabel={selectedLabel} onSelect={onSelect} onClear={onClear}
                    actions={field === 'department' ? (
                      <DepartmentFilter value={selectedLabel} choices={filterOptions.find(option => option.field === field)?.choices ?? []}
                        onChange={value => setFilters(current => ({ ...current, department: value }))} />
                    ) : field === 'technician' ? (
                      <BreakdownSelect label="Filter technicians" all="All Technicians" value={selectedLabel}
                        choices={filterOptions.find(option => option.field === field)?.choices ?? []}
                        onChange={value => setFilters(current => ({ ...current, technician: value }))} />
                    ) : (
                      <PriorityDatePeriod dateFrom={filters.dateFrom} dateTo={filters.dateTo}
                        onChange={(dateFrom, dateTo) => setFilters(current => ({ ...current, dateFrom, dateTo }))} />
                    )} />
                );
              })}
            </div>
          )}
          <h2 className="analytics-section-title">Analytics Overview</h2>
          <IncidentOverviewCharts trend={summary.created} statuses={statuses} compact serviceRequests statusFirst incidentTotal={summary.total}
            selectedMonth={summary.created.find(point => point.month === filters.createdMonth)?.label}
            onMonthSelect={label => toggleFilter('createdMonth', summary.created.find(point => point.label === label)?.month ?? '')}
            onStatusSelect={label => toggleFilter('requestStatus', label)}
            onClearTrend={filters.createdMonth ? () => toggleFilter('createdMonth', filters.createdMonth!) : undefined}
            onClearStatus={filters.requestStatus ? () => toggleFilter('requestStatus', filters.requestStatus!) : undefined} />
        </>
      )}
    </div>
  );
}
