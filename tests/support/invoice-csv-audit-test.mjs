import assert from 'node:assert/strict';
import {commercialFixture} from './commercial-drafting-test.mjs';

export async function readCsvOperationAudit(pool, id) {
  const {rows} = await pool.query(`
    select user_id,active_role,source,organization_id,legal_entity_id,action,entity_type,operation_id,correlation_id,
      reason,old_value,new_value
    from audit_logs where entity_id=$1 and module='Invoice CSV'
  `, [id]);
  assert.equal(rows.length, 1);
  return rows[0];
}

export async function assertCsvOperationAudit(pool, result, actor, receipt, {legacy = false} = {}) {
  const operation = result.response.headers.get('x-operation-id');
  const correlation = result.response.headers.get('x-correlation-id');
  assert(operation);
  assert(correlation);
  assert.equal(receipt.operationId, operation);
  const {id, batchId, sha256} = receipt;
  const artifact = Boolean(sha256);
  const base = artifact ? {batchId, artifactId:id, sha256}
    : {batchId, failureId:id, code:receipt.code};
  const outcome = artifact ? {batchState:'Exported', artifactVersion:receipt.version,
    approvalId:receipt.approvalId, finalTransitionId:receipt.finalTransitionId, schemaVersion:receipt.schemaVersion}
    : {batchState:'Approved', artifactId:null};
  const audit = await readCsvOperationAudit(pool, id);
  assert.deepEqual(audit, {
    user_id:actor.id, active_role:actor.role, source:'Web',
    organization_id:commercialFixture.organizationId, legal_entity_id:commercialFixture.legalEntityId,
    entity_type:'InvoiceCsvOperation', action:artifact ? 'Accept CSV' : 'Record CSV Failure',
    operation_id:operation, correlation_id:correlation, reason:'Scoped invoice-ready CSV operation.',
    old_value:legacy ? null : {batchId, batchState:'Approved', artifactId:null},
    new_value:legacy ? base : {...base,...outcome},
  });
  return audit;
}
