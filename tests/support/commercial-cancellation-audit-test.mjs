import assert from 'node:assert/strict';
import {commercialFixture as fixture} from './commercial-drafting-test.mjs';

export async function cancellationAuditRows(pool, instanceId) {
  return (await pool.query(`
    select entity_type, entity_id, user_id, active_role, source, operation_id, correlation_id,
      organization_id, legal_entity_id, old_value, new_value, created_at, reason
    from audit_logs
    where action in ('Cancel Request', 'Cancel Review') and new_value->>'instanceId' = $1
  `, [instanceId])).rows;
}

export async function assertCommercialCancellationAudit(pool, {approval, response, actor, entityType, reason}) {
  const rows = await cancellationAuditRows(pool, approval.id);
  assert.equal(rows.length, 1);
  const [entry] = rows;
  assert.deepEqual([entry.entity_type, entry.entity_id, entry.user_id, entry.active_role, entry.source,
    entry.organization_id, entry.legal_entity_id, entry.reason],
  [entityType, approval.cancellation.id, actor.id, actor.role, 'Web',
    fixture.organizationId, fixture.legalEntityId, reason]);
  assert.equal(entry.operation_id, response.response.headers.get('x-operation-id'));
  assert.equal(entry.correlation_id, response.response.headers.get('x-correlation-id'));
  assert.ok(entry.created_at instanceof Date);
  assert.deepEqual(entry.old_value, {instanceId:approval.id, status:'Pending'});
  assert.deepEqual(entry.new_value, {instanceId:approval.id, cancellationId:approval.cancellation.id, status:'Cancelled'});
}

export async function omitCancellationStates(pool, run) {
  await pool.query(`
    create function strip_commercial_cancellation_states() returns trigger language plpgsql as $$
    begin
      new.old_value := null;
      new.new_value := new.new_value - 'status';
      return new;
    end $$;
    create trigger strip_commercial_cancellation_states before insert on audit_logs for each row
      when ((new.module = 'Commercial Approval' and new.action = 'Cancel Request')
         or (new.module = 'T&M Billing Eligibility' and new.action = 'Cancel Review'))
      execute function strip_commercial_cancellation_states()
  `);
  try {
    return await run();
  } finally {
    await pool.query('drop trigger strip_commercial_cancellation_states on audit_logs; drop function strip_commercial_cancellation_states()');
  }
}
