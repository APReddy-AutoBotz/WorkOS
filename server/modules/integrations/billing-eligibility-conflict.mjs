import {createHash} from 'node:crypto';

export async function reportBillingEligibilityConflict(client, req, sourceType, requestKey, body) {
  const {organizationId, legalEntityId} = req.organizationScope;
  const identity = JSON.stringify([organizationId, legalEntityId, req.user.sub, req.user.activeRole, sourceType, requestKey]);
  const id = 'billing-eligibility-conflict-' + createHash('sha256').update(identity).digest('hex');
  await client.query(`
    insert into integration_event_logs(id, provider, event_type, entity_type, status,
      organization_id, legal_entity_id, response_payload)
    values($1, 'finance', 'BillingEligibilityConflict', 'BillingEligibility', 'Failed', $2, $3,
      jsonb_build_object('sourceType',$4::text,'operationId',$5::text,'correlationId',$6::text))
    on conflict (id) do nothing
  `, [id, organizationId, legalEntityId, sourceType, req.operationId, req.correlationId]);
  return {billingEligibilityConflict:body};
}
