import assert from 'node:assert/strict';

export async function assertBillingEligibilityConflict(pool, scope, sourceType, issue) {
  const first = await issue(), retry = await issue();
  assert.equal(first.status,409, JSON.stringify(first.body));
  assert.equal(retry.status,409, JSON.stringify(retry.body));
  const operationId = first.response.headers.get('x-operation-id');
  const correlationId = first.response.headers.get('x-correlation-id');
  const retryId = retry.response.headers.get('x-operation-id');
  assert(operationId && correlationId && retryId);
  const {rows} = await pool.query(
    "select id,provider,status,organization_id,legal_entity_id,entity_id,request_payload,response_payload from integration_event_logs where event_type='BillingEligibilityConflict' and response_payload->>'operationId'=any($1::text[])",
    [[operationId,retryId]],
  );
  assert.equal(rows.length,1,'identical rejected retries should retain one diagnostic for ' + sourceType);
  const [event] = rows;
  assert.deepEqual(event,{
    id:event.id,
    provider:'finance',status:'Failed',
    organization_id:scope.organizationId,legal_entity_id:scope.legalEntityId,
    entity_id:null,request_payload:null,response_payload:{sourceType,operationId,correlationId},
  });
  return event;
}
