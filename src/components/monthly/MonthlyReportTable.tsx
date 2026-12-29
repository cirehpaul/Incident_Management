'use client';

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { BarChart3, Check, ClipboardList, Clock3, FileCheck2, Maximize, Minimize, Search, X, ArrowDown, ArrowUp } from 'lucide-react';
import type { Incident, RequestKind } from '@/types/incident';
import type { MonthlyReportData, MonthlyTechnicianSLA } from '@/types/monthly';
import {
  ALL_TICKETS_COLUMNS, CLOSED_TICKETS_COLUMNS, FIRST_RESPONSE_COLUMNS, MONTHLY_REQUEST_COLUMNS,
  getIncidentMonthlyValue as getRawValue, isLateFilingColumn, ROOT_CAUSE_TYPES,
} from '@/types/monthly';
import { filterAcceptableFirstResponse, monthlyTechnicianBreakdown, MONTHLY_DEFAULT_TECHNICIANS } from '@/lib/monthly/calculator';
import { getRootCauseOptions, type MonthlyRootCauseField } from '@/lib/monthly/root-cause';
import { isMonthlyClosedTicket } from '@/lib/monthly/ticket-status';
import { generateMonthlyRemarks } from '@/lib/monthly/remarks';
import { ExecutiveRemarksCard } from '@/components/monthly/ExecutiveRemarksCard';
import { ArchiveReportButton } from '@/components/report/ArchiveReportButton';
import { getTechnician } from '@/lib/monthly/technician';
import { ReportTicketActions } from '@/components/report/ReportTicketActions';
import type { TransferToSRHandler } from '@/components/report/TransferToSRForm';
import { ReportImageExport } from '@/components/report/ReportImageExport';
import { ReportResultHeader } from '@/components/report/ReportResultHeader';
import { RequestIdLink } from '@/components/report/RequestIdLink';
import { ReportTeamDisclosure, SLAMetricHeading, SLAPassRate } from '@/components/report/SLATableLabels';
import { SLA_PASS_RATE_TARGET } from '@/types/sla';
import { ECS_SDS, ECS_ISS, ECS_HRAD, SDS_UNCLASSIFIED, ISS_UNCLASSIFIED, type ReportTeamParent } from '@/lib/report/team-groups';

interface MonthlyReportTableProps {
  data: MonthlyReportData;
  onCellClick?: (title: string, incidentIds: string[]) => void;
  routedIncidents?: Incident[];
  isAdmin?: boolean;
  onUpdateIncident?: (requestId: string, field: MonthlyRootCauseField, value: string) => void;
  onAddAcceptableFR?: (requestId: string) => void;
  requestKind?: RequestKind;
  onTransferToSR?: TransferToSRHandler;
  onTransferIncident?: (requestId: string, technician: string) => void;
  onSaveReport?: () => void | Promise<void>;
  onSaveChanges?: () => Promise<void>;
  isArchived?: boolean;
  saving?: boolean;
  saveError?: string;
  isPublicView?: boolean;
  headingLevel?: 1 | 2;
  exportAction?: React.ReactNode;
  periodControl?: React.ReactNode;
}

const POWER_BI_TABS = [
  {
    id: 'powerbi',
    label: 'Monthly Power BI Dashboard',
    iframeTitle: 'Monthly Incident Report',
    src: 'https://app.powerbi.com/view?r=eyJrIjoiMGMwZjQ2MzItODg0NS00YzhhLThjZTAtYTk1OGI1Y2MzMDRiIiwidCI6IjA0MjUwYzE0LTBiNzAtNGY5Zi04Yzg3LWU5OGZiOTM0NjI4ZiIsImMiOjEwfQ%3D%3D',
  },
  {
    id: 'triannual-powerbi',
    label: 'Triannual Power BI Dashboard',
    iframeTitle: '1st Triannual Incident Report 1.5',
    src: 'https://app.powerbi.com/view?r=eyJrIjoiYTIyNmIxYmItMmRlOS00OGMzLWI1YjMtNDZmOTAyNzI1MjhhIiwidCI6IjA0MjUwYzE0LTBiNzAtNGY5Zi04Yzg3LWU5OGZiOTM0NjI4ZiIsImMiOjEwfQ%3D%3D',
  },
] as const;

type TabId = 'sla-dashboard' | 'all-tickets' | 'closed-tickets' | 'first-response' | typeof POWER_BI_TABS[number]['id'];
type Drilldown = MonthlyReportTableProps['onCellClick'];
const EMPTY_INCIDENTS: Incident[] = [];

const technicianColumns = [
  { label: 'Failed', className: 'monthly-failed-heading' },
  { label: 'Passed', className: 'sla-passed-heading' },
  { label: 'SLA Pass Rate', className: 'monthly-rate-heading' },
];

function TicketCount({ count, ids, label, onOpen }: { count: number; ids: string[]; label: string; onOpen?: Drilldown }) {
  if (!count || !onOpen || !ids?.length) return <span>{count}</span>;
  return <button type="button" className="monthly-count-link" onClick={() => onOpen(label, ids)} aria-label={`${label}: ${count} tickets`} title={`View ${count} tickets`}>{count}</button>;
}

function EditableRevisedCell({ value, requestId, field, currentType, saving, onSave }: {
  value: string;
  requestId: string;
  field: MonthlyRootCauseField;
  currentType: string;
  saving: boolean;
  onSave?: MonthlyReportTableProps['onUpdateIncident'];
}) {
  const isType = field === 'Revised Root Cause Type';
  const options = isType ? ROOT_CAUSE_TYPES : getRootCauseOptions(currentType);
  const disabled = !isType && !options.length;
  return (
    <td className={'monthly-revised-cell cell-revised-highlight' + (onSave ? ' is-editable' : '')}>
      {onSave ? (
        <>
          <select
            value={isType || options.includes(value) ? value : ''}
            aria-label={`${field} for ${requestId}`}
            disabled={saving || disabled}
            onChange={(event) => onSave(requestId, field, event.target.value)}
          >
            <option value="">{isType ? 'Select root cause type' : disabled ? 'Select a revised type first' : 'Select identified root cause'}</option>
            {isType && value && !options.includes(value) && <option value={value}>{value} (Current)</option>}
            {options.map((option) => <option key={option} value={option}>{option}</option>)}
          </select>
          {value && <span className="monthly-revision-value">{value}</span>}
        </>
      ) : <span>{value || '—'}</span>}
    </td>
  );
}

function MonthlySLADashboard({ data, incidents, onCellClick }: { data: MonthlyReportData; incidents: Incident[]; onCellClick?: Drilldown }) {
  const [expanded, setExpanded] = useState<Partial<Record<ReportTeamParent, boolean>>>({});
  const kpiPanelRef = useRef<HTMLDivElement>(null);
  const technicianSlaPanelRef = useRef<HTMLDivElement>(null);
  const fr = data.kpis.find(k => k.label.toLowerCase().includes('response'));
  const rt = data.kpis.find(k => k.label.toLowerCase().includes('resolution'));
  const totals = data.technicianTotals;
  const { rows: technicians, children: sdsSubteams, issChildren, hradChildren } = useMemo(() => monthlyTechnicianBreakdown(data.technicianSLA, incidents), [data.technicianSLA, incidents]);
  const groups = { [ECS_SDS]: sdsSubteams, [ECS_ISS]: issChildren, [ECS_HRAD]: hradChildren };
  const remarks = useMemo(() => generateMonthlyRemarks(
    data.kpis.map((kpi) => ({ ...kpi, targetPercent: SLA_PASS_RATE_TARGET })), technicians, totals,
  ), [data.kpis, technicians, totals]);
  const filenamePeriod = (data.reportPeriod || 'monthly').toLowerCase().replace(/[^a-z0-9]+/g, '-');

  function renderTechnician(row: MonthlyTechnicianSLA, parent?: ReportTeamParent) {
    const child = parent !== undefined && row.technician !== parent;
    return (
      <tr key={row.technician} className={child ? 'report-subteam-row' : undefined}>
        <th scope="row">{parent && !child ? <ReportTeamDisclosure name={row.technician} expanded={Boolean(expanded[parent])}
          onToggle={() => setExpanded((open) => ({ ...open, [parent]: !open[parent] }))} /> : row.technician}</th>
        <td><TicketCount count={row.frTotal} ids={row.frTotalIds} label={`${row.technician} — Total Tickets`} onOpen={onCellClick} /></td>
        <td className={row.frFailed > 0 ? 'monthly-failed-count' : ''}><TicketCount count={row.frFailed} ids={row.frFailedIds} label={`${row.technician} — First Response — Failed`} onOpen={onCellClick} /></td>
        <td data-sla-passed={row.frPassed > 0}><TicketCount count={row.frPassed} ids={row.frPassedIds} label={`${row.technician} — First Response — Passed`} onOpen={onCellClick} /></td>
        <td><SLAPassRate rate={row.frPassRate} className="monthly-rate" emptyLabel="-" /></td>
        <td className={row.rtFailed > 0 ? 'monthly-failed-count' : ''}><TicketCount count={row.rtFailed} ids={row.rtFailedIds} label={`${row.technician} — Resolution Response — Failed`} onOpen={onCellClick} /></td>
        <td data-sla-passed={row.rtPassed > 0}><TicketCount count={row.rtPassed} ids={row.rtPassedIds} label={`${row.technician} — Resolution Response — Passed`} onOpen={onCellClick} /></td>
        <td><SLAPassRate rate={row.rtPassRate} className="monthly-rate" emptyLabel="-" /></td>
      </tr>
    );
  }


  return (
    <div className="monthly-sla-content">
      <div className="monthly-sla-toolbar no-export">
        <ReportImageExport
          sources={[
            {
              panel: kpiPanelRef,
              title: 'Monthly KPI Results',
              heading: 'Monthly KPI',
              filename: `monthly-kpi-results-${filenamePeriod}.png`,
            },
            {
              panel: technicianSlaPanelRef,
              title: 'Monthly SLA by Technician',
              heading: 'Monthly SLA',
              filename: `monthly-technician-sla-${filenamePeriod}.png`,
            },
          ]}
          dialogTitle="Save Monthly SLA & KPI Images"
          period={data.reportPeriod || ''}
        />
      </div>
      <div
         style={{ display: 'flex', flexDirection: 'column', gap: 'var(--report-panel-gap)' }}
      >
        <div ref={kpiPanelRef} className="monthly-report-scroll monthly-summary-scroll" role="region" aria-label="Monthly KPI results table" tabIndex={0}>
          <table className="monthly-summary-table monthly-paper-table">
            <caption className="monthly-sr-only">Monthly KPI targets, passing tickets, and results</caption>
            <colgroup>
              <col style={{ width: '28%' }} />
              <col style={{ width: '16%' }} />
              <col style={{ width: '18%' }} />
              <col style={{ width: '18%' }} />
              <col style={{ width: '20%' }} />
            </colgroup>
            <thead><tr>
              <th scope="colgroup" colSpan={2}>KPI</th>
              <th scope="col">Count of Passed</th>
              <th scope="col">Total Tickets</th>
              <th scope="col">Percentage Value Result</th>
            </tr></thead>
            <tbody>{data.kpis.map(kpi => {
              const isResponse = kpi === fr;
              const passedIds = isResponse ? totals.frPassedIds : kpi === rt ? totals.rtPassedIds : [];
              const totalIds = isResponse ? totals.frTotalIds : kpi === rt ? totals.rtTotalIds : [];
              return (
                <tr key={kpi.label}>
                  <th scope="row">{kpi.label}</th>
                  <td className="monthly-kpi-target">{SLA_PASS_RATE_TARGET}%</td>
                  <td><TicketCount count={kpi.countOfPassed} ids={passedIds} label={`${kpi.label} — Passed`} onOpen={onCellClick} /></td>
                  <td><TicketCount count={kpi.totalIRs} ids={totalIds} label={`${kpi.label} — Total`} onOpen={onCellClick} /></td>
                  <td className="monthly-result-value"><SLAPassRate rate={kpi.totalIRs ? kpi.percentageResult : null} className="monthly-rate" emptyLabel="-" /></td>
                </tr>
              );
            })}</tbody>
          </table>
        </div>

        <div ref={technicianSlaPanelRef} className="monthly-report-scroll monthly-technician-scroll" role="region" aria-label="Technician SLA performance table" tabIndex={0}>
          <table className="monthly-technician-table monthly-paper-table">
            <caption className="monthly-sr-only">Ticket totals and SLA results by technician</caption>
            <colgroup>
              <col style={{ width: '20%' }} />
              <col style={{ width: '10%' }} />
            </colgroup>
            <colgroup><col /><col /><col /></colgroup>
            <colgroup><col /><col /><col /></colgroup>
            <thead>
              <tr>
                <th scope="col" rowSpan={2} className="monthly-technician-heading">Technician</th>
                <th scope="col" rowSpan={2}>Total Tickets</th>
                <th scope="colgroup" colSpan={3} className="monthly-fr-group">
                  <SLAMetricHeading metric="response" />
                </th>
                <th scope="colgroup" colSpan={3} className="monthly-rt-group">
                  <SLAMetricHeading metric="resolution" />
                </th>
              </tr>
              <tr>
                {['fr', 'rt'].flatMap(group => technicianColumns.map(({ label, className }) => (
                  <th key={`${group}-${label}`} scope="col" className={className}>
                    {label}
                  </th>
                )))}
              </tr>
            </thead>
            <tbody>
              {technicians.flatMap((row) => {
                const parent = row.technician === ECS_SDS || row.technician === ECS_ISS || row.technician === ECS_HRAD ? row.technician : undefined;
                return [renderTechnician(row, parent), ...(parent && expanded[parent] ? groups[parent]
                  .filter((team) => team.technician !== SDS_UNCLASSIFIED && team.technician !== ISS_UNCLASSIFIED)
                  .map((team) => renderTechnician(team, parent)) : [])];
              })}
              {!technicians.length && <tr><td colSpan={8} className="monthly-empty">No technician data for this period.</td></tr>}
            </tbody>
            <tfoot><tr>
              <th scope="row">Total</th>
              <td><TicketCount count={totals.frTotal} ids={totals.frTotalIds} label="Total Tickets" onOpen={onCellClick} /></td>
              <td className={totals.frFailed > 0 ? 'monthly-failed-count' : ''}><TicketCount count={totals.frFailed} ids={totals.frFailedIds} label="Total — First Response — Failed" onOpen={onCellClick} /></td>
              <td data-sla-passed={totals.frPassed > 0}><TicketCount count={totals.frPassed} ids={totals.frPassedIds} label="Total — First Response — Passed" onOpen={onCellClick} /></td>
              <td><SLAPassRate rate={totals.frPassRate} className="monthly-rate" emptyLabel="-" /></td>
              <td className={totals.rtFailed > 0 ? 'monthly-failed-count' : ''}><TicketCount count={totals.rtFailed} ids={totals.rtFailedIds} label="Total — Resolution Response — Failed" onOpen={onCellClick} /></td>
              <td data-sla-passed={totals.rtPassed > 0}><TicketCount count={totals.rtPassed} ids={totals.rtPassedIds} label="Total — Resolution Response — Passed" onOpen={onCellClick} /></td>
              <td><SLAPassRate rate={totals.rtPassRate} className="monthly-rate" emptyLabel="-" /></td>
            </tr></tfoot>
          </table>
        </div>
      </div>

      <ExecutiveRemarksCard remarks={remarks} />
    </div>
  );
}

function EnhancedTicketGrid({
  incidents, columns, title, emptyMessage, isAdmin = false, onUpdateIncident, acceptable = false,
  saveAction, saveError, saving = false,
}: {
  incidents: Incident[]; columns: readonly string[]; title: string; emptyMessage: string;
  isAdmin?: boolean; onUpdateIncident?: MonthlyReportTableProps['onUpdateIncident']; acceptable?: boolean;
  saveAction?: React.ReactNode; saveError?: string; saving?: boolean;
}) {
  const controlId = useId();
  const [searchTerm, setSearchTerm] = useState('');
  const [sortCol, setSortCol] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const statuses = useMemo(() => Array.from(new Set(incidents.map(inc => inc.requestStatus || getRawValue(inc, 'Request Status')).filter(Boolean))).sort(), [incidents]);
  const filtered = useMemo(() => incidents.filter(inc => {
    if (statusFilter !== 'ALL' && (inc.requestStatus || getRawValue(inc, 'Request Status')).toLowerCase() !== statusFilter.toLowerCase()) return false;
    const term = searchTerm.trim().toLowerCase();
    return !term || columns.some(col => getRawValue(inc, col).toLowerCase().includes(term));
  }), [incidents, statusFilter, searchTerm, columns]);
  const sorted = useMemo(() => !sortCol ? filtered : [...filtered].sort((a, b) => {
    const order = getRawValue(a, sortCol).localeCompare(getRawValue(b, sortCol), undefined, { numeric: true, sensitivity: 'base' });
    return sortDir === 'asc' ? order : -order;
  }), [filtered, sortCol, sortDir]);
  const totalPages = pageSize === -1 ? 1 : Math.max(1, Math.ceil(sorted.length / pageSize));
  const page = Math.min(currentPage, totalPages);
  const start = pageSize === -1 ? 0 : (page - 1) * pageSize;
  const paginated = pageSize === -1 ? sorted : sorted.slice(start, start + pageSize);
  const resetFilters = () => { setSearchTerm(''); setStatusFilter('ALL'); setCurrentPage(1); };

  return (
    <section className="monthly-panel monthly-ticket-panel" aria-label={title}>
      <div className="monthly-panel-heading">
        <div><h3>{title}</h3><p role="status">{filtered.length} of {incidents.length} tickets{searchTerm.trim() || statusFilter !== 'ALL' ? ' match your filters' : ''}</p></div>
        <div className="monthly-ticket-controls">
          <div className="monthly-filter-field"><label htmlFor={`${controlId}-search`}>Search tickets</label><div className="monthly-search-field">
            <Search size={16} aria-hidden="true" /><input id={`${controlId}-search`} type="search" placeholder="Request ID or any detail" value={searchTerm} onChange={e => { setSearchTerm(e.target.value); setCurrentPage(1); }} />
            {searchTerm && <button type="button" className="monthly-icon-button" aria-label="Clear ticket search" onClick={() => { setSearchTerm(''); setCurrentPage(1); }}><X size={16} aria-hidden="true" /></button>}
          </div></div>
          {statuses.length > 0 && <div className="monthly-filter-field"><label htmlFor={`${controlId}-status`}>Status</label><select id={`${controlId}-status`} value={statusFilter} onChange={e => { setStatusFilter(e.target.value); setCurrentPage(1); }}><option value="ALL">All statuses</option>{statuses.map(status => <option key={status} value={status}>{status}</option>)}</select></div>}
          <div className="monthly-filter-field"><label htmlFor={`${controlId}-size`}>Rows per page</label><select id={`${controlId}-size`} value={pageSize} onChange={e => { setPageSize(Number(e.target.value)); setCurrentPage(1); }}>{[10, 25, 50].map(size => <option key={size} value={size}>{size}</option>)}<option value={-1}>All</option></select></div>
          {saveAction}
        </div>
      </div>
      {saveError && <p className="monthly-error" role="alert">{saveError}</p>}
      {!incidents.length ? <p className="monthly-empty">{emptyMessage}</p> : <>
        <p className="monthly-table-hint">Scroll horizontally to view all columns. Select a column heading to sort.</p>
        <div className="monthly-report-scroll monthly-ticket-scroll" role="region" aria-label={`${title} table`} tabIndex={0}>
          <table className="monthly-records-table">
            <caption className="monthly-sr-only">{title}, with sortable columns</caption>
            <thead><tr><th scope="col" className="monthly-row-index">#</th>{columns.map((col, index) => {
              const isRevisedCol = col === 'Revised Root Cause Type' || col === 'Revised Identified Root Cause';
              return (
                <th
                  key={col}
                  scope="col"
                  className={`${index === 0 ? 'monthly-ticket-id' : ''} ${isRevisedCol ? 'col-header-revised' : ''}`.trim() || undefined}
                  aria-sort={sortCol === col ? sortDir === 'asc' ? 'ascending' : 'descending' : undefined}
                >
                  <button type="button" className="monthly-sort-button" onClick={() => { if (sortCol === col) setSortDir(dir => dir === 'asc' ? 'desc' : 'asc'); else { setSortCol(col); setSortDir('asc'); } setCurrentPage(1); }}>
                    {isLateFilingColumn(col) ? 'Late Filing' : col.replace(/\n/g, ' ')}{sortCol === col && (sortDir === 'asc' ? <ArrowUp size={14} aria-hidden="true" /> : <ArrowDown size={14} aria-hidden="true" />)}
                  </button>
                </th>
              );
            })}</tr></thead>
            <tbody>{paginated.map((inc, index) => <tr key={inc.requestId || index}>
              <td className="monthly-row-index">{start + index + 1}</td>
              {columns.map((col, columnIndex) => {
                const value = getRawValue(inc, col);
                if (col === 'Revised Root Cause Type' || col === 'Revised Identified Root Cause') {
                  if (!isMonthlyClosedTicket(inc)) return <td key={col}>—</td>;
                  return <EditableRevisedCell key={col} value={value} requestId={inc.requestId} field={col}
                    currentType={getRawValue(inc, 'Revised Root Cause Type')} saving={saving} onSave={isAdmin ? onUpdateIncident : undefined} />;
                }
                const normalized = col.toLowerCase();
                if (normalized.includes('request status') || normalized === 'status') {
                  const closed = isMonthlyClosedTicket(inc);
                  return <td key={col}><span className={`monthly-status monthly-status--${closed ? 'met' : 'info'}`}>{value || '—'}</span></td>;
                }
                if (normalized.includes('overdue status')) {
                  if (acceptable) return <td key={col}><span className="monthly-status monthly-status--met" title={inc.acceptableFirstResponseApproval ? 'First response exception verified and accepted by an administrator' : 'Accepted after-hours filing for a non-ISS department'}>{inc.acceptableFirstResponseApproval ? 'ACCEPTED (ADMIN)' : 'ACCEPTED (AFTER-HOURS)'}</span></td>;
                  const flag = value.trim().toLowerCase();
                  return <td key={col}><span className={`monthly-status monthly-status--${flag === 'true' ? 'below' : flag === 'false' ? 'met' : 'neutral'}`}>{flag === 'true' ? 'Overdue' : flag === 'false' ? 'On time' : 'Not specified'}</span></td>;
                }
                const long = /description|findings|resolution:|root.?cause|comments|remarks|details|lessons|if others|system\/application/.test(normalized);
                return <td key={col} className={columnIndex === 0 ? 'monthly-ticket-id' : long ? 'monthly-long-cell' : undefined}>{normalized.replace(/\s/g, '') === 'requestid' && value ? <RequestIdLink requestId={value} /> : value || '—'}</td>;
              })}
            </tr>)}</tbody>
          </table>
        </div>
        {!filtered.length && <div className="monthly-empty" role="status"><p>No tickets match your filters.</p><button type="button" className="monthly-secondary-button" onClick={resetFilters}>Clear filters</button></div>}
        {filtered.length > 0 && <div className="monthly-record-pagination">
          <span>Showing {start + 1}–{start + paginated.length} of {filtered.length} tickets</span>
          {totalPages > 1 && <div className="monthly-pagination-controls" aria-label="Ticket pagination">
            <button type="button" className="monthly-secondary-button" disabled={page <= 1} onClick={() => setCurrentPage(page - 1)}>Previous</button>
            <span>Page {page} of {totalPages}</span>
            <button type="button" className="monthly-secondary-button" disabled={page >= totalPages} onClick={() => setCurrentPage(page + 1)}>Next</button>
          </div>}
        </div>}
      </>}
    </section>
  );
}

function PowerBIReport({ label, iframeTitle, src }: typeof POWER_BI_TABS[number]) {
  const panel = useRef<HTMLElement>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isViewportExpanded, setIsViewportExpanded] = useState(false);
  const isExpanded = isFullscreen || isViewportExpanded;

  useEffect(() => {
    function syncFullscreen() {
      setIsFullscreen(document.fullscreenElement === panel.current);
    }
    document.addEventListener('fullscreenchange', syncFullscreen);
    return () => document.removeEventListener('fullscreenchange', syncFullscreen);
  }, []);

  useEffect(() => {
    if (!isViewportExpanded) return;
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') setIsViewportExpanded(false);
    }
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [isViewportExpanded]);

  async function toggleFullscreen() {
    const report = panel.current;
    if (!report) return;
    if (isViewportExpanded) {
      setIsViewportExpanded(false);
      return;
    }
    if (document.fullscreenElement === report) {
      await document.exitFullscreen();
      return;
    }
    try {
      await report.requestFullscreen();
    } catch {
      setIsViewportExpanded(true);
    }
  }

  return (
    <section ref={panel} className="monthly-panel monthly-powerbi" data-viewport-expanded={isViewportExpanded}>
      <div className="monthly-panel-heading">
        <h3>{label}</h3>
        <button type="button" className="monthly-secondary-button monthly-powerbi-fullscreen" onClick={toggleFullscreen}>
          {isExpanded ? <Minimize size={16} aria-hidden="true" /> : <Maximize size={16} aria-hidden="true" />}
          {isExpanded ? 'Exit full screen' : 'Full screen'}
        </button>
      </div>
      <div className="monthly-powerbi-frame">
        <iframe
          title={iframeTitle}
          src={src}
          allowFullScreen
        />
      </div>
    </section>
  );
}

export function MonthlyReportTable({
  data, onCellClick, routedIncidents, isAdmin = false, isPublicView = false, periodControl, headingLevel, exportAction,
  onUpdateIncident, onAddAcceptableFR, onTransferToSR, onTransferIncident, requestKind, onSaveReport, onSaveChanges,
  isArchived = false, saving = false, saveError,
}: MonthlyReportTableProps) {
  const [selectedTab, setActiveTab] = useState<TabId>('sla-dashboard');
  const activeTab = requestKind === 'sr' && POWER_BI_TABS.some(({ id }) => id === selectedTab) ? 'sla-dashboard' : selectedTab;
  const tabsId = useId();
  const tabButtons = useRef<(HTMLButtonElement | null)[]>([]);
  const allIncidents = routedIncidents?.length ? routedIncidents : data.allTickets ?? EMPTY_INCIDENTS;
  const acceptableFR = useMemo(() => filterAcceptableFirstResponse(allIncidents), [allIncidents]);
  const saveChanges = isAdmin && !isPublicView && onSaveChanges && (
    <button type="button" className="report-save-button" onClick={onSaveChanges}
      disabled={saving} aria-busy={saving}>
      {isArchived && !saving && <Check size={16} aria-hidden="true" />}
      <span aria-live="polite">{saving ? 'Saving…' : isArchived ? 'Changes saved' : 'Save changes'}</span>
    </button>
  );
  const tabs = [
    { id: 'sla-dashboard' as const, label: 'SLA dashboard', count: null, Icon: BarChart3 },
    { id: 'all-tickets' as const, label: 'All tickets', count: allIncidents.length, Icon: ClipboardList },
    { id: 'closed-tickets' as const, label: 'Closed tickets', count: data.closedTickets.length, Icon: FileCheck2 },
    { id: 'first-response' as const, label: 'Acceptable first response', count: acceptableFR.length, Icon: Clock3 },
    ...(requestKind === 'sr' ? [] : POWER_BI_TABS).map((tab) => ({ ...tab, count: null, Icon: BarChart3 })),
  ];

  return (
    <div className="monthly-report-module" id="monthly-report-canvas" data-public-view={isPublicView} data-active-tab={activeTab}>
      <ReportResultHeader
        className="monthly-module-header"
        title={requestKind ? `Monthly ${requestKind.toUpperCase()} SLA Report` : 'Monthly SLA Report'}
        icon="📊"
        headingLevel={isPublicView ? 2 : headingLevel}
        periodControl={periodControl}
        periodLabel={data.reportPeriod || (isPublicView ? 'Monthly review' : undefined)}
        actions={isAdmin && !isPublicView && (
          <>
            {onSaveReport && <ArchiveReportButton onArchive={onSaveReport} saving={saving} archived={isArchived} />}
            {exportAction}
          </>
        )}
      />
      {saveError && activeTab !== 'all-tickets' && <p className="monthly-error" role="alert">{saveError}</p>}
      {isAdmin && !isPublicView && (onAddAcceptableFR || onTransferToSR || onTransferIncident) && (
        <ReportTicketActions
          incidents={allIncidents}
          failedIds={data.technicianTotals.frFailedIds}
          reportName="monthly report"
          busy={saving}
          onApprove={onAddAcceptableFR}
          onTransferToSR={requestKind === 'sr' ? undefined : onTransferToSR}
          onTransfer={onTransferIncident}
          getTechnician={getTechnician}
          technicians={[...MONTHLY_DEFAULT_TECHNICIANS, ...(data.teamOrder ?? [])]}
        />
      )}
      <div className="monthly-module-tabs" role="tablist" aria-label="Monthly report sections">
        {tabs.map((tab, index) => (
          <button key={tab.id} ref={element => { tabButtons.current[index] = element; }} type="button" role="tab" id={`${tabsId}-${tab.id}`} aria-controls={`${tabsId}-panel-${tab.id}`} aria-selected={activeTab === tab.id} tabIndex={activeTab === tab.id ? 0 : -1} onClick={() => setActiveTab(tab.id)} onKeyDown={event => {
            let next: number;
            if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
            else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
            else if (event.key === 'Home') next = 0;
            else if (event.key === 'End') next = tabs.length - 1;
            else return;
            event.preventDefault(); setActiveTab(tabs[next].id); tabButtons.current[next]?.focus();
          }}><tab.Icon size={16} aria-hidden="true" /><span>{tab.label}</span>{tab.count !== null && <span className="monthly-tab-count">{tab.count}</span>}</button>
        ))}
      </div>
      {tabs.map(tab => <div key={tab.id} role="tabpanel" id={`${tabsId}-panel-${tab.id}`} aria-labelledby={`${tabsId}-${tab.id}`} hidden={activeTab !== tab.id} tabIndex={0}>
        {activeTab === tab.id && <>
          {tab.id === 'sla-dashboard' && <MonthlySLADashboard data={data} incidents={allIncidents} onCellClick={onCellClick} />}
          {tab.id === 'all-tickets' && (
            <EnhancedTicketGrid incidents={allIncidents} columns={requestKind === 'sr' ? MONTHLY_REQUEST_COLUMNS : ALL_TICKETS_COLUMNS} title={requestKind === 'sr' ? 'All service requests' : 'All incidents'}
              emptyMessage="No tickets found for this period." isAdmin={isAdmin && !isPublicView}
              onUpdateIncident={onUpdateIncident} saveAction={saveChanges} saveError={saveError} saving={saving} />
          )}
          {tab.id === 'closed-tickets' && (
            <EnhancedTicketGrid incidents={data.closedTickets} columns={requestKind === 'sr' ? MONTHLY_REQUEST_COLUMNS : CLOSED_TICKETS_COLUMNS} title={requestKind === 'sr' ? 'Closed service requests' : 'Closed incidents'} emptyMessage="No closed tickets found for this period." isAdmin={isAdmin && !isPublicView} onUpdateIncident={onUpdateIncident} />
          )}
          {tab.id === 'first-response' && (
            <EnhancedTicketGrid incidents={acceptableFR} columns={FIRST_RESPONSE_COLUMNS} title="Acceptable first response" emptyMessage="No accepted first-response exceptions for this period." isAdmin={isAdmin && !isPublicView} onUpdateIncident={onUpdateIncident} acceptable />
          )}
          {'src' in tab && <PowerBIReport {...tab} />}
        </>}
      </div>)}
    </div>
  );
}
