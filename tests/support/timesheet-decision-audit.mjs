import assert from 'node:assert/strict';
import {commercialFixture as f} from './commercial-drafting-test.mjs';

export async function readTimesheetHeader(pool, id) {
  const {rows: [header]} = await pool.query('select *, week_ending::text from timesheets where id=$1', [id]);
  return JSON.parse(JSON.stringify(header));
}

export async function assertTimesheetDecisionAudit(pool, {id, before, actor, response, status, reason}) {
  const after = await readTimesheetHeader(pool, id);
  const approved = status === 'Approved';
  assert.equal(after.status, status);
  assert.equal(after[approved ? 'approved_by' : 'rejected_by'], actor.username);
  assert.ok(after[approved ? 'approved_at' : 'rejected_at']);
  assert.equal(after.rejection_reason, approved ? null : reason);
  const {rows} = await pool.query(`select * from audit_logs where module='Timesheets'
    and entity_type='Timesheet' and entity_id=$1 and action=$2 and operation_id=$3`,
  [id, approved ? 'Approve Timesheet' : 'Reject Timesheet', response.headers.get('x-operation-id')]);
  assert.equal(rows.length, 1, 'the decision operation must have one timesheet source audit entry');
  const [record] = rows;
  assert.ok(record.created_at && record.operation_id && record.correlation_id);
  assert.deepEqual([record.user_id, record.active_role, record.source, record.reason], [actor.id, actor.role, 'Web', reason]);
  assert.deepEqual([record.organization_id, record.legal_entity_id], [f.organizationId, f.legalEntityId]);
  assert.equal(record.correlation_id, response.headers.get('x-correlation-id'));
  assert.deepEqual(record.old_value, before);
  assert.deepEqual(record.new_value, after);
}

export async function refuseApprovedTimesheetAudit(pool, check) {
  await pool.query(`alter table audit_logs add constraint synthetic_refuse_approved_timesheet_audit
    check (module <> 'Timesheets' or entity_type <> 'Timesheet' or action <> 'Approve Timesheet') not valid`);
  try {
    await check();
  } finally {
    await pool.query('alter table audit_logs drop constraint synthetic_refuse_approved_timesheet_audit');
  }
}
