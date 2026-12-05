import assert from 'node:assert/strict';
import {commercialFixture as scope} from './commercial-drafting-test.mjs';

export async function assertInvoiceCorrectionDecisionAudit(pool, {before, after, actor, reason, headers, legacy = false}) {
  const decision = after.decisions.at(-1);
  const {rows} = await pool.query(`
    select d.review_id,d.sequence,d.decision,d.actor_id,d.active_role,d.reason,d.confirmation_id,d.operation_id,d.created_at,
      a.action,a.entity_id,a.user_id,a.active_role as audit_role,a.reason as audit_reason,a.source,a.organization_id,
      a.legal_entity_id,a.operation_id as audit_operation,a.correlation_id,a.old_value,a.new_value,a.created_at as audited_at
    from invoice_reversal_decisions d join audit_logs a on a.entity_id=d.id::text
    where d.id=$1 and a.module='Invoice Corrections' and a.entity_type='Invoice Reversal Decision'
  `,[decision.id]);
  assert.equal(rows.length,1,'one audit entry must identify the retained decision');
  const [row] = rows;
  assert.equal(row.entity_id,decision.id);
  assert.equal(row.review_id,before.id);
  assert.deepEqual([row.action,row.user_id,row.audit_role,row.audit_reason,row.source,row.organization_id,row.legal_entity_id],
    [after.kind?'Decide Charge Adjustment':'Decide Full Line Reversal',actor.id,actor.role,reason,'Web',scope.organizationId,scope.legalEntityId]);
  assert.deepEqual([row.actor_id,row.active_role,row.reason,row.confirmation_id,row.sequence,row.decision],
    [actor.id,actor.role,reason,after.confirmationId,decision.sequence,decision.decision]);
  assert.equal(row.operation_id, headers.get('x-operation-id'));
  assert.equal(row.audit_operation, row.operation_id);
  assert.equal(row.correlation_id, headers.get('x-correlation-id'));
  assert.equal(row.created_at.toISOString(),decision.createdAt);
  assert.ok(row.audited_at instanceof Date);

  if (legacy) {
    assert.equal(row.old_value, null);
    assert.deepEqual(row.new_value, {
      reviewId:after.id, sequence:row.sequence, decision:row.decision, confirmationId:after.confirmationId,
    });
    return;
  }
  assert.deepEqual(row.old_value,{
    reviewId:before.id, policyId:before.policyId, confirmationId:before.confirmationId, stageCount:before.stageCount,
    status:before.status, decisionsRecorded:before.decisions.length,
  });
  assert.deepEqual(row.new_value,{
    reviewId:after.id, policyId:after.policyId, confirmationId:after.confirmationId, stageCount:after.stageCount,
    status:after.status, decisionsRecorded:after.decisions.length, sequence:row.sequence, decision:row.decision,
  });
}
