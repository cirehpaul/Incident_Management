'use client';

import { useEffect, useId, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowRight, ArrowUpRight, BarChart3, Building2, ChevronDown, Code2, Ellipsis,
  HardDrive, Lightbulb, Settings, Table2, Tags, TrendingUp, TriangleAlert, Wifi,
} from 'lucide-react';
import { AnalyticsClearButton } from '@/components/ui/AnalyticsClearButton';
import { computeIncidentTypeDistribution, computeStatusDistribution, getTicketStatusLabel } from '@/lib/ir-analytics/engine';
import { ANALYTICS_TOP_COUNT, type AgingCategory, type AgingDistributionRow, type NormalizedTicket } from '@/types/ir-analytics';

const RANGE_COLORS: Record<AgingCategory, string> = {
  '0-2d': '#347ce5', '3-6d': '#635ce4', '7-13d': '#e99a08', '14-29d': '#f17217',
  '30+d': '#df3c40', unknown: '#79879a', resolved: '#10a578',
};
const CATEGORY_COLORS = ['#2862e8', '#8956ec', '#0da779', '#d8790a', '#e7464a'];

interface Column {
  label: string;
  value: number;
  color: string;
  icon?: ReactNode;
  badge?: string;
  note?: string;
  critical?: boolean;
}

function DistributionPlot({ columns, title, selectedLabel, onSelect, aging, overflow }: {
  columns: Column[];
  title: string;
  selectedLabel?: string;
  onSelect: (index: number) => void;
  aging?: boolean;
  overflow?: { expanded: boolean; controls: string };
}) {
  const max = Math.max(1, ...columns.map(({ value }) => value));
  const ticks = Array.from(new Set([0, .25, .5, .75, 1].map((fraction) => Math.round(max * fraction))));

  return (
    <div className="ir-distribution-scroll">
      <div className="ir-distribution-plot" data-aging={aging || undefined} role="group" aria-label={title}
        style={{ '--column-count': columns.length } as CSSProperties}>
        <div className="ir-distribution-guides" aria-hidden="true">
          {ticks.map((tick) => (
            <div key={tick} className="ir-distribution-tick" style={{ bottom: `${tick / max * 100}%` }}>
              <span>{tick.toLocaleString()}</span>
            </div>
          ))}
        </div>
        {columns.map((column, index) => {
          const isOverflow = Boolean(overflow && index === columns.length - 1);
          return (
            <button key={isOverflow ? 'overflow' : column.label} type="button" className="ir-distribution-column"
              data-critical={column.critical || undefined} data-overflow={isOverflow || undefined}
              style={{ '--column-ratio': column.value / max, '--column-color': column.color } as CSSProperties}
              title={column.label} disabled={column.value === 0}
              aria-label={`${column.label}: ${column.value.toLocaleString()}${column.badge ? `, ${column.badge}` : ''}`}
              aria-pressed={isOverflow ? undefined : selectedLabel === column.label}
              aria-expanded={isOverflow ? overflow?.expanded : undefined} aria-controls={isOverflow ? overflow?.controls : undefined}
              onClick={() => onSelect(index)}>
              <span className="ir-distribution-slot" aria-hidden="true">
                {column.value > 0 && <span className="ir-distribution-bar" />}
                <span className="ir-distribution-count">
                  <strong>{column.value.toLocaleString()}</strong>
                  {column.badge && <span className="ir-distribution-badge">{column.badge}</span>}
                </span>
              </span>
              <span className="ir-distribution-key" aria-hidden="true">
                {column.icon && <span className="ir-distribution-icon">{column.icon}</span>}
                <span>{column.label.replace(/\//g, '/\u200b')}{isOverflow && <ChevronDown className="analytics-overflow-chevron" size={12} />}</span>
                {column.note && <small>{column.note}</small>}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function AgingDistributionCard({ rows, incidentTotal, includeResolved, selectedLabel, onSelect, onClear, onViewBacklog, onReview }: {
  rows: AgingDistributionRow[];
  incidentTotal: number;
  includeResolved: boolean;
  selectedLabel?: string;
  onSelect: (row: AgingDistributionRow) => void;
  onClear?: () => void;
  onViewBacklog?: () => void;
  onReview?: (ids: string[]) => void;
}) {
  const title = 'Aging & Inactivity Distribution';
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  const backlog = total - (rows.find(({ bucket }) => bucket === 'resolved')?.value ?? 0);
  const overdue = rows.find(({ bucket, value }) => bucket === '30+d' && value > 0);
  const columns = rows.map(({ bucket, label, value }) => ({
    label, value, color: RANGE_COLORS[bucket],
    critical: bucket === '30+d',
    badge: bucket === '30+d' && value > 0 ? 'Overdue' : undefined,
    note: bucket === '30+d' ? 'Critical' : bucket === '0-2d' ? 'Active' : undefined,
  }));

  return (
    <section className="analytics-chart-card ir-distribution-card" aria-label={title}>
      <div className="ir-distribution-heading">
        <div>
          <h3 tabIndex={-1}>{title}</h3>
          <p>{total.toLocaleString()} of {incidentTotal.toLocaleString()} incidents · {includeResolved ? 'All statuses' : 'Active workload'}</p>
        </div>
        <div className="ir-distribution-tools">
          {overdue && <span className="ir-distribution-warning"><TriangleAlert size={14} aria-hidden="true" />{Math.round(overdue.value / backlog * 100)}% aged 30+ days</span>}
          {onViewBacklog && (
            <button type="button" className="ir-distribution-action" onClick={onViewBacklog}>
              View Aging Backlog <ArrowUpRight size={14} aria-hidden="true" />
            </button>
          )}
          <AnalyticsClearButton onClear={onClear} />
        </div>
      </div>
      <DistributionPlot title={title} columns={columns} aging selectedLabel={selectedLabel} onSelect={(index) => onSelect(rows[index])} />
      {overdue && (
        <div className="ir-distribution-callout" data-callout="aging">
          <Lightbulb size={16} aria-hidden="true" />
          <span><strong>Action required.</strong> {overdue.value.toLocaleString()} {overdue.value === 1 ? 'active incident is' : 'active incidents are'} aged 30+ days.</span>
          {onReview && <button type="button" onClick={() => onReview(overdue.ids)}>Review tickets <ArrowRight size={15} aria-hidden="true" /></button>}
        </div>
      )}
    </section>
  );
}

function categoryIcon(label: string) {
  if (/software|application/i.test(label)) return Code2;
  if (/network|connect|internet/i.test(label)) return Wifi;
  if (/hardware|device/i.test(label)) return HardDrive;
  if (/operat/i.test(label)) return Settings;
  if (/facility|facilities|environment/i.test(label)) return Building2;
  return Tags;
}

function CategoryTicketCount({ label, count, ids, onViewTickets }: {
  label: string;
  count: number;
  ids: string[];
  onViewTickets: (category: string, ids: string[]) => void;
}) {
  const previewId = useId();
  const [preview, setPreview] = useState<{ host: Element; style: CSSProperties } | null>(null);
  const visibleIds = ids.slice(0, 5);
  const remaining = ids.length - visibleIds.length;

  function showPreview(anchor: HTMLElement) {
    const bounds = anchor.getBoundingClientRect();
    const left = Math.min(window.innerWidth - 8, Math.max(bounds.right, 264));
    const vertical = bounds.top > window.innerHeight / 2
      ? { bottom: window.innerHeight - bounds.top }
      : { top: bounds.bottom };
    setPreview({ host: anchor.closest('.public-dashboard') ?? document.body, style: { left, ...vertical } });
  }

  useEffect(() => {
    if (!preview) return;
    const close = () => setPreview(null);
    const dismiss = (event: KeyboardEvent) => { if (event.key === 'Escape') close(); };
    window.addEventListener('keydown', dismiss);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('keydown', dismiss);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [preview]);

  return (
    <span className="ir-category-ticket-count" onMouseEnter={(event) => showPreview(event.currentTarget)}
      onMouseLeave={() => setPreview(null)}>
      <button type="button" aria-label={`View ${count.toLocaleString()} ${count === 1 ? 'ticket' : 'tickets'} for ${label}`}
        aria-describedby={preview ? previewId : undefined}
        onFocus={(event) => showPreview(event.currentTarget)} onBlur={() => setPreview(null)}
        onClick={() => { setPreview(null); onViewTickets(label, ids); }}>
        {count.toLocaleString()}
      </button>
      {preview && createPortal(
        <span id={previewId} role="tooltip" className="ir-category-ticket-preview" style={preview.style}>
          <strong>Ticket preview</strong>
          <span>{visibleIds.join(', ')}{remaining > 0 && ` · +${remaining.toLocaleString()} more`}</span>
        </span>, preview.host,
      )}
    </span>
  );
}

export function IncidentCategoryCard({ tickets, selectedLabel, onSelect, onClear, onViewTickets }: {
  tickets: NormalizedTicket[];
  selectedLabel?: string;
  onSelect: (label: string) => void;
  onClear?: () => void;
  onViewTickets?: (category: string, ids: string[]) => void;
}) {
  const title = 'Incident Category Distribution';
  const breakdownId = useId();
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const [statusFilter, setStatusFilter] = useState('');
  const [expanded, setExpanded] = useState(false);
  const statuses = useMemo(() => computeStatusDistribution(tickets).map(({ label }) => label), [tickets]);
  const status = statuses.includes(statusFilter) ? statusFilter : '';
  const rows = useMemo(() => computeIncidentTypeDistribution(status
    ? tickets.filter((ticket) => getTicketStatusLabel(ticket).toLowerCase() === status.toLowerCase())
    : tickets), [tickets, status]);
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  const leading = rows[0];
  const others = rows.slice(ANALYTICS_TOP_COUNT);
  const percentage = (value: number) => `${(value / total * 100).toFixed(1)}%`;
  const columns: Column[] = rows.slice(0, ANALYTICS_TOP_COUNT).map(({ label, value }, index) => {
    const Icon = categoryIcon(label);
    return { label, value, color: CATEGORY_COLORS[index], icon: <Icon size={17} />, badge: percentage(value) };
  });
  if (others.length > 0) {
    const value = others.reduce((sum, row) => sum + row.value, 0);
    columns.push({ label: 'Others', value, color: '#687789', icon: <Ellipsis size={17} />, badge: percentage(value) });
  }

  function selectCategory(label: string) {
    setExpanded(false);
    onSelect(label);
  }

  return (
    <section className="analytics-chart-card ir-distribution-card" aria-label={title}>
      <div className="ir-distribution-heading">
        <div><h3 tabIndex={-1}>{title}</h3><p>Total incidents by classification</p></div>
        <div className="ir-distribution-tools" data-category-tools>
          <div className="ir-distribution-modes" role="group" aria-label="Incident category view">
            <button type="button" aria-pressed={view === 'chart'} onClick={() => setView('chart')}><BarChart3 size={14} aria-hidden="true" />Chart</button>
            <button type="button" aria-pressed={view === 'table'} onClick={() => setView('table')}><Table2 size={14} aria-hidden="true" />Table</button>
          </div>
          <select aria-label="Filter by Status" value={status} onChange={(event) => { setStatusFilter(event.target.value); setExpanded(false); }}>
            <option value="">Filter by Status</option>
            {statuses.map((label) => <option key={label} value={label}>{label}</option>)}
          </select>
          <AnalyticsClearButton onClear={onClear} />
        </div>
      </div>
      {!leading ? <p className="analytics-chart-empty">No matching incidents.</p> : view === 'table' ? (
        <div className="ir-distribution-table-wrap">
          <table className="ir-distribution-table" aria-label="Incident counts by category">
            <thead><tr><th scope="col">Category</th><th scope="col">Incidents</th><th scope="col">Share</th></tr></thead>
            <tbody>{rows.map(({ label, value, ids }) => (
              <tr key={label}>
                <th scope="row"><button type="button" aria-pressed={selectedLabel === label} onClick={() => selectCategory(label)}>{label}</button></th>
                <td>{ids?.length && onViewTickets
                  ? <CategoryTicketCount label={label} count={value} ids={ids} onViewTickets={onViewTickets} />
                  : value.toLocaleString()}</td>
                <td>{percentage(value)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      ) : (
        <>
          <DistributionPlot title={title} columns={columns} selectedLabel={selectedLabel}
            overflow={others.length ? { expanded, controls: breakdownId } : undefined}
            onSelect={(index) => {
              if (others.length && index === ANALYTICS_TOP_COUNT) setExpanded((current) => !current);
              else selectCategory(columns[index].label);
            }} />
          {others.length > 0 && (
            <ul className="analytics-chart-breakdown analytics-overflow-breakdown" id={breakdownId} aria-label="Other incident categories" hidden={!expanded}>
              {expanded && others.map(({ label, value }) => (
                <li key={label}><button type="button" onClick={() => selectCategory(label)}><span>{label}</span><strong>{value.toLocaleString()}</strong></button></li>
              ))}
            </ul>
          )}
        </>
      )}
      {leading && (
        <div className="ir-distribution-callout">
          <TrendingUp size={16} aria-hidden="true" />
          <span><strong>Top category.</strong> {leading.label} accounts for {percentage(leading.value)} of incidents shown.</span>
        </div>
      )}
    </section>
  );
}
