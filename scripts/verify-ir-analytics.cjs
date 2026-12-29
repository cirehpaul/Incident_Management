const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
require('./register-typescript.cjs');
require.extensions['.css'] = () => {};

const { DEFAULT_FILTERS } = require('../src/types/ir-analytics.ts');
const {
  applyFilters,
  computeAgingDistribution,
  computeDepartmentDistribution,
  computeIncidentTypeDistribution,
  computeMonthlyTrend,
  computeStatusDistribution,
  computeSummaryStats,
  computeTechnicianRankings,
  convertIncidentsToNormalizedTickets,
  mergeAnalyticsSnapshots,
} = require('../src/lib/ir-analytics/engine.ts');
const { IRAnalyticsDashboard } = require('../src/components/ir-analytics/IRAnalyticsDashboard.tsx');

const now = new Date();
const daysAgo = (days) => new Date(+now - days * 86_400_000).toISOString();
const statuses = ['Open', 'On Hold', 'Awaiting Problem', 'Pending', 'In Progress', 'Escalated', 'Closed', 'Resolved'];
const incidents = Array.from({ length: 17 }, (_, index) => ({
  requestId: `TEST-${index + 1}`,
  requestStatus: statuses[index % statuses.length],
  assignedTeam: `Tech ${index + 1}`,
  department: `Department ${index + 1}`,
  category: `Category ${index + 1}`,
  createdTime: index === 5 ? null : daysAgo([1, 4, 9, 16, 33, 240][index % 6]),
}));
const oldDuplicate = { ...incidents[0], requestId: ' test-1 ', requestStatus: 'Closed' };
const tickets = mergeAnalyticsSnapshots([
  { snapshotTime: +now, tickets: convertIncidentsToNormalizedTickets(incidents, 'latest', now) },
  { snapshotTime: +now - 1000, tickets: convertIncidentsToNormalizedTickets([oldDuplicate], 'older', now) },
]);
assert.equal(tickets.length, 17);
assert.equal(tickets[0].rawStatus, 'Open');

const summary = computeSummaryStats(tickets.length, tickets, 14);
assert.equal(summary.activeTickets, 13);
assert.equal(summary.closedTickets + summary.resolvedTickets, 4);
assert.equal(summary.stagnantTickets, 6);
assert.equal(summary.noMovement30d, 4);
assert.equal(computeTechnicianRankings(tickets, 14).reduce((sum, row) => sum + row.stagnantTickets, 0), 6);

const active = applyFilters(tickets, { ...DEFAULT_FILTERS, workload: 'active' });
const completed = applyFilters(tickets, { ...DEFAULT_FILTERS, workload: 'completed' });
assert.equal(active.length + completed.length, summary.totalUniqueTickets);
assert.equal(active.length, summary.activeTickets);
assert.ok(active.some(ticket => ticket.rawStatus === 'On Hold'));
assert.equal(applyFilters(tickets, { ...DEFAULT_FILTERS, status: 'Awaiting Problem' }).length, 2);
assert.equal(applyFilters(tickets, { ...DEFAULT_FILTERS, status: 'Closed' }).length, 2);

const count = (rows) => rows.reduce((sum, row) => sum + row.value, 0);
assert.equal(count(computeStatusDistribution(tickets)), summary.totalUniqueTickets);
assert.equal(computeIncidentTypeDistribution(tickets).length, 17);
assert.equal(count(computeIncidentTypeDistribution(tickets)), summary.totalUniqueTickets);
assert.equal(computeDepartmentDistribution(tickets).length, 17);
assert.equal(count(computeDepartmentDistribution(active)), active.length);
assert.equal(count(computeAgingDistribution(tickets)), summary.activeTickets);
assert.equal(count(computeAgingDistribution(tickets, true)), summary.totalUniqueTickets);
const unknownAge = { chart: 'aging', label: 'Unknown age', bucket: 'unknown' };
assert.equal(applyFilters(tickets, DEFAULT_FILTERS, unknownAge).length, 1);
const months = computeMonthlyTrend(tickets);
assert.ok(count(months) < summary.totalUniqueTickets);
const recentMonth = months.at(-1);
assert.equal(applyFilters(tickets, DEFAULT_FILTERS, { chart: 'trend', label: recentMonth.label }).length, recentMonth.value);

const dashboard = renderToStaticMarkup(React.createElement(IRAnalyticsDashboard, {
  agingReports: [{ id: 'older', title: 'Older', period: 'Test', reportData: { generatedAt: daysAgo(1) }, routedIncidents: [oldDuplicate] }],
  monthlyReports: [{ id: 'latest', title: 'Latest', period: 'Test', reportData: { generatedAt: now.toISOString(), allTickets: incidents }, routedIncidents: [] }],
  legacyReports: [],
  isLoading: false,
  hasLoadError: false,
}));
assert.match(dashboard, /17 Total Incidents/);
assert.match(dashboard, /13 of 17 incidents/);
assert.equal((dashboard.match(/class="analytics-ranking-row analytics-ranking-others"/g) ?? []).length, 2);
assert.match(dashboard, /aria-label="Others: 12, 70\.6%" aria-expanded="false"/);
assert.match(dashboard, /aria-label="Unknown age: \d+"/);
assert.doesNotMatch(dashboard, /class="analytics-ranking-name">Department 17<\/span>/);

const unassignedIncidents = [
  { ...incidents[0], department: '', assignedTeam: 'Tech A' },
  { ...incidents[1], department: ' not assigned ', assignedTeam: 'Tech A' },
  { ...incidents[2], department: '', assignedTeam: 'Tech B' },
  incidents[3],
];
const unassignedDashboard = renderToStaticMarkup(React.createElement(IRAnalyticsDashboard, {
  agingReports: [{ id: 'unassigned', title: 'Unassigned fixture', period: 'Test', routedIncidents: unassignedIncidents }],
  monthlyReports: [], legacyReports: [], isLoading: false, hasLoadError: false,
}));
assert.match(unassignedDashboard, /4 Total Incidents/);
assert.match(unassignedDashboard, /aria-expanded="false" aria-controls=":\w+:"[^>]*>.*?Not Assigned.*?<strong>3<\/strong><span class="analytics-ranking-note">75\.0%<\/span>/);
console.log('IR analytics checks passed: deduplication, workload and inactivity totals, chart filters, and top-five overflow.');
