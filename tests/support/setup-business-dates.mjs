import assert from 'node:assert/strict';

export async function checkSetupRetirementDates(pool, request) {
  const effectiveFrom = '2001-01-01';
  const holidayDate = '2001-03-02';
  const base = '/api/v1/organization-setup';
  const post = (path, body) => request(base + path, {method: 'POST', body});
  const catalog = await post('/catalogs/department', {code: 'SYN-RETIRED-DATES', name: 'Synthetic department', effectiveFrom});
  const calendar = await post('/calendars', {code: 'SYN-RETIRED-DATES', name: 'Synthetic calendar',
    timezone: 'UTC', workingDays: [1,2,3,4,5], hoursPerDay: 8, effectiveFrom, applicability: {type: 'legal_entity'}});
  for (const result of [catalog, calendar]) assert.equal(result.status, 201, JSON.stringify(result.body));
  const holidays = '/calendars/' + calendar.body.id + '/holidays';
  const holiday = await post(holidays, {holidayDate, label: 'Synthetic holiday', holidayType: 'Company', effectiveFrom});
  assert.equal(holiday.status, 201, JSON.stringify(holiday.body));
  for (const [path, source, action] of [
    [holidays + '/' + holiday.body.holiday_id, holiday.body, 'Retire Calendar Holiday'],
    ['/calendars/' + calendar.body.id, calendar.body, 'Retire Calendar'],
    ['/catalogs/department/' + catalog.body.id, catalog.body, 'Retire Catalog Item'],
  ]) {
    assert.equal(source.effective_from, effectiveFrom);
    const retired = await post(path + '/retire', {});
    assert.equal(retired.status, 200, JSON.stringify(retired.body));
    assert.equal(retired.body.effective_from, effectiveFrom);
    assert.match(retired.body.effective_to, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(retired.body.active, false);
    if (action === 'Retire Calendar Holiday') assert.equal(retired.body.holiday_date, holidayDate);
    const {rows: [event]} = await pool.query(
      'select old_value, new_value from audit_logs where action=$1 and operation_id=$2',
      [action, retired.response.headers.get('x-operation-id')]);
    assert.deepEqual(event.old_value, source);
    assert.deepEqual(event.new_value, retired.body);
  }
}

export async function checkReportingPeriodDates(pool, request, identities, scope) {
  const base = '/api/organization-setup/reporting-periods';
  const versioned = '/api/v1/organization-setup/reporting-periods';
  for (const [frequency, endsOn] of [['Weekly', '2035-01-07'], ['Monthly', '2035-01-31'], ['Fiscal', '2035-12-31']]) {
    const fields = {code: 'SYN-DATES-' + frequency, name: 'Synthetic reporting period', frequency,
      startsOn: '2035-01-01', endsOn};
    const save = (path, status, changes = {}, options = {}) => request(path, {
      method: 'POST', body: {...fields, status, ...changes}, ...options,
    });
    const created = await save(base, 'Open');
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const id = created.body.id;
    const audit = async () => (await pool.query(`select action, user_id, active_role, source, organization_id,
      legal_entity_id, old_value, new_value, operation_id from audit_logs
      where entity_type='Reporting Period' and entity_id=$1 order by created_at, id`, [id])).rows;
    const boundary = row => [row.starts_on, row.ends_on];
    const bounds = [fields.startsOn, fields.endsOn];
    assert.deepEqual(boundary(created.body), bounds);
    const submitted = await save(versioned, 'Submission Closed');
    assert.equal(submitted.status, 200, JSON.stringify(submitted.body));
    assert.deepEqual(boundary(submitted.body), bounds);

    const unchanged = await audit();
    assert.equal((await save(base, 'Approval Closed', {}, {identity: identities.reader})).status, 403);
    const changed = await save(base, 'Approval Closed', {startsOn: '2035-01-02'});
    assert.equal(changed.status, 409);
    assert.equal(changed.body.code, 'REPORTING_PERIOD_IMMUTABLE');
    await pool.query(`create trigger refuse_period_audit before insert on audit_logs
      for each row when (new.entity_type='Reporting Period') execute function refuse_setup_publication_audit()`);
    assert.equal((await save(base, 'Approval Closed')).status, 500);
    await pool.query('drop trigger refuse_period_audit on audit_logs');
    assert.deepEqual(await audit(), unchanged);
    const [before] = (await pool.query('select status, starts_on::text, ends_on::text from reporting_periods where id=$1', [id])).rows;
    assert.equal(before.status, 'Submission Closed');
    assert.deepEqual(boundary(before), bounds);

    const approved = await save(base, 'Approval Closed');
    assert.equal(approved.status, 200, JSON.stringify(approved.body));
    const deniedLock = await save(versioned, 'Financially Locked');
    assert.equal(deniedLock.status, 409);
    assert.equal(deniedLock.body.error.code, 'REPORTING_PERIOD_REVIEW_REQUIRED');
    for (const path of [base, versioned]) {
      const read = await request(path);
      assert.equal(read.status, 200);
      assert.deepEqual(read.body.find(row => row.id === id), approved.body);
    }
    const history = await audit();
    const receipts = [created, submitted, approved];
    assert.equal(history.length, receipts.length);
    for (const [i, event] of history.entries()) {
      assert.equal(event.action, i ? 'Update Reporting Period' : 'Create Reporting Period');
      assert.deepEqual([event.user_id, event.active_role, event.source], [identities.manager.id, identities.manager.role, 'Web']);
      assert.deepEqual([event.organization_id, event.legal_entity_id], [scope.organizationId, scope.legalEntityId]);
      assert.equal(event.operation_id, receipts[i].response.headers.get('x-operation-id'));
      assert.deepEqual(event.old_value, i ? receipts[i - 1].body : null);
      assert.deepEqual(event.new_value, receipts[i].body);
      assert.deepEqual(boundary(event.new_value), bounds);
    }
  }
}
