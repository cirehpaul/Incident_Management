const assert = require('node:assert/strict');
const { createHmac, randomBytes } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const XLSX = require('xlsx');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'core-service-requests-'));
process.env.CORE_STORAGE = 'file';
process.env.SMAC_DATA_DIR = temp;
require('./register-typescript.cjs');
require.extensions['.css'] = () => {};

let cookie;
const load = Module._load;
Module._load = function(name, ...args) {
  if (name === 'next/headers') return { cookies: () => ({ get: () => cookie ? { value: cookie } : undefined }), headers: () => new Headers() };
  return load.call(this, name, ...args);
};

const archive = require('../src/app/api/reports/archive/route.ts');
const overview = require('../src/app/api/admin/overview/route.ts');
const monthly = require('../src/app/api/reports/monthly/route.ts');
const weekly = require('../src/app/api/reports/weekly/route.ts');
const aging = require('../src/app/api/reports/aging/route.ts');
const adminSR = require('../src/app/api/admin/service-request-reports/route.ts');
const publicSR = require('../src/app/api/reports/service-requests/route.ts');
const { dataFile, writeJson } = require('../src/lib/server/data-files.ts');
const { MONTHLY_REQUEST_COLUMNS, getIncidentMonthlyValue } = require('../src/types/monthly.ts');
const { readIncidentUpload } = require('../src/lib/excel/incident-upload.ts');
const { calculateMonthlyReport, monthlyTechnicianBreakdown } = require('../src/lib/monthly/calculator.ts');
const { calculateAgingReport } = require('../src/lib/aging/report.ts');
const { refreshWeeklyTicketTotals } = require('../src/lib/sla/calculator.ts');
const { toPublicWeeklyReport } = require('../src/lib/report/weekly-publication.ts');
const { saveServerStoredWeeklyReport } = require('../src/lib/server/storage.ts');
const { latestMonthlyRequestRows, monthlyRequestView, moveMonthlyRequestToSR } = require('../src/lib/monthly/request-view.ts');
const { getRequestKind, splitRequests } = require('../src/lib/report/request-kind.ts');
const { incidentToServiceRequest } = require('../src/lib/sr-analytics/incident-transfer.ts');
const { prepareServiceRequests, filterServiceRequests, requestDistribution, serviceRequestFilterOptions, summarizeServiceRequests } = require('../src/lib/sr-analytics/metrics.ts');
const { MonthlyReportTable } = require('../src/components/monthly/MonthlyReportTable.tsx');
const { MonthlyReportWorkflow } = require('../src/components/monthly/MonthlyReportWorkflow.tsx');
const { IRAnalyticsDashboard } = require('../src/components/ir-analytics/IRAnalyticsDashboard.tsx');
const { RequestKindSwitch } = require('../src/components/report/RequestKindSwitch.tsx');
const { default: PublicDashboard } = require('../src/app/public-dashboard/page.tsx');

const base = 'http://localhost:4328';
const request = (url, method, body) => new Request(base + url, {
  method, headers: { origin: base, host: 'localhost:4328', 'content-type': 'application/json' }, body: JSON.stringify(body),
});
const publicRecords = async () => (await (await publicSR.GET()).json()).records;

async function assertOverviewTotals(ir, sr) {
  const response = await overview.GET();
  assert.equal(response.status, 200);
  const data = await response.json();
  const { total, totalServiceRequests, totalTickets, ticketCounts, importedStatuses, serviceRequests } = data;
  assert.deepEqual(ticketCounts, { ir, sr });
  assert.deepEqual([total, totalServiceRequests, totalTickets], [ir.total, sr.total, ir.total + sr.total]);
  assert.equal(importedStatuses.reduce((sum, row) => sum + row.count, 0), ir.total);
  assert.equal(serviceRequests.statuses.reduce((sum, row) => sum + row.count, 0), sr.total);
  return data;
}
const ids = tickets => tickets.map(ticket => ticket.requestId);
const makeRecord = (id, period, rows, date, privateOnly) => ({
  id, title: 'Monthly Report', type: 'monthly', period, savedAt: date.toISOString(), savedAtFormatted: 'Test',
  privateOnly, reportData: calculateMonthlyReport(rows, period, undefined, date), routedIncidents: rows,
});
const render = (component, props) => renderToStaticMarkup(React.createElement(component, props));

async function test() {
  const headers = ['Template', 'Department', ...MONTHLY_REQUEST_COLUMNS];
  const ir = ['IR-1001', 'Sample creator', 'ECS SDS', 'IT', 'Software', 'App', 'Portal', 'High', 'Outage', 'Closed',
    '2026-01-02 09:00', '2026-01-02 08:30', '2026-01-02 09:15', 'TRUE', '2026-01-02 11:00', 'TRUE', '2026-01-02 17:00'];
  const sr = ['SR-1002', 'SR creator', 'ECS ISS', 'Operations', 'Warehouse Requisition Form', 'Stock', 'Supplies', 'Normal', 'Request supplies', 'Resolved',
    '2026-01-03 09:00', '2026-01-03 08:30', '2026-01-03 09:10', 'FALSE', '2026-01-03 10:00', 'FALSE', '2026-01-03 12:00'];
  const worksheet = XLSX.utils.aoa_to_sheet([['Monthly export'], headers,
    ['Incident Request', 'Intake queue', ...ir], ['Warehouse Stock Request', 'Not Assigned', ...sr],
  ]);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Raw Data');
  const bytes = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' });
  const result = await readIncidentUpload({ arrayBuffer: async () => bytes });
  assert.equal(result.validationSummary.validRecords, 2);
  assert.equal(result.mapping.requester, 'Created By');
  assert.equal(result.mapping.department, 'Affected Client/Department');
  assert.deepEqual(result.columns, headers);
  const rows = result.incidents;
  const groups = splitRequests(rows);
  assert.deepEqual(ids(groups.ir), ['IR-1001']);
  assert.deepEqual(ids(groups.sr), ['SR-1002']);
  assert.equal(groups.sr[0].department, 'Operations');
  assert.equal(incidentToServiceRequest({ ...groups.sr[0], department: 'Not Assigned' }).department, 'Operations');
  assert.equal(incidentToServiceRequest({ ...groups.sr[0], rawData: { Department: 'Legacy department' } }).department, 'Legacy department');
  assert.equal(getRequestKind({ requestId: '1003', rawData: { 'Request Type': 'Service Request' } }), 'sr');
  assert.equal(getRequestKind({ requestId: '1004', rawData: {} }), 'ir');
  assert.equal(getIncidentMonthlyValue(groups.sr[0], 'Created By'), 'SR creator');
  assert.equal(getIncidentMonthlyValue(groups.sr[0], 'Technician'), 'ECS HRAD ADMIN');
  const manuallyAssigned = { ...groups.sr[0], reportTechnician: 'ECS PSD' };
  assert.equal(getIncidentMonthlyValue(manuallyAssigned, 'Technician'), 'ECS PSD');
  assert.equal(incidentToServiceRequest(manuallyAssigned).technician, 'ECS PSD');
  assert.equal(getIncidentMonthlyValue(groups.sr[0], 'Date/Time Occurred:'), sr[11]);
  assert.equal(getIncidentMonthlyValue(groups.sr[0], 'Assigned Time'), sr[12]);
  assert.equal(getIncidentMonthlyValue(groups.sr[0], 'First Response Overdue Status'), 'FALSE');

  const date = new Date('2026-02-01T04:00:00Z');
  const warehouseTickets = [groups.sr[0], { ...groups.sr[0], requestId: 'SR-1005', reportTechnician: 'ECS HRAD (ADMIN)' }];
  const warehouseReport = calculateMonthlyReport(warehouseTickets, 'January 2026', undefined, date);
  const warehouseBreakdown = monthlyTechnicianBreakdown(warehouseReport.technicianSLA, warehouseTickets);
  assert.deepEqual(warehouseBreakdown.rows.map(row => row.technician), ['ECS HRAD']);
  assert.deepEqual(warehouseBreakdown.hradChildren.map(row => row.technician), ['Admin']);
  assert.deepEqual(new Set(warehouseBreakdown.hradChildren[0].frTotalIds), new Set(ids(warehouseTickets)));

  const record = makeRecord('monthly-january-2026', 'January 2026', rows, date);
  const irView = monthlyRequestView(record.reportData, 'ir', rows);
  const srView = monthlyRequestView(record.reportData, 'sr', rows);
  assert.deepEqual(ids(irView.allTickets), ['IR-1001']);
  assert.deepEqual(ids(srView.allTickets), ['SR-1002']);
  assert.equal(irView.reportPeriod, srView.reportPeriod);
  assert.equal(irView.technicianTotals.frTotal, 1);
  assert.equal(srView.technicianTotals.frFailed, 0);
  assert.equal(record.reportData.technicianTotals.frTotal, 2);
  const moved = moveMonthlyRequestToSR(rows, ' ir-1001 ');
  assert.equal(getRequestKind(moved[0]), 'sr');
  assert.equal(getRequestKind(rows[0]), 'ir');
  assert.deepEqual(ids(moved), ids(rows));
  const newer = { ...record, routedIncidents: moved, savedAt: '2026-02-02T12:00:00.000Z' };
  assert.equal(getRequestKind(latestMonthlyRequestRows([record, newer])[0]), 'sr');
  const old = calculateMonthlyReport(groups.ir, 'January 2026');
  assert.equal(monthlyRequestView(old, 'ir'), old);
  assert.equal(monthlyRequestView(old, 'sr').technicianTotals.frTotal, 0);

  const account = { id: 'test-admin', username: 'test-admin', name: 'Test Admin', role: 'admin' };
  assert.match(render(MonthlyReportWorkflow, { account }), /IR and SR data file/);
  assert.match(render(PublicDashboard, {}), /Switch to SR/);
  assert.match(render(RequestKindSwitch, { kind: 'sr' }), /Switch to IR/);
  assert.match(render(MonthlyReportTable, { data: irView, requestKind: 'ir', isPublicView: true }), /Monthly IR SLA Report/);
  assert.match(render(MonthlyReportTable, { data: srView, requestKind: 'sr', isPublicView: true }), /Monthly SR SLA Report/);
  assert.match(render(IRAnalyticsDashboard, { agingReports: [], monthlyReports: [record], legacyReports: [], isLoading: false, hasLoadError: false }), /1 Total Incidents/);
  assert.doesNotMatch(render(MonthlyReportTable, { data: srView, requestKind: 'sr', isAdmin: true, onTransferToSR() {} }), /Transfer to SR/);
  assert.match(render(MonthlyReportTable, { data: irView, requestKind: 'ir', isAdmin: true, onTransferToSR() {} }), /Transfer to SR/);

  assert.equal((await adminSR.POST(request('/api/admin/service-request-reports', 'POST', {}))).status, 401);
  assert.equal((await overview.GET()).status, 401);
  const sessionKey = randomBytes(32).toString('hex');
  writeJson(dataFile('users', 'admin-test-admin.json'), { ...account, sessionKey });
  const signed = Buffer.from(account.username).toString('base64url') + '.' + (Date.now() + 60000);
  cookie = signed + '.' + createHmac('sha256', sessionKey).update(signed).digest('base64url');

  assert.equal((await adminSR.POST(request('/api/admin/service-request-reports', 'POST', { title: 'Standalone', records: [] }))).status, 400);
  const privateOnly = makeRecord('monthly-private', 'February 2026', [{
    ...groups.sr[0], requestId: 'SR-SECRET', requestStatus: ' open ',
  }], date, true);
  assert.equal((await archive.POST(request('/api/reports/archive', 'POST', { reports: [privateOnly] }))).status, 204);
  assert.deepEqual(await publicRecords(), []);
  const save = await archive.POST(request('/api/reports/archive', 'POST', { reports: [record], monthlyPublication: 'publish' }));
  assert.deepEqual(await save.json(), { publication: 'updated' });
  const published = (await (await monthly.GET()).json()).reports[0];
  assert.deepEqual(ids(monthlyRequestView(published.reportData, 'sr', published.routedIncidents).allTickets), ['SR-1002']);
  assert.deepEqual(ids(await publicRecords()), ['SR-1002']);
  await assertOverviewTotals({ total: 1, open: 0, closed: 1 }, { total: 2, open: 1, closed: 0 });
  const publicRows = prepareServiceRequests(await publicRecords());
  assert.equal(summarizeServiceRequests(publicRows).completed, 1);
  assert.equal(publicRows[0].record.department, 'Operations');
  assert.deepEqual(requestDistribution(publicRows, 'department'), [{ label: 'ECS HRAD (ADMIN)', value: 1 }]);
  assert.equal(publicRows[0].record.category, 'Warehouse Requisition Form');
  assert.deepEqual(requestDistribution(publicRows, 'category'), [{ label: 'Warehouse Stock Request', value: 1 }]);
  assert.equal(filterServiceRequests(publicRows, { department: 'ECS HRAD (ADMIN)', category: 'Warehouse Stock Request', technician: 'ECS HRAD ADMIN' }).length, 1);

  const sample = { ...publicRows[0].record, template: undefined };
  const fromTemplate = incidentToServiceRequest({ ...groups.sr[0], category: 'Requested Item', rawData: { Template: 'ECS CHANGE MANAGEMENT - Standard' } });
  const groupedRows = prepareServiceRequests([
    { ...sample, category: 'RDI FORMS' },
    { ...sample, category: '  cabs  ', department: 'Not Assigned' },
    { ...sample, category: 'Sanitization', department: '' },
    { ...sample, category: 'Requested Item', subject: 'Asset Disposal and Media Sanitization' },
    { ...sample, category: 'NOT ASSIGNED', subject: 'Request for Documented Information (RDI)' },
    { ...sample, category: 'ECS CHANGE MANAGEMENT' },
    fromTemplate,
    { ...sample, category: 'Warehouse' },
    { ...sample, category: 'Not Assign', department: 'Unassigned', technician: 'Unassigned', subject: 'General question' },
    { ...sample, category: 'Requested Item', department: 'Not Assigned', technician: 'ISS Binondo', subject: 'General question' },
    { ...sample, category: 'Requested Item', department: 'Operations', technician: 'Individual technician', subject: 'General question' },
    { ...sample, category: 'Requested Item', department: 'Operations', technician: 'ECS SDS Deployment', subject: 'General question' },
  ]);
  assert.equal(summarizeServiceRequests(groupedRows).total, 12);
  const chartCounts = field => Object.fromEntries(requestDistribution(groupedRows, field).map(({ label, value }) => [label, value]));
  assert.deepEqual(chartCounts('category'), {
    'Asset Disposal and Media Sanitization': 2, 'Request for Documented Information (RDI)': 2, 'ECS Change Management': 1,
    'ECS CHANGE MANAGEMENT - Standard': 1, CABS: 1, 'Warehouse Requisition Form': 1, 'Requested Item': 3, Unclassified: 1,
  });
  assert.deepEqual(chartCounts('department'), {
    'ECS SMAC': 7, 'ECS HRAD (ADMIN)': 1, 'ECS ISS': 1, 'ECS SDS': 1, Operations: 1, Unassigned: 1,
  });
  assert.equal(filterServiceRequests(groupedRows, { department: 'ECS SMAC', category: 'CABS' }).length, 1);
  assert.equal(filterServiceRequests(groupedRows, { department: 'ECS SMAC', category: 'ECS CHANGE MANAGEMENT - Standard' }).length, 1);
  assert.equal(filterServiceRequests(groupedRows, { department: 'Unassigned', category: 'Unclassified' }).length, 1);
  assert.ok(serviceRequestFilterOptions(groupedRows).find(option => option.field === 'department').choices.includes('Unassigned'));

  const terminalForm = 'ECS Clients - Terminal and Peripheral Request Form';
  const terminalSample = { ...sample, category: 'Not Assigned', subject: '', requestType: '' };
  const terminalRows = prepareServiceRequests([
    { ...terminalSample, requestId: 'SR-TERMINAL-1', template: terminalForm, technician: '', department: 'Not Assigned' },
    { ...terminalSample, requestId: 'SR-TERMINAL-2', template: terminalForm, technician: 'ECS ISS', department: 'ECS ISS' },
    { ...terminalSample, requestId: 'SR-TERMINAL-3', template: 'BDO and GPAP - Terminal and Peripheral Request Form', technician: 'ECS ISS', department: 'ECS ISS' },
  ]);
  for (const field of ['technician', 'department']) {
    assert.deepEqual(requestDistribution(terminalRows, field), [{ label: 'ECS HRAD', value: 2 }, { label: 'ECS ISS', value: 1 }]);
    assert.deepEqual(serviceRequestFilterOptions(terminalRows.slice(0, 1)).find(option => option.field === field).choices, ['ECS HRAD']);
  }
  assert.equal(filterServiceRequests(terminalRows, { department: 'ECS HRAD', technician: 'ECS HRAD', category: terminalForm }).length, 2);

  const smacForms = ['Asset Disposal and Media Sanitization', 'ECS Change Management Form', 'Request for Documented Information (RDI)'];
  const smacRows = prepareServiceRequests([
    ...smacForms.map((template, index) => ({
      ...terminalSample, requestId: `SR-SMAC-${index}`, template,
      technician: index === 0 ? '' : 'ECS ISS', department: 'Not Assigned',
    })),
    { ...terminalSample, requestId: 'SR-SMAC-LEGACY', requestType: 'RDI Form', technician: '' },
    { ...terminalSample, requestId: 'SR-CABS', template: 'CABS', technician: 'ECS ISS' },
  ]);
  assert.deepEqual(requestDistribution(smacRows, 'department'), [{ label: 'ECS SMAC', value: 5 }]);
  assert.deepEqual(requestDistribution(smacRows, 'technician'), [{ label: 'ECS SMAC', value: 4 }, { label: 'ECS ISS', value: 1 }]);
  assert.deepEqual(serviceRequestFilterOptions(smacRows.slice(0, 1)).find(option => option.field === 'technician').choices, ['ECS SMAC']);
  const matchedSmacRows = filterServiceRequests(smacRows, { department: 'ECS SMAC', technician: 'ECS SMAC' });
  assert.deepEqual(requestDistribution(matchedSmacRows, 'category'), [
    { label: 'Request for Documented Information (RDI)', value: 2 },
    { label: 'Asset Disposal and Media Sanitization', value: 1 },
    { label: 'ECS Change Management Form', value: 1 },
  ]);

  const later = makeRecord(record.id, record.period, moved, new Date(date.getTime() + 60_000));
  const update = await archive.POST(request('/api/reports/archive', 'POST',
    { reports: [later], monthlyPublication: 'update', expectedSavedAt: record.savedAt }));
  assert.deepEqual(await update.json(), { publication: 'updated' });
  assert.deepEqual(ids(await publicRecords()), ['IR-1001', 'SR-1002']);
  await assertOverviewTotals({ total: 0, open: 0, closed: 0 }, { total: 3, open: 1, closed: 1 });
  const serverOnly = makeRecord('monthly-march', 'March 2026', [
    { ...groups.sr[0], requestId: 'SR-MARCH', requestStatus: ' CLOSED ', createdTime: '2026-03-31T18:30:00Z' },
    { ...groups.ir[0], requestId: 'IR-MARCH', requestStatus: 'Open' },
  ], date);
  assert.equal((await monthly.POST(request('/api/reports/monthly', 'POST', serverOnly))).status, 200);
  assert.equal((await publicRecords()).filter(row => row.requestId === 'SR-MARCH').length, 1);
  const charts = await assertOverviewTotals({ total: 1, open: 1, closed: 0 }, { total: 4, open: 1, closed: 2 });
  assert.deepEqual(charts.trend.at(-1), { label: 'Jan 2026', value: 1 });
  assert.deepEqual(charts.serviceRequests.trend.at(-1), { label: 'Apr 2026', value: 1 });

  const archivedTransfer = { ...groups.ir[0], requestId: 'IR-TRANSFER', category: 'Warehouse Requisition Form' };
  const transferSource = makeRecord('monthly-transfer-source', 'April 2026', [archivedTransfer], date);
  delete transferSource.routedIncidents;
  assert.equal((await archive.POST(request('/api/reports/archive', 'POST', { reports: [transferSource] }))).status, 204);
  const transferred = incidentToServiceRequest(archivedTransfer);
  assert.equal(transferred.technician, 'ECS HRAD ADMIN');
  const transfer = await adminSR.POST(request('/api/admin/service-request-reports', 'POST', { title: 'Transferred from Weekly', transfer: true, records: [transferred] }));
  const { report } = await transfer.json();
  assert.equal(report.publishedAt, null);
  assert.ok(!(await publicRecords()).some(row => row.requestId === 'IR-TRANSFER'));
  await assertOverviewTotals({ total: 2, open: 1, closed: 1 }, { total: 4, open: 1, closed: 2 });
  assert.equal((await adminSR.PATCH(request('/api/admin/service-request-reports', 'PATCH', { id: report.id }))).status, 200);
  assert.ok((await publicRecords()).some(row => row.requestId === 'IR-TRANSFER'));
  await assertOverviewTotals({ total: 1, open: 1, closed: 0 }, { total: 5, open: 1, closed: 3 });
  const template = (ticket, requestId, name) => ({
    ...ticket, requestId, rawData: { ...ticket.rawData, Template: name },
  });
  const week = (id, period, tickets, day) => {
    const generatedAt = new Date(`2026-04-${day}T04:00:00Z`);
    const reportData = refreshWeeklyTicketTotals({
      reportTitle: 'Weekly report', reportPeriod: period, generatedAt, teamOrder: ['ECS ISS'],
      previousWeek: { firstResponse: {}, resolutionTime: {}, firstResponseTotal: null, resolutionTimeTotal: null },
    }, tickets);
    return { id, title: 'Weekly report', type: 'weekly', period, reportData, routedIncidents: tickets,
      savedAt: generatedAt.toISOString(), savedAtFormatted: 'Test' };
  };
  const archiveRequest = reports => archive.POST(request('/api/reports/archive', 'POST', { reports }));
  const archivedOnly = week('archive-only-weekly', 'Week of April 3, 2026', [template(groups.sr[0], 'SR-7001', 'Archive-only Template')], '03');
  assert.equal((await archiveRequest([archivedOnly])).status, 204);
  assert.ok(!(await publicRecords()).some(item => item.requestId === 'SR-7001'));

  const publishedWeek = week('published-weekly', 'Week of April 10, 2026', [
    template(groups.sr[0], 'SR-7002', 'ECS Change Management Form'),
    template(groups.sr[0], 'SR-1002', 'Updated Weekly Template'),
  ], '10');
  assert.deepEqual(await (await archive.POST(request('/api/reports/archive', 'POST', { reports: [publishedWeek], weeklyPublication: true }))).json(),
    { publication: 'updated' });
  const weeklyPublic = await (await weekly.GET()).json();
  assert.doesNotMatch(JSON.stringify(weeklyPublic), /requestAnalytics|Updated Weekly Template/);
  let allPublished = await publicRecords();
  assert.equal(allPublished.find(item => item.requestId === 'SR-7002').template, 'ECS Change Management Form');
  assert.deepEqual(allPublished.filter(item => item.requestId === 'SR-1002').map(item => item.template), ['Updated Weekly Template']);

  const unsyncedWeek = week(publishedWeek.id, publishedWeek.period, [template(groups.sr[0], 'SR-7002', 'Unpublished Revision')], '11');
  assert.equal((await archiveRequest([unsyncedWeek])).status, 204);
  assert.equal((await publicRecords()).find(item => item.requestId === 'SR-7002').template, 'ECS Change Management Form');

  const historical = week('historical-weekly', 'Week of April 17, 2026', [template(groups.sr[0], 'SR-7003', 'Previously Published Template')], '17');
  assert.equal((await archiveRequest([historical])).status, 204);
  await saveServerStoredWeeklyReport({ id: historical.id, title: historical.title, period: historical.period, savedAt: historical.savedAt,
    reportData: toPublicWeeklyReport(historical.reportData, historical.routedIncidents) });
  assert.equal((await publicRecords()).find(item => item.requestId === 'SR-7003').template, 'Previously Published Template');

  const directWeek = week('direct-weekly', 'Week of April 24, 2026', [template(groups.sr[0], 'SR-7004', 'Direct Weekly Template')], '24');
  assert.equal((await weekly.POST(request('/api/reports/weekly', 'POST', directWeek))).status, 200);
  assert.equal((await publicRecords()).find(item => item.requestId === 'SR-7004').template, 'Direct Weekly Template');

  const agingRows = [
    template(groups.sr[0], 'SR-7005', 'Aging Template'),
    { ...groups.sr[0], requestStatus: 'Open', rawData: { ...groups.sr[0].rawData, Template: '', 'Request Status': 'Open' } },
    { ...groups.ir[0], requestId: 'IR-7004' },
  ];
  const agingTime = new Date('2026-04-25T04:00:00Z');
  const agingReport = {
    id: 'aging-cross-source', period: 'Week of April 25, 2026', savedAt: agingTime.toISOString(), routedIncidents: agingRows,
    reportData: calculateAgingReport(agingRows, 'Week of April 25, 2026', { teamTotals: {}, grandTotal: null }, agingTime),
  };
  assert.equal((await aging.POST(request('/api/reports/aging', 'POST', agingReport))).status, 200);
  allPublished = await publicRecords();
  assert.equal(allPublished.find(item => item.requestId === 'SR-7005').template, 'Aging Template');
  assert.equal(allPublished.find(item => item.requestId === 'SR-1002').template, 'Updated Weekly Template');
  assert.equal(allPublished.find(item => item.requestId === 'SR-1002').requestStatus, 'Open');
  assert.ok(!allPublished.some(item => item.requestId === 'SR-7004'));
  assert.ok(allPublished.some(item => item.requestId === 'SR-MARCH'));
  console.log('Service Request analytics checks passed for Weekly, Aging, Monthly, archive isolation, and legacy transfers.');
}

test().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  if (path.dirname(path.resolve(temp)) === path.resolve(os.tmpdir()) && path.basename(temp).startsWith('core-service-requests-')) {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});
