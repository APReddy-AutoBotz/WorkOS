import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash, randomBytes, randomUUID} from 'node:crypto';
import {chromium} from 'playwright';
import {journeyFixture as fixture, withImportAuditJourney} from './support/import-audit-journey.mjs';
import {verifyDashboardStaffing} from './support/dashboard-staffing.mjs';

const employeeCode = 'SYN-PILOT-IMPORT-WORKER';
const employeeName = 'Synthetic buyer import worker';
const clientId = 'synthetic-pilot-import-client';
const clientName = 'Synthetic buyer import client';
const projectCode = 'SYN-PILOT-IMPORT-PROJECT';
const allocationId = 'synthetic-pilot-import-allocation';
const sourceNamespace = 'synthetic-pilot-cutover';
const externalId = 'SYN-PILOT-TIME-001';
const correctionId = 'SYN-PILOT-TIME-002';
const previewActions = {
  employees: 'Dry Run Employee Master Import',
  clients: 'Dry Run Client Import',
  projects: 'Dry Run Project Import',
  allocations: 'Dry Run Allocation Control Import',
  timesheets: 'Dry Run Timesheet Import',
};
const fixtureTime = Date.now();
const day = (offset) => new Date(fixtureTime + offset * 86_400_000).toISOString().slice(0, 10);
const firstWeek = day(-7);
const secondWeek = day(-14);

await withImportAuditJourney(async ({pool, browserUrl, producer, producerId, reviewer}) => {
  async function request(path, {
    method = 'GET', identity = producer, legalEntityId = fixture.legalEntityId, body, idempotencyKey,
  } = {}) {
    const response = await fetch(browserUrl + path, {
      method,
      headers: {
        Authorization: `Bearer ${identity.token}`,
        'X-Organization-Id': fixture.organizationId,
        'X-Legal-Entity-Id': legalEntityId,
        ...(body && {'Content-Type': 'application/json'}),
        ...(idempotencyKey && {'Idempotency-Key': idempotencyKey}),
      },
      body: body && JSON.stringify(body),
    });
    return {response, body: await response.json()};
  }

  const count = async () => (await pool.query(`select
    (select count(*)::int from employees where employee_id=$1) workers,
    (select count(*)::int from clients where id=$2) clients,
    (select count(*)::int from projects where project_code=$3) projects,
    (select count(*)::int from project_allocations where id=$4) assignments,
    (select count(*)::int from timesheets t join employees e on e.id=t.employee_id
      where e.employee_id=$1) timesheets,
    (select count(*)::int from work_entry_source_claims where namespace=$5) source_claims`,
    [employeeCode, clientId, projectCode, allocationId, sourceNamespace])).rows[0];

  const batches = [];
  async function importRows(route, schemaVersion, rows, outcomes = {}) {
    const {valid = rows.length, errors = [], status = 'Success', transform = rows => rows} = outcomes;
    const fileName = route === 'employees' ? 'Employee Master import.csv' : `synthetic-pilot-${route}.csv`;
    const apply = (dryRun, idempotencyKey = randomUUID()) => request(`/api/v1/imports/${route}/apply`, {
      method: 'POST', idempotencyKey, body: {fileName, schemaVersion, dryRun, rows: transform(rows, dryRun)},
    });
    const before = await count();
    const preview = await apply(true);
    assert.equal(preview.response.status, 200, JSON.stringify(preview.body));
    assert.deepEqual([preview.body.status, preview.body.validRows, preview.body.errorRows], ['Dry Run', valid, errors.length], JSON.stringify(preview.body));
    assert.deepEqual(await count(), before, `${route} preview preserves business data`);
    const key = randomUUID();
    const applied = await apply(false, key);
    assert.equal(applied.response.status, 200, JSON.stringify(applied.body));
    assert.deepEqual([applied.body.status, applied.body.validRows, applied.body.errorRows], [status, valid, errors.length], JSON.stringify(applied.body));
    assert.deepEqual(applied.body.errors.map(({code}) => code), errors);
    for (const [result, expectedStatus] of [[preview, 'Dry Run'], [applied, status]]) {
      const operationId = result.response.headers.get('x-operation-id');
      const correlationId = result.response.headers.get('x-correlation-id');
      const batchId = result.body.log.id;
      assert.ok(operationId && correlationId && batchId);
      const {rows: receipts} = await pool.query(`select user_id, active_role, organization_id, legal_entity_id,
        operation_id, correlation_id, import_batch_id, import_processing_result, new_value
        from audit_logs where entity_type='ImportBatch' and entity_id=$1 and action=$2`,
      [batchId, expectedStatus === 'Dry Run' ? previewActions[route] : 'Record Import Batch Outcome']);
      assert.equal(receipts.length, 1, `${route} outcome receipt for ${expectedStatus}`);
      const receipt = receipts[0];
      assert.deepEqual([receipt.user_id, receipt.active_role, receipt.organization_id, receipt.legal_entity_id,
        receipt.operation_id, receipt.correlation_id, receipt.import_batch_id, receipt.import_processing_result],
      [producerId, 'Admin', fixture.organizationId, fixture.legalEntityId, operationId, correlationId, batchId, expectedStatus]);
      assert.deepEqual([receipt.new_value.schemaVersion, receipt.new_value.totalRows,
        receipt.new_value.validRows, receipt.new_value.errorRows], [schemaVersion, rows.length, valid, errors.length]);
      batches.push(batchId);
    }
    const after = await count();
    const replay = await apply(false, key);
    assert.equal(replay.response.status, 200, JSON.stringify(replay.body));
    const {replayed, ...retained} = replay.body;
    const {replayed: original, ...firstResult} = applied.body;
    assert.deepEqual(retained, firstResult);
    if (route === 'employees') assert.deepEqual([original, replayed], [false, true]);
    assert.deepEqual(await count(), after, `${route} replay preserves reconciled counts`);
    return applied.body;
  }

  const initialPassword = randomBytes(24).toString('base64url') + 'Aa!9';
  await importRows('employees', 'employee-master/1', [{
    employeeId: employeeCode, name: employeeName, email: 'synthetic-pilot-worker@example.test',
    designation: 'Analyst', department: 'Delivery', country: 'US', primaryCountryDirectorId: 'director-journey',
    utilizationEligible: true, standardWeeklyHours: 40, joiningDate: day(-28), status: 'Active',
  }], {transform: (rows, dryRun) => rows.map(row => ({...row,
    ...(dryRun ? {initialPasswordPresent: true} : {initialPassword}),
  }))});
  const {rows: [employee]} = await pool.query('select id from employees where employee_id=$1', [employeeCode]);
  assert.ok(employee);

  await importRows('clients', 'client-master/1', [{
    id: clientId, name: clientName, accountOwnerId: fixture.managerId, status: 'Active',
  }]);
  await importRows('projects', 'project-master/1', [{
    projectCode, name: 'Synthetic buyer import project', clientId, client: clientName, managerId: fixture.managerEmployeeId,
    startDate: day(-21), endDate: day(28), status: 'Active', projectType: 'Delivery', billable: true, country: 'US',
  }]);
  const {rows: [project]} = await pool.query('select id from projects where project_code=$1', [projectCode]);
  assert.ok(project);
  await importRows('allocations', 'allocation-control/1', [{
    id: allocationId, employeeId: employee.id, projectId: project.id, percentage: 60, roleOnProject: 'Analyst',
    startDate: day(-21), endDate: day(14), billable: true, status: 'Active',
  }]);

  for (const [periodId, weekEnd] of [['synthetic-pilot-01', secondWeek], ['synthetic-pilot-02', firstWeek]]) {
    await pool.query(`insert into reporting_periods
      (id,organization_id,legal_entity_id,code,name,starts_on,ends_on,status,frequency)
      values ($1,$2,$3,$1,'Synthetic buyer reporting week',$4::date-6,$4,'Open','Weekly')`,
    [periodId, fixture.organizationId, fixture.legalEntityId, weekEnd]);
  }

  const workRow = (worker, week, hours, id) => ({
    employeeId: worker, weekEnding: week, date: week, projectId: projectCode, workType: 'Project Work',
    hours, billable: true, status: 'Submitted', sourceNamespace, externalWorklogId: id,
  });
  const first = workRow(employeeCode, firstWeek, 4, externalId);
  const unresolved = workRow('SYN-PILOT-WORKER-MISSING', secondWeek, 2, correctionId);
  await importRows('timesheets', 'timesheet-import/1', [first, unresolved], {
    valid: 1, errors: ['WORKLOG_WORKER_MAPPING_MISSING'], status: 'Partial',
  });
  assert.deepEqual(await count(), {workers: 1, clients: 1, projects: 1, assignments: 1, timesheets: 1, source_claims: 1});
  await importRows('timesheets', 'timesheet-import/1', [{...unresolved, employeeId: employeeCode}]);
  assert.deepEqual(await count(), {workers: 1, clients: 1, projects: 1, assignments: 1, timesheets: 2, source_claims: 2});

  const {rows: ledger} = await pool.query(`select e.id employee, c.id client, p.id project, a.id allocation,
    t.id timesheet, t.week_ending::text week, t.status, t.total_hours::text total, t.billable_hours::text billable,
    w.id entry_id, w.hours::text entry_hours, w.project_id entry_project, s.external_id
    from employees e join project_allocations a on a.employee_id=e.id and a.organization_id=e.organization_id
      and a.legal_entity_id=e.legal_entity_id
    join projects p on p.id=a.project_id and p.organization_id=a.organization_id and p.legal_entity_id=a.legal_entity_id
    join clients c on c.id=p.client_id and c.organization_id=p.organization_id and c.legal_entity_id=p.legal_entity_id
    join timesheets t on t.employee_id=e.id and t.organization_id=e.organization_id and t.legal_entity_id=e.legal_entity_id
    join timesheet_entries w on w.timesheet_id=t.id and w.project_id=p.id
    join work_entry_source_claims s on s.timesheet_id=t.id and s.organization_id=t.organization_id
      and s.legal_entity_id=t.legal_entity_id
    where e.employee_id=$1 and s.namespace=$2 order by t.week_ending desc`, [employeeCode, sourceNamespace]);
  assert.deepEqual(ledger.map(row => [row.employee, row.client, row.project, row.allocation, row.entry_project,
    row.week, row.status, Number(row.total), Number(row.billable), Number(row.entry_hours), row.external_id]), [
    [employee.id, clientId, project.id, allocationId, project.id, firstWeek, 'Submitted', 4, 4, 4, externalId],
    [employee.id, clientId, project.id, allocationId, project.id, secondWeek, 'Submitted', 2, 2, 2, correctionId],
  ]);

  const utilizationPath = '/api/reports/actual-utilization?date=' + firstWeek;
  const submitted = await request(utilizationPath);
  assert.equal(submitted.response.status, 200, JSON.stringify(submitted.body));
  assert.equal(submitted.body.rows.find(row => row.id === employee.id)?.latest_approved_week, null);
  const dashboardPath = '/api/reports/dashboard';
  const beforeApproval = (await request(dashboardPath)).body.weeklyActuals;
  assert.equal(beforeApproval.overall.average, null);
  assert.equal(beforeApproval.overall.measured, 0);
  for (const {timesheet} of ledger) {
    const decision = await request(`/api/timesheets/${timesheet}/status`, {method: 'PATCH', body: {status: 'Approved'}});
    assert.equal(decision.response.status, 200, JSON.stringify(decision.body));
  }
  const {rows: [approved]} = await pool.query(`select
    count(*)::int weeks, sum(billable_hours)::int hours from timesheets
    where employee_id=$1 and status='Approved'`, [employee.id]);
  assert.deepEqual(approved, {weeks: 2, hours: 6});
  const utilization = await request(utilizationPath);
  assert.equal(utilization.response.status, 200);
  const reported = utilization.body.rows.find(row => row.id === employee.id);
  assert.ok(reported);
  assert.deepEqual([Number(reported.planned_utilization), Number(reported.actual_utilization),
    reported.active_project_count, reported.latest_approved_week.slice(0, 10), utilization.body.expectedWeeklyHours],
  [60, 10, 1, firstWeek, 40]);

  const localHistory = await request('/api/import-export-logs');
  assert.equal(localHistory.response.status, 200);
  assert.deepEqual(localHistory.body.map(row => row.id).sort(), batches.sort());
  const otherScope = {identity: reviewer, legalEntityId: fixture.otherLegalEntityId};
  const otherHistory = await request('/api/import-export-logs', otherScope);
  assert.equal(otherHistory.response.status, 200);
  assert.deepEqual(otherHistory.body, []);
  const otherUtilization = await request(utilizationPath, otherScope);
  assert.equal(otherUtilization.response.status, 200);
  assert.deepEqual(otherUtilization.body.rows, []);
  const weekly = (await request(dashboardPath)).body.weeklyActuals;
  assert.deepEqual(weekly.overall, {average: 10, measured: 1, eligible: utilization.body.summary.rows});
  assert.deepEqual((await request(dashboardPath, otherScope)).body.weeklyActuals.overall,
    {average: null, measured: 0, eligible: 0});

  const browser = await chromium.launch({headless: true});
  try {
    const page = await browser.newPage();
    await page.addInitScript(({token, session, scope}) => {
      sessionStorage.setItem('workos_api_token', token);
      sessionStorage.setItem('workos_session', JSON.stringify(session));
      sessionStorage.setItem('workos_organization_scope', JSON.stringify(scope));
    }, producer);
    let outcome = 503;
    await page.route('**' + dashboardPath, route => outcome
      ? route.fulfill({status: outcome, json: {error: 'Synthetic failure'}}) : route.continue());
    await page.goto(browserUrl + '/');
    await page.getByRole('heading', {name: 'Dashboard unavailable'}).waitFor();
    assert.equal(await page.getByRole('region', {name: 'Data confidence', exact: true}).count(), 0);
    outcome = 403;
    await page.getByRole('button', {name: 'Try again'}).click();
    await page.getByRole('heading', {name: 'Dashboard access restricted'}).waitFor();
    outcome = 0;
    await page.getByRole('button', {name: 'Try again'}).click();
    const weeklyTile = page.getByText('Weekly actual', {exact: true}).locator('..');
    await weeklyTile.getByText('10%', {exact: true}).waitFor();
    const totals = page.getByRole('region', {name: 'Portfolio totals', exact: true});
    const clearStaffing = totals.getByRole('region', {name: 'Staffing gaps'});
    await clearStaffing.getByText('0', {exact: true}).waitFor();
    assert.match(await clearStaffing.innerText(), /in scope, checked \d{4}-\d{2}-\d{2} UTC/);
    assert.equal(await totals.getByRole('link', {name: /Review data quality/}).getAttribute('href'), '/reports/data-quality');
    const regionalPlan = page.getByText('Region plan', {exact: true});
    assert.equal(await regionalPlan.count(), 0);
    const originalViewport = page.viewportSize();
    for (const width of [320, 768, 1440]) {
      await page.setViewportSize({width, height: 850});
      assert(await totals.evaluate(el => {
        const labels = [...el.querySelectorAll('dt')];
        const accent = getComputedStyle(el.querySelector('dt')).color;
        const heading = getComputedStyle(document.querySelector('main h1')).color;
        return labels.length === 4 && accent !== heading && labels.every(label =>
          getComputedStyle(label).color === accent && label.scrollWidth <= label.clientWidth &&
          getComputedStyle(label.nextElementSibling).color === heading &&
          getComputedStyle(label.querySelector('svg')).color === accent);
      }), 'portfolio labels, icons and values at ' + width);
    }
    await page.setViewportSize(originalViewport);
    const brandOverride = await page.addStyleTag({content: ':root { --color-primary: #643281 !important; }'});
    assert(await totals.locator('dt').evaluateAll(labels => labels.length === 4 && labels.every(label =>
      getComputedStyle(label).color === 'rgb(100, 50, 129)' &&
      getComputedStyle(label.nextElementSibling).color !== 'rgb(100, 50, 129)')));
    await brandOverride.evaluate(el => el.remove());
    await page.getByText(`1 of ${weekly.overall.eligible} measured`, {exact: true}).first().waitFor();
    await page.getByText('Weeks ending by ' + weekly.sourceDate + ' UTC', {exact: true}).waitFor();
    const reviewWeekly = page.getByRole('link', {name: 'Review weekly actuals'});
    assert.equal(await reviewWeekly.getAttribute('href'), '/reports/utilization?lens=actual');
    await reviewWeekly.press('Enter');
    const roster = page.getByRole('region', {name: 'Weekly actuals by worker'});
    const worker = roster.getByRole('listitem').filter({hasText: employeeName});
    await worker.getByText(firstWeek, {exact: true}).waitFor();
    await worker.getByText('10%', {exact: true}).waitFor();
    await page.getByRole('heading', {name: 'Current Snapshot'}).waitFor();
    await page.getByText(`1 of ${weekly.overall.eligible} measured`, {exact: true}).first().waitFor();
    const weeklyExport = page.getByRole('button', {name:'Export weekly CSV', exact:true});
    await roster.getByRole('searchbox').fill('no matches expected');
    await roster.getByText('No workers match these filters.').waitFor();
    const weeklyPath = '/api/reports/utilization-analysis/export';
    const [download, receipt] = await Promise.all([
      page.waitForEvent('download'),
      page.waitForResponse(response => new URL(response.url()).pathname === weeklyPath),
      weeklyExport.press('Enter'),
    ]);
    assert.equal(receipt.status(), 200);
    const file = await receipt.json();
    const bytes = await readFile(await download.path());
    assert.equal(download.suggestedFilename(),file.fileName);
    assert.equal(createHash('sha256').update(bytes).digest('hex'),file.sha256);
    assert.equal(file.recordCount, weekly.overall.eligible);
    assert.equal(file.sourceDate,weekly.sourceDate);
    const line = bytes.toString('utf8').split('\n').find(row => row.includes(employeeCode));
    assert.ok(line?.includes(firstWeek) && line.includes('"10"'), 'download includes the measured worker even when filtered out');
    const command = receipt.request().postDataJSON();
    assert.deepEqual(Object.keys(command).sort(), ['date','expectedWeeklyToken']);
    assert.equal(command.date, weekly.sourceDate);
    assert.equal((await request(weeklyPath, {method:'POST',body:command,identity:reviewer})).response.status,409,
      'another actor with the same role and entity cannot reuse a report token');
    assert.equal((await request(weeklyPath, {method:'POST',body:command,...otherScope})).response.status,409);
    const refresh = page.getByRole('button', {name:'Refresh utilization reports'});
    const overview = page.getByRole('group', {name:'Choose a utilization report'});
    const removed = async message => {
      await page.getByRole('alert').filter({hasText:message}).waitFor();
      assert.equal(await roster.count(),0);
      assert.equal(await overview.count(),0);
      assert.equal(await weeklyExport.count(),0);
      assert.equal(await page.getByText(employeeName,{exact:true}).count(),0);
      assert.ok(await refresh.evaluate(button => document.activeElement === button));
    };
    const restoreWeekly = async () => {
      await refresh.press('Enter');
      await worker.getByText(firstWeek, {exact:true}).waitFor();
      assert.equal(await roster.getByRole('searchbox').inputValue(),'');
      assert.ok(await weeklyExport.isEnabled());
    };
    await roster.getByRole('searchbox').fill(employeeCode);
    await worker.waitFor();
    await pool.query('update employees set name=$1 where id=$2', ['Synthetic weekly revision',employee.id]);
    try {
      await weeklyExport.press('Enter');
      await removed('Weekly actuals changed');
    } finally {
      await pool.query('update employees set name=$1 where id=$2', [employeeName,employee.id]);
    }
    await restoreWeekly();
    for (const status of [403,404]) {
      await page.route('**'+weeklyPath, route => route.fulfill({status,json:{error:'Unavailable'}}),{times:1});
      await weeklyExport.click();
      await removed('Access to the weekly report could not be confirmed');
      await restoreWeekly();
    }
    for (const switchLens of [true,false]) {
      const pending = Promise.withResolvers();
      await page.route('**'+weeklyPath,route => pending.resolve(route),{times:1});
      await weeklyExport.click();
      const response = await pending.promise;
      if (switchLens) {
        await overview.getByRole('button',{name:/Forecast/}).click();
        await weeklyExport.waitFor({state:'detached'});
      } else {
        await restoreWeekly();
      }
      await response.fulfill({status:409,json:{error:'Changed'}});
      if (switchLens) {
        await removed('Weekly actuals changed');
        await refresh.click();
        await overview.getByRole('button',{name:/Current/}).click();
        await worker.waitFor();
      } else {
        await page.waitForLoadState('networkidle');
        assert.ok(await worker.isVisible(),'A late refusal must not clear a newer read');
        assert.equal(await page.getByRole('alert').filter({hasText:'Weekly actuals changed'}).count(),0);
      }
    }
    // A service interruption may follow a committed receipt. Keep the history warning.
    await page.route('**'+weeklyPath, route => route.fulfill({status:503,json:{error:'Unavailable'}}),{times:1});
    await weeklyExport.click();
    await page.getByRole('alert').filter({hasText:'Check export history'}).waitFor();
    assert.ok(await worker.isVisible());
    const {rows:exports} = await pool.query("select new_value from audit_logs where action='Export Utilization Analysis'");
    assert.equal(exports.length,1);
    assert.equal(exports[0].new_value.sha256,file.sha256);
    assert.equal(exports[0].new_value.reportToken,command.expectedWeeklyToken);
    await page.goBack();
    await weeklyTile.getByText('10%', {exact: true}).waitFor();
    const region = page.getByRole('button', {name: 'Synthetic journey director', exact: true});
    await region.press('Enter');
    assert.equal(await region.getAttribute('aria-pressed'), 'true');
    await regionalPlan.waitFor();
    assert.equal(await reviewWeekly.count(), 0, 'global actuals link stays out of the regional summary');
    await weeklyTile.getByText('10%', {exact: true}).waitFor();
    await page.getByRole('button', {name: 'All Regions', exact: true}).press('Space');
    assert.equal(await region.getAttribute('aria-pressed'), 'false');
    assert.equal(await regionalPlan.count(), 0);
    await reviewWeekly.waitFor();
    outcome = 503;
    await page.getByRole('button', {name: 'Refresh Dashboard'}).click();
    await page.getByRole('heading', {name: 'Dashboard unavailable'}).waitFor();
    assert.equal(await weeklyTile.count(), 0);
    await page.unroute('**' + dashboardPath);
    const reportResponse = page.waitForResponse(response =>
      new URL(response.url()).pathname === '/api/reports/data-quality');
    await page.goto(browserUrl + '/reports/data-quality');
    const report = await reportResponse;
    assert.equal(report.status(), 200);
    const quality = await report.json();
    assert.equal(quality.totalRecords, 2, 'the seeded manager and imported worker are the complete scoped population');
    const workerIssues = quality.issues.filter(row => row.entity_id === employee.id);
    assert.ok(workerIssues.some(row => row.issue_type === 'Demo data remnant'));
    const linkedRows = new Set([allocationId, ...ledger.map(row => row.entry_id)]);
    assert.ok(!quality.issues.some(row => linkedRows.has(row.entity_id)),
      'valid imported assignments and approved entries have no date or coverage issues');
    await page.getByRole('heading', {name: 'Data Quality', exact: true}).waitFor();
    await page.getByRole('row').filter({hasText: employeeName}).first().waitFor();
    const otherQuality = await request('/api/reports/data-quality', otherScope);
    assert.equal(otherQuality.response.status, 200);
    assert.equal(otherQuality.body.totalRecords, 0);
    assert.deepEqual(otherQuality.body.issues, []);
    await pool.query('update employees set utilization_eligible=false where id=$1', [fixture.managerId]);
    await page.goto(browserUrl + '/');
    const portfolio = page.getByRole('region', {name: 'Portfolio review'});
    const people = portfolio.getByRole('link', {name: 'Active people 2', exact: true});
    await portfolio.getByText('1 of 1 measured', {exact: true}).first().waitFor();
    assert.equal(await people.first().getAttribute('href'), '/employees?status=Active');
    await region.press('Enter');
    assert.equal(await people.count(), 2, 'selected scope and region both count active people including governance');
    for (const link of await people.all()) {
      assert.equal(await link.getAttribute('href'), '/employees?status=Active&countryDirectorId=director-journey');
    }
    await weeklyTile.getByText('10%', {exact: true}).waitFor();
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({width, height: 820});
      assert.ok(await page.locator('main').evaluate(main => main.scrollWidth <= main.clientWidth),
        'dashboard fits at ' + width);
    }
    await people.last().press('Enter');
    await page.getByRole('combobox', {name: 'Status', exact: true}).waitFor();
    assert.equal(await page.locator('#directory-status').inputValue(), 'Active');
    await page.locator('select:has(option[value="director-journey"]:checked)').waitFor();
    await verifyDashboardStaffing({pool, page, request, browserUrl, otherScope, projectId: project.id, employeeId: employee.id});
    for (const [path, control] of [
      ['/employees', 'Add Employee'], ['/allocations', 'Overlap worker'], ['/approvals', 'Pending'],
      ['/admin/retention', 'Retention rules'],
    ]) {
      await page.goto(browserUrl + path);
      if (path === '/allocations') await page.getByLabel(control, {exact:true}).waitFor();
      else await page.getByText(control, {exact:true}).first().waitFor();
      for (const width of [320, 390, 768]) {
        await page.setViewportSize({width, height: 820});
        if (path === '/admin/retention') {
          const fields = page.getByRole('group', {name: 'Retention rules'}).locator('input');
          assert.equal(await fields.count(), 10);
          assert(await fields.evaluateAll(inputs => inputs.every(input => {
            const rect = input.getBoundingClientRect();
            return rect.width > 0 && rect.left >= 0 && rect.right <= innerWidth;
          })), 'retention controls fit at ' + width);
        }
        assert(await page.locator('main').evaluate(main => main.scrollWidth <= main.clientWidth),
          path + ' should fit at ' + width);
      }
    }
    console.log('Buyer reconciliation passed: 1 worker, client, project and assignment; 2 approved timesheets; 2 unique source claims; 6 billable hours; 60% planned, 10% latest approved actual; 12 scoped import receipts and a snapshot-bound weekly CSV.');
  } finally {
    await browser.close();
  }
});
