const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const XLSX = require('xlsx');
require('./register-typescript.cjs');

const { calculateSLAReport, calculateWeeklyCompletion } = require('../src/lib/sla/calculator.ts');
const { calculateAgingReport } = require('../src/lib/aging/report.ts');
const { calculateMonthlyReport, monthlyTechnicianBreakdown } = require('../src/lib/monthly/calculator.ts');
const { extractAgingFromStored, extractWeeklySLAFromStored } = require('../src/lib/storage/report-storage.ts');
const { ECS_SDS, ECS_ISS, agingTeamDistribution, agingTeamSlaRows, previousTeamRate, summarizeTeamMetric, weeklyTeamBreakdown } = require('../src/lib/report/team-groups.ts');
const { isWeeklyReportData, toPublicWeeklyReport } = require('../src/lib/report/weekly-publication.ts');
const { AgingReportTable } = require('../src/components/aging/AgingReportTable.tsx');
const { SLAReportTable } = require('../src/components/report/SLAReportTable.tsx');
const { MonthlyReportTable } = require('../src/components/monthly/MonthlyReportTable.tsx');
const { exportToXLSX } = require('../src/lib/report/export.ts');

const createdTime = new Date(2026, 10, 20, 10);
const asOf = new Date(2026, 10, 24, 12);
const incident = (requestId, assignedTeam, sourceTeam, late, item) => ({
  requestId, assignedTeam, sourceTeam, createdTime, requestStatus: 'Open', item,
  rawData: { 'First Response Overdue Status': late ? 'TRUE' : 'FALSE', 'Overdue Status': 'FALSE' },
});
const incidents = [
  incident('1001', 'ECS ISMS Support', 'ECS ISMS Support', true),
  incident('1002', ECS_SDS, 'SDS Fintech Team', false),
  incident('1003', ECS_SDS, 'ECS SDS', false, 'Health Tech Portal'),
  incident('1004', ECS_SDS, 'ECS SDS', false),
  incident('1005', 'ECS HR', 'ECS HR', false, 'Fintech Portal'),
];
const reportPeriod = 'QA fixture';
const previousWeek = { firstResponse: { 'ECS SDS': 100, 'ECS ISMS Support': 0 }, resolutionTime: {}, firstResponseTotal: 80, resolutionTimeTotal: 100 };
const currentWeek = calculateSLAReport(incidents, undefined, asOf);
const weekly = {
  reportTitle: 'Weekly', reportPeriod, generatedAt: asOf, currentWeek, previousWeek,
  weeklyCompletion: calculateWeeklyCompletion(incidents, asOf), teamOrder: currentWeek.firstResponse.map(row => row.teamName),
};
const breakdown = weeklyTeamBreakdown(weekly, incidents);
assert.deepEqual(breakdown.firstResponse.map(row => [row.teamName, row.total]), [
  ['ISMS', 1], ['Fintech', 1], ['Health Tech', 1], ['Other ECS SDS', 1],
]);
const summary = summarizeTeamMetric(ECS_SDS, breakdown.firstResponse);
assert.equal(summary.total, 4);
assert.equal(summary.slaPassRate, 75);
assert.equal(currentWeek.firstResponseTotal.total, 5);
assert.equal(previousTeamRate(previousWeek, 'firstResponse', ECS_SDS), null);
assert.equal(previousTeamRate(previousWeek, 'firstResponse', 'ISMS', true), 0);
const weeklyPrior = extractWeeklySLAFromStored({ reportData: weekly, routedIncidents: incidents });
assert.equal(previousTeamRate(weeklyPrior, 'firstResponse', ECS_SDS), 75);

const published = toPublicWeeklyReport({ ...weekly, previousWeek: weeklyPrior }, incidents);
assert.ok(isWeeklyReportData(published));
assert.deepEqual(toPublicWeeklyReport(published), published);
assert.equal(published.ecsSds.firstResponse.find(row => row.teamName === 'Fintech').incidentIds[0], '1002');
assert.equal(weeklyTeamBreakdown(weekly).firstResponse.find(row => row.teamName === 'Other ECS SDS').total, 3);
assert.doesNotMatch(JSON.stringify(published), /Fintech Portal|Health Tech Portal|SDS Fintech Team/);

const aging = calculateAgingReport(incidents, reportPeriod, { teamTotals: {}, grandTotal: null }, asOf);
const agingSla = agingTeamSlaRows(aging.slaRows, incidents);
const agingDistribution = agingTeamDistribution(aging.agingRows, incidents);
assert.equal(aging.agingGrandTotal, 5);
assert.equal(agingSla.summary.totalIRs, 4);
assert.equal(agingSla.summary.firstResponse.slaPassRate, 75);
assert.equal(agingDistribution.summary.totalAging, 4);
assert.equal(agingDistribution.children.find(row => row.teamName === 'Health Tech').totalAging, 1);
const agingPrior = extractAgingFromStored({ period: reportPeriod, reportData: aging, routedIncidents: incidents });
assert.equal(agingPrior.ecsSdsTeamTotals[ECS_SDS], 4);
assert.equal(previousTeamRate(agingPrior.sla, 'firstResponse', ECS_SDS), 75);

const monthly = calculateMonthlyReport(incidents.map((ticket, index) => ({
  ...ticket, requestStatus: index === 0 ? 'Open' : 'Closed', category: 'Software',
})), reportPeriod, undefined, asOf);
const monthlyTeams = monthlyTechnicianBreakdown(monthly.technicianSLA, monthly.allTickets);
const monthlySds = monthlyTeams.rows.find((row) => row.technician === ECS_SDS);
assert.equal(monthlySds.frTotal, 4);
assert.equal(monthlySds.rtTotal, 3);
assert.equal(monthlySds.frPassRate, 75);
assert.equal(monthlyTeams.children.find((row) => row.technician === 'Fintech').rtTotal, 1);
assert.ok(monthlyTeams.rows.every((row) => !['ECS ISMS Support', 'ECS SDS Fintech'].includes(row.technician)));
assert.equal(monthlyTeams.rows.reduce((sum, row) => sum + row.frTotal, 0), monthly.technicianTotals.frTotal);

const bankTickets = [
  { ...incident('2001', ECS_SDS, ECS_SDS, false), subCategory: 'EQB Systems/Applications' },
  { ...incident('2002', 'ECS ISS Binondo', 'ISS Binondo', true), department: 'Equitable Bank' },
  { ...incident('2003', 'ECS ISMS Support', 'ECS ISMS Support', false, 'Equitable Bank portal') },
  { ...incident('2004', 'ECS SDS Fintech', 'ECS SDS Fintech', true), department: 'EQB' },
  { ...incident('2005', 'ECS ISS Binondo', 'ISS Binondo', false), department: 'EQBX' },
  { ...incident('2006', 'ECS ISS Binondo', 'ISS Binondo', false), rawData: { 'Affected Client/Department': 'EQB' } },
  incident('2007', 'ECS ISMS Support', 'EQB Support', true),
  { ...incident('2008', ECS_SDS, ECS_SDS, false), rawData: { 'System/Application/Server name:': 'EQB_POS' } },
  { ...incident('2009', 'ECS ISS Binondo', 'ISS Binondo', false), description: 'Compared with an EQB incident' },
];
const bankIds = ['2001', '2002', '2003', '2004', '2006', '2007', '2008'];
const rawBankWeekly = { ...weekly, currentWeek: calculateSLAReport(bankTickets, undefined, asOf) };
const bankWeekly = toPublicWeeklyReport(rawBankWeekly, bankTickets);
const bankFintech = bankWeekly.ecsSds.firstResponse.find((row) => row.teamName === 'Fintech');
assert.deepEqual([...bankFintech.incidentIds].sort(), bankIds);
assert.ok(bankFintech.failedIncidentIds.includes('2002'));
assert.deepEqual(bankWeekly.currentWeek.firstResponse.find((row) => row.teamName === 'ECS ISS Binondo').incidentIds, ['2005', '2009']);
assert.equal(bankWeekly.currentWeek.firstResponse.reduce((sum, row) => sum + row.total, 0), bankTickets.length);
assert.deepEqual(toPublicWeeklyReport(bankWeekly), bankWeekly);
assert.doesNotMatch(JSON.stringify(bankWeekly), /Equitable Bank|EQB Systems/);

const bankAging = calculateAgingReport(bankTickets, reportPeriod, { teamTotals: {}, grandTotal: null }, asOf);
const bankAgingSla = agingTeamSlaRows(bankAging.slaRows, bankTickets);
const bankAgingDistribution = agingTeamDistribution(bankAging.agingRows, bankTickets);
for (const result of [bankAgingSla, bankAgingDistribution]) {
  assert.deepEqual([...result.children.find((row) => row.teamName === 'Fintech').incidentIds].sort(), bankIds);
  assert.deepEqual(result.rows.find((row) => row.teamName === 'ECS ISS Binondo').incidentIds, ['2005', '2009']);
}
assert.equal(bankAgingDistribution.rows.reduce((sum, row) => sum + row.totalAging, 0), bankAging.agingGrandTotal);

const bankMonthly = calculateMonthlyReport(bankTickets.map((ticket) => ({ ...ticket, category: 'Software',
  requestStatus: ticket.requestId === '2002' ? 'Open' : 'Closed' })), reportPeriod, undefined, asOf);
const bankMonthlyTeams = monthlyTechnicianBreakdown(bankMonthly.technicianSLA, bankMonthly.allTickets);
const monthlyFintech = bankMonthlyTeams.children.find((row) => row.technician === 'Fintech');
assert.deepEqual([...monthlyFintech.frTotalIds].sort(), bankIds);
assert.deepEqual([...monthlyFintech.frFailedIds].sort(),
  bankMonthly.technicianSLA.flatMap((row) => row.frFailedIds).filter((id) => bankIds.includes(id)).sort());
assert.deepEqual([...monthlyFintech.rtTotalIds].sort(), bankIds.filter(id => id !== '2002'));
assert.equal(bankMonthlyTeams.rows.reduce((sum, row) => sum + row.frTotal, 0), bankMonthly.technicianTotals.frTotal);
assert.equal(bankMonthlyTeams.rows.reduce((sum, row) => sum + row.rtTotal, 0), bankMonthly.technicianTotals.rtTotal);

const healthTickets = [
  { ...incident('4001', ECS_ISS, 'ECS ISS MT', false), subCategory: 'MyHealth Systems/Applications' },
  { ...incident('4002', 'ECS SDS Fintech', 'ECS SDS Fintech', true), department: 'EQB', description: 'eMedCore+ login issue' },
  { ...incident('4003', ECS_SDS, ECS_SDS, false), rawData: {
    'First Response Overdue Status': 'FALSE', 'Overdue Status': 'FALSE', 'System/Application/Server name:': 'USQP_PROD',
  } },
  { ...incident('4004', ECS_ISS, 'ECS ISS MT', false), department: 'EQB' },
  { ...incident('4005', ECS_ISS, 'ECS ISS MT', false), description: 'USQPX' },
];
const healthIds = ['4001', '4002', '4003'];
const healthAging = calculateAgingReport(healthTickets, reportPeriod, { teamTotals: {}, grandTotal: null }, asOf);
const healthAgingSla = agingTeamSlaRows(healthAging.slaRows, healthTickets);
const healthAgingDistribution = agingTeamDistribution(healthAging.agingRows, healthTickets);
for (const result of [healthAgingSla, healthAgingDistribution]) {
  assert.deepEqual(result.children.find(row => row.teamName === 'Health Tech').incidentIds.sort(), healthIds);
  assert.deepEqual(result.children.find(row => row.teamName === 'Fintech').incidentIds, ['4004']);
  assert.deepEqual(result.rows.find(row => row.teamName === ECS_ISS).incidentIds, ['4005']);
}
const healthAgingRow = healthAgingDistribution.children.find(row => row.teamName === 'Health Tech');
assert.deepEqual(Object.values(healthAgingRow.bucketIncidentIds).flat().sort(), healthIds);
assert.equal(healthAgingDistribution.rows.reduce((sum, row) => sum + row.totalAging, 0), healthAging.agingGrandTotal);
assert.deepEqual(healthAgingSla.children.find(row => row.teamName === 'Health Tech').firstResponse.failedIds, ['4002']);
assert.equal(extractAgingFromStored({ reportData: healthAging, routedIncidents: healthTickets }).ecsSdsTeamTotals['Health Tech'], 3);

const healthMonthly = calculateMonthlyReport(healthTickets.map(ticket => ({
  ...ticket, requestStatus: ticket.requestId === '4003' ? 'Open' : 'Closed',
})), reportPeriod, undefined, asOf);
const healthMonthlyTeams = monthlyTechnicianBreakdown(healthMonthly.technicianSLA, healthMonthly.allTickets);
const monthlyHealth = healthMonthlyTeams.children.find(row => row.technician === 'Health Tech');
assert.deepEqual(monthlyHealth.frTotalIds.sort(), healthIds);
assert.deepEqual(monthlyHealth.frFailedIds, ['4002']);
assert.deepEqual(monthlyHealth.rtTotalIds.sort(), ['4001', '4002']);
assert.deepEqual(healthMonthlyTeams.children.find(row => row.technician === 'Fintech').frTotalIds, ['4004']);
assert.deepEqual(healthMonthlyTeams.issChildren.find(row => row.technician === 'Makati').frTotalIds, ['4005']);
assert.equal(healthMonthlyTeams.rows.reduce((sum, row) => sum + row.frTotal, 0), healthMonthly.technicianTotals.frTotal);
assert.equal(healthMonthlyTeams.rows.reduce((sum, row) => sum + row.rtTotal, 0), healthMonthly.technicianTotals.rtTotal);

let exportedWorkbook;
const writeFile = XLSX.writeFile;
XLSX.writeFile = (workbook) => { exportedWorkbook = workbook; };
try {
  for (const [report, sheets] of [[rawBankWeekly, ['Weekly SLA Summary']], [bankAging, ['SLA Compliance', 'Aging Distribution']]]) {
    exportToXLSX(bankTickets, report);
    for (const name of sheets) {
      const rows = XLSX.utils.sheet_to_json(exportedWorkbook.Sheets[name], { header: 1 });
      const totalColumn = name === 'Aging Distribution' ? 7 : 1;
      assert.equal(rows.find(row => row[0] === 'ECS SDS Fintech')[totalColumn], bankIds.length);
      assert.equal(rows.at(-1)[totalColumn], bankTickets.length);
    }
  }
  exportToXLSX(healthTickets, healthAging);
  for (const [name, totalColumn] of [['SLA Compliance', 1], ['Aging Distribution', 7]]) {
    const rows = XLSX.utils.sheet_to_json(exportedWorkbook.Sheets[name], { header: 1 });
    assert.equal(rows.find(row => row[0] === 'ECS SDS Health Tech')[totalColumn], healthIds.length);
  }
} finally {
  XLSX.writeFile = writeFile;
}

const issTickets = [
  incident('3001', ECS_ISS, 'ECS ISS MT', true),
  incident('3002', 'ECS ISS Binondo', 'ISS Binondo', false),
  incident('3003', ECS_ISS, ECS_ISS, false),
  { ...incident('3004', ECS_ISS, 'ISS Binondo', false), department: 'Equitable Bank' },
];
const issCurrent = calculateSLAReport(issTickets, undefined, asOf);
const issWeekly = toPublicWeeklyReport({ ...weekly, currentWeek: issCurrent }, issTickets);
const branchIds = (rows) => rows.map((row) => [row.teamName, row.incidentIds]);
const expectedBranches = [['Makati', ['3001']], ['Binondo', ['3002']], ['Other ECS ISS', ['3003']]];
assert.deepEqual(branchIds(issWeekly.ecsIss.firstResponse), expectedBranches);
assert.equal(summarizeTeamMetric(ECS_ISS, issWeekly.ecsIss.firstResponse).slaPassRate, 2 / 3 * 100);
assert.deepEqual(issWeekly.ecsSds.firstResponse.find((row) => row.teamName === 'Fintech').incidentIds, ['3004']);
assert.equal(issWeekly.currentWeek.firstResponseTotal.total, 4);
assert.deepEqual(toPublicWeeklyReport(issWeekly), issWeekly);
const issPrior = extractWeeklySLAFromStored({ reportData: issWeekly });
assert.equal(previousTeamRate(issPrior, 'firstResponse', 'Makati', true, ECS_ISS), 0);
assert.equal(previousTeamRate(issPrior, 'firstResponse', ECS_ISS, false, ECS_ISS), 2 / 3 * 100);

const issAging = calculateAgingReport(issTickets, reportPeriod, { teamTotals: {}, grandTotal: null }, asOf);
assert.deepEqual(branchIds(agingTeamSlaRows(issAging.slaRows, issTickets, ECS_ISS).children), expectedBranches);
assert.deepEqual(branchIds(agingTeamDistribution(issAging.agingRows, issTickets, ECS_ISS).children), expectedBranches);
assert.equal(extractAgingFromStored({ reportData: issAging, routedIncidents: issTickets }).ecsIssTeamTotals[ECS_ISS], 3);

const issMonthly = calculateMonthlyReport(issTickets.map((ticket) => ({
  ...ticket, category: 'Software', requestStatus: ticket.requestId === '3002' ? 'Open' : 'Closed',
})), reportPeriod, undefined, asOf);
const issBreakdown = monthlyTechnicianBreakdown(issMonthly.technicianSLA, issMonthly.allTickets);
const issSummary = issBreakdown.rows.find((row) => row.technician === ECS_ISS);
assert.equal(issSummary.frTotal, 3);
assert.equal(issSummary.rtTotal, 2);
assert.deepEqual(issBreakdown.issChildren.map((row) => [row.technician, row.frTotalIds]), expectedBranches);
assert.ok(issBreakdown.rows.every((row) => !['ECS ISS MT', 'ECS ISS Binondo'].includes(row.technician)));

for (const [Component, reportData, count] of [[SLAReportTable, issWeekly, 1], [AgingReportTable, issAging, 2], [MonthlyReportTable, issMonthly, 1]]) {
  const html = renderToStaticMarkup(React.createElement(Component, { data: reportData, routedIncidents: issTickets, isPublicView: true }));
  assert.equal((html.match(/class="report-team-disclosure" aria-expanded="false">ECS ISS<svg/g) ?? []).length, count);
  assert.doesNotMatch(html, /<th[^>]*>(?:ECS ISS MT|ECS ISS Binondo)<\/th>/);
}

for (const [Component, data, count] of [[SLAReportTable, published, 1], [AgingReportTable, aging, 2], [MonthlyReportTable, monthly, 1]]) {
  const html = renderToStaticMarkup(React.createElement(Component, { data, routedIncidents: incidents, isPublicView: true }));
  assert.equal((html.match(/class="report-team-disclosure" aria-expanded="false">ECS SDS<svg/g) ?? []).length, count);
  assert.doesNotMatch(html, />ECS ISMS Support<|class="report-subteam-row"/);
  if (Component === AgingReportTable) assert.match(html, /Open Ticket Resolution SLA/);
  else {
    assert.match(html, /lucide-check/);
    assert.match(html, /Resolution Response/);
  }
}
console.log('ECS SDS reporting checks passed for totals, subteams, stored comparisons, publication, and collapsed report rows.');
