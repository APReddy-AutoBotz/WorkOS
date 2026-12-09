export const setInvoiceActionReadContext = (c, r) =>
  c.query("select set_config('workos.invoice_action_read_context',$1,true)", [
    JSON.stringify({
      actorId: r.user.sub,
      activeRole: r.user.activeRole,
      organizationId: r.organizationScope.organizationId,
      legalEntityId: r.organizationScope.legalEntityId,
    }),
  ]);
export const invoiceActionInboxRows = async (c, r, { after = null, id = null } = {}) => {
  const {rows:[schema]} = await c.query(`select to_regclass('public.invoice_action_recipients') as retained,
    case when to_regclass('public.invoice_draft_batches') is not null
      then to_regprocedure('public.invoice_action_batch_visible(invoice_draft_batches,uuid,text)') end as scoped`);
  if (!schema.retained) return [];
  const visibility = schema.scoped ? 'invoice_action_batch_visible(b,$1,$6)' :
    `invoice_action_engagement_supported(b.organization_id,b.legal_entity_id,b.engagement_id)
      and invoice_draft_actor_valid(b.organization_id,b.legal_entity_id,$1,$6,'view')
      and not exists(select from invoice_draft_lines l where l.batch_id=b.id
        and tm_billing_worker_visible(b.organization_id,b.legal_entity_id,l.snapshot_id,$1,$6) is not true)`;
  return (
    await c.query(
      `select 'invoice-action' kind,rec.id,ev.id "eventId",b.id "batchId",ev.event_key "eventKey",ev.policy_class "policyClass",
        ev.template_id "templateId",ev.operation_id "operationId",ev.locale,ev.title,ev.body,rec.reasons,
        rec.channel_decision "channelDecision",d.id "deliveryId",d.status "deliveryStatus",ev.created_at "createdAt",rd.read_at "readAt"
      from invoice_action_recipients rec
      join invoice_action_events ev on ev.id=rec.event_id join invoice_draft_batches b on b.id=ev.batch_id
      join invoice_action_deliveries d on d.recipient_id=rec.id
      left join invoice_action_reads rd on rd.recipient_id=rec.id and rd.user_id=rec.user_id
      where rec.user_id=$1 and b.organization_id=$2 and b.legal_entity_id=$3 and rec.in_app
        and ($4::uuid is null or rec.id>$4) and ($5::uuid is null or rec.id=$5)
        and (${visibility})
      order by rec.id limit 21`,
      [
        r.user.sub,
        r.organizationScope.organizationId,
        r.organizationScope.legalEntityId,
        after,
        id,
        r.user.activeRole,
      ],
    )
  ).rows;
};
