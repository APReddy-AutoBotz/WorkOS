import assert from 'node:assert/strict';

export async function withLegacyCorrectionAudit(pool, olderApplication, run) {
  await pool.query(`
    create function write_legacy_correction_audit() returns trigger language plpgsql as $$
    begin
      new.old_value := null;
      new.new_value := new.new_value - array['originalBatchId','state','reservedItemIds'];
      ${olderApplication ? `perform set_config('workos.invoice_draft_context',
        (current_setting('workos.invoice_draft_context')::jsonb - 'correctionAuditVersion')::text,true);` : ''}
      return new;
    end $$;
    create trigger write_legacy_correction_audit before insert on audit_logs for each row
    when (new.module='Invoice Corrections' and new.entity_type='Correction Draft')
    execute function write_legacy_correction_audit()
  `);
  try {
    return await run();
  } finally {
    await pool.query('drop trigger write_legacy_correction_audit on audit_logs; drop function write_legacy_correction_audit()');
  }
}

export async function assertCorrectionDraftAudit(pool, {receipt, scope, originalBatchId, actor, reason, headers, prior, legacy=false}) {
  const cancelled=receipt.state==='Cancelled';
  const {rows}=await pool.query(`
    with mutation as (
      select id,preparer_user_id actor_id,preparer_role active_role,operation_id
      from invoice_draft_batches where id=$1 and not $2::boolean
      union all
      select id,actor_id,active_role,operation_id
      from invoice_draft_cancellations where batch_id=$1 and $2::boolean
    )
    select a.*,m.actor_id,m.active_role as saved_role,m.operation_id as saved_operation
    from mutation m join audit_logs a on a.entity_id=m.id::text
    where a.module='Invoice Corrections' and a.entity_type='Correction Draft'
  `,[receipt.batchId,cancelled]);
  assert.equal(rows.length,1);
  const [audit]=rows;
  assert.deepEqual(
    [audit.action,audit.source,audit.user_id,audit.active_role,audit.reason,audit.organization_id,audit.legal_entity_id],
    [cancelled?'Cancel Correction Draft':'Reserve Correction Credits','Web',actor.id,actor.role,reason,scope.organizationId,scope.legalEntityId],
  );
  assert.deepEqual([audit.actor_id,audit.saved_role,audit.saved_operation],[actor.id,actor.role,audit.operation_id]);
  assert.ok(audit.created_at instanceof Date);
  assert.ok(audit.operation_id && audit.correlation_id);
  assert.equal(audit.operation_id,headers.get('x-operation-id'));
  assert.equal(audit.correlation_id,headers.get('x-correlation-id'));
  const evidence={batchId:receipt.batchId,itemIds:receipt.itemIds,currency:receipt.currency,total:receipt.total};
  assert.deepEqual(audit.old_value,legacy?null:prior);
  assert.deepEqual(audit.new_value,legacy?evidence:{
    ...evidence,originalBatchId,state:receipt.state,reservedItemIds:cancelled?[]:receipt.itemIds,
  });
}
