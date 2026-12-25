// Only call after the actor, role and export batch have been authorized.
// The retained enqueue failure is historical, independent of current delivery needs.
export async function invoiceChannelHistory(client, event, [organizationId, legalEntityId]) {
  if (event?.event_key !== 'invoice_batch.exported_or_billed_confirmed')
    return {channelFailureRecorded: null};
  const {rows: [schema]} = await client.query(
    "select to_regclass('public.invoice_success_channel_enqueue_failures') is not null as available",
  );
  if (!schema.available) return {channelFailureRecorded: null};
  const {rows: [result]} = await client.query(
    "select exists(select from invoice_success_channel_enqueue_failures " +
    "where organization_id=$1 and legal_entity_id=$2 and source_kind='InvoiceExportSuccess' and operation_id=$3) as recorded",
    [organizationId, legalEntityId, event.operation_id],
  );
  return {channelFailureRecorded: result.recorded};
}
