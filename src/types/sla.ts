export interface TeamSLAResult {
  teamName: string;
  total: number;
  failed: number;
  passed: number;
  slaPassRate: number | null;

  incidentIds: string[];
  failedIncidentIds: string[];
  passedIncidentIds: string[];
}

export const SLA_PASS_RATE_TARGET = 85;

export interface SLAReport {
  firstResponse: TeamSLAResult[];
  resolutionTime: TeamSLAResult[];

  firstResponseTotal: TeamSLAResult;
  resolutionTimeTotal: TeamSLAResult;
}

export interface PreviousWeekSLA {
  firstResponse: Record<string, number | null>;
  resolutionTime: Record<string, number | null>;
  firstResponseTotal: number | null;
  resolutionTimeTotal: number | null;
  ecsSds?: Partial<Record<'firstResponse' | 'resolutionTime', Record<string, number | null>>>;
  ecsIss?: Partial<Record<'firstResponse' | 'resolutionTime', Record<string, number | null>>>;
  serviceRequests?: Omit<PreviousWeekSLA, 'serviceRequests'>;
}

/** Weekly completion for incidents filed in the last 7 days */
export interface WeeklyCompletion {
  firstResponse: {
    passed: number;
    failed: number;
    slaPassRate: number | null;
    passedIncidentIds?: string[];
    failedIncidentIds?: string[];
  };
  resolution: {
    passed: number;
    failed: number;
    slaPassRate: number | null;
    passedIncidentIds?: string[];
    failedIncidentIds?: string[];
  };
}

export interface WeeklyReportData {
  reportTitle: string;
  reportPeriod: string;
  generatedAt: Date;

  currentWeek: SLAReport;
  previousWeek: PreviousWeekSLA;
  weeklyCompletion: WeeklyCompletion;

  teamOrder: string[];
  ecsSds?: Pick<SLAReport, 'firstResponse' | 'resolutionTime'>;
  ecsIss?: Pick<SLAReport, 'firstResponse' | 'resolutionTime'>;
}
