import assert from 'node:assert/strict';

export async function assertPoCommitmentAudit(pool, {scope, actor, lineId, batchId, orderId, sourceType, reason, headers, balances, legacy=false}) {
  const {rows}=await pool.query(`
    select a.user_id,a.active_role,a.organization_id,a.legal_entity_id,a.source,a.created_at,
      a.operation_id,a.correlation_id,a.old_value,a.new_value,
      c.purchase_order_id,c.batch_id,c.actor_id,c.active_role as commitment_role,
      c.reason,c.operation_id as commitment_operation,
      trim_scale((to_jsonb(c)->>'available_before')::numeric)::text as available_before,
      trim_scale((to_jsonb(c)->>'available_after')::numeric)::text as available_after
    from commercial_po_line_commitments c join audit_logs a on a.entity_id=c.line_id::text
    where c.line_id=$1 and a.module='Invoice CSV' and a.action='Commit purchase order'
      and a.entity_type='InvoiceCsvOperation'
  `,[lineId]);
  assert.equal(rows.length,1);
  const [audit]=rows;
  assert.deepEqual([audit.user_id,audit.active_role,audit.organization_id,audit.legal_entity_id,audit.source],
    [actor.id,actor.role,scope.organizationId,scope.legalEntityId,'Web']);
  assert.deepEqual([audit.purchase_order_id,audit.batch_id,audit.actor_id,audit.commitment_role,audit.reason],
    [orderId,batchId,actor.id,actor.role,reason]);
  assert.equal(audit.operation_id,audit.commitment_operation);
  assert.ok(audit.operation_id && audit.correlation_id);
  assert.equal(audit.operation_id,headers.get('x-operation-id'));
  assert.equal(audit.correlation_id,headers.get('x-correlation-id'));
  assert.ok(audit.created_at instanceof Date);
  assert.deepEqual([audit.available_before,audit.available_after],balances);
  const evidence={batchId,lineId};
  assert.deepEqual(audit.old_value,legacy?null:{...evidence,purchaseOrderId:null});
  assert.deepEqual(audit.new_value,legacy?evidence:{...evidence,purchaseOrderId:orderId,sourceType,batchState:'Approved'});
}
