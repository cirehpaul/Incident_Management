'use client';

import React, { useState, useMemo, useCallback, useId } from 'react';
import { ChevronDown } from 'lucide-react';
import { AnalyticsDashboardHeader } from './AnalyticsDashboardHeader';
import type {
  NormalizedTicket,
  IRDashboardFilters,
  IRChartSelection,
  IRWorkload,
  TechRankMode,
} from '@/types/ir-analytics';
import { ANALYTICS_TOP_COUNT, DEFAULT_FILTERS, NOT_ASSIGNED_DEPARTMENT } from '@/types/ir-analytics';
import {
  applyFilters,
  computeSummaryStats,
  computeMonthlyTrend,
  computeStatusDistribution,
  computeDepartmentDistribution,
  computeAgingDistribution,
  computeTechnicianRankings,
  convertIncidentsToNormalizedTickets,
  mergeAnalyticsSnapshots,
} from '@/lib/ir-analytics/engine';
import { toValidDate } from '@/lib/aging/calculator';
import { latestMonthlyRequestRows } from '@/lib/monthly/request-view';
import { normalizeReportRequestId } from '@/lib/report/ticket-edits';
import { getRequestKind } from '@/lib/report/request-kind';
import type { Incident } from '@/types/incident';
import type { StoredReport } from '@/lib/storage/report-storage';
import { IncidentOverviewCharts } from '@/components/ui/IncidentOverviewCharts';
import { AnalyticsClearButton } from '@/components/ui/AnalyticsClearButton';
import { IRSummaryCards } from './SummaryCards';
import { IRFilterBar } from './FilterBar';
import { analyticsChartColor } from './Charts';
import { AgingDistributionCard, IncidentCategoryCard } from './IRDistributions';

interface AnalyticsReport {
  id: string;
  title: string;
  period: string;
  routedIncidents?: Incident[];
  reportData?: { generatedAt?: Date | string };
  savedAt?: string;
  serverSavedAt?: string;
}

export interface IRAnalyticsDashboardProps {
  agingReports: AnalyticsReport[];
  monthlyReports: (AnalyticsReport & {
    reportData: { allTickets?: Incident[]; closedTickets?: Incident[] };
  })[];
  legacyReports: StoredReport[];
  isLoading: boolean;
  hasLoadError: boolean;
  dashboardSwitcher?: React.ReactNode;
  onViewAgingBacklog?: () => void;
  onReviewAgingTickets?: (ids: string[]) => void;
  onViewCategoryTickets?: (category: string, ids: string[]) => void;
}

const FILTER_KEYS = Object.keys(DEFAULT_FILTERS) as (keyof IRDashboardFilters)[];
const TECHNICIAN_RANK_COLORS = ['#2862e8', '#994fe6', '#6358df', '#1c9ca3', '#e59416'];
const DEPARTMENT_RANK_COLORS = ['#2862e8', '#6358df', '#1c9ca3', '#e59416', '#df454b'];
const OTHER_RANK_COLOR = '#8894a6';
type ClearPanel = 'toolbar' | 'trend' | 'status' | 'aging' | 'categories' | 'technicians' | 'departments';

export function IRAnalyticsDashboard({
  agingReports,
  monthlyReports,
  legacyReports,
  isLoading,
  hasLoadError,
  dashboardSwitcher,
  onViewAgingBacklog,
  onReviewAgingTickets,
  onViewCategoryTickets,
}: IRAnalyticsDashboardProps) {
  const [filters, setFilters] = useState<IRDashboardFilters>(DEFAULT_FILTERS);
  const [techRankMode, setTechRankMode] = useState<TechRankMode>('resolved');
  const [chartSelection, setChartSelection] = useState<IRChartSelection | null>(null);
  const [clearPanel, setClearPanel] = useState<ClearPanel>('toolbar');
  const [showFilters, setShowFilters] = useState(false);

  const tickets = useMemo(() => {
    const sources: { snapshotTime: number; tickets: NormalizedTicket[] }[] = [];
    const sourceIds = new Set<string>();
    const referenceDate = new Date();
    const serviceIds = new Set(latestMonthlyRequestRows([...monthlyReports, ...agingReports])
      .filter(ticket => getRequestKind(ticket) === 'sr').map(ticket => normalizeReportRequestId(ticket.requestId)));

    function addSource(report: AnalyticsReport, type: StoredReport['type'], incidents: Incident[] | undefined) {
      if (!Array.isArray(incidents) || incidents.length === 0) return;
      const rows = incidents.filter(ticket => getRequestKind(ticket) === 'ir' &&
        !serviceIds.has(normalizeReportRequestId(String(ticket.requestId ?? ''))));
      if (!rows.length) return;
      const id = `${type}:${report.id || report.period}`;
      if (sourceIds.has(id)) return;
      try {
        sources.push({
          snapshotTime: (toValidDate(report.reportData?.generatedAt) ?? toValidDate(report.savedAt))?.getTime() ?? 0,
          tickets: convertIncidentsToNormalizedTickets(rows, id, referenceDate),
        });
        sourceIds.add(id);
      } catch (error) {
        console.warn('Could not read incident analytics for ' + type + ' report:', error);
      }
    }

    for (const report of monthlyReports) {
      const incidents = [report.routedIncidents, report.reportData.allTickets, report.reportData.closedTickets]
        .find((rows) => rows?.length);
      addSource(report, 'monthly', incidents);
    }
    for (const report of agingReports) {
      addSource(report, 'aging', report.routedIncidents);
    }
    for (const report of legacyReports) {
      if (report && !report.privateOnly) addSource(report, report.type, report.routedIncidents);
    }

    return mergeAnalyticsSnapshots(sources);
  }, [agingReports, monthlyReports, legacyReports]);

  const canonicalTickets = useMemo(() => tickets.filter((t) => t.isCanonicalTicket), [tickets]);

  const filteredTickets = useMemo(() => {
    return applyFilters(canonicalTickets, filters, chartSelection);
  }, [canonicalTickets, filters, chartSelection]);

  const summary = useMemo(
    () => computeSummaryStats(canonicalTickets.length, filteredTickets, filters.inactivityThreshold),
    [canonicalTickets.length, filteredTickets, filters.inactivityThreshold]
  );

  const irTrend = useMemo(() => computeMonthlyTrend(filteredTickets, 'createdDate'), [filteredTickets]);
  const statusDist = useMemo(() => computeStatusDistribution(filteredTickets).map(({ label, value }) => ({
    label, count: value,
  })), [filteredTickets]);
  const deptDist = useMemo(() => computeDepartmentDistribution(filteredTickets), [filteredTickets]);
  const unassignedByTechnician = useMemo(() => {
    const counts = new Map<string, number>();
    for (const { department, technician } of filteredTickets) {
      if (department !== NOT_ASSIGNED_DEPARTMENT) continue;
      counts.set(technician, (counts.get(technician) ?? 0) + 1);
    }
    return Array.from(counts).sort(([nameA, countA], [nameB, countB]) => countB - countA || nameA.localeCompare(nameB));
  }, [filteredTickets]);
  const agingDist = useMemo(() => computeAgingDistribution(filteredTickets, filters.includeResolved), [filteredTickets, filters.includeResolved]);
  const techRankings = useMemo(() => computeTechnicianRankings(filteredTickets, filters.inactivityThreshold), [filteredTickets, filters.inactivityThreshold]);
  const total = summary.totalUniqueTickets;

  const technicians = useMemo(() => Array.from(new Set(canonicalTickets.map((t) => t.technician))).filter(Boolean).sort(), [canonicalTickets]);
  const incidentTypes = useMemo(() => Array.from(new Set(canonicalTickets.map((t) => t.incidentType))).filter(Boolean).sort(), [canonicalTickets]);
  const departments = useMemo(() => Array.from(new Set(canonicalTickets.map((t) => t.department))).filter(Boolean).sort(), [canonicalTickets]);
  const statuses = useMemo(() => computeStatusDistribution(canonicalTickets).map(({ label }) => label).sort(), [canonicalTickets]);

  const activeFilterCount = FILTER_KEYS.filter((key) => filters[key] !== DEFAULT_FILTERS[key]).length;
  const canClear = activeFilterCount > 0 || chartSelection !== null || techRankMode !== 'resolved';
  const panelsWithSelection: Record<ClearPanel, boolean> = {
    toolbar: true,
    trend: chartSelection?.chart === 'trend' && irTrend.some(({ label }) => label === chartSelection.label),
    status: Boolean(filters.status || filters.workload),
    aging: chartSelection?.chart === 'aging',
    categories: Boolean(filters.incidentType),
    technicians: Boolean(filters.technician) || techRankMode !== 'resolved',
    departments: Boolean(filters.department) && deptDist.length > 0,
  };
  const clearLocation = canClear ? (panelsWithSelection[clearPanel] ? clearPanel : 'toolbar') : null;

  const handleCardClick = useCallback((workload: IRWorkload) => {
    setClearPanel('status');
    setFilters((f) => ({ ...f, status: '', workload: workload === f.workload ? '' : workload }));
  }, []);

  function toggleChartSelection(selection: IRChartSelection) {
    setClearPanel(selection.chart);
    setChartSelection((current) => current?.chart === selection.chart && current.label === selection.label ? null : selection);
  }

  function clearSelections() {
    setClearPanel('toolbar');
    setChartSelection(null);
    setFilters(DEFAULT_FILTERS);
    setTechRankMode('resolved');
  }

  function clearFor(panel: ClearPanel) {
    return clearLocation === panel ? clearSelections : undefined;
  }

  const sortedRankings = useMemo(() => {
    const copy = [...techRankings];
    switch (techRankMode) {
      case 'resolved': copy.sort((a, b) => b.resolved - a.resolved); break;
      case 'assigned': copy.sort((a, b) => b.assigned - a.assigned); break;
      case 'resolutionRate': copy.sort((a, b) => (b.resolutionRate ?? -1) - (a.resolutionRate ?? -1)); break;
      case 'aging': copy.sort((a, b) => b.stagnantTickets - a.stagnantTickets); break;
    }
    return copy.map((r, i) => ({ ...r, rank: i + 1 }));
  }, [techRankings, techRankMode]);

  if ((isLoading || hasLoadError) && tickets.length === 0) {
    return (
      <div id="ir-analytics-container">
        <AnalyticsDashboardHeader incidentCount={null} hasIncidents={false}
          onToggleFilters={() => setShowFilters((v) => !v)}
          showFilters={false} activeFilterCount={0} switcher={dashboardSwitcher} />
        {isLoading && <div style={{ textAlign: 'center', padding: '80px 20px', color: 'var(--ui-secondary, #94a3b8)' }}>
        <div style={{ fontSize: '36px', marginBottom: '14px' }}>⏳</div>
        <p style={{ fontSize: '15px', fontWeight: 600, color: 'var(--ui-muted, #64748b)' }}>
          Loading incident analytics from reporting modules…
        </p>
        </div>}
      </div>
    );
  }

  if (canonicalTickets.length === 0) {
    return (
      <div id="ir-analytics-container">
        <AnalyticsDashboardHeader
          switcher={dashboardSwitcher}
          incidentCount={0}
          hasIncidents={false}
          onClear={canClear ? clearSelections : undefined}
          showFilters={showFilters}
          onToggleFilters={() => setShowFilters((v) => !v)}
          activeFilterCount={activeFilterCount}
        />
        <div className="public-report-state"
          style={{
            background: 'var(--glass-panel, linear-gradient(145deg, var(--ui-surface, #0d1a2e), var(--ui-inset, #091426)))',
            border: '2px dashed var(--ui-panel-border, var(--ui-border))',
            borderRadius: '20px',
            padding: '72px 24px',
            textAlign: 'center',
            marginTop: '24px',
          }}
        >
          <div style={{ fontSize: '56px', marginBottom: '18px' }}>📊</div>
          <h3 style={{ fontSize: '20px', fontWeight: 800, color: 'var(--ui-text, #f8fafc)', marginBottom: '10px' }}>
            No Published Reports Available
          </h3>
          <p style={{ fontSize: '13px', color: 'var(--ui-muted, #64748b)', maxWidth: '480px', margin: '0 auto 24px', lineHeight: 1.8 }}>
            This public dashboard aggregates analytics from published reports with incident details.
            Publish a report in the administrator workspace to populate live incident analytics here.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div id="ir-analytics-container">
      <AnalyticsDashboardHeader
        switcher={dashboardSwitcher}
        incidentCount={total}
        hasIncidents
        onClear={clearFor('toolbar')}
        showFilters={showFilters}
        onToggleFilters={() => setShowFilters((v) => !v)}
        activeFilterCount={activeFilterCount}
      />
      <div id="analytics-advanced-filters" hidden={!showFilters}>
        {showFilters && (
          <IRFilterBar
            filters={filters}
            onChange={(next) => {
              setClearPanel('toolbar');
              if (!next.includeResolved && chartSelection?.chart === 'aging' && chartSelection.bucket === 'resolved') {
                setChartSelection(null);
              }
              setFilters(next);
            }}
            technicians={technicians}
            incidentTypes={incidentTypes}
            departments={departments}
            statuses={statuses}
            activeFilterCount={activeFilterCount}
          />
        )}
      </div>
      <IRSummaryCards stats={summary} filters={filters} onCardClick={handleCardClick} />
      <SectionDivider label="Performance & Department Distribution" />
      <div className="analytics-ranking-grid">
        <TopTechniciansCard
          rankings={sortedRankings}
          rankMode={techRankMode}
          inactivityThreshold={filters.inactivityThreshold}
          onRankModeChange={(mode) => {
            setClearPanel('technicians');
            setTechRankMode(mode);
          }}
          onTechClick={(tech) => {
            setClearPanel('technicians');
            setFilters((f) => ({ ...f, technician: tech === f.technician ? '' : tech }));
          }}
          onClear={clearFor('technicians')}
          activeTech={filters.technician}
        />
        <DepartmentRankingCard
          data={deptDist}
          total={total}
          unassignedByTechnician={unassignedByTechnician}
          onDeptClick={(dept) => {
            setClearPanel('departments');
            setFilters((f) => ({ ...f, department: dept === f.department ? '' : dept }));
          }}
          onClear={clearFor('departments')}
          activeDept={filters.department}
        />
      </div>
      <div className="analytics-chart-grid">
        <AgingDistributionCard
          rows={agingDist}
          incidentTotal={total}
          includeResolved={filters.includeResolved}
          selectedLabel={chartSelection?.chart === 'aging' ? chartSelection.label : undefined}
          onSelect={({ label, bucket }) => toggleChartSelection({ chart: 'aging', label, bucket })}
          onClear={clearFor('aging')}
          onViewBacklog={onViewAgingBacklog}
          onReview={onReviewAgingTickets}
        />
        <IncidentCategoryCard
          tickets={filteredTickets}
          selectedLabel={filters.incidentType || undefined}
          onViewTickets={onViewCategoryTickets}
          onSelect={(label) => {
            setClearPanel('categories');
            setFilters((current) => ({ ...current, incidentType: current.incidentType === label ? '' : label }));
          }}
          onClear={clearFor('categories')}
        />
      </div>
      <SectionDivider label="Analytics Overview" />
      <IncidentOverviewCharts trend={irTrend} statuses={statusDist} compact incidentTotal={total}
        selectedMonth={chartSelection?.chart === 'trend' ? chartSelection.label : undefined}
        onMonthSelect={(label) => toggleChartSelection({ chart: 'trend', label })}
        onStatusSelect={(label) => {
          setClearPanel('status');
          setFilters((current) => ({ ...current, workload: '', status: current.status === label ? '' : label }));
        }}
        onClearTrend={clearFor('trend')}
        onClearStatus={clearFor('status')}
      />
      <style>{`
        @keyframes slideDown {
          from { opacity: 0; transform: translateY(-8px); }
          to { opacity: 1; transform: translateY(0); }
        }
      `}</style>
    </div>
  );
}

function SectionDivider({ label }: { label: string }) {
  return <h2 className="analytics-section-title">{label}</h2>;
}

function RankingRow({ rank, label, initials, value, comparison, width, color, selected = false, disclosure, onClick }: {
  rank?: number;
  label: string;
  initials?: string;
  value: number | string;
  comparison?: string;
  width: number;
  color: string;
  selected?: boolean;
  disclosure?: { expanded: boolean; controls: string };
  onClick: () => void;
}) {
  const isOverflow = rank === undefined;
  return (
    <button type="button" className={isOverflow ? 'analytics-ranking-row analytics-ranking-others' : 'analytics-ranking-row'}
      style={{ '--ranking-accent': analyticsChartColor(color) } as React.CSSProperties}
      aria-pressed={disclosure ? undefined : selected}
      aria-expanded={disclosure?.expanded} aria-controls={disclosure?.controls} onClick={onClick}>
      <span className="analytics-ranking-marker">
        {isOverflow ? <ChevronDown size={14} aria-hidden="true" /> : <span className="analytics-ranking-index">{rank}</span>}
        {initials && <span className="analytics-ranking-initials" aria-hidden="true">{initials}</span>}
      </span>
      <span className="analytics-ranking-main">
        <span className="analytics-ranking-name">
          {label}{disclosure && !isOverflow && <ChevronDown className="analytics-overflow-chevron" size={14} aria-hidden="true" />}
        </span>
        <span className="analytics-ranking-track" aria-hidden="true"><span style={{ width: `${width}%` }} /></span>
      </span>
      <span className="analytics-ranking-values">
        <strong>{typeof value === 'number' ? value.toLocaleString() : value}</strong>
        {comparison && <span className="analytics-ranking-note">{comparison}</span>}
      </span>
    </button>
  );
}

function RankingOverflow({ value, comparison, width, children }: {
  value: number | string;
  comparison?: string;
  width: number;
  children: React.ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const breakdownId = useId();

  return (
    <>
      <RankingRow label="Others" value={value} comparison={comparison} width={width} color={OTHER_RANK_COLOR}
        disclosure={{ expanded, controls: breakdownId }} onClick={() => setExpanded((previous) => !previous)} />
      <div id={breakdownId} className="analytics-overflow-breakdown" hidden={!expanded}>{expanded && children}</div>
    </>
  );
}

function TopTechniciansCard({ rankings, rankMode, inactivityThreshold, onRankModeChange, onTechClick, activeTech, onClear }: {
  rankings: ReturnType<typeof computeTechnicianRankings>;
  rankMode: TechRankMode;
  inactivityThreshold: number;
  onRankModeChange: (mode: TechRankMode) => void;
  onTechClick: (tech: string) => void;
  activeTech?: string;
  onClear?: () => void;
}) {
  const top = rankings.slice(0, ANALYTICS_TOP_COUNT);
  const others = rankings.slice(ANALYTICS_TOP_COUNT);
  const isRate = rankMode === 'resolutionRate';
  const rankedValue = (row: (typeof rankings)[number]) => {
    switch (rankMode) {
      case 'resolved': return row.resolved;
      case 'assigned': return row.assigned;
      case 'resolutionRate': return row.resolutionRate ?? 0;
      case 'aging': return row.stagnantTickets;
    }
  };
  const othersAssigned = others.reduce((sum, row) => sum + row.assigned, 0);
  const othersResolved = others.reduce((sum, row) => sum + row.resolved, 0);
  const othersValue = isRate
    ? (othersAssigned ? othersResolved / othersAssigned * 100 : 0)
    : others.reduce((sum, row) => sum + rankedValue(row), 0);
  const max = isRate ? 100 : Math.max(othersValue, ...top.map(rankedValue), 1);
  const modeLabels: Record<TechRankMode, string> = {
    resolved: 'incidents resolved',
    assigned: 'incidents assigned',
    resolutionRate: 'resolution rate',
    aging: `stagnant incidents (${inactivityThreshold}d+)`,
  };
  const modeOptions = [
    { key: 'resolved', label: 'Resolved' },
    { key: 'assigned', label: 'Assigned' },
    { key: 'resolutionRate', label: 'Rate' },
    { key: 'aging', label: 'Stagnant' },
  ] as const;
  const renderRow = (row: (typeof rankings)[number]) => {
    const value = rankedValue(row);
    const initials = row.technician.trim().split(/\s+/).slice(0, 2).map((word) => Array.from(word)[0]).join('').toUpperCase();
    return <RankingRow key={row.technician} rank={row.rank} label={row.technician}
      initials={initials}
      value={isRate ? formatPercentage(value, 100) : value}
      width={value / max * 100}
      selected={activeTech === row.technician}
      color={TECHNICIAN_RANK_COLORS[(row.rank - 1) % TECHNICIAN_RANK_COLORS.length]}
      onClick={() => onTechClick(row.technician)} />;
  };

  return (
    <section className="analytics-ranking-card" data-ranking="technicians" aria-label="Technician performance">
      <div className="analytics-ranking-heading">
        <div><h3 tabIndex={-1}>Top Technicians</h3><p>Ranked by {modeLabels[rankMode]}</p></div>
        <div className="analytics-ranking-tools">
          <div className="analytics-rank-modes" role="group" aria-label="Rank technicians by">
            {modeOptions.map(({ key, label }) => (
              <button key={key} type="button" className="analytics-rank-mode" aria-pressed={rankMode === key}
                onClick={() => onRankModeChange(key)}>{label}</button>
            ))}
          </div>
          <AnalyticsClearButton onClear={onClear} />
        </div>
      </div>
      {top.map(renderRow)}
      {others.length > 0 && (
        <RankingOverflow key={rankMode} value={isRate ? formatPercentage(othersResolved, othersAssigned) : othersValue}
          width={othersValue / max * 100}>{others.map(renderRow)}</RankingOverflow>
      )}
      {rankings.length === 0 && <p className="analytics-chart-empty">No matching incidents to rank.</p>}
    </section>
  );
}

function formatPercentage(count: number, total: number) {
  return total ? `${(count / total * 100).toFixed(1)}%` : '—';
}

function DepartmentRankingCard({ data, total, unassignedByTechnician, onDeptClick, activeDept, onClear }: {
  data: { label: string; value: number; ids?: string[] }[];
  total: number;
  unassignedByTechnician: [string, number][];
  onDeptClick: (dept: string) => void;
  activeDept?: string;
  onClear?: () => void;
}) {
  const breakdownId = useId();
  const [unassignedExpanded, setUnassignedExpanded] = useState(false);
  const top = data.slice(0, ANALYTICS_TOP_COUNT);
  const others = data.slice(ANALYTICS_TOP_COUNT);
  const othersValue = others.reduce((sum, item) => sum + item.value, 0);
  const max = Math.max(othersValue, ...top.map(item => item.value), 1);
  const renderRow = (item: (typeof data)[number], index: number) => {
    const unassigned = item.label === NOT_ASSIGNED_DEPARTMENT;
    return (
      <React.Fragment key={item.label}>
        <RankingRow rank={index + 1} label={item.label} value={item.value}
          comparison={formatPercentage(item.value, total)}
          width={item.value / max * 100}
          color={DEPARTMENT_RANK_COLORS[index % DEPARTMENT_RANK_COLORS.length]}
          selected={activeDept === item.label}
          disclosure={unassigned ? { expanded: unassignedExpanded, controls: breakdownId } : undefined}
          onClick={unassigned ? () => setUnassignedExpanded((current) => !current) : () => onDeptClick(item.label)} />
        {unassigned && (
          <div id={breakdownId} className="analytics-overflow-breakdown" hidden={!unassignedExpanded}>
            {unassignedExpanded && (
              <>
                <p className="analytics-ranking-note analytics-unassigned-heading">Incidents without a department, by technician</p>
                <ul className="analytics-unassigned-list">
                  {unassignedByTechnician.map(([technician, count]) => (
                    <li key={technician}><span>{technician}</span><strong>{count.toLocaleString()}</strong></li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
      </React.Fragment>
    );
  };

  return (
    <section className="analytics-ranking-card" aria-label="Incidents by department">
      <div className="analytics-ranking-heading">
        <div><h3 tabIndex={-1}>Incidents by Department</h3><p>Ranked by incident volume</p></div>
        <div className="analytics-ranking-tools">
          <span className="analytics-department-count">{data.length.toLocaleString()} {data.length === 1 ? 'department' : 'departments'}</span>
          <AnalyticsClearButton onClear={onClear} />
        </div>
      </div>
      {top.map(renderRow)}
      {others.length > 0 && (
        <RankingOverflow value={othersValue} comparison={formatPercentage(othersValue, total)} width={othersValue / max * 100}>
          {others.map((item, index) => renderRow(item, top.length + index))}
        </RankingOverflow>
      )}
      {data.length === 0 && <p className="analytics-chart-empty">No matching incidents to rank.</p>}
    </section>
  );
}
