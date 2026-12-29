import { ArrowDownRight, ArrowUpRight, Check, Minus, Zap } from 'lucide-react';
import type { Ref } from 'react';
import type { WeeklyReportData, TeamSLAResult } from '@/types/sla';
import { RESOLUTION_RESPONSE, SLAPassRate } from './SLATableLabels';

type Drilldown = (title: string, incidentIds: string[]) => void;

export function WeeklySLACount({ count, title, ids, onOpen, failed = false }: {
  count: number;
  title: string;
  ids?: string[];
  onOpen?: Drilldown;
  failed?: boolean;
}) {
  if (!count || !ids?.length || !onOpen) return <>{count}</>;

  return (
    <button type="button" className={`weekly-sla-count${failed ? ' is-failed' : ''}`} onClick={() => onOpen(title, ids)}
      aria-label={`${title}, ${count} incident${count === 1 ? '' : 's'}`}>
      {count}
    </button>
  );
}

function SLACard({ title, result, previous, resolution = false, onCellClick, cardRef }: {
  title: string;
  result: TeamSLAResult;
  previous: number | null;
  resolution?: boolean;
  onCellClick?: Drilldown;
  cardRef?: Ref<HTMLElement>;
}) {
  const rate = result.slaPassRate;
  const difference = rate != null && previous != null ? Number((rate - previous).toFixed(2)) : null;
  const trend = difference == null || difference === 0 ? 'neutral' : difference > 0 ? 'up' : 'down';
  const TrendIcon = trend === 'up' ? ArrowUpRight : trend === 'down' ? ArrowDownRight : Minus;
  const Icon = resolution ? Check : Zap;

  return (
    <article ref={cardRef} className="weekly-sla-summary-card" aria-label={`${title} weekly summary`}>
      <div className="weekly-sla-summary-heading">
        <h3><span className={`weekly-sla-summary-icon${resolution ? ' is-resolution' : ''}`}><Icon size={18} aria-hidden="true" /></span>{title}</h3>
        <span className={`weekly-sla-trend is-${trend}`} title="Change in SLA pass rate in percentage points compared with last week">
          {difference == null ? 'No previous comparison' : (
            <>
              <TrendIcon size={14} aria-hidden="true" />
              <strong>{difference > 0 ? '+' : ''}{difference.toFixed(2)} pp</strong>{' '}
              <span>vs last week</span>
            </>
          )}
        </span>
      </div>
      <div className="weekly-sla-summary-body">
        <div><div className="weekly-sla-summary-rate"><SLAPassRate rate={rate} emptyLabel="-" /></div><p>Pass rate this week</p></div>
        <dl className="weekly-sla-summary-counts">
          <div><dt>Total</dt><dd><WeeklySLACount count={result.total} title={title} ids={result.incidentIds} onOpen={onCellClick} /></dd></div>
          <div className="is-passed"><dt>Passed</dt><dd><WeeklySLACount count={result.passed} title={`${title} Passed`} ids={result.passedIncidentIds} onOpen={onCellClick} /></dd></div>
          <div className="is-failed"><dt>Failed</dt><dd><WeeklySLACount count={result.failed} title={`${title} Failed`} ids={result.failedIncidentIds} onOpen={onCellClick} failed /></dd></div>
        </dl>
      </div>
    </article>
  );
}

export function WeeklySLASummary({ data, responseRef, resolutionRef, onCellClick }: {
  data: WeeklyReportData;
  responseRef?: Ref<HTMLElement>;
  resolutionRef?: Ref<HTMLElement>;
  onCellClick?: Drilldown;
}) {
  return (
    <section className="weekly-sla-summary" aria-label="Weekly SLA summary">
      <SLACard cardRef={responseRef} title="First Response" result={data.currentWeek.firstResponseTotal} previous={data.previousWeek.firstResponseTotal} onCellClick={onCellClick} />
      <SLACard cardRef={resolutionRef} title={RESOLUTION_RESPONSE} result={data.currentWeek.resolutionTimeTotal} previous={data.previousWeek.resolutionTimeTotal} onCellClick={onCellClick} resolution />
    </section>
  );
}
