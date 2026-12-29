const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('./register-typescript.cjs');
require.extensions['.css'] = () => {};
const testRoot = path.resolve(__dirname, '../.next-dev/test-data');
fs.mkdirSync(testRoot, { recursive: true });
process.env.CORE_STORAGE = 'file';
process.env.SMAC_DATA_DIR = fs.mkdtempSync(path.join(testRoot, 'weekly-publication-'));
const { NextResponse } = require('next/server');
const auth = require('../src/lib/server/auth.ts');
let denied = true;
auth.requireAdmin = () => denied ? NextResponse.json({ error: 'Sign in to continue.' }, { status: 401 }) : null;
auth.getAdminSession = () => ({ id: 'test-admin', name: 'Test Admin', role: 'admin', username: 'test-admin' });
const route = require('../src/app/api/reports/weekly/route.ts');
const archiveRoute = require('../src/app/api/reports/archive/route.ts');
const { isWeeklyReportData, toPublicWeeklyReport } = require('../src/lib/report/weekly-publication.ts');
const { createReportTicketEdit, applyReportTicketEdit } = require('../src/lib/report/ticket-edits.ts');
const { refreshWeeklyTicketTotals } = require('../src/lib/sla/calculator.ts');
const { extractWeeklySLAFromStored } = require('../src/lib/storage/report-storage.ts');
const { DEFAULT_ROUTING_CONFIG } = require('../src/lib/routing/routing-engine.ts');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { SLAReportTable } = require('../src/components/report/SLAReportTable.tsx');
const { WeeklySLASummary } = require('../src/components/report/WeeklySLASummary.tsx');
const { DetailModal } = require('../src/components/report/DetailModal.tsx');
const { exportToXLSX } = require('../src/lib/report/export.ts');
const XLSX = require('xlsx');
const PublicDashboard = require('../src/app/public-dashboard/page.tsx').default;

const row = { teamName: 'ECS SDS', total: 1, failed: 0, passed: 1, slaPassRate: 100, incidentIds: ['TEST-1'], failedIncidentIds: [], passedIncidentIds: ['TEST-1'] };
const reportData = {
  reportTitle: 'Weekly SLA Test', reportPeriod: 'Week 1', generatedAt: new Date().toISOString(), teamOrder: ['ECS SDS'],
  currentWeek: { firstResponse: [row], resolutionTime: [row], firstResponseTotal: { ...row, teamName: 'TOTAL' }, resolutionTimeTotal: { ...row, teamName: 'TOTAL' } },
  previousWeek: { firstResponse: { 'ECS SDS': 90 }, resolutionTime: { 'ECS SDS': 80 }, firstResponseTotal: 90, resolutionTimeTotal: 80 },
  weeklyCompletion: { firstResponse: { passed: 1, failed: 0, slaPassRate: 100 }, resolution: { passed: 1, failed: 0, slaPassRate: 100 } },
};
const fr = { ...row, total: 3, failed: 2, slaPassRate: 100 / 3, incidentIds: ['IR-100', 'IR-101', 'IR-102'],
  passedIncidentIds: ['IR-100'], failedIncidentIds: ['invalid', ' IR-101 ', '101', 'IR-102', 'IR-999'] };
const rt = { ...row, total: 2, failed: 1, slaPassRate: 50, incidentIds: ['IR-200', 'IR-201'],
  passedIncidentIds: ['IR-200'], failedIncidentIds: ['IR-201'] };
const failedData = { ...reportData, currentWeek: {
  firstResponse: [fr], firstResponseTotal: { ...fr, teamName: 'TOTAL' },
  resolutionTime: [rt], resolutionTimeTotal: { ...rt, teamName: 'TOTAL' },
} };
const payload = { id: 'week-1', title: 'Weekly SLA', period: 'Week 1', reportData, savedBy: 'Client name must not be trusted', routedIncidents: [{ requestId: 'PRIVATE-INCIDENT', description: 'PRIVATE-DESCRIPTION' }], privateNotes: 'PRIVATE-NOTES' };
const request = body => new Request('http://localhost:3000/api/reports/weekly', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

async function verify() {
  fs.mkdirSync(path.join(process.env.SMAC_DATA_DIR, 'weekly'));
  fs.writeFileSync(path.join(process.env.SMAC_DATA_DIR, 'weekly', 'archive.json'), JSON.stringify([{
    ...payload, id: 'private-only', type: 'weekly', savedAt: reportData.generatedAt, savedAtFormatted: 'Fixture date',
  }]));
  const initial = await route.GET();
  assert.equal(initial.headers.get('cache-control'), 'no-store');
  assert.deepEqual((await initial.json()).reports, []);
  assert.equal((await route.POST(request(payload))).status, 401);
  denied = false;
  assert.equal((await route.POST(request({}))).status, 400);
  const invalid = JSON.parse(JSON.stringify(payload));
  invalid.reportData.currentWeek.firstResponse[0].passed = 10;
  assert.equal((await route.POST(request(invalid))).status, 400);
  assert.equal((await route.POST(request(payload))).status, 200);
  let reports = (await (await route.GET()).json()).reports;
  assert.equal(reports.length, 1);
  assert.equal(reports[0].savedBy, undefined);
  assert.equal(reports[0].routedIncidents, undefined);
  assert.doesNotMatch(JSON.stringify(reports[0]), /PRIVATE-|TEST-1|Test Admin|Client name/);
  assert.ok(Number.isFinite(Date.parse(reports[0].savedAt)));
  assert.equal((await route.POST(request({ ...payload, id: 'week-1-revised', title: 'Revised weekly', reportData: failedData }))).status, 200);
  reports = (await (await route.GET()).json()).reports;
  assert.equal(reports.length, 1);
  assert.equal(reports[0].title, 'Revised weekly');
  const published = reports[0].reportData;
  assert.deepEqual(published.currentWeek.firstResponse[0].incidentIds, ['IR-100', 'IR-101', 'IR-102']);
  assert.deepEqual(published.currentWeek.firstResponse[0].passedIncidentIds, ['IR-100']);
  assert.deepEqual(published.currentWeek.firstResponse[0].failedIncidentIds, ['IR-101', 'IR-102']);
  assert.deepEqual(published.currentWeek.resolutionTimeTotal.failedIncidentIds, ['IR-201']);
  assert.deepEqual(toPublicWeeklyReport(published), published); // Both client and server project the publication.
  assert.doesNotMatch(JSON.stringify(reports[0]), /PRIVATE-|TEST-1|IR-999|Test Admin|Client name/);
  assert.equal((await route.POST(request({ ...payload, id: 'week-2', period: 'Week 2' }))).status, 200);
  reports = (await (await route.GET()).json()).reports;
  assert.equal(reports.length, 2);
  assert.ok(reports.every(report => report.id !== 'private-only'));

  const onCellClick = () => {};
  const admin = renderToStaticMarkup(React.createElement(SLAReportTable, { data: failedData, onCellClick }));
  assert.match(admin, /Archive report/);
  assert.doesNotMatch(admin, /Publish to dashboard|class="weekly-module-period"/);
  assert.match(admin, /aria-label="ECS SDS — First Response Passed, 1 incident"/);
  const guest = renderToStaticMarkup(React.createElement(SLAReportTable, { data: published, onCellClick, isPublicView: true }));
  assert.doesNotMatch(guest, /Publish to dashboard|Archive report/i);
  assert.match(guest, /Weekly SLA Report/);
  assert.match(guest, /class="weekly-module-period">Week 1/);
  assert.doesNotMatch(guest, /class="weekly-report-banner"/);
  assert.doesNotMatch(guest, /Overdue Status|weekly-overdue-section/);
  assert.doesNotMatch(admin, /Overdue Status|weekly-overdue-section/);
  assert.ok(guest.indexOf('aria-label="Weekly SLA summary"') < guest.indexOf('class="weekly-incident-table"'));
  assert.match(guest, /aria-label="First Response Failed, 2 incidents"/);
  assert.match(guest, /aria-label="ECS SDS — First Response Failed, 2 incidents"/);
  assert.match(guest, /aria-label="Total — Resolution Response Failed, 1 incident"/);
  assert.match(guest, /aria-label="Total records, 3 incidents"/);
  assert.match(guest, /aria-label="Resolution Response IRs, 2 incidents"/);
  assert.match(guest, /aria-label="First Response Passed, 1 incident"/);
  assert.match(guest, /aria-label="Resolution Response Passed, 1 incident"/);
  assert.match(guest, /aria-label="Resolution Response Failed, 1 incident"/);
  assert.match(guest, /aria-label="ECS SDS — Total Tickets, 3 incidents"/);
  assert.match(guest, /Technician<\/th><th rowspan="2" scope="col">Total Tickets<\/th>/);
  assert.match(guest, /aria-label="Total — Resolution Response Passed, 1 incident"/);
  let workbook;
  const writeFile = XLSX.writeFile;
  XLSX.writeFile = value => { workbook = value; };
  try { exportToXLSX([], failedData); } finally { XLSX.writeFile = writeFile; }
  const sheetRows = XLSX.utils.sheet_to_json(workbook.Sheets['Weekly SLA Summary'], { header: 1 });
  assert.deepEqual(sheetRows[2].slice(0, 3), ['Final Team', 'Total Tickets', 'First Response']);
  assert.equal(sheetRows[2][6], 'Resolution Response');
  assert.equal(sheetRows.at(-1).length, 10);
  assert.equal(sheetRows.at(-1)[1], 3);
  assert.equal(sheetRows.at(-1)[8], '50.00%');
  const noTickets = { ...row, total: 0, passed: 0, slaPassRate: null, incidentIds: [], passedIncidentIds: [] };
  const missingRates = {
    ...reportData,
    currentWeek: {
      firstResponse: [noTickets], resolutionTime: [noTickets],
      firstResponseTotal: { ...noTickets, teamName: 'TOTAL' }, resolutionTimeTotal: { ...noTickets, teamName: 'TOTAL' },
    },
    previousWeek: { firstResponse: { [row.teamName]: 0 }, resolutionTime: {}, firstResponseTotal: 0, resolutionTimeTotal: null },
  };
  for (const isPublicView of [false, true]) {
    const html = renderToStaticMarkup(React.createElement(SLAReportTable, { data: missingRates, isPublicView }));
    const table = html.match(/<table class="weekly-incident-table".*?<\/table>/)?.[0] ?? '';
    const missing = table.match(/<td data-period="(?:current|previous)"><span class="sla-missing-rate"><span class="sla-missing-rate-dash" aria-hidden="true">—<\/span><em class="sla-missing-rate-label">No ticket file\.<\/em><\/span><\/td>/g) ?? [];
    assert.equal(missing.length, 6, 'missing pass rates include the inline italic label');
    assert.equal((html.match(/No ticket file\./g) ?? []).length, missing.length, 'the label only appears on pass rates');
    assert.doesNotMatch(html, /title="No ticket file\."/);
    assert.match(table, /<td data-period="previous"><span class="sla-pass-rate" data-sla-result="below"[^>]*>0\.00%<\/span><\/td>/);
    assert.match(table, /<td class="td-weekly-cell"><span class="weekly-na-text">-<\/span><\/td>/);
    assert.doesNotMatch(table, /N\/A/);
  }
  const boundaryRates = {
    ...reportData,
    previousWeek: { ...reportData.previousWeek, firstResponse: { [row.teamName]: 84.99 }, firstResponseTotal: 85, resolutionTimeTotal: 93.75 },
  };
  for (const isPublicView of [false, true]) {
    const html = renderToStaticMarkup(React.createElement(SLAReportTable, { data: boundaryRates, isPublicView }));
    assert.match(html, /data-sla-result="below"[^>]*>84\.99%<\/span>/);
    assert.match(html, /data-sla-result="met"[^>]*>85\.00%<\/span>/);
    assert.match(html, /data-sla-result="met"[^>]*>93\.75%<\/span>/);
  }
  const legacy = JSON.parse(JSON.stringify(published));
  delete legacy.ecsSds;
  for (const row of [...legacy.currentWeek.firstResponse, ...legacy.currentWeek.resolutionTime,
    legacy.currentWeek.firstResponseTotal, legacy.currentWeek.resolutionTimeTotal]) {
    row.incidentIds = [];
    row.passedIncidentIds = [];
    row.failedIncidentIds = [];
  }
  assert.doesNotMatch(renderToStaticMarkup(React.createElement(SLAReportTable,
    { data: legacy, onCellClick, isPublicView: true })), /class="weekly-sla-count\b/);
  const details = renderToStaticMarkup(React.createElement(DetailModal, {
    isOpen: true, title: 'ECS SDS — First Response Failed', incidentIds: published.currentWeek.firstResponse[0].failedIncidentIds, onClose() {},
  }));
  assert.match(details, /<h3>ECS SDS — First Response Failed<\/h3>/);
  assert.match(details, /Total Tickets: <strong>2<\/strong>/);
  assert.match(details, /href="\/api\/sdp\/requests\/IR-101" target="_blank"/);
  assert.match(details, /href="\/api\/sdp\/requests\/IR-102" target="_blank"/);
  assert.doesNotMatch(details, /IR-201/);
  const summary = data => renderToStaticMarkup(React.createElement(WeeklySLASummary, { data }));
  assert.match(summary(reportData), /\+10\.00 pp/);
  assert.match(summary(reportData), /\+20\.00 pp/);
  const lower = { ...reportData, previousWeek: { ...reportData.previousWeek, firstResponseTotal: 100, resolutionTimeTotal: null }, currentWeek: { ...reportData.currentWeek, firstResponseTotal: { ...row, total: 10, passed: 9, failed: 1, slaPassRate: 90 } } };
  assert.match(summary(lower), /is-down/);
  assert.match(summary(lower), /-10\.00 pp/);
  assert.match(summary(lower), /No previous comparison/);
  assert.doesNotMatch(summary(lower), /NaN|Infinity/);
  const empty = { ...lower, currentWeek: { ...lower.currentWeek, firstResponseTotal: { ...row, total: 0, passed: 0, failed: 0, slaPassRate: null } } };
  assert.match(summary(empty), /weekly-sla-summary-rate"><span title="No tickets to evaluate">-<\/span>/);
  assert.doesNotMatch(summary(empty), /NaN|Infinity/);
  const dashboard = renderToStaticMarkup(React.createElement(PublicDashboard));
  const header = dashboard.match(/<header class="live-header">.*?<\/header>/)?.[0] ?? '';
  assert.match(header, /class="core-wordmark core-wordmark--gradient">CORE<\/strong>/);
  assert.match(header, /Centralized Overview and Reporting Engine/);
  const nav = header.match(/<nav class="live-navigation"[^>]*>.*?<\/nav>/)?.[0];
  assert.ok(nav, 'Report navigation belongs in the sticky header');
  assert.match(nav, /Dashboard.*Weekly SLA.*Aging.*Monthly/);
  assert.doesNotMatch(nav, /live-navigation-count/);
  assert.doesNotMatch(nav, /<select/);
  assert.doesNotMatch(dashboard, /Export PNG/);

  const october = 'Week of October 19, 2026';
  const november = 'Week of November 23, 2026';
  const octoberData = { ...reportData, reportPeriod: october, generatedAt: '2026-10-19T05:00:00.000Z' };
  const novemberData = { ...reportData, reportPeriod: november, generatedAt: '2026-11-23T05:00:00.000Z' };
  assert.equal((await route.POST(request({ ...payload, id: 'live-november', period: november, reportData: novemberData }))).status, 200);
  assert.equal((await route.POST(request({ ...payload, id: 'live-october', period: october, reportData: octoberData }))).status, 200);

  const archiveEntry = {
    id: 'archive-october', type: 'weekly', title: 'October weekly', period: october,
    savedAt: '2026-10-19T05:00:00.000Z', savedAtFormatted: 'October 19, 2026',
    reportData: octoberData, routedIncidents: payload.routedIncidents,
  };
  assert.equal((await archiveRoute.POST(request({ reports: [archiveEntry] }))).status, 204);
  const editedEntry = {
    ...archiveEntry,
    savedAt: '2026-11-23T06:00:00.000Z',
    savedAtFormatted: 'November 23, 2026',
    reportData: { ...failedData, reportPeriod: october, generatedAt: octoberData.generatedAt },
  };
  const save = { reports: [editedEntry], expectedSavedAt: archiveEntry.savedAt, weeklyPublication: true };
  const rejected = await archiveRoute.POST(request({ ...save, importLegacy: true }));
  assert.equal(rejected.status, 400);
  const synced = await archiveRoute.POST(request(save));
  assert.deepEqual(await synced.json(), { publication: 'updated' });
  assert.equal((await archiveRoute.POST(request(save))).status, 409);

  const afterSync = (await (await route.GET()).json()).reports;
  const dates = afterSync.filter(report => report.period === november || report.period === october);
  assert.deepEqual(dates.map(report => [report.id, report.period]), [['live-november', november], ['live-october', october]]);
  assert.equal(dates[1].reportData.generatedAt, octoberData.generatedAt);
  assert.equal(dates[1].reportData.currentWeek.firstResponseTotal.total, 3);
  assert.doesNotMatch(JSON.stringify(dates[1]), /PRIVATE-INCIDENT|PRIVATE-DESCRIPTION|routedIncidents|savedBy/);
  const octoberArchive = (await (await archiveRoute.GET()).json()).reports.find(report => report.id === archiveEntry.id);
  assert.equal(octoberArchive.period, october);
  assert.equal(octoberArchive.savedAt, editedEntry.savedAt);
  assert.equal(octoberArchive.routedIncidents[0].requestId, 'PRIVATE-INCIDENT');

  const bankPeriod = 'Week of December 2, 2026';
  const bankRow = { ...row, incidentIds: ['IR-303'], passedIncidentIds: ['IR-303'] };
  const bankTotal = { ...bankRow, teamName: 'TOTAL' };
  const bankData = { ...reportData, reportPeriod: bankPeriod, currentWeek: {
    firstResponse: [bankRow], resolutionTime: [bankRow], firstResponseTotal: bankTotal, resolutionTimeTotal: bankTotal,
  } };
  const storedBankRow = { ...bankRow, teamName: 'ECS ISMS Support' };
  const bankArchive = {
    ...archiveEntry, id: 'archive-bank-week', period: bankPeriod, privateOnly: true,
    reportData: { ...bankData, currentWeek: { ...bankData.currentWeek, firstResponse: [storedBankRow], resolutionTime: [storedBankRow] } },
    routedIncidents: [{ requestId: 'IR-303', sourceTeam: 'EQB Support' }],
  };
  assert.equal((await route.POST(request({ ...payload, id: 'bank-week', period: bankPeriod, reportData: bankData, routedIncidents: [] }))).status, 200);
  const readBankWeek = async () => (await (await route.GET()).json()).reports.find(report => report.period === bankPeriod);
  assert.equal((await archiveRoute.POST(request({ reports: [bankArchive] }))).status, 204);
  assert.equal((await readBankWeek()).reportData.ecsSds.firstResponse.find(team => team.teamName === 'Fintech').total, 0);
  assert.equal((await archiveRoute.POST(request({ reports: [{ ...bankArchive, privateOnly: false }] }))).status, 204);
  const bankWeek = await readBankWeek();
  for (const metric of ['firstResponse', 'resolutionTime']) {
    assert.deepEqual(bankWeek.reportData.ecsSds[metric].find(team => team.teamName === 'Fintech').incidentIds, ['IR-303']);
    assert.equal(bankWeek.reportData.currentWeek[`${metric}Total`].total, 1);
  }
  assert.doesNotMatch(JSON.stringify(bankWeek), /EQB Support|routedIncidents/);

  const healthPeriod = 'Week of December 9, 2026';
  const healthIds = ['IR-401', 'IR-402', 'IR-403'];
  const supportRow = { ...row, teamName: 'ECS ISS Makati', total: 4, passed: 3, failed: 1, slaPassRate: 75,
    incidentIds: [...healthIds, 'IR-404'], passedIncidentIds: ['IR-401', 'IR-402', 'IR-404'], failedIncidentIds: ['IR-403'] };
  const supportTotal = { ...supportRow, teamName: 'TOTAL' };
  const healthData = { ...reportData, reportPeriod: healthPeriod, currentWeek: {
    firstResponse: [supportRow], resolutionTime: [supportRow], firstResponseTotal: supportTotal, resolutionTimeTotal: supportTotal,
  } };
  const healthArchive = { ...archiveEntry, id: 'archive-health-week', period: healthPeriod, reportData: healthData,
    routedIncidents: [
      { requestId: 'IR-401', subCategory: 'MyHealth Systems/Applications' },
      { requestId: 'IR-402', department: 'EQB', rawData: { Subject: 'eMedCore+ login issue' } },
      { requestId: 'IR-403', rawData: { 'System/Application/Server name:': 'USQP_PROD' } },
      { requestId: 'IR-404', description: 'USQPX' },
    ],
  };
  assert.equal((await route.POST(request({ ...payload, id: 'health-week', period: healthPeriod, reportData: healthData, routedIncidents: [] }))).status, 200);
  assert.equal((await archiveRoute.POST(request({ reports: [healthArchive] }))).status, 204);
  const healthWeek = (await (await route.GET()).json()).reports.find(report => report.period === healthPeriod).reportData;
  for (const metric of ['firstResponse', 'resolutionTime']) {
    const health = healthWeek.ecsSds[metric].find(team => team.teamName === 'Health Tech');
    assert.deepEqual(health.incidentIds, healthIds);
    assert.deepEqual(health.failedIncidentIds, ['IR-403']);
    assert.equal(healthWeek.ecsSds[metric].find(team => team.teamName === 'Fintech').total, 0);
    assert.deepEqual(healthWeek.ecsIss[metric].find(team => team.teamName === 'Makati').incidentIds, ['IR-404']);
    assert.deepEqual(healthWeek.currentWeek[`${metric}Total`], supportTotal);
  }
  assert.doesNotMatch(JSON.stringify(healthWeek), /login issue|USQP_PROD|routedIncidents/);

  const mixedPeriod = 'IR and SR test period';
  const beforeConversion = ['IR-301', 'SR-302'].map(requestId => ({
    requestId, sourceTeam: 'ECS PSD', assignedTeam: 'ECS PSD', category: 'Warehouse Requisition Form',
    description: 'PRIVATE-CONVERSION-DESCRIPTION', rawData: { Technician: 'ECS PSD' },
    requestStatus: 'Closed', firstResponseOverdue: false, resolutionOverdue: false,
    createdTime: new Date('2026-11-09T02:00:00Z'), completedTime: new Date('2026-11-09T03:00:00Z'),
  }));
  const account = auth.getAdminSession();
  const editRequest = (tickets, id, action) => applyReportTicketEdit(tickets,
    createReportTicketEdit(tickets, id, action, account, () => false), DEFAULT_ROUTING_CONFIG);
  assert.throws(() => createReportTicketEdit(beforeConversion, 'SR-302', 'convert-to-ir', null, () => false), /Admin access/);
  const converted = editRequest(beforeConversion, 'SR-302', 'convert-to-ir');
  assert.deepEqual(converted.map(ticket => ticket.requestId), ['IR-301', 'SR-302']);
  assert.equal(converted[1].requestKind, 'ir');
  const routedIncidents = editRequest(converted, 'SR-302', 'convert-to-sr');
  assert.equal(routedIncidents[1].assignedTeam, 'ECS HRAD ADMIN');
  assert.equal(routedIncidents[1].rawData.Technician, 'ECS PSD');
  assert.equal(editRequest(routedIncidents, 'SR-302', 'convert-to-ir')[1].assignedTeam, 'ECS PSD');
  const mixedData = refreshWeeklyTicketTotals({ ...reportData, reportPeriod: mixedPeriod }, routedIncidents);
  const mixedArchive = { ...archiveEntry, id: 'weekly-request-views', period: mixedPeriod, reportData: mixedData, routedIncidents };
  assert.equal((await archiveRoute.POST(request({ reports: [mixedArchive], weeklyPublication: true }))).status, 200);
  const { reports: mixedReports } = await (await route.GET()).json();
  const mixedReport = mixedReports.find(report => report.period === mixedPeriod);
  assert.equal(mixedReport.reportData.currentWeek.firstResponseTotal.total, 2);
  assert.deepEqual(mixedReport.requestViews.ir.currentWeek.firstResponseTotal.incidentIds, ['IR-301']);
  assert.deepEqual(mixedReport.requestViews.sr.currentWeek.firstResponseTotal.incidentIds, ['SR-302']);
  assert.doesNotMatch(JSON.stringify(mixedReport), /PRIVATE-CONVERSION-DESCRIPTION|routedIncidents|rawData/);
  const storedReports = (await (await archiveRoute.GET()).json()).reports;
  const storedMixed = storedReports.find(report => report.id === mixedArchive.id);
  assert.deepEqual(storedMixed.routedIncidents.map(ticket => ticket.requestId), ['IR-301', 'SR-302']);
  assert.equal(storedMixed.routedIncidents[1].requestKind, 'sr');
  assert.equal(extractWeeklySLAFromStored(storedMixed).serviceRequests.firstResponseTotal, 100);
  const renderWeeklyView = (isPublicView, requestKind) => renderToStaticMarkup(React.createElement(SLAReportTable, {
    data: isPublicView ? mixedReport.reportData : mixedData, requestKind, onSwitchRequestKind() {}, isPublicView,
    routedIncidents: isPublicView ? undefined : routedIncidents, requestViews: isPublicView ? mixedReport.requestViews : undefined,
    onEditTicket() {}, onCellClick,
  }));
  assert.match(renderWeeklyView(false, 'ir'), /Switch to SR.*Transfer to SR/s);
  assert.match(renderWeeklyView(false, 'sr'), /Weekly SR SLA Report.*Switch to IR.*Transfer to IR/s);
  assert.doesNotMatch(renderWeeklyView(true, 'sr'), /Transfer to IR|Archive report/i);

  const archived = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/weekly/archive.json'), 'utf8'));
  for (const record of archived) assert.ok(isWeeklyReportData(record.reportData), `Stored weekly report ${record.period} must be publishable`);
  console.log('Weekly publication checks passed: archive isolation, authentication, period history, stale-save rejection, and IR/SR conversion and views.');
}
verify().catch(error => { console.error(error); process.exitCode = 1; });
