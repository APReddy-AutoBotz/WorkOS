import assert from 'node:assert/strict';
import {commercialFixture} from './commercial-drafting-test.mjs';

export const noticeRecoveryState = (state, retainedEventId = null, recipientCount = 0, optionalProjectionPending = false) =>
  ({state, retainedEventId, recipientCount, optionalProjectionPending});

export async function readNoticeRecoveryAudit(pool, recoveryId) {
  const {rows} = await pool.query(`
    select user_id,active_role,source,organization_id,legal_entity_id,entity_type,operation_id,correlation_id,
      reason,old_value,new_value
    from audit_logs where entity_id=$1 and module='Invoice Export Notifications' and action='Attempt Notice Recovery'
  `, [recoveryId]);
  assert.equal(rows.length, 1);
  return rows[0];
}

export async function assertNoticeRecoveryAudit(pool, result, actor, before, after) {
  const receipt = result.body.recovery;
  const operation = result.response.headers.get('x-operation-id');
  const correlation = result.response.headers.get('x-correlation-id');
  assert(operation);
  assert(correlation);
  assert.equal(receipt.operationId, operation);
  const audit = await readNoticeRecoveryAudit(pool, receipt.id);
  assert.deepEqual(audit, {
    user_id:actor.id, active_role:actor.role, source:'Web',
    organization_id:commercialFixture.organizationId, legal_entity_id:commercialFixture.legalEntityId,
    entity_type:'InvoiceExportNoticeRecovery', operation_id:operation, correlation_id:correlation,
    reason:'Scoped invoice notification recovery.',
    old_value:before,
    new_value:{recoveryId:receipt.id, batchId:receipt.batchId, eventId:receipt.eventId,
      producerFailureId:receipt.producerFailureId, ...(after ? {policyId:receipt.policyId, outcome:after} : {})},
  });
  return audit;
}
