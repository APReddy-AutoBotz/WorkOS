import {createHash} from 'node:crypto';

export async function recordInvoiceOccupancyConflict(client, req, requestId, command, body) {
  const {organizationId, legalEntityId} = req.organizationScope;
  const requestKey = JSON.stringify([organizationId, legalEntityId, req.user.sub, command, requestId.toLowerCase()]);
  const eventId = 'invoice-occupancy-conflict-' + createHash('sha256').update(requestKey).digest('hex');
  await client.query(`
    insert into integration_event_logs(id, provider, event_type, entity_type, status,
      organization_id, legal_entity_id, response_payload)
    values($1, 'finance', 'InvoiceDraftOccupancyConflict', 'InvoiceDraft', 'Failed', $2, $3,
      jsonb_build_object('operationId',$4::text,'correlationId',$5::text))
    on conflict (id) do nothing
  `, [eventId, organizationId, legalEntityId, req.operationId, req.correlationId]);
  return {occupancyConflict:body};
}
