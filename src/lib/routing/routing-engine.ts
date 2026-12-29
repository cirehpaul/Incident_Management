import type { Incident } from '@/types/incident';
import type { RoutingRule, RoutingConfig, RoutingResult, RoutingSummary } from '@/types/routing';
import { getAutomaticServiceRequestTechnician } from '@/lib/report/request-kind';

export const REPORT_TEAMS = [
  'ECS HR',
  'ECS ADMIN',
  'ECS ISS',
  'ECS SDS',
  'ECS PSD',
  'ECS ISMS Support',
];

const ECS_HRAD_POS_OPERATIONS_RULE: RoutingRule = {
  id: 'ecs-hrad-pos-operations-to-hr',
  name: 'ECS HRAD POS Operations → ECS HR',
  description: 'POS Services Operations incidents handled by ECS HRAD are assigned to ECS HR',
  priority: 9,
  conditions: {
    sourceTeams: ['ECS HRAD'],
    categories: ['Operational Issues'],
    categoryMatch: 'exact',
    subCategories: [
      'POS Services Operation',
      'POS Services Operations',
      'POS Services Operation Issues',
      'POS Services Operations Issues',
    ],
  },
  assignedTeam: 'ECS HR',
  enabled: true,
};

export const DEFAULT_ROUTING_RULES: RoutingRule[] = [
  {
    id: 'facility-to-admin',
    name: 'Facility → ECS ADMIN',
    description: 'Facility-related incidents from ISS teams are reassigned to ECS ADMIN',
    priority: 1,
    conditions: {
      sourceTeams: ['ISS Binondo', 'ISS MT'],
      categories: ['Facility'],
      categoryMatch: 'contains',
    },
    assignedTeam: 'ECS ADMIN',
    enabled: true,
  },
  {
    id: 'hardware-to-iss',
    name: 'Hardware → ECS ISS',
    description: 'Hardware-related incidents are always assigned to ECS ISS',
    priority: 2,
    conditions: {
      categories: ['Hardware'],
      categoryMatch: 'contains',
    },
    assignedTeam: 'ECS ISS',
    enabled: true,
  },
  {
    id: 'network-to-iss',
    name: 'Network → ECS ISS',
    description: 'Network-related incidents are always assigned to ECS ISS',
    priority: 3,
    conditions: {
      categories: ['Network'],
      categoryMatch: 'contains',
    },
    assignedTeam: 'ECS ISS',
    enabled: true,
  },
  {
    id: 'hr-routing',
    name: 'HR Issues → ECS HR',
    description: 'HR-related incidents are assigned to ECS HR',
    priority: 4,
    conditions: {
      categories: ['HR', 'Human Resource'],
      categoryMatch: 'contains',
    },
    assignedTeam: 'ECS HR',
    enabled: true,
  },
  {
    id: 'safety-security-to-iss',
    name: 'Safety & Security → ECS ISS',
    description: 'Safety & Security incidents (Security Breaches, Virus/Malware, etc.) belong to ECS ISS / ISS Binondo',
    priority: 5,
    conditions: {
      categories: ['Safety & Security', 'Safety'],
      categoryMatch: 'contains',
    },
    assignedTeam: 'ECS ISS',
    enabled: true,
  },
  {
    id: 'isms-routing',
    name: 'ISMS → ECS ISMS Support',
    description: 'ISMS/Information Security incidents are assigned to ECS ISMS Support',
    priority: 6,
    conditions: {
      categories: ['ISMS', 'Information Security'],
      excludeCategories: ['Safety & Security', 'Safety'],
      categoryMatch: 'contains',
    },
    assignedTeam: 'ECS ISMS Support',
    enabled: true,
  },
  {
    id: 'sds-routing',
    name: 'SDS → ECS SDS',
    description: 'SDS-related incidents are assigned to ECS SDS',
    priority: 7,
    conditions: {
      categories: ['SDS', 'Service Desk'],
      categoryMatch: 'contains',
    },
    assignedTeam: 'ECS SDS',
    enabled: true,
  },
  {
    id: 'psd-routing',
    name: 'PSD → ECS PSD',
    description: 'PSD-related incidents are assigned to ECS PSD',
    priority: 8,
    conditions: {
      categories: ['PSD', 'Professional Service'],
      categoryMatch: 'contains',
    },
    assignedTeam: 'ECS PSD',
    enabled: true,
  },
  ECS_HRAD_POS_OPERATIONS_RULE,
];

export const DEFAULT_TEAM_MAPPING: Record<string, string> = {
  'ISS Binondo': 'ECS ISS',
  'ISS MT': 'ECS ISS',
  'ECS HR': 'ECS HR',
  'ECS SDS': 'ECS SDS',
  'ECS PSD': 'ECS PSD',
  'ECS ISMS Support': 'ECS ISMS Support',
  'ECS HRAD': 'ECS ADMIN',
};

export const DEFAULT_ROUTING_CONFIG: RoutingConfig = {
  rules: DEFAULT_ROUTING_RULES,
  defaultTeamMapping: DEFAULT_TEAM_MAPPING,
  reportTeams: REPORT_TEAMS,
};

function normalizeRoutingValue(value?: string): string {
  return (value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function matchesRule(
  incident: Pick<Incident, 'sourceTeam' | 'category' | 'subCategory'>,
  rule: RoutingRule
): boolean {
  if (!rule.enabled) return false;

  const { conditions } = rule;

  if (conditions.sourceTeams && conditions.sourceTeams.length > 0) {
    const sourceTeam = normalizeRoutingValue(incident.sourceTeam);
    const sourceMatch = conditions.sourceTeams.some(
      (team) => normalizeRoutingValue(team) === sourceTeam
    );
    if (!sourceMatch) return false;
  }

  if (conditions.excludeCategories && conditions.excludeCategories.length > 0) {
    const categoryLower = incident.category.toLowerCase();
    const isExcluded = conditions.excludeCategories.some((cat) =>
      categoryLower.includes(cat.toLowerCase())
    );
    if (isExcluded) return false;
  }

  if (conditions.categories && conditions.categories.length > 0) {
    const categoryLower = normalizeRoutingValue(incident.category);
    const categoryMatch = conditions.categories.some((cat) => {
      const catLower = normalizeRoutingValue(cat);
      if (conditions.categoryMatch === 'exact') {
        return categoryLower === catLower;
      }
      return categoryLower.includes(catLower);
    });
    if (!categoryMatch) return false;
  }

  if (conditions.subCategories?.length) {
    const subCategory = normalizeRoutingValue(incident.subCategory);
    if (!conditions.subCategories.some((name) => normalizeRoutingValue(name) === subCategory)) return false;
  }

  return true;
}

export function matchesEcsHradPosOperations(
  { category, subCategory }: Pick<Incident, 'category' | 'subCategory'>,
  technician: string
): boolean {
  return matchesRule({ category, subCategory, sourceTeam: technician }, ECS_HRAD_POS_OPERATIONS_RULE);
}

export function resolveAssignedTeam(
  incident: Incident,
  config: RoutingConfig
): RoutingResult {
  const serviceRequestTechnician = getAutomaticServiceRequestTechnician(incident);
  const rule = serviceRequestTechnician
    ? { id: 'warehouse-requisition-form-to-hrad-admin', name: 'Warehouse Requisition Form → ECS HRAD ADMIN', assignedTeam: serviceRequestTechnician }
    : [...config.rules].sort((a, b) => a.priority - b.priority).find(candidate => matchesRule(incident, candidate));
  const defaultMappedTeam = config.defaultTeamMapping[incident.sourceTeam] || incident.sourceTeam;

  if (rule) {
    return {
      requestId: incident.requestId,
      sourceTeam: incident.sourceTeam,
      category: incident.category,
      subCategory: incident.subCategory,
      item: incident.item,
      autoAssignedGroup: rule.assignedTeam,
      originalAssignment: incident.sourceTeam,
      finalAssignedTeam: rule.assignedTeam,
      routingReason: rule.name,
      wasReassigned: rule.assignedTeam !== incident.sourceTeam && rule.assignedTeam !== defaultMappedTeam,
      matchedRuleId: rule.id,
    };
  }

  const mappedTeam = config.defaultTeamMapping[incident.sourceTeam];
  if (mappedTeam) {
    return {
      requestId: incident.requestId,
      sourceTeam: incident.sourceTeam,
      category: incident.category,
      subCategory: incident.subCategory,
      item: incident.item,
      autoAssignedGroup: mappedTeam,
      originalAssignment: incident.sourceTeam,
      finalAssignedTeam: mappedTeam,
      routingReason: 'Default team mapping',
      wasReassigned: false,
    };
  }

  const sourceUpper = incident.sourceTeam.toUpperCase();
  const matchedReportTeam = config.reportTeams.find(
    (t) => sourceUpper.includes(t.replace('ECS ', '').toUpperCase())
  );

  if (matchedReportTeam) {
    const wasReassigned =
      matchedReportTeam !== incident.sourceTeam && matchedReportTeam !== defaultMappedTeam;
    return {
      requestId: incident.requestId,
      sourceTeam: incident.sourceTeam,
      category: incident.category,
      subCategory: incident.subCategory,
      item: incident.item,
      autoAssignedGroup: matchedReportTeam,
      originalAssignment: incident.sourceTeam,
      finalAssignedTeam: matchedReportTeam,
      routingReason: 'Fuzzy team match',
      wasReassigned,
    };
  }

  return {
    requestId: incident.requestId,
    sourceTeam: incident.sourceTeam,
    category: incident.category,
    subCategory: incident.subCategory,
    item: incident.item,
    autoAssignedGroup: 'ECS ISS',
    originalAssignment: incident.sourceTeam,
    finalAssignedTeam: 'ECS ISS',
    routingReason: 'No matching rule — defaulted to ECS ISS',
    wasReassigned: defaultMappedTeam !== 'ECS ISS',
  };
}

export function applyRouting(
  incidents: Incident[],
  config: RoutingConfig = DEFAULT_ROUTING_CONFIG
): { routedIncidents: Incident[]; summary: RoutingSummary } {
  const results: RoutingResult[] = [];
  const routedIncidents: Incident[] = [];
  let reassigned = 0;
  let unchanged = 0;

  for (const incident of incidents) {
    const automaticResult = resolveAssignedTeam(incident, config);
    const result = incident.reportTechnician ? {
      ...automaticResult,
      finalAssignedTeam: incident.reportTechnician,
      routingReason: incident.routingReason,
      wasReassigned: incident.wasReassigned,
    } : automaticResult;
    results.push(result);

    const routedIncident: Incident = {
      ...incident,
      assignedTeam: result.finalAssignedTeam,
      routingReason: result.routingReason,
      wasReassigned: result.wasReassigned,
    };

    routedIncidents.push(routedIncident);

    if (result.wasReassigned) {
      reassigned++;
    } else {
      unchanged++;
    }
  }

  return {
    routedIncidents,
    summary: {
      totalRecords: incidents.length,
      reassignedRecords: reassigned,
      unchangedRecords: unchanged,
      errorsOrWarnings: 0,
      results,
    },
  };
}
