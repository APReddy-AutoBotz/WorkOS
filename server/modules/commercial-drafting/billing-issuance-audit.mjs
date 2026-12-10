export async function billingIssuanceAuditValue(client, {eventId, itemId}, {organizationId, legalEntityId}) {
  const {rows: [{version}]} = await client.query(`
    select set_config('workos.commercial_billing_issuance_audit', case when exists (
      select 1 from schema_migrations where id = '179_wos06_commercial_billing_issuance_audits'
    ) then 'v1' else '' end, true) as version
  `);
  if (!version) return {eventId, itemId};

  const {rows: [{evidence}]} = await client.query(`
    select commercial_billing_issuance_audit_value(e, i) as evidence
    from billing_eligibility_events e
    join approved_unbilled_items i on i.event_id=e.id
      and i.organization_id=e.organization_id and i.legal_entity_id=e.legal_entity_id
    where e.id=$1 and i.id=$2 and e.organization_id=$3 and e.legal_entity_id=$4
  `, [eventId, itemId, organizationId, legalEntityId]);
  return evidence;
}
