import { Check, ChevronDown, Zap } from 'lucide-react';
import { SLA_PASS_RATE_TARGET } from '@/types/sla';

type SLAMetric = 'response' | 'resolution';
export const RESOLUTION_RESPONSE = 'Resolution Response';

const METRIC_HEADINGS = {
  response: { Icon: Zap, label: 'First Response' },
  resolution: { Icon: Check, label: RESOLUTION_RESPONSE },
};

export function SLAMetricHeading({ metric }: { metric: SLAMetric }) {
  const { Icon, label } = METRIC_HEADINGS[metric];
  return (
    <span className="sla-metric-heading">
      <Icon size={15} aria-hidden="true" />
      {label}
    </span>
  );
}

export function ReportTeamDisclosure({ name, expanded, onToggle }: { name: string; expanded: boolean; onToggle: () => void }) {
  return (
    <button type="button" className="report-team-disclosure" aria-expanded={expanded} onClick={onToggle}>
      {name}<ChevronDown size={14} aria-hidden="true" />
    </button>
  );
}

export function SLAPassRate({ rate, fractionDigits = 2, className, emptyLabel }: {
  rate: number | null | undefined;
  fractionDigits?: 1 | 2;
  className?: string;
  emptyLabel?: string;
}) {
  if (rate != null && Number.isFinite(rate)) {
    const met = rate >= SLA_PASS_RATE_TARGET;
    return (
      <span className={className ? `sla-pass-rate ${className}` : 'sla-pass-rate'} data-sla-result={met ? 'met' : 'below'}
        title={`${met ? 'Target met' : 'Below target'} (${SLA_PASS_RATE_TARGET}%)`}>
        {`${rate.toFixed(fractionDigits)}%`}
      </span>
    );
  }

  if (emptyLabel !== undefined) {
    return <span className={className} title="No tickets to evaluate">{emptyLabel}</span>;
  }

  return (
    <span className="sla-missing-rate">
      <span className="sla-missing-rate-dash" aria-hidden="true">—</span>
      <em className="sla-missing-rate-label">No ticket file.</em>
    </span>
  );
}

