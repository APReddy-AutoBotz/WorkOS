import assert from 'node:assert/strict';
import {commercialFixture as f} from './commercial-drafting-test.mjs';

export async function readLeaveDecision(pool, id) {
  const {rows:[state]} = await pool.query(
    'select status, approver_id, decided_at from leave_requests where id=$1', [id]);
  return {...state, decided_at: state.decided_at?.toISOString() ?? null};
}

export async function assertLeaveDecisionAudit(pool, {id, actor, response, before, status, reason}) {
  const after = await readLeaveDecision(pool, id);
  assert.equal(after.status, status);
  assert.ok(after.decided_at);
  const {rows} = await pool.query(`select user_id, active_role, source, reason, correlation_id, operation_id,
    organization_id, legal_entity_id, old_value, new_value, created_at from audit_logs
    where module='Leave' and entity_type='LeaveRequest' and entity_id=$1 and action=$2`, [id, status + ' Leave']);
  assert.equal(rows.length, 1, 'one audit entry for the leave source decision');
  const [audit] = rows;
  assert.ok(audit.created_at);
  assert.deepEqual([audit.user_id, audit.active_role, audit.source, audit.reason], [actor.id, actor.role, 'Web', reason]);
  assert.ok(audit.operation_id && audit.correlation_id);
  assert.deepEqual([audit.operation_id, audit.correlation_id],
    [response.headers.get('x-operation-id'), response.headers.get('x-correlation-id')]);
  assert.deepEqual([audit.organization_id, audit.legal_entity_id], [f.organizationId, f.legalEntityId]);
  assert.deepEqual(audit.old_value, before);
  assert.deepEqual(audit.new_value, after);
}

export async function refuseLeaveDecisionAudit(pool, verifyRollback) {
  await pool.query(`alter table audit_logs add constraint synthetic_refuse_leave_decision_audit
    check (module <> 'Leave' or entity_type <> 'LeaveRequest' or action <> 'Approved Leave') not valid`);
  try {
    await verifyRollback();
  } finally {
    await pool.query('alter table audit_logs drop constraint synthetic_refuse_leave_decision_audit');
  }
}
