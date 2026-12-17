import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {addUtcDays} from './commercial-amendments-test.mjs';

export async function verifyTimesheetEntryAudit({pool, request, worker, today, identities, scope}) {
  const yesterday = addUtcDays(today, -1);
  const byId = entries => [...entries].sort((left, right) => left.id.localeCompare(right.id));
  const reviewer = identities.denied;
  await pool.query('insert into user_permission_grants(user_id,permission_key) values($1,$2) on conflict do nothing',
    [reviewer.id, 'audit.view']);
  await pool.query(`insert into user_organization_scopes(user_id,organization_id,legal_entity_id,active)
    values($1,$2,$3,true) on conflict do nothing`, [reviewer.id, scope.organizationId, scope.otherLegalEntityId]);
  const storedEntries = async id => (await pool.query(`
    select id, work_date::text, work_type, project_id, client_name, category, hours::text,
           billable, evidence_url, work_reference, source_identity
    from timesheet_entries where timesheet_id=$1 order by id`, [id])).rows;
  const remark = 'Synthetic private timesheet narrative';
  for (const channel of ['Web', 'Legacy CSV', 'Versioned CSV']) {
    const employeeId = await worker();
    const write = async (hours, key = randomUUID()) => {
      const entries = [yesterday, today].map((date, index) => ({
        work_date: date, work_type: 'Client Misc Task', client_name: 'Synthetic audit client',
        category: 'Work ' + index, hours: hours[index], billable: true, remark,
      }));
      if (channel === 'Web') return request('/api/timesheets', {method: 'POST',
        body: {employee_id: employeeId, week_ending: today, status: 'Draft', entries}});
      const versioned = channel === 'Versioned CSV';
      const rows = entries.map(entry => ({employeeId, weekEnding: today, workType: entry.work_type,
        clientName: entry.client_name, category: entry.category, date: entry.work_date, hours: entry.hours,
        status: 'Draft', billable: entry.billable, remark}));
      return request(versioned ? '/api/v1/imports/timesheets/apply' : '/api/imports/timesheets/apply', {
        method: 'POST', headers: versioned ? {'Idempotency-Key': key} : {},
        body: {fileName: 'synthetic-entry-audit.csv', rows, ...(versioned ? {schemaVersion: 'timesheet-import/1'} : {})},
      });
    };
    const checkWrite = result => {
      assert.equal(result.status, 200, JSON.stringify(result.body));
      if (channel !== 'Web') assert.equal(result.body.status, 'Success', JSON.stringify(result.body));
    };
    checkWrite(await write(['0.25', '0.75']));
    const {id} = (await pool.query('select id from timesheets where employee_id=$1 and week_ending=$2',
      [employeeId, today])).rows[0];
    const before = await storedEntries(id);
    const key = randomUUID();
    const updated = await write(['0.75', '0.25'], key);
    checkWrite(updated);
    if (channel === 'Versioned CSV') checkWrite(await write(['0.75', '0.25'], key));
    const after = await storedEntries(id);
    const history = await request('/api/audit-logs', {identity: reviewer});
    assert.equal(history.status, 200);
    const changes = history.body.filter(row => row.entity_type === 'Timesheet' && row.entity_id === id);
    assert.equal(changes.length, 2, 'each committed replacement has one audit');
    const created = changes.find(row => row.action.includes('Create'));
    const edited = changes.find(row => row.action.includes('Update'));
    assert.equal(created.old_value, null);
    assert.deepEqual(byId(created.new_value.entryEvidence), before, channel + ' records each original persisted entry');
    assert.deepEqual(byId(edited.old_value.entryEvidence), before, channel + ' retains the replaced physical rows');
    assert.deepEqual(byId(edited.new_value.entryEvidence), after, channel + ' records the replacement rows');
    assert.equal(edited.old_value.total_hours, edited.new_value.total_hours);
    assert.equal(edited.old_value.billable_hours, edited.new_value.billable_hours);
    assert.equal(edited.user_id, identities.manager.id);
    assert.equal(edited.active_role, 'Admin');
    assert.equal(edited.organization_id, scope.organizationId);
    assert.equal(edited.legal_entity_id, scope.legalEntityId);
    assert.ok(edited.operation_id && edited.created_at);
    assert.equal(edited.source, channel === 'Web' ? 'Web' : 'Timesheet Import CSV');
    if (channel !== 'Web') assert.equal(edited.import_batch_id, updated.body.log.id);
    assert.ok(!JSON.stringify(changes).includes(remark), 'general audit omits free-text entry remarks');
    const other = await request('/api/audit-logs', {identity: reviewer,
      scope: {organizationId: scope.organizationId, legalEntityId: scope.otherLegalEntityId}});
    assert.equal(other.status, 200);
    assert.ok(!other.body.some(row => row.entity_type === 'Timesheet' && row.entity_id === id));

    // The audit insert follows the physical replacement in the same transaction.
    const retryKey = randomUUID();
    await pool.query(`create function reject_entry_test_audit() returns trigger language plpgsql as $$
      begin raise exception 'Synthetic timesheet audit unavailable'; end $$;
      create trigger reject_entry_test_audit before insert on audit_logs for each row
      when (new.action in ('Update Timesheet','Import Update Timesheet')) execute function reject_entry_test_audit()`);
    try {
      assert.equal((await write(['0.5', '0.5'], retryKey)).status, 500);
      assert.deepEqual(await storedEntries(id), after);
      const count = await pool.query("select count(*)::int as n from audit_logs where entity_type='Timesheet' and entity_id=$1", [id]);
      assert.equal(count.rows[0].n, 2);
    } finally {
      await pool.query('drop trigger reject_entry_test_audit on audit_logs; drop function reject_entry_test_audit()');
    }
    checkWrite(await write(['0.5', '0.5'], retryKey));
  }
}
