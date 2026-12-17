export async function integrationAlertInboxRows(client, req, {after = null, id = null} = {}) {
  const {rows:[schema]} = await client.query("select to_regclass('public.integration_alert_recipients') is not null ready");
  if (!schema.ready) return [];
  const {rows} = await client.query(`select r.id, 'integration-alert' as kind, i.id as "eventId", p.provider,
      i.event_key as "eventKey", i.policy_class as "policyClass", p.id as "templateId", i.operation_id as "operationId",
      p.locale, i.title, i.body, array_remove(array[
        case when r.integration_role is not null then 'integration_administrator' end,
        case when r.operations_role is not null then 'operations_owner' end], null) reasons,
      r.channel_decision as "channelDecision", r.id as "deliveryId", 'Delivered' as "deliveryStatus",
      r.delivered_at as "createdAt", rd.read_at as "readAt"
    from integration_alert_recipients r join integration_alert_incidents i on i.id=r.incident_id
    join integration_alert_policies p on p.id=i.policy_id left join integration_alert_reads rd on rd.recipient_id=r.id
    where r.user_id=$1 and (p.organization_id, p.legal_entity_id)=($2,$3)
      and ($4::uuid is null or r.id>$4) and ($5::uuid is null or r.id=$5)
      and (r.operations_role=$6 or (r.integration_role=$6 and integration_alert_identity_current($2,$3,$1,$6,'integrations.identity')))
      and integration_alert_identity_current($2,$3,$1,$6,'notifications.view') order by r.id limit 21`,
  [req.user.sub, req.organizationScope.organizationId, req.organizationScope.legalEntityId, after, id, req.user.activeRole]);
  return rows;
}
