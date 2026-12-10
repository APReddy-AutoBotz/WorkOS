import { createHash, randomUUID } from 'node:crypto';

export async function recordReconciliationControlFailure(client, req, observation) {
  const { organizationId, legalEntityId } = req.organizationScope;
  const { reportKind, sourceType, selection, serverDate } = observation;
  const identity = JSON.stringify([organizationId, legalEntityId, reportKind, sourceType, selection, serverDate]);
  const id = 'billing-reconciliation-control-' + createHash('sha256').update(identity).digest('hex');
  await client.query(`
    insert into integration_event_logs(id, provider, event_type, entity_type, status,
      organization_id, legal_entity_id, response_payload)
    values($1, 'finance', 'BillingReconciliationControlFailed', 'BillingReconciliation', 'Failed', $2, $3,
      jsonb_build_object('reportKind',$4::text,'sourceType',$5::text,'operationId',$6::text,'correlationId',$7::text))
    on conflict (id) do nothing
  `, [id, organizationId, legalEntityId, reportKind, sourceType, req.operationId ?? randomUUID(), req.correlationId]);
}
