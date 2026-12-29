import type { Incident } from '@/types/incident';
import { matchesEcsHradPosOperations } from '@/lib/routing/routing-engine';
import { getAutomaticServiceRequestTechnician } from '@/lib/report/request-kind';

export function getImportedTechnician(incident: Incident): string {
  const entry = Object.entries(incident.rawData || {}).find(([key]) => key.trim().toLowerCase() === 'technician');
  return String(entry?.[1] ?? '').trim() || incident.sourceTeam || incident.assignedTeam || 'Unassigned';
}

export function canonicalMonthlyTechnician(name: string): string {
  const trimmed = name.trim();
  const key = trimmed.replace(/\s+/g, ' ').toLowerCase();
  if (/^(?:ecs )?sds fintech(?: team)?$/.test(key)) return 'ECS SDS Fintech';
  if (/^(?:ecs )?iss binondo$/.test(key)) return 'ECS ISS Binondo';
  return trimmed || 'Unassigned';
}

export function getTechnician(incident: Incident): string {
  if (incident.reportTechnician) return canonicalMonthlyTechnician(incident.reportTechnician);
  const serviceRequestTechnician = getAutomaticServiceRequestTechnician(incident);
  if (serviceRequestTechnician) return serviceRequestTechnician;
  const technician = getImportedTechnician(incident);
  return matchesEcsHradPosOperations(incident, technician) ? 'ECS HR' : canonicalMonthlyTechnician(technician);
}
