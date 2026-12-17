import assert from 'node:assert/strict';

const tables = {
  'Invoice Line Reversal Request': 'invoice_line_reversal_requests',
  'Invoice Reversal Review': 'invoice_reversal_reviews',
  'Billing Eligibility Event': 'billing_eligibility_events',
};

export async function assertReversalLifecycleAudit(pool, { entityType, id, action, actor, scope, reason, headers, before, after }) {
  const result = await pool.query(`
    select a.action,a.source,a.user_id,a.active_role,a.reason,a.organization_id,a.legal_entity_id,
      a.created_at,a.operation_id,a.correlation_id,a.old_value,a.new_value,
      saved.actor_id,saved.active_role as saved_role,saved.operation_id as saved_operation
    from ${tables[entityType]} saved join audit_logs a on a.entity_id=saved.id::text
    where saved.id=$1 and a.module='Invoice Corrections' and a.entity_type=$2
  `, [id, entityType]);
  assert.equal(result.rowCount, 1, action);
  const [audit] = result.rows;
  assert.deepEqual(
    [audit.action, audit.source, audit.user_id, audit.active_role, audit.reason, audit.organization_id, audit.legal_entity_id],
    [action, 'Web', actor.id, actor.role, reason, scope.organizationId, scope.legalEntityId],
  );
  assert.deepEqual([audit.actor_id, audit.saved_role, audit.saved_operation], [actor.id, actor.role, audit.operation_id]);
  assert.ok(audit.created_at instanceof Date);
  assert.ok(audit.operation_id && audit.correlation_id);
  assert.equal(audit.operation_id, headers.get('x-operation-id'));
  assert.equal(audit.correlation_id, headers.get('x-correlation-id'));
  assert.deepEqual(audit.old_value, before);
  assert.deepEqual(audit.new_value, after);
}

export async function withIncompleteReversalAudit(pool, mutate) {
  await pool.query(`
    create or replace function strip_reversal_audit_evidence() returns trigger language plpgsql as $$
    begin
      new.old_value := null;
      new.new_value := new.new_value - case new.entity_type
        when 'Invoice Line Reversal Request' then array['inspectedState']
        when 'Invoice Reversal Review' then array['state','reviewId','lineId','batchId']
        when 'Billing Eligibility Event' then array['eventId','reviewId','requestId','confirmationId']
      end;
      return new;
    end $$;
    create trigger strip_reversal_audit_evidence before insert on audit_logs for each row
    when (new.module='Invoice Corrections') execute function strip_reversal_audit_evidence()
  `);
  try {
    const response = await mutate();
    assert.equal(response.status, 409, JSON.stringify(response.body));
    assert.equal(response.body.error.code, 'INVOICE_CSV_CONFLICT');
  } finally {
    await pool.query('drop trigger strip_reversal_audit_evidence on audit_logs');
  }
}
