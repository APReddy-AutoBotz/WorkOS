import assert from 'node:assert/strict';
import {commercialFixture as f} from './commercial-drafting-test.mjs';

export async function reviewCancellationAudit(pool, instanceId) {
  return (await pool.query(`
    select a.entity_type, a.entity_id, a.user_id, a.active_role, a.source, a.operation_id, a.correlation_id,
      a.organization_id, a.legal_entity_id, a.old_value, a.new_value, a.created_at, a.reason
    from audit_logs a where a.module='Invoice Batch Approval' and a.action='Cancel Review'
      and a.new_value->>'instanceId'=$1
  `, [instanceId])).rows;
}

export async function withLegacyReviewAudit(pool, omitVersion, run) {
  await pool.query(`
    create function write_synthetic_legacy_review_audit() returns trigger language plpgsql as $$
    begin
      new.old_value := null;
      new.new_value := new.new_value - 'status';
      ${omitVersion ? `perform set_config('workos.invoice_batch_approval_context',
        (current_setting('workos.invoice_batch_approval_context')::jsonb - 'reviewAuditVersion')::text, true);` : ''}
      return new;
    end $$;
    create trigger write_synthetic_legacy_review_audit before insert on audit_logs for each row
      when (new.module='Invoice Batch Approval' and new.action='Cancel Review')
      execute function write_synthetic_legacy_review_audit()
  `);
  try {
    return await run();
  } finally {
    await pool.query('drop trigger write_synthetic_legacy_review_audit on audit_logs; drop function write_synthetic_legacy_review_audit()');
  }
}

export async function assertReviewCancellationAudit(pool, {instanceId, batchId, actor, headers, reason}) {
  const entries = await reviewCancellationAudit(pool, instanceId);
  assert.equal(entries.length, 1);
  const [entry] = entries;
  assert.deepEqual([entry.entity_type, entry.user_id, entry.active_role, entry.source, entry.organization_id, entry.legal_entity_id],
    ['InvoiceBatchApproval', actor.id, actor.role, 'Web', f.organizationId, f.legalEntityId]);
  assert.equal(entry.operation_id, headers.get('x-operation-id'));
  assert.equal(entry.correlation_id, headers.get('x-correlation-id'));
  assert.ok(entry.created_at instanceof Date);
  assert.equal(entry.reason, reason);
  assert.deepEqual(entry.old_value, {instanceId, batchId, status:'Pending'});
  assert.deepEqual(entry.new_value, {instanceId, batchId, invalidationId:entry.entity_id, status:'Cancelled'});
  const {rows} = await pool.query('select id from invoice_batch_approval_invalidations where instance_id=$1', [instanceId]);
  assert.deepEqual(rows, [{id:entry.entity_id}]);
}
