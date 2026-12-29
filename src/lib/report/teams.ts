import type { Incident } from '@/types/incident';

export function getIncidentTeam(incident: Incident): string {
  return incident.reportTechnician?.trim() || incident.assignedTeam?.trim() || incident.sourceTeam?.trim() || 'Unassigned';
}

export function groupReportIncidentsByTeam(incidents: Incident[]): Map<string, Incident[]> {
  const groups = new Map<string, Incident[]>();
  for (const incident of incidents) {
    const team = getIncidentTeam(incident);
    const group = groups.get(team);
    if (group) group.push(incident);
    else groups.set(team, [incident]);
  }
  return groups;
}

export function getReportTeamOrder(incidents: Incident[], preferred: string[]): string[] {
  return Array.from(new Set([...preferred, ...incidents.map(getIncidentTeam)]));
}
