'use client';

import { Building2, CircleEllipsis, FileText, Layers3, Search, Server, ShieldCheck, UserRound, UsersRound } from 'lucide-react';
import { useId, useState, type CSSProperties, type ReactNode } from 'react';
import { AnalyticsClearButton } from '@/components/ui/AnalyticsClearButton';
import { ANALYTICS_TOP_COUNT, type DistributionBar } from '@/types/ir-analytics';

const COLORS = ['#2862e8', '#8b59ee', '#168e81', '#d97a08', '#df454b', '#0ba2ba'];
const OTHER_COLOR = '#64748b';
const PRIORITY_COLORS: Record<string, string> = {
  high: COLORS[0], medium: COLORS[1], 'not assigned': COLORS[2], low: COLORS[3], critical: COLORS[4],
};

type BreakdownField = 'department' | 'technician' | 'priority';
type BreakdownEntry = DistributionBar & { color: string; remainder?: DistributionBar[] };

interface SRBreakdownProps {
  field: BreakdownField;
  title: string;
  data: DistributionBar[];
  selectedLabel?: string;
  onSelect: (label: string) => void;
  onClear?: () => void;
  actions?: ReactNode;
}

function departmentIcon(label: string) {
  if (/isms/i.test(label)) return ShieldCheck;
  if (/hrad/i.test(label)) return UsersRound;
  if (/smac/i.test(label)) return Layers3;
  if (/iss/i.test(label)) return Server;
  if (/sds/i.test(label)) return FileText;
  return /unassigned/i.test(label) ? UserRound : Building2;
}

function initials(label: string) {
  return label.replace(/^ECS\s+/i, '').split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase();
}

export function SRBreakdown({ field, title, data, selectedLabel, onSelect, onClear, actions }: SRBreakdownProps) {
  const titleId = useId();
  const othersId = useId();
  const searchId = useId();
  const [expanded, setExpanded] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [search, setSearch] = useState('');
  const sorted = [...data].filter(entry => entry.value > 0).sort((a, b) => b.value - a.value);
  const total = sorted.reduce((sum, entry) => sum + entry.value, 0);
  const query = search.trim().toLowerCase();
  const matching = query ? sorted.filter(entry => entry.label.toLowerCase().includes(query)) : sorted;
  const limit = field !== 'department' && (showAll || query) ? matching.length : ANALYTICS_TOP_COUNT;
  const remainder = matching.slice(limit);
  const entries: BreakdownEntry[] = matching.slice(0, limit).map((entry, index) => ({
    ...entry,
    color: (field === 'priority' ? PRIORITY_COLORS[entry.label.toLowerCase()] : undefined) ?? COLORS[index % COLORS.length],
  }));
  if (remainder.length) entries.push({
    label: 'Others', value: remainder.reduce((sum, entry) => sum + entry.value, 0), color: OTHER_COLOR, remainder,
  });
  const maxValue = Math.max(1, ...entries.map(entry => entry.value));

  const points = entries.map(entry => {
    const share = entry.value / total * 100;
    const percentage = `${share.toFixed(1)}%`;
    const count = entry.value.toLocaleString();
    const ratio = entry.value / maxValue;
    const style = { '--sr-accent': entry.color, '--sr-ratio': ratio, '--sr-share': `${share}%` } as CSSProperties;
    const Icon = entry.remainder ? CircleEllipsis : departmentIcon(entry.label);
    const selected = !entry.remainder && selectedLabel === entry.label;
    return (
      <li key={entry.remainder ? 'overflow' : `entry:${entry.label}`}>
        <button type="button" className="sr-breakdown-point" style={style}
          aria-label={`${entry.label}: ${count} requests (${percentage})`}
          aria-pressed={entry.remainder ? undefined : selected}
          aria-expanded={entry.remainder ? expanded : undefined}
          aria-controls={entry.remainder ? othersId : undefined}
          title={entry.label}
          onClick={() => {
            if (entry.remainder) setExpanded(open => !open);
            else {
              setExpanded(false);
              onSelect(entry.label);
            }
          }}>
          {field === 'priority' ? (
            <>
              <span className="sr-priority-label"><span className="sr-breakdown-label">{entry.label}</span></span>
              <span className="sr-priority-values">
                <strong className="sr-breakdown-count">{count}</strong>
                <span className="sr-priority-share">{percentage}</span>
              </span>
              <span className="sr-breakdown-track" aria-hidden="true"><span className="sr-breakdown-fill" /></span>
            </>
          ) : (
            <>
              <span className="sr-breakdown-row-name" data-overflow={!!entry.remainder}>
                {field === 'technician' && !entry.remainder
                  ? <span className="sr-breakdown-initials" aria-hidden="true">{initials(entry.label)}</span>
                  : <Icon size={16} aria-hidden="true" />}
                <span className="sr-breakdown-label">{entry.label}</span>
              </span>
              <span className="sr-breakdown-track" aria-hidden="true">
                <span className="sr-breakdown-fill" />
                <span className="sr-breakdown-badge">{percentage}</span>
              </span>
              <strong className="sr-breakdown-count">{count}</strong>
            </>
          )}
        </button>
      </li>
    );
  });

  return (
    <section className="sr-breakdown-card" data-breakdown={field} aria-labelledby={titleId}>
      <div className="sr-breakdown-heading">
        <div className="sr-breakdown-title">
          <h3 id={titleId} tabIndex={-1}>{title}</h3>
          {field === 'department' && <span className="sr-breakdown-total">{total.toLocaleString()} total</span>}
          {field === 'priority' && <span className="sr-breakdown-total">{sorted.length} {sorted.length === 1 ? 'priority' : 'priorities'}</span>}
        </div>
        <div className="sr-breakdown-actions">
          {onClear && <AnalyticsClearButton onClear={onClear} />}
          {field === 'technician' && sorted.length > ANALYTICS_TOP_COUNT && (
            <button type="button" className="sr-panel-control" aria-pressed={showAll} onClick={() => {
              setShowAll(value => !value);
              setExpanded(false);
            }}>{showAll ? 'Show Top 5' : 'View All'}</button>
          )}
          {actions}
          {field === 'technician' && (
            <button type="button" className="sr-panel-control sr-panel-icon" aria-label="Search technicians"
              aria-expanded={showSearch} aria-controls={searchId} onClick={() => {
                setShowSearch(value => !value);
                setSearch('');
                setExpanded(false);
              }}><Search size={16} aria-hidden="true" /></button>
          )}
        </div>
      </div>
      {showSearch && <input type="search" className="sr-technician-search" id={searchId} value={search} autoFocus
        placeholder="Search technicians" aria-label="Search technicians" onChange={event => setSearch(event.target.value)} />}
      {entries.length === 0 ? <p className="sr-breakdown-empty">{query ? 'No technicians match your search.' : 'No matching service requests.'}</p> : (
        <div className="sr-breakdown-body">
          <ul className="sr-breakdown-list">{points}</ul>
        </div>
      )}
      {remainder.length > 0 && (
        <ul className="sr-breakdown-overflow" id={othersId} aria-label={`${title} Others breakdown`} hidden={!expanded}>
          {expanded && remainder.map(entry => (
            <li key={entry.label}>
              <button type="button" onClick={() => { setExpanded(false); onSelect(entry.label); }}>
                <span>{entry.label}</span><strong>{entry.value.toLocaleString()}</strong>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
