'use client';

import React, { useRef, useState, useMemo, useEffect, useCallback, useId } from 'react';
import { ChartColumn, Flame, NotebookText, Trash2, Edit2, Check, X } from 'lucide-react';
import type { AgingReportData, AgingRemarksRow, AgingBucket, RemarksTableData, HighImpactIncident, AgingSLARow, TeamAgingResult } from '@/types/aging';
import type { Incident } from '@/types/incident';
import { AGING_BUCKET_ORDER, AGING_BUCKET_LABELS } from '@/types/aging';
import { buildRemarksTableData, filterOpenIncidents, getAutomaticRemarksTeam } from '@/lib/aging/calculator';
import { removeAgingRemarksTicket } from '@/lib/aging/report';
import { saveAgingSnapshot } from '@/lib/aging/snapshot';
import { fetchDepartmentMappings } from '@/lib/api/client';
import { DEFAULT_DEPARTMENT_MAPPINGS } from '@/lib/departments/mappings';
import { RequestIdLink } from '@/components/report/RequestIdLink';
import { ReportTeamDisclosure, SLAMetricHeading, SLAPassRate } from '@/components/report/SLATableLabels';
import { ReportImageExport } from '@/components/report/ReportImageExport';
import { SLAObjectives } from '@/components/report/SLAObjectives';

import { ReportResultHeader } from '@/components/report/ReportResultHeader';
import { ArchiveReportButton } from '@/components/report/ArchiveReportButton';
import { HighImpactInput } from '@/components/aging/HighImpactInput';
import { ReportTicketActions } from '@/components/report/ReportTicketActions';
import { RequestKindSwitch } from '@/components/report/RequestKindSwitch';
import type { RequestKind } from '@/types/incident';
import { splitRequests } from '@/lib/report/request-kind';
import { agingRequestView, initialReportRequestKind, selectAgingRemarks } from '@/lib/report/request-view';
import { normalizeReportRequestId, type ReportTicketAction } from '@/lib/report/ticket-edits';
import { ECS_SDS, ECS_ISS, ECS_HRAD, SDS_UNCLASSIFIED, ISS_UNCLASSIFIED, agingTeamSlaRows, agingTeamDistribution, groupedReportOrder, previousTeamRate, previousTeamAgingCount, type ReportTeamParent } from '@/lib/report/team-groups';

interface AgingReportTableProps {
  data: AgingReportData;
  onCellClick?: (title: string, incidentIds: string[]) => void;
  routedIncidents?: Incident[];
  onSaveReport?: (data: AgingReportData) => void;
  onUpdateRemarksRow?: (
    requestId: string,
    recentUpdate: string,
    responsibleOrDependency?: string,
    department?: string,
    lastUpdated?: string,
    updatedBy?: string,
    isUnsaved?: boolean
  ) => void;
  accountName?: string;
  isPublicView?: boolean;
  periodControl?: React.ReactNode;
  headingLevel?: 1 | 2;
  exportAction?: (data: AgingReportData, incidents: Incident[], kind: RequestKind) => React.ReactNode;
  requestKind?: RequestKind;
  onSwitchRequestKind?: (kind: RequestKind) => void;
  onEditTicket?: (action: ReportTicketAction, requestId: string, technician?: string) => void;
}

const DATE_SPLIT_REGEX = /(\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?(?:[ \t]*-[ \t]*)?)/g;
const IS_DATE_PATTERN = /^\d{1,2}\/\d{1,2}(?:\/\d{2,4})?(?:[ \t]*-[ \t]*)?$/;

function renderSingleColorUpdateText(text: string) {
  if (!text) return null;
  const readableText = text.replace(/\r\n?/g, '\n').replace(
    /([.!?;])[ \t]+(?=\d{1,2}\/\d{1,2}(?:\/\d{2,4})?[ \t]*-)/g,
    '$1\n\n'
  );
  const parts = readableText.split(DATE_SPLIT_REGEX);

  return parts.map((part, idx) => {
    if (part && IS_DATE_PATTERN.test(part.trim())) {
      return (
        <span
          key={idx}
          className="aging-update-date"
        >
          {part.trim()}
        </span>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

export function AgingReportTable({
  data: fullReport,
  onCellClick,
  routedIncidents: allIncidents,
  onSaveReport,
  onUpdateRemarksRow,
  accountName = 'System User',
  isPublicView = false,
  periodControl,
  headingLevel,
  exportAction,
  onEditTicket,
  requestKind: selectedKind,
  onSwitchRequestKind,
}: AgingReportTableProps) {
  const reportRef = useRef<HTMLDivElement>(null);
  const slaPanelRef = useRef<HTMLElement>(null);
  const distributionPanelRef = useRef<HTMLElement>(null);
  const objectivesRef = useRef<HTMLDivElement>(null);
  const assignmentDepartment = useRef<HTMLSelectElement>(null);
  const distributionHeadingId = useId();
  const [slaExpanded, setSlaExpanded] = useState<Partial<Record<ReportTeamParent, boolean>>>({});
  const [agingExpanded, setAgingExpanded] = useState<Partial<Record<ReportTeamParent, boolean>>>({});
  const [isSaved, setIsSaved] = useState(false);
  const [localKind, setLocalKind] = useState(() => initialReportRequestKind(allIncidents));
  const kind = selectedKind ?? localKind;
  const isServiceRequestView = kind === 'sr';
  const canSwitch = Boolean(onSwitchRequestKind || (!isPublicView && allIncidents));
  const routedIncidents = useMemo(() => canSwitch && allIncidents ? splitRequests(allIncidents)[kind] : allIncidents,
    [allIncidents, canSwitch, kind]);
  const data = useMemo(() => canSwitch
    ? agingRequestView(fullReport, kind, routedIncidents ?? [], allIncidents ?? [])
    : fullReport, [canSwitch, fullReport, kind, routedIncidents, allIncidents]);
  const visibleIds = useMemo(() => data === fullReport ? undefined
    : new Set(routedIncidents?.map(ticket => normalizeReportRequestId(ticket.requestId))), [data, fullReport, routedIncidents]);
  const [incidentTab, setActiveTabState] = useState<'aging' | 'remarks' | 'high-impact'>(() => {
    if (typeof window !== 'undefined') {
      try {
        const stored = sessionStorage.getItem('smac_active_report_tab');
        if (stored === 'aging' || stored === 'remarks' || stored === 'high-impact') return stored;
      } catch { }
    }
    return 'aging';
  });
  const activeTab = isServiceRequestView ? 'aging' : incidentTab;

  const setActiveTab = useCallback((tab: 'aging' | 'remarks' | 'high-impact') => {
    if (isServiceRequestView) return;
    setActiveTabState(tab);
    if (typeof window !== 'undefined') {
      try {
        sessionStorage.setItem('smac_active_report_tab', tab);
      } catch { }
    }
  }, [isServiceRequestView]);

  const [highImpactIncidents, setHighImpactIncidents] = useState<HighImpactIncident[]>(
    () => fullReport.highImpactIncidents || []
  );

  useEffect(() => {
    if (fullReport.highImpactIncidents) {
      setHighImpactIncidents(fullReport.highImpactIncidents);
    }
  }, [fullReport.highImpactIncidents]);
  const visibleHighImpact = visibleIds
    ? highImpactIncidents.filter(ticket => visibleIds.has(normalizeReportRequestId(ticket.requestId))) : highImpactIncidents;

  const [editingHighImpactId, setEditingHighImpactId] = useState<string | null>(null);
  const [editingHighImpactNote, setEditingHighImpactNote] = useState<string>('');
  const [editingAssignmentId, setEditingAssignmentId] = useState<string | null>(null);
  useEffect(() => {
    if (editingAssignmentId) assignmentDepartment.current?.focus();
  }, [editingAssignmentId]);

  const [deptMappings, setDeptMappings] = useState<Record<string, string[]>>(DEFAULT_DEPARTMENT_MAPPINGS);
  const [availableDepartments, setAvailableDepartments] = useState<string[]>(Object.keys(DEFAULT_DEPARTMENT_MAPPINGS));

  const [savedRows, setSavedRows] = useState<Record<string, AgingRemarksRow>>({});
  const committedRemarks = useRef<RemarksTableData | null>(null);

  const [unsavedEdits, setUnsavedEdits] = useState<
    Record<
      string,
      {
        department?: string;
        responsibleOrDependency?: string;
        recentUpdate?: string;
      }
    >
  >({});

  const [savingRows, setSavingRows] = useState<Record<string, boolean>>({});
  const [isBulkSaving, setIsBulkSaving] = useState(false);
  const [isSavingReport, setIsSavingReport] = useState(false);
  const isSavingRemarks = isBulkSaving || isSavingReport || Object.values(savingRows).some(Boolean);

  const [toastMessage, setToastMessage] = useState<{
    text: string;
    type: 'success' | 'error' | 'info';
  } | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [teamFilter, setTeamFilter] = useState('ALL');
  const [severityFilter, setSeverityFilter] = useState<'ALL' | 'critical' | 'high' | 'moderate' | 'low'>('ALL');
  const [onlyUnsavedFilter, setOnlyUnsavedFilter] = useState(false);
  const [sortBy, setSortBy] = useState<'aging-desc' | 'aging-asc' | 'id-asc' | 'dept-asc' | 'recent-update'>('aging-desc');
  const [pageSize, setPageSize] = useState<number>(25);
  const [currentPage, setCurrentPage] = useState<number>(1);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = setTimeout(() => setToastMessage(null), 4500);
    return () => clearTimeout(timer);
  }, [toastMessage]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, deptFilter, teamFilter, severityFilter, onlyUnsavedFilter, sortBy, pageSize]);

  const loadBackendData = useCallback(async () => {
    try {
      const mappingsRes = await fetchDepartmentMappings();

      if (mappingsRes && mappingsRes.mappings) {
        setDeptMappings(mappingsRes.mappings);
        const depts =
          mappingsRes.departments && mappingsRes.departments.length > 0
            ? mappingsRes.departments
            : Object.keys(mappingsRes.mappings);
        setAvailableDepartments(depts);
      }

    } catch (err) {
      console.warn('Could not load backend metadata:', err);
    }
  }, []);

  useEffect(() => {
    loadBackendData();

    let bc: BroadcastChannel | null = null;
    try {
      if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
        bc = new BroadcastChannel('smac_reports_sync');
        bc.onmessage = () => {
          loadBackendData();
        };
      }
    } catch { }

    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'smac_report_last_saved') {
        loadBackendData();
      }
    };
    window.addEventListener('storage', handleStorage);

    return () => {
      window.removeEventListener('storage', handleStorage);
      if (bc) bc.close();
    };
  }, [loadBackendData]);

  const normalizeResponsibleTeam = useCallback((resp: string | undefined): string => {
    const raw = (resp || '').trim();
    if (!raw) return '';

    const validSubTeams = ['ISS MT', 'ISS Binondo', 'SDS', 'POS DB', 'ECS HRAD', 'ISMS Support', 'PSD', 'HR'];
    if (validSubTeams.includes(raw)) return raw;

    const lower = raw.toLowerCase();
    if (raw === 'ISS' || raw === 'ECS ISS' || raw === 'ISS Makati') return 'ISS MT';
    if (lower === 'ecs sds') return 'SDS';
    if (lower === 'ecs admin' || lower === 'hr admin' || lower === 'hrad' || lower === 'admin') return 'ECS HRAD';
    if (lower === 'ecs isms support') return 'ISMS Support';
    if (lower === 'ecs psd') return 'PSD';
    if (lower === 'ecs hr') return 'HR';
    if (lower === 'pos db' || lower.includes('pos')) return 'POS DB';

    return raw;
  }, []);

  const getAllowedTeams = useCallback((_deptName?: string): string[] => {
    return ['ISS MT', 'ISS Binondo', 'SDS', 'POS DB', 'ECS HRAD', 'ISMS Support', 'PSD', 'HR'];
  }, []);

  const remarksData = useMemo(() => {
    let baseTable = fullReport.remarksTable;
    if (!baseTable || baseTable.rows.length === 0) {
      if (allIncidents && allIncidents.length > 0) {
        baseTable = buildRemarksTableData(
          allIncidents,
          new Date(fullReport.asOf || fullReport.generatedAt),
          fullReport.reportPeriod
        );
      }
    }

    if (!baseTable) {
      return {
        createdOn: '',
        periodFrom: '',
        periodTo: '',
        totalRecords: 0,
        rows: [],
      };
    }

    if (!committedRemarks.current) {
      committedRemarks.current = { ...baseTable, rows: baseTable.rows.map(row => ({ ...row, isUnsaved: false })) };
    }
    const mergedRows: AgingRemarksRow[] = baseTable.rows.map((row) => {
      const saved = savedRows[row.requestId];
      let dept = saved?.department ?? row.department;
      let resp = saved?.responsibleOrDependency ?? row.responsibleOrDependency;
      let update = saved?.recentUpdate ?? row.recentUpdate;
      let lastUpdated = saved?.lastUpdated ?? row.lastUpdated;
      let updatedBy = saved?.updatedBy ?? row.updatedBy;
      let isUnsaved = false;

      const localEdit = unsavedEdits[row.requestId];
      if (localEdit) {
        if (localEdit.department !== undefined) dept = localEdit.department;
        if (localEdit.responsibleOrDependency !== undefined) resp = localEdit.responsibleOrDependency;
        if (localEdit.recentUpdate !== undefined) update = localEdit.recentUpdate;
        isUnsaved = true;
      }

      resp = getAutomaticRemarksTeam(row.category) ?? normalizeResponsibleTeam(resp);

      return {
        ...row,
        department: dept,
        responsibleOrDependency: resp,
        recentUpdate: update,
        lastUpdated,
        updatedBy,
        isUnsaved,
      };
    });

    return {
      ...baseTable,
      rows: mergedRows,
      totalRecords: mergedRows.length,
    };
  }, [
    fullReport.remarksTable,
    fullReport.asOf,
    fullReport.generatedAt,
    fullReport.reportPeriod,
    allIncidents,
    savedRows,
    unsavedEdits,
    normalizeResponsibleTeam,
  ]);
  const visibleRemarks = useMemo(() => selectAgingRemarks(remarksData, visibleIds) ?? remarksData, [remarksData, visibleIds]);

  const updateAsOfDate = useMemo(() => {
    if (remarksData.periodTo) {
      const d = new Date(remarksData.periodTo);
      if (!isNaN(d.getTime())) {
        const mm = String(d.getMonth() + 1).padStart(2, '0');
        const dd = String(d.getDate()).padStart(2, '0');
        const yyyy = d.getFullYear();
        return `${mm}/${dd}/${yyyy}`;
      }
      const match = remarksData.periodTo.match(/(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/);
      if (match) {
        return `${match[1].padStart(2, '0')}/${match[2].padStart(2, '0')}/${match[3].length === 2 ? '20' + match[3] : match[3]}`;
      }
    }
    const dateObj = data.asOf ? new Date(data.asOf) : new Date(data.generatedAt);
    if (!isNaN(dateObj.getTime())) {
      const mm = String(dateObj.getMonth() + 1).padStart(2, '0');
      const dd = String(dateObj.getDate()).padStart(2, '0');
      const yyyy = dateObj.getFullYear();
      return `${mm}/${dd}/${yyyy}`;
    }
    return new Date().toLocaleDateString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric' });
  }, [remarksData.periodTo, data.asOf, data.generatedAt]);

  const handleDepartmentChange = (row: AgingRemarksRow, newDept: string) => {
    if (isPublicView) return;
    const currentResp = unsavedEdits[row.requestId]?.responsibleOrDependency ?? row.responsibleOrDependency;
    setUnsavedEdits((prev) => ({
      ...prev,
      [row.requestId]: {
        ...prev[row.requestId],
        department: newDept,
        isUnsaved: true,
      },
    }));

    if (onUpdateRemarksRow) {
      onUpdateRemarksRow(
        row.requestId,
        unsavedEdits[row.requestId]?.recentUpdate ?? row.recentUpdate,
        currentResp,
        newDept,
        row.lastUpdated,
        row.updatedBy,
        true
      );
    }
  };

  const handleResponsibleChange = (row: AgingRemarksRow, newTeam: string) => {
    if (isPublicView) return;
    const normalized = normalizeResponsibleTeam(newTeam);
    setUnsavedEdits((prev) => ({
      ...prev,
      [row.requestId]: {
        ...prev[row.requestId],
        responsibleOrDependency: normalized,
      },
    }));

    if (onUpdateRemarksRow) {
      onUpdateRemarksRow(
        row.requestId,
        unsavedEdits[row.requestId]?.recentUpdate ?? row.recentUpdate,
        normalized,
        unsavedEdits[row.requestId]?.department ?? row.department,
        row.lastUpdated,
        row.updatedBy,
        true
      );
    }
  };

  const handleRemarksChange = (row: AgingRemarksRow, newRemarks: string) => {
    if (isPublicView) return;
    setUnsavedEdits((prev) => ({
      ...prev,
      [row.requestId]: {
        ...prev[row.requestId],
        recentUpdate: newRemarks,
      },
    }));

    if (onUpdateRemarksRow) {
      onUpdateRemarksRow(
        row.requestId,
        newRemarks,
        unsavedEdits[row.requestId]?.responsibleOrDependency ?? row.responsibleOrDependency,
        unsavedEdits[row.requestId]?.department ?? row.department,
        row.lastUpdated,
        row.updatedBy,
        true
      );
    }
  };

  const acceptSavedSnapshot = (snapshot: AgingReportData) => {
    const remarks = snapshot.remarksTable!;
    committedRemarks.current = remarks;
    setSavedRows(Object.fromEntries(remarks.rows.map(row => [row.requestId, row])));
  };

  const handleSaveRow = async (row: AgingRemarksRow) => {
    if (isPublicView || isSavingRemarks) return;
    const local = unsavedEdits[row.requestId];
    const base = committedRemarks.current || remarksData;
    const remarks = {
      ...base, rows: base.rows.map(saved => saved.requestId === row.requestId
        ? { ...row, ...local, isUnsaved: true } : saved)
    };
    setSavingRows(prev => ({ ...prev, [row.requestId]: true }));
    try {
      const snapshot = await saveAgingSnapshot({ ...fullReport, highImpactIncidents }, remarks, accountName, allIncidents);
      acceptSavedSnapshot(snapshot);
      setUnsavedEdits(prev => {
        const next = { ...prev };
        if (next[row.requestId] === local) delete next[row.requestId];
        return next;
      });
      const saved = snapshot.remarksTable!.rows.find(item => item.requestId === row.requestId)!;
      onUpdateRemarksRow?.(saved.requestId, saved.recentUpdate, saved.responsibleOrDependency,
        saved.department, saved.lastUpdated, saved.updatedBy, false);
      setEditingAssignmentId((current) => current === row.requestId ? null : current);
      setToastMessage({ text: 'Saved this update to the current report.', type: 'success' });
    } catch (error) {
      setToastMessage({ text: error instanceof Error ? error.message : 'Could not save this update.', type: 'error' });
    } finally {
      setSavingRows(prev => ({ ...prev, [row.requestId]: false }));
    }
  };

  const handleBulkSave = async () => {
    if (isPublicView || isSavingRemarks) return;
    const pending = unsavedEdits;
    const keys = Object.keys(pending);
    if (!keys.length) return;
    const base = committedRemarks.current || remarksData;
    const byId = new Map(remarksData.rows.map(row => [row.requestId, row]));
    const remarks = {
      ...base, rows: base.rows.map(row => pending[row.requestId]
        ? { ...byId.get(row.requestId)!, isUnsaved: true } : row)
    };
    setIsBulkSaving(true);
    try {
      const snapshot = await saveAgingSnapshot({ ...fullReport, highImpactIncidents }, remarks, accountName, allIncidents);
      acceptSavedSnapshot(snapshot);
      setUnsavedEdits(prev => {
        const next = { ...prev };
        for (const id of keys) if (next[id] === pending[id]) delete next[id];
        return next;
      });
      for (const row of snapshot.remarksTable!.rows) {
        if (pending[row.requestId]) onUpdateRemarksRow?.(row.requestId, row.recentUpdate,
          row.responsibleOrDependency, row.department, row.lastUpdated, row.updatedBy, false);
      }
      setToastMessage({ text: 'Saved all pending updates to the current report.', type: 'success' });
    } catch (error) {
      setToastMessage({ text: error instanceof Error ? error.message : 'Could not save these updates.', type: 'error' });
    } finally { setIsBulkSaving(false); }
  };

  const handleSaveCompleteReport = async () => {
    if (isPublicView || isSavingRemarks) return;
    setIsSavingReport(true);
    try {
      const snapshot = await saveAgingSnapshot({ ...fullReport, highImpactIncidents }, remarksData, accountName, allIncidents, true);
      acceptSavedSnapshot(snapshot);
      setUnsavedEdits({});
      onSaveReport?.(snapshot);
      setIsSaved(true);
      setToastMessage({ text: 'Report saved. Earlier reports are unchanged.', type: 'success' });
      setTimeout(() => setIsSaved(false), 4000);
    } catch (error) {
      setToastMessage({ text: error instanceof Error ? error.message : 'Could not save this report.', type: 'error' });
    } finally { setIsSavingReport(false); }
  };

  const handleTicketEdit = (action: ReportTicketAction, id: string, technician?: string) => {
    if (!onEditTicket) return;
    onEditTicket(action, id, technician);
    if (action === 'transfer-to-sr') {
      if (committedRemarks.current) committedRemarks.current = removeAgingRemarksTicket(committedRemarks.current, id);
      setUnsavedEdits((pending) => {
        const remaining = { ...pending };
        delete remaining[id];
        return remaining;
      });
      if (editingHighImpactId && normalizeReportRequestId(editingHighImpactId) === normalizeReportRequestId(id)) {
        setEditingHighImpactId(null);
      }
    }
    setIsSaved(false);
  };

  const renderIncidentCount = (count: number, title: string, ids?: string[]) =>
    onCellClick && ids?.length ? (
      <button
        type="button"
        className="aging-matrix-count"
        onClick={() => onCellClick(title, ids)}
        aria-label={`${title}, ${count} incidents`}
      >
        {count}
      </button>
    ) : count;

  const unsavedCount = useMemo(() => remarksData.rows.filter(row => row.isUnsaved).length, [remarksData.rows]);

  const filterOptions = useMemo(() => {
    const deptSet = new Set<string>();
    const teamSet = new Set<string>();

    for (const r of visibleRemarks.rows) {
      if (r.department) deptSet.add(r.department);
      if (r.responsibleOrDependency) teamSet.add(r.responsibleOrDependency);
    }
    for (const d of availableDepartments) {
      deptSet.add(d);
    }

    return {
      departments: Array.from(deptSet).sort(),
      teams: Array.from(teamSet).sort(),
    };
  }, [visibleRemarks.rows, availableDepartments]);

  const filteredAndSortedRows = useMemo(() => {
    let result = [...visibleRemarks.rows];

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      result = result.filter(
        (r) =>
          r.requestId.toLowerCase().includes(q) ||
          r.department.toLowerCase().includes(q) ||
          r.category.toLowerCase().includes(q) ||
          r.subCategory.toLowerCase().includes(q) ||
          r.description.toLowerCase().includes(q) ||
          r.recentUpdate.toLowerCase().includes(q) ||
          r.responsibleOrDependency.toLowerCase().includes(q) ||
          String(r.agingDays).includes(q)
      );
    }

    if (deptFilter !== 'ALL') {
      result = result.filter((r) => r.department === deptFilter);
    }

    if (teamFilter !== 'ALL') {
      result = result.filter((r) => r.responsibleOrDependency === teamFilter);
    }

    if (severityFilter === 'critical') {
      result = result.filter((r) => r.agingDays > 30);
    } else if (severityFilter === 'high') {
      result = result.filter((r) => r.agingDays >= 15 && r.agingDays <= 30);
    } else if (severityFilter === 'moderate') {
      result = result.filter((r) => r.agingDays >= 8 && r.agingDays <= 14);
    } else if (severityFilter === 'low') {
      result = result.filter((r) => r.agingDays < 8);
    }

    if (onlyUnsavedFilter) {
      result = result.filter((r) => Boolean(r.isUnsaved));
    }

    result.sort((a, b) => {
      if (sortBy === 'aging-desc') return b.agingDays - a.agingDays;
      if (sortBy === 'aging-asc') return a.agingDays - b.agingDays;
      if (sortBy === 'id-asc') return a.requestId.localeCompare(b.requestId);
      if (sortBy === 'dept-asc') return a.department.localeCompare(b.department);
      if (sortBy === 'recent-update') {
        const hasA = Boolean(a.recentUpdate && a.recentUpdate.trim().length > 0);
        const hasB = Boolean(b.recentUpdate && b.recentUpdate.trim().length > 0);
        if (hasA === hasB) return b.agingDays - a.agingDays;
        return hasA ? -1 : 1;
      }
      return 0;
    });

    return result;
  }, [
    visibleRemarks.rows,
    searchQuery,
    deptFilter,
    teamFilter,
    severityFilter,
    onlyUnsavedFilter,
    sortBy,
  ]);

  const totalItems = filteredAndSortedRows.length;
  const totalPages = pageSize === -1 ? 1 : Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const startIndex = pageSize === -1 ? 0 : (safePage - 1) * pageSize;
  const endIndex = pageSize === -1 ? totalItems : Math.min(startIndex + pageSize, totalItems);

  const visibleRows = useMemo(() => {
    if (isPublicView || pageSize === -1) return filteredAndSortedRows;
    return filteredAndSortedRows.slice(startIndex, endIndex);
  }, [filteredAndSortedRows, isPublicView, pageSize, startIndex, endIndex]);

  const bucketTotals: Record<AgingBucket, number> = useMemo(() => {
    const res: Record<string, number> = {};
    for (const b of AGING_BUCKET_ORDER) {
      res[b] = data.agingRows.reduce((sum, r) => sum + (r.buckets[b] || 0), 0);
    }
    return res as Record<AgingBucket, number>;
  }, [data.agingRows]);

  const getBucketColor = (bucket: AgingBucket, count: number) => {
    if (count === 0) return '#475569';
    switch (bucket) {
      case '>1month': return '#f87171';
      case '2-4weeks': return '#fb923c';
      case '1-2weeks': return '#fbbf24';
      case '4-6days': return '#60a5fa';
      case '1-3days': return '#38bdf8';
      case 'sameday': return '#34d399';
      default: return '#f8fafc';
    }
  };

  const sdsSla = useMemo(() => agingTeamSlaRows(data.slaRows, routedIncidents), [data.slaRows, routedIncidents]);
  const sdsAging = useMemo(() => agingTeamDistribution(data.agingRows, routedIncidents), [data.agingRows, routedIncidents]);
  const issSla = useMemo(() => agingTeamSlaRows(data.slaRows, routedIncidents, ECS_ISS), [data.slaRows, routedIncidents]);
  const issAging = useMemo(() => agingTeamDistribution(data.agingRows, routedIncidents, ECS_ISS), [data.agingRows, routedIncidents]);
  const hradSla = useMemo(() => agingTeamSlaRows(data.slaRows, routedIncidents, ECS_HRAD), [data.slaRows, routedIncidents]);
  const hradAging = useMemo(() => agingTeamDistribution(data.agingRows, routedIncidents, ECS_HRAD), [data.agingRows, routedIncidents]);
  const slaGroups = { [ECS_SDS]: sdsSla, [ECS_ISS]: issSla, [ECS_HRAD]: hradSla };
  const agingGroups = { [ECS_SDS]: sdsAging, [ECS_ISS]: issAging, [ECS_HRAD]: hradAging };

  function renderSlaRow(row: AgingSLARow, parent?: ReportTeamParent) {
    const child = parent !== undefined && row.teamName !== parent;
    const rtPrev = parent ? previousTeamRate(data.previousWeek.sla, 'resolutionTime', row.teamName, child, parent) : data.previousWeek.sla?.resolutionTime[row.teamName];
    return (
      <tr role="row" key={row.teamName} className={child ? 'report-subteam-row' : undefined}>
        <th scope="row" role="rowheader">{parent && !child ? <ReportTeamDisclosure name={row.teamName} expanded={Boolean(slaExpanded[parent])}
          onToggle={() => setSlaExpanded((open) => ({ ...open, [parent]: !open[parent] }))} /> : row.teamName}</th>
        <td role="cell" data-label="Total Tickets">{renderIncidentCount(row.totalIRs || 0, `${row.teamName} — Total Tickets`, row.incidentIds)}</td>
        <td role="cell" data-label="Failed" className={row.resolutionTime.failed > 0 ? 'sla-failed-count' : undefined}>
          {renderIncidentCount(row.resolutionTime.failed, `${row.teamName} — Resolution Response Failed`, row.resolutionTime.failedIds)}
        </td>
        <td role="cell" data-label="Passed" data-sla-passed={row.resolutionTime.passed > 0}>{renderIncidentCount(row.resolutionTime.passed, `${row.teamName} — Resolution Response Passed`, row.resolutionTime.passedIds)}</td>
        <td role="cell" className="aging-sla-rate-cell" data-period="current" data-label="This week"><SLAPassRate rate={row.resolutionTime.slaPassRate} fractionDigits={1} /></td>
        <td role="cell" className="aging-sla-rate-cell" data-period="previous" data-label="Last week"><SLAPassRate rate={rtPrev} fractionDigits={1} /></td>
      </tr>
    );
  }

  function renderAgingRow(row: TeamAgingResult, parent?: ReportTeamParent) {
    const child = parent !== undefined && row.teamName !== parent;
    const grouped = parent === ECS_ISS ? data.previousWeek.ecsIssTeamTotals : data.previousWeek.ecsSdsTeamTotals;
    const previous = parent
      ? previousTeamAgingCount(data.previousWeek.teamTotals, grouped, row.teamName, child, parent)
      : data.previousWeek.teamTotals[row.teamName];
    return (
      <tr role="row" key={row.teamName} className={child ? 'report-subteam-row' : undefined}>
        <th scope="row" role="rowheader">{parent && !child ? <ReportTeamDisclosure name={row.teamName} expanded={Boolean(agingExpanded[parent])}
          onToggle={() => setAgingExpanded((open) => ({ ...open, [parent]: !open[parent] }))} /> : row.teamName}</th>
        {AGING_BUCKET_ORDER.map(bucket => {
          const count = row.buckets[bucket] || 0;
          return (
            <td role="cell" key={bucket} data-label={AGING_BUCKET_LABELS[bucket]} data-aging-bucket={bucket}>
              {count > 0 ? <span className="aging-bucket-count">{renderIncidentCount(count, `${row.teamName} — ${AGING_BUCKET_LABELS[bucket]}`, row.bucketIncidentIds[bucket])}</span> : '—'}
            </td>
          );
        })}
        <td role="cell" data-period="current" data-label="This week">
          {row.totalAging > 0 ? renderIncidentCount(row.totalAging, `${row.teamName} — Total Aging ${kind.toUpperCase()}s`, row.incidentIds) : '—'}
        </td>
        <td role="cell" data-period="previous" data-label="Last week">{previous ?? '—'}</td>
      </tr>
    );
  }

  return (
    <div ref={reportRef} className="aging-report" data-public-view={isPublicView} data-active-tab={activeTab} style={{ width: '100%', minWidth: 0, display: 'flex', flexDirection: 'column' }} id="aging-report-canvas">
      {toastMessage && (
        <div
          style={{
            position: 'fixed',
            bottom: '24px',
            right: '24px',
            zIndex: 100,
            background: toastMessage.type === 'success' ? '#064e3b' : '#7f1d1d',
            border: `1px solid ${toastMessage.type === 'success' ? '#10b981' : '#ef4444'}`,
            color: '#ffffff',
            padding: '12px 18px',
            borderRadius: '10px',
            fontSize: '13px',
            fontWeight: 600,
            boxShadow: '0 8px 30px var(--ui-shadow, rgba(0,0,0,0.5))',
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
          }}
        >
          <span>{toastMessage.type === 'success' ? '✓' : '⚠️'}</span>
          <span>{toastMessage.text}</span>
          <button
            type="button"
            onClick={() => setToastMessage(null)}
            style={{ background: 'transparent', border: 'none', color: '#cbd5e1', cursor: 'pointer', marginLeft: '10px' }}
          >
            ✕
          </button>
        </div>
      )}
      <ReportResultHeader
        className="aging-report-header"
        title={canSwitch ? `Aging ${kind.toUpperCase()} SLA Report` : 'Aging SLA Report'}
        icon="⏳"
        headingLevel={isPublicView ? 2 : headingLevel}
        periodControl={canSwitch ? <div className="report-request-controls">
          {periodControl ?? <span className="report-result-period">{data.reportPeriod}</span>}
          <RequestKindSwitch kind={kind} disabled={isSavingRemarks} onSwitch={next => {
            setDeptFilter('ALL');
            setTeamFilter('ALL');
            setCurrentPage(1);
            (onSwitchRequestKind ?? setLocalKind)(next);
          }} />
        </div> : isPublicView ? periodControl : undefined}
        periodLabel={data.reportPeriod || (isPublicView ? 'Current Period' : undefined)}
        actions={!isPublicView && (
          <>
            {unsavedCount > 0 && (
              <button
                type="button"
                onClick={handleBulkSave}
                disabled={isSavingRemarks}
                style={{
                  background: 'rgba(245,158,11,0.15)',
                  border: '1px solid #f59e0b',
                  color: 'var(--ui-warning, #fbbf24)',
                  padding: '7px 12px',
                  borderRadius: '8px',
                  fontSize: '11px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {isBulkSaving ? '💾 Saving…' : `💾 Save Unsaved (${unsavedCount})`}
              </button>
            )}
            <ArchiveReportButton
              onArchive={handleSaveCompleteReport}
              saving={isSavingReport}
              archived={isSaved}
              disabled={isSavingRemarks}
            />
            {exportAction?.({ ...data, remarksTable: visibleRemarks, highImpactIncidents: visibleHighImpact }, routedIncidents ?? [], kind)}
          </>
        )}
      />

      {!isPublicView && onEditTicket && routedIncidents && (
        <ReportTicketActions
          incidents={filterOpenIncidents(routedIncidents)}
          failedIds={data.slaRows.flatMap((row) => row.firstResponse.failedIds)}
          reportName="aging report"
          busy={isSavingRemarks}
          requestKind={kind}
          onApprove={(id) => handleTicketEdit('accept-first-response', id)}
          onConvert={(id, destination) => handleTicketEdit(destination === 'sr' ? 'convert-to-sr' : 'convert-to-ir', id)}
          onTransfer={(id, technician) => handleTicketEdit('transfer', id, technician)}
          technicians={data.teamOrder}
        />
      )}

      <div className="aging-report-toolbar">
        <div className="aging-report-tabs" role="group" aria-label="Aging report views">
          <button type="button" aria-pressed={activeTab === 'aging'} onClick={() => setActiveTab('aging')}>
            <ChartColumn size={16} aria-hidden="true" />
            <span>SLA &amp; Distribution</span>
          </button>
          {!isServiceRequestView && (
            <>
              <button type="button" aria-pressed={activeTab === 'remarks'} onClick={() => setActiveTab('remarks')}>
                <NotebookText size={16} aria-hidden="true" />
                <span>Remarks Table</span>
              </button>
              <button type="button" aria-pressed={activeTab === 'high-impact'} onClick={() => setActiveTab('high-impact')}>
                <Flame size={16} aria-hidden="true" />
                <span>High Impact</span>
                {visibleHighImpact.length > 0 && (
                  <span className="aging-report-tab-count is-high-impact">{visibleHighImpact.length}</span>
                )}
              </button>
            </>
          )}
        </div>
        {activeTab === 'aging' && (
          <ReportImageExport
            sources={[
              ...(isPublicView ? [{
                panel: objectivesRef, title: 'Aging SLA Objectives', filename: 'aging-sla-objectives.png', cropToPanel: true,
              }] : []),
              { panel: slaPanelRef, title: 'SLA Compliance', filename: 'aging-sla-compliance.png' },
              { panel: distributionPanelRef, title: 'Aging Distribution', filename: 'aging-distribution.png' },
            ]}
            dialogTitle="Save Aging images"
            period={data.reportPeriod}
          />
        )}
      </div>

      {activeTab === 'aging' && (
        <div className="aging-module">
          <section ref={slaPanelRef} className="aging-matrix-panel" aria-label="SLA compliance">
            <div className="aging-sla-table-scroll" tabIndex={isPublicView ? 0 : undefined} role={isPublicView ? 'region' : undefined}
              aria-label={isPublicView ? 'Aging SLA results table' : undefined}>
              <table className="aging-sla-comparison-table" role="table" aria-label="Open Ticket Resolution SLA by technician">
                <colgroup><col className="aging-matrix-team-column" /><col style={{ width: '12%' }} /></colgroup>
                <colgroup>
                  <col style={{ width: '10%' }} /><col style={{ width: '10%' }} />
                  <col style={{ width: '18%' }} /><col style={{ width: '18%' }} />
                </colgroup>
                <thead role="rowgroup">
                  <tr role="row">
                    <th className="aging-matrix-team-heading" rowSpan={2} scope="col" role="columnheader">Technician</th>
                    <th rowSpan={2} scope="col" role="columnheader">Total Tickets</th>
                    <th className="aging-matrix-group is-resolution" colSpan={4} scope="colgroup" role="columnheader">Open Ticket Resolution SLA</th>
                  </tr>
                  <tr role="row">
                    <th className="aging-matrix-failed-heading" scope="col" role="columnheader">Failed</th>
                    <th className="sla-passed-heading" scope="col" role="columnheader">Passed</th>
                    <th scope="col" role="columnheader" data-period="current">SLA pass rate<br />This week</th>
                    <th scope="col" role="columnheader" data-period="previous" title={data.previousWeek.sourcePeriod}>SLA pass rate<br />Last week</th>
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {groupedReportOrder(sdsSla.rows, { [ECS_SDS]: sdsSla.summary, [ECS_ISS]: issSla.summary, [ECS_HRAD]: hradSla.summary }).flatMap((row) => {
                    const parent = row.teamName === ECS_SDS || row.teamName === ECS_ISS || row.teamName === ECS_HRAD ? row.teamName : undefined;
                    return [renderSlaRow(row, parent), ...(parent && slaExpanded[parent] ? slaGroups[parent].children
                      .filter((team) => team.teamName !== SDS_UNCLASSIFIED && team.teamName !== ISS_UNCLASSIFIED)
                      .map((team) => renderSlaRow(team, parent)) : [])];
                  })}
                </tbody>
                <tfoot role="rowgroup">
                  <tr role="row">
                    <th scope="row" role="rowheader">Total</th>
                    <td role="cell" data-label="Total Tickets">{data.slaTotals.totalIRs}</td>
                    <td role="cell" data-label="Failed" data-failed={data.slaTotals.resolutionTime.failed > 0}>{data.slaTotals.resolutionTime.failed}</td>
                    <td role="cell" data-label="Passed" data-sla-passed={data.slaTotals.resolutionTime.passed > 0}>{data.slaTotals.resolutionTime.passed}</td>
                    <td role="cell" className="aging-sla-rate-cell" data-period="current" data-label="This week"><SLAPassRate rate={data.slaTotals.resolutionTime.slaPassRate} fractionDigits={1} /></td>
                    <td role="cell" className="aging-sla-rate-cell" data-period="previous" data-label="Last week"><SLAPassRate rate={data.previousWeek.sla?.resolutionTimeTotal} fractionDigits={1} /></td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>

          <section ref={distributionPanelRef} className="aging-matrix-panel" aria-labelledby={distributionHeadingId}>
            <div className="aging-sla-table-scroll" tabIndex={isPublicView ? 0 : undefined} role={isPublicView ? 'region' : undefined}
              aria-label={isPublicView ? 'Aging distribution table' : undefined}>
              <table className="aging-distribution-table" role="table" aria-labelledby={distributionHeadingId}>
                <colgroup>
                  <col className="aging-matrix-team-column" />
                  {AGING_BUCKET_ORDER.map(bucket => <col key={bucket} />)}
                </colgroup>
                <colgroup><col style={{ width: '11%' }} /><col style={{ width: '11%' }} /></colgroup>
                <thead role="rowgroup">
                  <tr role="row">
                    <th className="aging-matrix-title" colSpan={AGING_BUCKET_ORDER.length + 1} scope="colgroup" role="columnheader">
                      <h3 id={distributionHeadingId}>{isServiceRequestView ? 'Aging Service Report' : 'Aging Incident Report'}</h3>
                    </th>
                    <th rowSpan={2} scope="col" role="columnheader" data-period="current">Total tickets<br />This week</th>
                    <th rowSpan={2} scope="col" role="columnheader" data-period="previous" title={data.previousWeek.sourcePeriod}>Total tickets<br />Last week</th>
                  </tr>
                  <tr role="row">
                    <th className="aging-matrix-team-heading" scope="col" role="columnheader">Technician</th>
                    {AGING_BUCKET_ORDER.map(bucket => (
                      <th key={bucket} scope="col" role="columnheader">{AGING_BUCKET_LABELS[bucket]}</th>
                    ))}
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {groupedReportOrder(sdsAging.rows, { [ECS_SDS]: sdsAging.summary, [ECS_ISS]: issAging.summary, [ECS_HRAD]: hradAging.summary }).flatMap((row) => {
                    const parent = row.teamName === ECS_SDS || row.teamName === ECS_ISS || row.teamName === ECS_HRAD ? row.teamName : undefined;
                    return [renderAgingRow(row, parent), ...(parent && agingExpanded[parent] ? agingGroups[parent].children
                      .filter((team) => team.teamName !== SDS_UNCLASSIFIED && team.teamName !== ISS_UNCLASSIFIED)
                      .map((team) => renderAgingRow(team, parent)) : [])];
                  })}
                </tbody>
                <tfoot role="rowgroup">
                  <tr role="row">
                    <th scope="row" role="rowheader">Total</th>
                    {AGING_BUCKET_ORDER.map(bucket => <td role="cell" key={bucket} data-label={AGING_BUCKET_LABELS[bucket]}>{bucketTotals[bucket] || '—'}</td>)}
                    <td role="cell" data-period="current" data-label="This week">{data.agingGrandTotal > 0 ? data.agingGrandTotal : '—'}</td>
                    <td role="cell" data-period="previous" data-label="Last week">{data.previousWeek.grandTotal ?? '—'}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>
          {isPublicView && <SLAObjectives label="Aging SLA objectives" panelRef={objectivesRef} />}
        </div>
      )}
      {activeTab === 'remarks' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--report-panel-gap)' }}>
          <div
            className="aging-remarks-toolbar"
            style={{
              background: 'var(--ui-surface, #111c30)',
              padding: '12px 16px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '10px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: 1, minWidth: 'min(240px, 100%)' }}>
              <span style={{ fontSize: '14px', color: 'var(--ui-muted, #64748b)' }}>🔍</span>
              <input
                type="text"
                placeholder="Search records…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                style={{
                  width: '100%',
                  background: 'var(--ui-inset, #091426)',
                  border: '1px solid var(--ui-control-border)',
                  borderRadius: '8px',
                  padding: '7px 12px',
                  fontSize: '12px',
                  color: 'var(--ui-text, #f8fafc)',
                }}
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  style={{ background: 'transparent', border: 'none', color: 'var(--ui-muted, #64748b)', cursor: 'pointer' }}
                >
                  ✕
                </button>
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <select
                value={deptFilter}
                onChange={(e) => setDeptFilter(e.target.value)}
              >
                <option value="ALL">All Departments</option>
                {filterOptions.departments.map((d) => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>

              <select
                value={teamFilter}
                onChange={(e) => setTeamFilter(e.target.value)}
              >
                <option value="ALL">All Teams</option>
                {filterOptions.teams.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>

              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as any)}
              >
                <option value="aging-desc">Aging: High → Low</option>
                <option value="aging-asc">Aging: Low → High</option>
                <option value="id-asc">Request ID: A-Z</option>
                <option value="dept-asc">Department: A-Z</option>
                <option value="recent-update">Has Recent Update</option>
              </select>

              {(searchQuery || deptFilter !== 'ALL' || teamFilter !== 'ALL' || severityFilter !== 'ALL' || onlyUnsavedFilter) && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setDeptFilter('ALL');
                    setTeamFilter('ALL');
                    setSeverityFilter('ALL');
                    setOnlyUnsavedFilter(false);
                  }}
                  style={{ background: 'transparent', border: '1px solid var(--ui-border, #243650)', color: 'var(--ui-secondary, #94a3b8)', borderRadius: '6px', padding: '5px 10px', fontSize: '11px', cursor: 'pointer' }}
                >
                  Clear
                </button>
              )}
            </div>
          </div>
          <div
            style={{
              background: 'var(--ui-surface, #111c30)',
              border: '1px solid var(--ui-panel-border, var(--ui-border))',
              borderRadius: '16px',
              overflow: 'hidden',
              boxShadow: '0 4px 20px var(--ui-shadow, rgba(0,0,0,0.25))',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            <div className="aging-remarks-scroll" tabIndex={0} role="region" aria-label="Aging remarks table">
              <table className={`aging-detail-table ${isPublicView ? 'aging-public-remarks-table' : 'aging-admin-remarks-table'}`} role="table" style={{ borderCollapse: 'collapse', width: '100%', fontSize: '12px' }}>
                <thead role="rowgroup">
                  <tr role="row" style={{ background: 'var(--ui-inset, #091426)', borderBottom: '1px solid var(--ui-border, #1e293b)' }}>
                    <th scope="col" role="columnheader" style={{ padding: isPublicView ? '12px 14px' : '12px 6px', textAlign: 'center', fontSize: '11px', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.06em', width: isPublicView ? '9%' : '8%' }}>
                      Request ID
                    </th>
                    <th scope="col" role="columnheader" style={{ padding: '12px 14px', textAlign: 'left', fontSize: '11px', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.06em', width: isPublicView ? '11%' : '10%' }}>
                      Department
                    </th>
                    <th scope="col" role="columnheader" style={{ padding: '12px 14px', textAlign: 'left', fontSize: '11px', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.06em', width: '8%' }}>
                      Category
                    </th>
                    <th scope="col" role="columnheader" style={{ padding: '12px 14px', textAlign: 'left', fontSize: '11px', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.06em', width: isPublicView ? '9%' : '8%' }}>
                      Sub Category
                    </th>
                    <th scope="col" role="columnheader" style={{ padding: '12px 16px', textAlign: 'left', fontSize: '11px', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.06em', width: isPublicView ? '19%' : '14%' }}>
                      Description
                    </th>
                    <th scope="col" role="columnheader" style={{ padding: '12px 14px', textAlign: 'center', fontSize: '11px', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.06em', width: isPublicView ? '7%' : '6%' }}>
                      Aging Days
                    </th>
                    <th scope="col" role="columnheader" style={{ padding: '12px 16px', textAlign: 'left', fontSize: '11px', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.06em', width: isPublicView ? '27%' : '36%' }}>
                      Recent Update
                    </th>
                    <th scope="col" role="columnheader" style={{ padding: '12px 14px', textAlign: 'center', fontSize: '11px', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.06em', width: '10%' }}>
                      Responsible Team
                    </th>
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {filteredAndSortedRows.length === 0 ? (
                    <tr role="row">
                      <td role="cell" colSpan={8} style={{ padding: '60px 20px', textAlign: 'center', color: 'var(--ui-muted, #64748b)', fontSize: '13px' }}>
                        No matching aging incidents found.
                      </td>
                    </tr>
                  ) : (
                    visibleRows.map((row) => {
                      const isRowUnsaved = Boolean(row.isUnsaved);
                      const isSaving = Boolean(savingRows[row.requestId]);
                      const currentTeam = row.responsibleOrDependency;
                      const automaticTeam = getAutomaticRemarksTeam(row.category);
                      const isEditingAssignment = editingAssignmentId === row.requestId;

                      const severityColor = row.agingDays > 30 ? 'var(--ui-danger)'
                        : row.agingDays >= 15 ? 'var(--ui-orange)'
                          : row.agingDays >= 8 ? 'var(--ui-warning)'
                            : 'var(--ui-success)';

                      return (
                        <tr
                          role="row"
                          key={row.requestId}
                          style={{
                            borderBottom: '1px solid var(--ui-border)',
                            background: isRowUnsaved && !isPublicView ? 'rgba(245,158,11,0.05)' : 'transparent',
                            transition: 'background 0.12s ease',
                          }}
                          onMouseEnter={(e) => ((e.currentTarget as HTMLTableRowElement).style.background = 'rgba(37,99,235,0.06)')}
                          onMouseLeave={(e) => ((e.currentTarget as HTMLTableRowElement).style.background = isRowUnsaved && !isPublicView ? 'rgba(245,158,11,0.05)' : 'transparent')}
                        >
                          <td role="cell" data-label="Request ID" style={{ padding: isPublicView ? '12px 14px' : '12px 6px', textAlign: isPublicView ? undefined : 'center' }}>
                            <span>
                              <RequestIdLink requestId={row.requestId} />
                              {isRowUnsaved && !isPublicView && (
                                <span style={{ color: 'var(--ui-warning, #f59e0b)', fontSize: '9px', marginLeft: '4px' }}>●</span>
                              )}
                            </span>
                          </td>
                          <td role="cell" data-label="Department" style={{ padding: '12px 14px', fontWeight: 600 }}>
                            <span style={{ fontSize: '12.5px', fontWeight: 600 }}>
                              {row.department || 'Not Assigned'}
                            </span>
                          </td>
                          <td role="cell" data-label="Category" style={{ padding: '12px 14px', fontWeight: 600 }} title={row.category}>
                            {row.category || '—'}
                          </td>
                          <td role="cell" data-label="Sub Category" style={{ padding: '12px 14px', color: 'var(--ui-secondary)', fontSize: '12px' }} title={row.subCategory}>
                            {row.subCategory || '—'}
                          </td>
                          <td role="cell" data-label="Description" style={{ padding: '12px 16px', lineHeight: 1.6, fontSize: '12.5px' }} title={row.description}>
                            <div style={{ whiteSpace: 'pre-wrap' }}>
                              {row.description || '—'}
                            </div>
                          </td>
                          <td role="cell" data-label="Aging Days" style={{ padding: isPublicView ? '12px 14px' : '12px 6px', textAlign: isPublicView ? undefined : 'center' }}>
                            <span
                              style={{
                                display: 'inline-block',
                                background: `color-mix(in srgb, ${severityColor} 9%, var(--ui-surface))`,
                                border: `1px solid ${severityColor}`,
                                color: severityColor,
                                fontSize: '11px',
                                fontWeight: 800,
                                padding: '2px 8px',
                                borderRadius: '6px',
                                minWidth: '40px',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {row.agingDays}d
                            </span>
                          </td>
                          <td role="cell" data-label="Recent Update" style={{ padding: '8px 10px', verticalAlign: 'top' }}>
                            {isPublicView ? (
                              row.recentUpdate && row.recentUpdate.trim() ? (
                                <div className="aging-update-card">
                                  <div className="aging-update-copy">
                                    {renderSingleColorUpdateText(row.recentUpdate)}
                                  </div>

                                  {row.lastUpdated && (
                                    <div className="aging-update-meta">
                                      <span>{new Date(row.lastUpdated).toLocaleDateString()}</span>
                                      {row.updatedBy && <span>by {row.updatedBy}</span>}
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <span style={{ color: 'var(--ui-muted, #64748b)', fontSize: '13px', display: 'inline-block', padding: '4px 6px' }}>—</span>
                              )
                            ) : (
                              <div
                                style={{
                                  background: 'rgba(56, 189, 248, 0.04)',
                                  border: '1px solid rgba(56, 189, 248, 0.22)',
                                  borderLeft: '3px solid #38bdf8',
                                  borderRadius: '8px',
                                  padding: '8px 10px',
                                  display: 'flex',
                                  flexDirection: 'column',
                                  gap: '6px',
                                }}
                              >
                                <textarea
                                  className="aging-remarks-update-input"
                                  value={row.recentUpdate || ''}
                                  disabled={isSavingRemarks}
                                  onChange={(e) => handleRemarksChange(row, e.target.value)}
                                  placeholder="Type recent update notes…"
                                  aria-label={`Recent update for ${row.requestId}`}
                                  rows={3}
                                />

                                {isEditingAssignment && (
                                  <div className="aging-assignment-fields">
                                    <label>
                                      Department
                                      <select ref={assignmentDepartment} value={row.department || 'Not Assigned'} disabled={isSavingRemarks}
                                        onChange={(e) => handleDepartmentChange(row, e.target.value)}>
                                        <option value="Not Assigned">Not Assigned</option>
                                        {availableDepartments.filter((department) => department !== 'Not Assigned').map((department) => (
                                          <option key={department} value={department}>{department}</option>
                                        ))}
                                      </select>
                                    </label>
                                    <label>
                                      Responsible team
                                      <select value={currentTeam} disabled={isSavingRemarks || Boolean(automaticTeam)}
                                        onChange={(e) => handleResponsibleChange(row, e.target.value)}>
                                        {(!currentTeam || currentTeam === 'Not Assigned') && <option value="">-- Team --</option>}
                                        {(automaticTeam ? [automaticTeam] : getAllowedTeams(row.department)).map((team) => (
                                          <option key={team} value={team}>{team}</option>
                                        ))}
                                      </select>
                                    </label>
                                  </div>
                                )}
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                                  {row.lastUpdated && (
                                    <span style={{ fontSize: '10px', color: 'var(--ui-secondary, #94a3b8)' }}>
                                      🕒 {new Date(row.lastUpdated).toLocaleDateString()}
                                    </span>
                                  )}
                                  <button type="button" className="aging-assignment-edit" aria-expanded={isEditingAssignment}
                                    aria-label={`Edit assignment for ${row.requestId}`} title="Edit department and responsible team"
                                    disabled={isSavingRemarks}
                                    onClick={() => setEditingAssignmentId((current) => current === row.requestId ? null : row.requestId)}>
                                    <Edit2 size={13} aria-hidden="true" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleSaveRow(row)}
                                    disabled={isSavingRemarks}
                                    style={{
                                      background: isRowUnsaved ? 'var(--ui-link)' : 'transparent',
                                      border: `1px solid ${isRowUnsaved ? 'var(--ui-link)' : 'var(--ui-control-border)'}`,
                                      color: isRowUnsaved ? '#ffffff' : 'var(--ui-muted, #64748b)',
                                      borderRadius: '4px',
                                      padding: '3px 8px',
                                      fontSize: '10px',
                                      fontWeight: 700,
                                      cursor: isSaving ? 'not-allowed' : 'pointer',
                                      marginLeft: 'auto',
                                    }}
                                  >
                                    {isSaving ? 'Saving…' : isRowUnsaved ? '💾 Save' : '✓'}
                                  </button>
                                </div>
                              </div>
                            )}
                          </td>
                          <td role="cell" data-label="Responsible Team" style={{ padding: '12px 14px', textAlign: isPublicView ? undefined : 'center' }}>
                            <span style={{ color: 'var(--ui-text, #e2e8f0)', fontSize: '12px', fontWeight: 500 }}>
                              {currentTeam || '—'}
                            </span>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            {!isPublicView && totalPages > 1 && (
              <div style={{ padding: '12px 20px', borderTop: '1px solid var(--ui-border, #1e293b)', display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span style={{ fontSize: '11px', color: 'var(--ui-secondary, #94a3b8)' }}>
                    Showing {startIndex + 1}–{Math.min(endIndex, totalItems)} of {totalItems} records
                  </span>
                  <select
                    value={pageSize}
                    onChange={(e) => setPageSize(Number(e.target.value))}
                    style={{ background: 'var(--ui-inset, #091426)', border: '1px solid var(--ui-control-border)', color: 'var(--ui-secondary, #94a3b8)', borderRadius: '6px', padding: '3px 8px', fontSize: '11px' }}
                  >
                    <option value={10}>10 per page</option>
                    <option value={25}>25 per page</option>
                    <option value={50}>50 per page</option>
                    <option value={-1}>Show All</option>
                  </select>
                </div>

                <div style={{ display: 'flex', gap: '6px' }}>
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setCurrentPage((p) => p - 1)}
                    style={{
                      background: 'var(--ui-inset, #091426)',
                      border: '1px solid var(--ui-border, #1e293b)',
                      color: safePage <= 1 ? '#475569' : 'var(--ui-secondary, #94a3b8)',
                      padding: '5px 12px',
                      borderRadius: '6px',
                      fontSize: '11px',
                      fontWeight: 700,
                      cursor: safePage <= 1 ? 'default' : 'pointer',
                    }}
                  >
                    ← Prev
                  </button>
                  <span style={{ fontSize: '11px', color: 'var(--ui-text, #f8fafc)', padding: '5px 10px', fontWeight: 700 }}>
                    Page {safePage} of {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setCurrentPage((p) => p + 1)}
                    style={{
                      background: 'var(--ui-inset, #091426)',
                      border: '1px solid var(--ui-border, #1e293b)',
                      color: safePage >= totalPages ? '#475569' : 'var(--ui-secondary, #94a3b8)',
                      padding: '5px 12px',
                      borderRadius: '6px',
                      fontSize: '11px',
                      fontWeight: 700,
                      cursor: safePage >= totalPages ? 'default' : 'pointer',
                    }}
                  >
                    Next →
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
      {activeTab === 'high-impact' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--report-panel-gap)' }}>
          {!isPublicView && (
            <HighImpactInput
              remarksRows={visibleRemarks.rows}
              routedIncidents={routedIncidents}
              existingIds={highImpactIncidents.map((h) => h.requestId)}
              accountName={accountName}
              onAdd={(item) => {
                const updated = [...highImpactIncidents, item];
                setHighImpactIncidents(updated);
                onSaveReport?.({ ...fullReport, highImpactIncidents: updated });
              }}
            />
          )}
          {visibleHighImpact.length === 0 ? (
            <p style={{ color: 'var(--ui-muted, #64748b)', fontSize: '13px', padding: '32px 0', textAlign: 'center' }}>
              No high impact incidents designated for this period.
            </p>
          ) : (
            <div
              style={{
                background: 'var(--ui-surface, #111c30)',
                border: '1px solid var(--ui-panel-border, var(--ui-border, #1e293b))',
                borderRadius: '12px',
                overflow: 'hidden',
                boxShadow: '0 4px 20px var(--ui-shadow, rgba(0,0,0,0.15))',
              }}
            >
              <div style={{ overflowX: 'auto' }}>
                <table
                  className="aging-detail-table"
                  role="table"
                  style={{
                    width: '100%',
                    borderCollapse: 'collapse',
                    fontSize: '12px',
                  }}
                >
                  <thead>
                    <tr
                      style={{
                        background: 'var(--ui-inset, #091426)',
                        borderBottom: '1px solid var(--ui-border, #1e293b)',
                      }}
                    >
                      <th
                        scope="col"
                        style={{
                          width: '11%',
                          padding: '12px 14px',
                          textAlign: 'center',
                          fontSize: '11px',
                          fontWeight: 800,
                          textTransform: 'uppercase',
                          letterSpacing: '0.06em',
                          border: 'none',
                        }}
                      >
                        RequestID
                      </th>
                      <th
                        scope="col"
                        style={{
                          width: '12%',
                          padding: '12px 14px',
                          textAlign: 'left',
                          fontSize: '11px',
                          fontWeight: 800,
                          textTransform: 'uppercase',
                          letterSpacing: '0.06em',
                          border: 'none',
                        }}
                      >
                        Category
                      </th>
                      <th
                        scope="col"
                        style={{
                          width: '12%',
                          padding: '12px 14px',
                          textAlign: 'left',
                          fontSize: '11px',
                          fontWeight: 800,
                          textTransform: 'uppercase',
                          letterSpacing: '0.06em',
                          border: 'none',
                        }}
                      >
                        Sub Category
                      </th>
                      <th
                        scope="col"
                        style={{
                          width: '26%',
                          padding: '12px 16px',
                          textAlign: 'left',
                          fontSize: '11px',
                          fontWeight: 800,
                          textTransform: 'uppercase',
                          letterSpacing: '0.06em',
                          border: 'none',
                        }}
                      >
                        Description
                      </th>
                      <th
                        scope="col"
                        style={{
                          width: '9%',
                          padding: '12px 14px',
                          textAlign: 'center',
                          fontSize: '11px',
                          fontWeight: 800,
                          textTransform: 'uppercase',
                          letterSpacing: '0.06em',
                          border: 'none',
                        }}
                      >
                        Aging Days
                      </th>
                      <th
                        scope="col"
                        style={{
                          width: '22%',
                          padding: '12px 16px',
                          textAlign: 'left',
                          fontSize: '11px',
                          fontWeight: 800,
                          textTransform: 'uppercase',
                          letterSpacing: '0.06em',
                          border: 'none',
                        }}
                      >
                        Recent Update
                      </th>
                      <th
                        scope="col"
                        style={{
                          width: '8%',
                          padding: '12px 14px',
                          textAlign: 'center',
                          fontSize: '11px',
                          fontWeight: 800,
                          textTransform: 'uppercase',
                          letterSpacing: '0.06em',
                          border: 'none',
                        }}
                      >
                        Responsible
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleHighImpact.map((item) => {
                      const isEditing = editingHighImpactId === item.requestId;
                      const severityColor = item.agingDays > 30 ? 'var(--ui-danger, #ef4444)'
                        : item.agingDays >= 15 ? 'var(--ui-orange, #f97316)'
                          : item.agingDays >= 8 ? 'var(--ui-warning, #f59e0b)'
                            : 'var(--ui-success, #10b981)';

                      return (
                        <tr
                          key={item.requestId}
                          style={{
                            borderBottom: '1px solid var(--ui-border, #1e293b)',
                            transition: 'background 0.12s ease',
                          }}
                          onMouseEnter={(e) =>
                            ((e.currentTarget as HTMLTableRowElement).style.background = 'rgba(37,99,235,0.05)')
                          }
                          onMouseLeave={(e) =>
                            ((e.currentTarget as HTMLTableRowElement).style.background = 'transparent')
                          }
                        >
                          <td style={{ padding: '14px 12px', textAlign: 'center', verticalAlign: 'middle', border: 'none' }}>
                            <RequestIdLink requestId={item.requestId} />
                          </td>
                          <td style={{ padding: '14px 14px', textAlign: 'left', verticalAlign: 'middle', border: 'none' }}>
                            <span style={{ fontWeight: 700, fontSize: '13px' }}>
                              {item.category || '—'}
                            </span>
                          </td>
                          <td style={{ padding: '14px 14px', textAlign: 'left', verticalAlign: 'middle', border: 'none' }}>
                            <span style={{ color: 'var(--ui-secondary)', fontSize: '12.5px', fontWeight: 500 }}>
                              {item.subCategory || '—'}
                            </span>
                          </td>
                          <td
                            style={{
                              padding: '14px 16px',
                              textAlign: 'left',
                              verticalAlign: 'middle',
                              border: 'none',
                              fontSize: '13px',
                              lineHeight: 1.6,
                              whiteSpace: 'pre-wrap',
                              wordBreak: 'break-word',
                            }}
                          >
                            {item.description || '—'}
                          </td>
                          <td
                            style={{
                              padding: '14px 12px',
                              textAlign: 'center',
                              verticalAlign: 'middle',
                              border: 'none',
                            }}
                          >
                            <span
                              style={{
                                display: 'inline-block',
                                background: `color-mix(in srgb, ${severityColor} 9%, var(--ui-surface, #111c30))`,
                                border: `1px solid ${severityColor}`,
                                color: severityColor,
                                fontSize: '11px',
                                fontWeight: 800,
                                padding: '2px 8px',
                                borderRadius: '6px',
                                minWidth: '40px',
                                textAlign: 'center',
                              }}
                            >
                              {item.agingDays}d
                            </span>
                          </td>
                          <td style={{ padding: '10px 14px', textAlign: 'left', verticalAlign: 'middle', border: 'none' }}>
                            {isEditing ? (
                              <div
                                style={{
                                  background: 'var(--ui-inset, #091426)',
                                  border: '1px solid var(--ui-link, #2563eb)',
                                  borderRadius: '8px',
                                  padding: '8px',
                                  display: 'flex',
                                  flexDirection: 'column',
                                  gap: '6px',
                                }}
                              >
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '4px' }}>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const now = new Date();
                                      const prefix = `${now.getMonth() + 1}/${now.getDate()} - `;
                                      if (!editingHighImpactNote.startsWith(prefix)) {
                                        setEditingHighImpactNote((prev) => `${prefix}${prev}`);
                                      }
                                    }}
                                    style={{
                                      fontSize: '10px',
                                      padding: '2px 6px',
                                      borderRadius: '4px',
                                      border: '1px solid var(--ui-control-border)',
                                      background: 'transparent',
                                      color: 'var(--ui-link, #38bdf8)',
                                      cursor: 'pointer',
                                    }}
                                  >
                                    + Date
                                  </button>
                                </div>
                                <textarea
                                  value={editingHighImpactNote}
                                  rows={3}
                                  onChange={(e) => setEditingHighImpactNote(e.target.value)}
                                  style={{
                                    width: '100%',
                                    padding: '6px 8px',
                                    fontSize: '12px',
                                    border: '1px solid var(--ui-control-border)',
                                    borderRadius: '4px',
                                    color: 'var(--ui-text, #f8fafc)',
                                    background: 'var(--ui-surface, #0f172a)',
                                    lineHeight: 1.5,
                                    resize: 'vertical',
                                  }}
                                />
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '6px' }}>
                                  <button
                                    type="button"
                                    onClick={() => setEditingHighImpactId(null)}
                                    style={{
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '2px',
                                      fontSize: '11px',
                                      padding: '3px 8px',
                                      border: '1px solid var(--ui-border)',
                                      borderRadius: '4px',
                                      background: 'transparent',
                                      color: 'var(--ui-muted, #94a3b8)',
                                      cursor: 'pointer',
                                    }}
                                  >
                                    <X size={12} /> Cancel
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const updated = highImpactIncidents.map((h) =>
                                        h.requestId === item.requestId
                                          ? { ...h, recentUpdate: editingHighImpactNote.trim() }
                                          : h
                                      );
                                      setHighImpactIncidents(updated);
                                      onSaveReport?.({ ...fullReport, highImpactIncidents: updated });
                                      setEditingHighImpactId(null);
                                      setToastMessage({ text: `Updated recent note for ${item.requestId}`, type: 'success' });
                                    }}
                                    style={{
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '2px',
                                      fontSize: '11px',
                                      padding: '3px 10px',
                                      border: 'none',
                                      borderRadius: '4px',
                                      background: '#2563eb',
                                      color: '#ffffff',
                                      fontWeight: 700,
                                      cursor: 'pointer',
                                    }}
                                  >
                                    <Check size={12} /> Save
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <div
                                style={{
                                  display: 'flex',
                                  alignItems: 'flex-start',
                                  justifyContent: 'space-between',
                                  gap: '8px',
                                }}
                              >
                                <div style={{ flex: 1 }}>
                                  {item.recentUpdate && item.recentUpdate.trim() ? (
                                    <div className="aging-update-card">
                                      <div className="aging-update-copy">
                                        {renderSingleColorUpdateText(item.recentUpdate)}
                                      </div>
                                      {item.addedAt && (
                                        <div className="aging-update-meta">
                                          <span>{new Date(item.addedAt).toLocaleDateString()}</span>
                                          {item.addedBy && <span>by {item.addedBy}</span>}
                                        </div>
                                      )}
                                    </div>
                                  ) : (
                                    <span style={{ color: 'var(--ui-muted, #64748b)', fontSize: '13px', display: 'inline-block', padding: '4px 6px' }}>—</span>
                                  )}
                                </div>
                                {!isPublicView && (
                                  <button
                                    type="button"
                                    title="Edit recent update note"
                                    onClick={() => {
                                      setEditingHighImpactId(item.requestId);
                                      setEditingHighImpactNote(item.recentUpdate || '');
                                    }}
                                    style={{
                                      background: 'transparent',
                                      border: 'none',
                                      color: 'var(--ui-muted, #64748b)',
                                      cursor: 'pointer',
                                      padding: '2px',
                                      borderRadius: '4px',
                                      flexShrink: 0,
                                      marginTop: '2px',
                                    }}
                                    onMouseEnter={(e) => ((e.currentTarget as HTMLElement).style.color = '#38bdf8')}
                                    onMouseLeave={(e) => ((e.currentTarget as HTMLElement).style.color = 'var(--ui-muted, #64748b)')}
                                  >
                                    <Edit2 size={13} aria-hidden="true" />
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                          <td style={{ padding: '14px 12px', textAlign: 'center', verticalAlign: 'middle', border: 'none' }}>
                            <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}>
                              <span
                                style={{
                                  fontWeight: 700,
                                  fontSize: '12.5px',
                                }}
                              >
                                {item.responsibleOrDependency || '—'}
                              </span>
                              {!isPublicView && (
                                <button
                                  type="button"
                                  title={`Remove ${item.requestId} from High Impact`}
                                  onClick={() => {
                                    const updated = highImpactIncidents.filter((h) => h.requestId !== item.requestId);
                                    setHighImpactIncidents(updated);
                                    onSaveReport?.({ ...fullReport, highImpactIncidents: updated });
                                  }}
                                  style={{
                                    background: 'transparent',
                                    border: 'none',
                                    color: 'var(--ui-muted, #64748b)',
                                    cursor: 'pointer',
                                    padding: '3px',
                                    borderRadius: '4px',
                                  }}
                                  onMouseEnter={(e) => ((e.currentTarget as HTMLElement).style.color = '#ef4444')}
                                  onMouseLeave={(e) => ((e.currentTarget as HTMLElement).style.color = 'var(--ui-muted, #64748b)')}
                                >
                                  <Trash2 size={13} aria-hidden="true" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
