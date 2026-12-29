'use client';


import React, { useEffect, useId, useRef, useState } from 'react';
import { ANALYTICS_TOP_COUNT, type DistributionBar } from '@/types/ir-analytics';
import { AnalyticsClearButton } from '@/components/ui/AnalyticsClearButton';


export const CHART_COLORS = [
  '#1d4ed8', '#6d28d9', '#08764c', '#995900', '#b91c1c',
  '#03698b', '#9e2072', '#475569', '#a34213', '#3e701f',
  '#006e68', '#4d55ad', '#6b4f34', '#831843', '#356079',
];

export function analyticsChartColor(color: string) {
  return `color-mix(in srgb, ${color} var(--analytics-series-strength, 100%), #e5f2ff)`;
}
const HOVER_FILTER = 'brightness(var(--analytics-hover-brightness, .8))';

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

function countTicks(max: number): number[] {
  return Array.from(new Set([0, 1, 2, 3, 4].map(step => Math.round((step * max) / 4))));
}

function roundedCountTicks(max: number): number[] {
  const target = max / 4;
  const unit = 10 ** Math.floor(Math.log10(target));
  const scale = target / unit;
  const step = Math.max(1, unit * (scale >= 7.5 ? 10 : scale >= 3.5 ? 5 : scale >= 1.5 ? 2 : 1));
  return Array.from({ length: Math.floor(max / step) + 1 }, (_, index) => index * step);
}

function countBadgeWidth(label: string) {
  return label.length * 7 + 10;
}

function activateChartPoint(event: React.KeyboardEvent<SVGElement>, action: () => void) {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    action();
  }
}

function ChartPanel({ title, description, children, onClear, headingIcon, total }: {
  title: string; description?: string; children: React.ReactNode; onClear?: () => void;
  headingIcon?: React.ReactNode; total?: number;
}) {
  return (
    <section className="analytics-chart-card" aria-label={title} data-count-badges={total !== undefined || undefined}>
      <div className="analytics-panel-heading">
        <h3 className="analytics-chart-heading" tabIndex={-1}>{headingIcon}{title}</h3>
        {(total !== undefined || onClear) && (
          <div className="analytics-chart-tools">
            {total !== undefined && <span className="analytics-chart-total">{total.toLocaleString()} Total</span>}
            <AnalyticsClearButton onClear={onClear} />
          </div>
        )}
      </div>
      {description && <p className="analytics-chart-coverage">{description}</p>}
      {children}
    </section>
  );
}


interface BarChartProps {
  data: DistributionBar[];
  title: string;
  description?: string;
  colorMap?: Record<string, string>;
  onBarClick: (label: string) => void;
  selectedLabel?: string;
  onClear?: () => void;
  height?: number;
  cylindrical?: boolean;
  showCountBadges?: boolean;
  showAllBars?: boolean;
  headingIcon?: React.ReactNode;
  emptyMessage?: string;
}

export function BarChart({
  data,
  title,
  description,
  colorMap,
  onBarClick,
  selectedLabel,
  onClear,
  height = 210,
  cylindrical = false,
  showCountBadges = false,
  showAllBars = false,
  headingIcon,
  emptyMessage = 'No matching incidents to chart.',
}: BarChartProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [plotWidth, setPlotWidth] = useState(380);
  const [expanded, setExpanded] = useState(false);
  const plot = useRef<HTMLDivElement>(null);
  const gradient = useId();
  const breakdownId = useId();

  const nonEmpty = data.filter((entry) => entry.value > 0);
  const ranked = [...nonEmpty].sort((a, b) => b.value - a.value);
  const visibleCount = showAllBars ? ranked.length : ANALYTICS_TOP_COUNT;
  const others = ranked.slice(visibleCount);
  // Age ranges retain their natural order among the five highest counts.
  const leadingEntries = new Set(ranked.slice(0, visibleCount));
  const leading = nonEmpty.filter((entry) => leadingEntries.has(entry));
  const displayData = leading.map(({ label, value }) => ({ label, value, isOthers: false }));
  if (others.length) {
    displayData.push({ label: 'Others', value: others.reduce((sum, entry) => sum + entry.value, 0), isOthers: true });
  }
  const hasBars = displayData.length > 0;
  useEffect(() => {
    if (!plot.current) return;
    const observer = new ResizeObserver(([entry]) => {
      setPlotWidth(Math.max(240, Math.round(entry.contentRect.width)));
    });
    observer.observe(plot.current);
    return () => observer.disconnect();
  }, [hasBars]);

  const total = showCountBadges ? nonEmpty.reduce((sum, { value }) => sum + value, 0) : undefined;
  const panelProps = { title, description, onClear, headingIcon, total };
  if (!hasBars) {
    return (
      <ChartPanel {...panelProps}>
        <p className="analytics-chart-empty">{emptyMessage}</p>
      </ChartPanel>
    );
  }

  const maxVal = Math.max(...displayData.map((d) => d.value), 1);

  const maxLabel = maxVal.toLocaleString();
  const svgH = height;
  const padL = showCountBadges ? Math.max(36, maxLabel.length * 6 + 10) : 30;
  const padR = 12;
  const padT = showCountBadges ? 24 : 15;
  const minSlotWidth = showAllBars ? 96 : showCountBadges ? countBadgeWidth(maxLabel) + 4 : 0;
  const minPlotWidth = Math.max(240, padL + padR + displayData.length * minSlotWidth);
  const svgW = Math.max(plotWidth, minPlotWidth);
  const padB = 44;
  const chartW = svgW - padL - padR;
  const chartH = svgH - padT - padB;
  const slotWidth = chartW / displayData.length;
  const barW = cylindrical ? Math.min(46, slotWidth * .48) : Math.min(60, Math.max(16, slotWidth * .54));
  const angleLabels = slotWidth < 87;
  const labelLength = angleLabels ? 11 : Math.floor(slotWidth / 5.8);

  function activateBar(label: string, isOthers: boolean) {
    if (isOthers) {
      setExpanded((previous) => !previous);
    } else {
      setExpanded(false);
      onBarClick(label);
    }
  }

  return (
    <ChartPanel {...panelProps}>
      <div className="analytics-chart-plot" ref={plot}>
        <svg width="100%" height={height} viewBox={`0 0 ${svgW} ${svgH}`} style={{ minWidth: minPlotWidth }}
          role="group" aria-label={title}>
          {(showCountBadges ? roundedCountTicks(maxVal) : countTicks(maxVal)).map((val) => {
            const y = padT + chartH * (1 - val / maxVal);
            return (
              <g key={val}>
                <line className="analytics-chart-gridline" x1={padL} y1={y} x2={svgW - padR} y2={y} stroke="var(--ui-grid, rgba(255,255,255,0.06))" strokeWidth="1" strokeDasharray="3 3" />
                <text x={padL - 6} y={y + 3.5} textAnchor="end" fill="var(--ui-muted, #64748b)" fontSize="9.5" fontWeight="600">
                  {showCountBadges ? val.toLocaleString() : val}
                </text>
              </g>
            );
          })}
          {displayData.map((d, i) => {
            const x = padL + (i + .5) * slotWidth - barW / 2;
            const barHeight = d.value > 0 ? Math.max(showCountBadges ? 1 : 2, d.value / maxVal * chartH) : 0;
            const y = padT + chartH - barHeight;
            const cap = Math.min(4, barHeight / 2);
            const base = padT + chartH - cap;
            const baseColor = d.isOthers ? '#475569' : colorMap?.[d.label] ?? CHART_COLORS[i % CHART_COLORS.length];
            const color = analyticsChartColor(baseColor);
            const centerX = x + barW / 2;
            const countLabel = showCountBadges ? d.value.toLocaleString() : String(d.value);
            const badgeWidth = countBadgeWidth(countLabel);
            const light = `color-mix(in srgb, ${color} 72%, white)`;
            const fill = `url(#${gradient}-${i})`;
            const isSelected = !d.isOthers && d.label === selectedLabel;
            const isHov = hoveredIdx === i || isSelected;
            return (
              <g
                key={d.isOthers ? 'overflow' : `entry:${d.label}`}
                className="analytics-chart-point"
                role="button" tabIndex={0}
                aria-pressed={d.isOthers ? undefined : isSelected}
                aria-expanded={d.isOthers ? expanded : undefined}
                aria-controls={d.isOthers ? breakdownId : undefined}
                aria-label={`${d.label}: ${d.value}`}
                onClick={() => activateBar(d.label, d.isOthers)}
                onKeyDown={event => activateChartPoint(event, () => activateBar(d.label, d.isOthers))}
                onFocus={() => setHoveredIdx(i)} onBlur={() => setHoveredIdx(null)}
                onMouseEnter={() => setHoveredIdx(i)}
                onMouseLeave={() => setHoveredIdx(null)}
              >
                <title>{`${d.label}: ${d.value}`}</title>
                <rect x={padL + slotWidth * i} y={showCountBadges ? 0 : padT} width={slotWidth}
                  height={showCountBadges ? svgH : svgH - padT} fill="transparent" />
                <defs>
                  <linearGradient id={`${gradient}-${i}`} x2={cylindrical ? '1' : '0'} y2={cylindrical ? '0' : '1'}>
                    <stop offset="0%" stopColor={cylindrical ? color : light} />
                    {cylindrical && <stop offset="37%" stopColor={light} />}
                    <stop offset="100%" stopColor={cylindrical ? `color-mix(in srgb, ${color} 73%, #102033)` : color} />
                  </linearGradient>
                </defs>
                {cylindrical && barHeight > 0 ? (
                  <g className="analytics-cylinder" filter={isHov ? HOVER_FILTER : undefined}>
                    <path d={`M ${x} ${y + cap} H ${x + barW} V ${base} A ${barW / 2} ${cap} 0 0 1 ${x} ${base} Z`} fill={fill} />
                    <ellipse cx={x + barW / 2} cy={y + cap} rx={barW / 2} ry={cap} fill={light} />
                  </g>
                ) : <rect x={x} y={y} width={barW} height={barHeight} rx="4" fill={fill} filter={isHov ? HOVER_FILTER : undefined} />}
                {showCountBadges ? (
                  <g aria-hidden="true">
                    <rect x={centerX - badgeWidth / 2} y={y - 21} width={badgeWidth} height={17} rx={8.5} fill={baseColor} />
                    <text x={centerX} y={y - 12.5} dominantBaseline="central" textAnchor="middle"
                      fill="#fff" fontSize="10.5" fontWeight="750">
                      {countLabel}
                    </text>
                  </g>
                ) : (
                  <text x={centerX} y={y - 5} textAnchor="middle" fill="var(--ui-text, #f8fafc)"
                    fontSize={isHov ? '11.5' : '10.5'} fontWeight="800">
                    {countLabel}
                  </text>
                )}
                <text
                  className="analytics-chart-point-label"
                  x={x + barW / 2}
                  y={svgH - padB + 14}
                  textAnchor="middle"
                  fill={isHov ? 'var(--ui-link, #38bdf8)' : 'var(--ui-secondary, #94a3b8)'}
                  fontSize="10"
                  fontWeight={isHov || cylindrical ? '800' : '600'}
                  transform={angleLabels ? `rotate(-26, ${x + barW / 2}, ${svgH - padB + 14})` : undefined}
                >
                  {d.isOthers ? `Others ${expanded ? '▴' : '▾'}` : truncate(d.label, labelLength)}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      {others.length > 0 && (
        <ul id={breakdownId} className="analytics-chart-breakdown analytics-overflow-breakdown" aria-label="Others breakdown" hidden={!expanded}>
          {expanded && others.map(({ label, value }) => (
            <li key={label}>
              <button type="button" onClick={() => activateBar(label, false)}><span>{label}</span><strong>{value.toLocaleString()}</strong></button>
            </li>
          ))}
        </ul>
      )}
    </ChartPanel>
  );
}

