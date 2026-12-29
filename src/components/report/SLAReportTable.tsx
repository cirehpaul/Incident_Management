'use client';

import React, { memo, useMemo, useRef, useState } from 'react';
import type { TeamSLAResult, WeeklyReportData } from '@/types/sla';
import type { Incident, RequestKind } from '@/types/incident';
import { saveReport, type StoredReport } from '@/lib/storage/report-storage';
import { formatWeeklyReportRange } from '@/lib/report/weekly-period';
import { ArchiveReportButton } from './ArchiveReportButton';
import { WeeklySLACount, WeeklySLASummary } from './WeeklySLASummary';
import { ReportTeamDisclosure, SLAMetricHeading, SLAPassRate } from './SLATableLabels';
import { ReportDetailsStrip } from './ReportDetailsStrip';
import { ReportImageExport } from './ReportImageExport';
import { ReportTicketActions } from './ReportTicketActions';
import { RequestKindSwitch } from './RequestKindSwitch';
import { ReportResultHeader } from './ReportResultHeader';
import { SLAObjectives } from './SLAObjectives';
import { ECS_SDS, ECS_ISS, ECS_HRAD, SDS_UNCLASSIFIED, ISS_UNCLASSIFIED, classifySlaReport, groupedReportOrder, summarizeTeamMetric, weeklyTeamBreakdown, previousTeamRate, type ReportTeamParent } from '@/lib/report/team-groups';
import type { ReportTicketAction } from '@/lib/report/ticket-edits';
import { splitRequests } from '@/lib/report/request-kind';
import { initialReportRequestKind, weeklyRequestView } from '@/lib/report/request-view';

interface SLAReportTableProps {
  data: WeeklyReportData;
  headingLevel?: 1 | 2;
  onCellClick?: (title: string, incidentIds: string[]) => void;
  routedIncidents?: Incident[];
  onSaveReport?: (report: StoredReport) => void;
  archiveId?: string;
  archiveSavedAt?: string;
  isPublicView?: boolean;
  periodControl?: React.ReactNode;
  onEditTicket?: (action: ReportTicketAction, requestId: string, technician?: string) => void;
  exportAction?: (data: WeeklyReportData, incidents: Incident[], kind: RequestKind) => React.ReactNode;
  requestKind?: RequestKind;
  onSwitchRequestKind?: (kind: RequestKind) => void;
  requestViews?: Record<RequestKind, WeeklyReportData>;
}

function WeeklyPassRateCell({ period, rate }: { period: 'current' | 'previous'; rate: number | null | undefined }) {
  return (
    <td data-period={period}>
      <SLAPassRate rate={rate} />
    </td>
  );
}

export const SLAReportTable = memo(function SLAReportTable({
  data: fullReport,
  headingLevel,
  onCellClick,
  routedIncidents: allIncidents,
  onSaveReport,
  archiveId,
  archiveSavedAt,
  isPublicView = false,
  periodControl,
  onEditTicket,
  exportAction,
  requestKind: selectedKind,
  onSwitchRequestKind,
  requestViews,
}: SLAReportTableProps) {
  const reportCardRef = useRef<HTMLDivElement>(null);
  const objectivesRef = useRef<HTMLDivElement>(null);
  const responseSummaryRef = useRef<HTMLElement>(null);
  const resolutionSummaryRef = useRef<HTMLElement>(null);
  const [isSaved, setIsSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [expanded, setExpanded] = useState<Partial<Record<ReportTeamParent, boolean>>>({});
  const [localKind, setLocalKind] = useState(() => initialReportRequestKind(allIncidents));
  const kind = selectedKind ?? localKind;
  const canSwitch = Boolean(onSwitchRequestKind || (!isPublicView && allIncidents));
  const routedIncidents = useMemo(() => canSwitch && allIncidents ? splitRequests(allIncidents)[kind] : allIncidents,
    [allIncidents, canSwitch, kind]);
  const data = useMemo(() => canSwitch
    ? requestViews?.[kind] ?? weeklyRequestView(fullReport, kind, routedIncidents ?? [], allIncidents ?? [])
    : fullReport, [canSwitch, requestViews, kind, fullReport, routedIncidents, allIncidents]);

  const handleSave = async () => {
    if (isPublicView || saving) return;
    setSaving(true);
    setIsSaved(false);
    setSaveError('');
    try {
      const report = await saveReport({
        id: archiveId,
        expectedSavedAt: archiveSavedAt,
        weeklyPublication: true,
        type: 'weekly',
        title: fullReport.reportTitle,
        period: fullReport.reportPeriod,
        reportData: fullReport,
        routedIncidents: allIncidents,
      });
      onSaveReport?.(report);
      if (report.publication !== 'updated') {
        setSaveError('The report was archived, but the live dashboard could not be updated. Archive it again to retry.');
        return;
      }
      setIsSaved(true);
      try {
        const channel = new BroadcastChannel('smac_report_updates');
        channel.postMessage({ type: 'report_published', reportType: 'weekly', id: report.id });
        channel.close();
      } catch { /* Other dashboard sessions refresh on focus or at their next poll. */ }
      setTimeout(() => setIsSaved(false), 4000);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Could not save the weekly report to the archive.');
    } finally {
      setSaving(false);
    }
  };

  const formattedDate = (() => {
    try {
      const d =
        typeof data.generatedAt === 'string'
          ? new Date(data.generatedAt)
          : data.generatedAt;
      return d.toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      });
    } catch {
      return '';
    }
  })();

  const frTotal = data.currentWeek.firstResponseTotal;
  const rtTotal = data.currentWeek.resolutionTimeTotal;
  const currentWeek = useMemo(() => classifySlaReport(data.currentWeek, routedIncidents), [data.currentWeek, routedIncidents]);
  const displayTeams = Array.from(new Set([...data.teamOrder, ...currentWeek.firstResponse.map((row) => row.teamName),
    ...currentWeek.resolutionTime.map((row) => row.teamName)]));
  const sds = useMemo(() => weeklyTeamBreakdown(data, routedIncidents), [data, routedIncidents]);
  const iss = useMemo(() => weeklyTeamBreakdown(data, routedIncidents, ECS_ISS), [data, routedIncidents]);
  const hrad = useMemo(() => weeklyTeamBreakdown(data, routedIncidents, ECS_HRAD), [data, routedIncidents]);
  const groups = { [ECS_SDS]: sds, [ECS_ISS]: iss, [ECS_HRAD]: hrad };

  function renderTeamRow(team: string, fr?: TeamSLAResult, rt?: TeamSLAResult, parent?: ReportTeamParent) {
    if (!fr || !rt) return null;
    const child = parent !== undefined && team !== parent;
    const frPrev = parent ? previousTeamRate(data.previousWeek, 'firstResponse', team, child, parent) : data.previousWeek.firstResponse[team];
    const rtPrev = parent ? previousTeamRate(data.previousWeek, 'resolutionTime', team, child, parent) : data.previousWeek.resolutionTime[team];
    const hasFrActivity = fr.total > 0;
    const hasRtActivity = rt.total > 0;
    return (
      <tr key={team} className={child ? 'report-subteam-row' : undefined}>
        <th className="td-weekly-team" scope="row">{parent && !child ? <ReportTeamDisclosure name={team} expanded={Boolean(expanded[parent])}
          onToggle={() => setExpanded((open) => ({ ...open, [parent]: !open[parent] }))} /> : team}</th>
        <td className="td-weekly-cell">
          {hasFrActivity ? <WeeklySLACount count={fr.total} title={`${team} — Total Tickets`} ids={fr.incidentIds} onOpen={onCellClick} /> : <span className="weekly-na-text">-</span>}
        </td>
        <td className={`td-weekly-cell ${hasFrActivity && fr.failed > 0 ? 'td-weekly-failed-breach' : ''}`}>
          {hasFrActivity ? <WeeklySLACount count={fr.failed} title={`${team} — First Response Failed`} ids={fr.failedIncidentIds} onOpen={onCellClick} failed /> : <span className="weekly-na-text">-</span>}
        </td>
        <td className="td-weekly-cell" data-sla-passed={fr.passed > 0}>
          {hasFrActivity ? <WeeklySLACount count={fr.passed} title={`${team} — First Response Passed`} ids={fr.passedIncidentIds} onOpen={onCellClick} /> : <span className="weekly-na-text">-</span>}
        </td>
        <WeeklyPassRateCell period="current" rate={hasFrActivity ? fr.slaPassRate : null} />
        <WeeklyPassRateCell period="previous" rate={frPrev} />
        <td className={`td-weekly-cell ${hasRtActivity && rt.failed > 0 ? 'td-weekly-failed-breach' : ''}`}>
          {hasRtActivity ? <WeeklySLACount count={rt.failed} title={`${team} — Resolution Response Failed`} ids={rt.failedIncidentIds} onOpen={onCellClick} failed /> : <span className="weekly-na-text">-</span>}
        </td>
        <td className="td-weekly-cell" data-sla-passed={rt.passed > 0}>
          {hasRtActivity ? <WeeklySLACount count={rt.passed} title={`${team} — Resolution Response Passed`} ids={rt.passedIncidentIds} onOpen={onCellClick} /> : <span className="weekly-na-text">-</span>}
        </td>
        <WeeklyPassRateCell period="current" rate={hasRtActivity ? rt.slaPassRate : null} />
        <WeeklyPassRateCell period="previous" rate={rtPrev} />
      </tr>
    );
  }

  const handleTicketEdit = (action: ReportTicketAction, id: string, technician?: string) => {
    onEditTicket?.(action, id, technician);
    setIsSaved(false);
  };
  const reportRange = formatWeeklyReportRange(data.reportPeriod || '');
  const period = data.reportPeriod || formattedDate || 'Current week';
  const reportPeriod = periodControl ?? <span className={isPublicView ? 'weekly-module-period' : 'report-result-period'}>{period}</span>;
  const resolutionLabel = canSwitch && kind === 'sr' ? 'Resolution Response SRs' : 'Resolution Response IRs';
  return (
    <div className="itsm-report-wrapper weekly-report-module" data-public-view={isPublicView}>
      <ReportResultHeader
        className="weekly-module-header"
        title={canSwitch ? `Weekly ${kind.toUpperCase()} SLA Report` : 'Weekly SLA Report'}
        icon="📅"
        headingLevel={headingLevel ?? (isPublicView ? 2 : 1)}
        periodControl={canSwitch ? <div className="report-request-controls">
          {reportPeriod}
          <RequestKindSwitch kind={kind} onSwitch={onSwitchRequestKind ?? setLocalKind} disabled={saving} />
        </div> : isPublicView ? reportPeriod : undefined}
        actions={!isPublicView && (
          <>
            <ArchiveReportButton onArchive={handleSave} saving={saving} archived={isSaved} />
            {exportAction?.(data, routedIncidents ?? [], kind)}
          </>
        )}
      />

      {saveError && <p className="admin-error" role="alert">{saveError}</p>}

      <ReportDetailsStrip {...reportRange} totalRecords={
        <WeeklySLACount count={frTotal.total} title="Total records" ids={frTotal.incidentIds} onOpen={onCellClick} />
      } additionalTotal={{
        label: resolutionLabel,
        value: <WeeklySLACount count={rtTotal.total} title={resolutionLabel} ids={rtTotal.incidentIds} onOpen={onCellClick} />,
      }}>
        <ReportImageExport
          sources={[
            ...(isPublicView ? [
              { panel: objectivesRef, title: 'Weekly SLA Objectives', filename: 'weekly-sla-objectives.png', cropToPanel: true },
            ] : []),
            { panel: responseSummaryRef, title: 'First Response', filename: 'weekly-first-response.png' },
            { panel: resolutionSummaryRef, title: 'Resolution Response', filename: 'weekly-resolution-response.png' },
            { panel: reportCardRef, title: 'Weekly SLA by Team', filename: 'weekly-sla-by-team.png' },
          ]}
          dialogTitle="Save Weekly SLA images"
          period={period}
        />
      </ReportDetailsStrip>

      <WeeklySLASummary
        data={data}
        responseRef={responseSummaryRef}
        resolutionRef={resolutionSummaryRef}
        onCellClick={onCellClick}
      />

      {!isPublicView && onEditTicket && routedIncidents && (
        <ReportTicketActions
          incidents={routedIncidents}
          failedIds={frTotal.failedIncidentIds}
          reportName="weekly report"
          busy={saving}
          requestKind={kind}
          onApprove={(id) => handleTicketEdit('accept-first-response', id)}
          onConvert={(id, destination) => handleTicketEdit(destination === 'sr' ? 'convert-to-sr' : 'convert-to-ir', id)}
          onTransfer={(id, technician) => handleTicketEdit('transfer', id, technician)}
          technicians={data.teamOrder}
        />
      )}

      <div className="weekly-report-scroll">
      <div className="itsm-dashboard-canvas" id="sla-report-canvas">
        {isPublicView && <p className="weekly-table-hint">Scroll across to see all columns. Technician names stay in view.</p>}
        <div ref={reportCardRef} className="weekly-report-card" id="weekly-closed-incident-report-card">
          {!isPublicView && <h2 className="weekly-admin-table-title">SLA by technician</h2>}
          <div
            className="weekly-table-responsive"
            tabIndex={0}
            role="region"
            aria-label="Weekly SLA table"
          >
            <table className="weekly-incident-table" aria-label="Weekly SLA results by technician">
              <colgroup><col className="weekly-team-column" /><col /></colgroup>
              <colgroup><col /><col /><col /><col /></colgroup>
              <colgroup><col /><col /><col /><col /></colgroup>
              <thead>
                <tr>
                  <th className="th-weekly-team" rowSpan={2} scope="col">
                    Technician
                  </th>
                  <th rowSpan={2} scope="col">Total Tickets</th>
                  <th className="th-weekly-fr" colSpan={4} scope="colgroup">
                    <SLAMetricHeading metric="response" />
                  </th>
                  <th className="th-weekly-rt" colSpan={4} scope="colgroup">
                    <SLAMetricHeading metric="resolution" />
                  </th>
                </tr>
                <tr className="tr-weekly-subcols">
                  <th className="th-sub-failed" scope="col">Failed</th>
                  <th className="th-sub-passed" scope="col">Passed</th>
                  <th scope="col" data-period="current">SLA Pass Rate<br />This week</th>
                  <th scope="col" data-period="previous">SLA Pass Rate<br />As of last week</th>
                  <th className="th-sub-failed" scope="col">Failed</th>
                  <th className="th-sub-passed" scope="col">Passed</th>
                  <th scope="col" data-period="current">SLA Pass Rate<br />This week</th>
                  <th scope="col" data-period="previous">SLA Pass Rate<br />As of last week</th>
                </tr>
              </thead>

              <tbody>
                {groupedReportOrder(displayTeams.map((teamName) => ({ teamName })), {
                  [ECS_SDS]: { teamName: ECS_SDS }, [ECS_ISS]: { teamName: ECS_ISS }, [ECS_HRAD]: { teamName: ECS_HRAD },
                }).flatMap(({ teamName }) => {
                  if (teamName !== ECS_SDS && teamName !== ECS_ISS && teamName !== ECS_HRAD) {
                    return renderTeamRow(teamName, currentWeek.firstResponse.find((row) => row.teamName === teamName),
                      currentWeek.resolutionTime.find((row) => row.teamName === teamName));
                  }
                  const group = groups[teamName];
                  if (!group) return [];
                  return [
                    renderTeamRow(teamName, summarizeTeamMetric(teamName, group.firstResponse), summarizeTeamMetric(teamName, group.resolutionTime), teamName),
                    ...(expanded[teamName] ? group.firstResponse.map((row: TeamSLAResult, i: number) => ({ row, resolution: group.resolutionTime[i] }))
                      .filter(({ row }: { row: TeamSLAResult }) => row.teamName !== SDS_UNCLASSIFIED && row.teamName !== ISS_UNCLASSIFIED)
                      .map(({ row, resolution }: { row: TeamSLAResult; resolution: TeamSLAResult }) => renderTeamRow(row.teamName, row, resolution, teamName)) : []),
                  ];
                })}

              </tbody>
              <tfoot>
                <tr className="weekly-total-row">
                  <th className="td-weekly-total-label" scope="row">Total</th>
                  <td><WeeklySLACount count={frTotal.total} title="Total Tickets" ids={frTotal.incidentIds} onOpen={onCellClick} /></td>
                  <td><WeeklySLACount count={frTotal.failed} title="Total — First Response Failed" ids={frTotal.failedIncidentIds} onOpen={onCellClick} failed /></td>
                  <td data-sla-passed={frTotal.passed > 0}><WeeklySLACount count={frTotal.passed} title="Total — First Response Passed" ids={frTotal.passedIncidentIds} onOpen={onCellClick} /></td>
                  <WeeklyPassRateCell period="current" rate={frTotal.slaPassRate} />
                  <WeeklyPassRateCell period="previous" rate={data.previousWeek.firstResponseTotal} />
                  <td><WeeklySLACount count={rtTotal.failed} title="Total — Resolution Response Failed" ids={rtTotal.failedIncidentIds} onOpen={onCellClick} failed /></td>
                  <td data-sla-passed={rtTotal.passed > 0}><WeeklySLACount count={rtTotal.passed} title="Total — Resolution Response Passed" ids={rtTotal.passedIncidentIds} onOpen={onCellClick} /></td>
                  <WeeklyPassRateCell period="current" rate={rtTotal.slaPassRate} />
                  <WeeklyPassRateCell period="previous" rate={data.previousWeek.resolutionTimeTotal} />
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      </div>
      </div>

      {isPublicView && <SLAObjectives label="Weekly SLA objectives" panelRef={objectivesRef} />}
    </div>
  );
});
