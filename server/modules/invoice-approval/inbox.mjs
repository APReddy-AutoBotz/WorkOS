// Only the authenticated named recipient sees sanitized canonical event data.
export const setInvoiceBatchInboxContext = (c, r) =>
  c.query("select set_config('workos.invoice_batch_approval_context',$1,true)", [
    JSON.stringify({
      actorId: r.user.sub,
      activeRole: r.user.activeRole,
      operationId: r.operationId,
      organizationId: r.organizationScope.organizationId,
      legalEntityId: r.organizationScope.legalEntityId,
    }),
  ]);
export const invoiceBatchInboxRows = async (c, r, { after = null, id = null, completionReceipt = false } = {}) => {
  const completionOnly = completionReceipt && id;
  const availability = (await c.query(
    "select to_regclass('public.invoice_batch_approval_recipients') as recipients, to_regprocedure('public.invoice_notice_source_authorized(invoice_draft_batches,uuid,text)') as source_guard, to_regclass('public.invoice_stage_notice_receipts') as timing_receipts, to_regprocedure('public.invoice_delegated_notice_visible(invoice_draft_batches,uuid,integer,uuid,text)') as delegation_guard"
  )).rows[0];
  if (!availability?.recipients) return [];
  const sourceScope = availability.source_guard
    ? 'invoice_notice_source_authorized(b,$1,$6)'
    : "coalesce(to_jsonb(b)->>'source_type','TM_SNAPSHOT')='TM_SNAPSHOT' and $6::text is not null";
  const delegationScope = availability.delegation_guard
    ? "and (e.event_key<>'approval.action_required' or invoice_delegated_notice_visible(b,i.id,e.stage,$1,$6))"
    : '';
  const completionScope = completionOnly ? `and (
    ('requester'=any(rec.reasons) and invoice_draft_actor_valid(b.organization_id,b.legal_entity_id,$1,$6,'view')
      and invoice_reserved_batch_visible(b,$1,$6))
    or ('affected_worker'=any(rec.reasons) and exists(
      select from invoice_draft_lines l join commercial_tm_valuations v on v.id=l.snapshot_id
      join work_submission_evidence sub on sub.id=v.submission_id join timesheets h on h.id=sub.timesheet_id
      join users worker on worker.employee_record_id=h.employee_id
      where l.batch_id=b.id and worker.id=$1 and tm_billing_worker_visible(b.organization_id,b.legal_entity_id,v.id,$1,$6)
    ))
  )` : '';
  const timingDelegationScope = availability.delegation_guard
    ? "and (not ('current_stage_approver'=any(r.reasons)) or invoice_delegated_notice_visible(b,c.instance_id,c.stage,$1,$6))"
    : '';
  const args = [r.user.sub, r.organizationScope.organizationId, r.organizationScope.legalEntityId, after, id, r.user.activeRole];
  const regular = (
    await c.query(
      `select 'invoice-batch-approval' kind,rec.id,rec.event_id "eventId",i.id "instanceId",i.batch_id "batchId",e.transition_sequence "transitionSequence",e.event_key "eventKey",e.policy_class "policyClass",e.policy_id "templateId",e.operation_id "operationId",e.locale,e.title,e.body,rec.reasons,rec.channel_decision "channelDecision",d.id "deliveryId",d.status "deliveryStatus",e.created_at "createdAt",rd.read_at "readAt" from invoice_batch_approval_recipients rec join invoice_batch_approval_notices e on e.id=rec.event_id join invoice_batch_approval_instances i on i.id=e.instance_id join invoice_draft_batches b on b.id=i.batch_id ${completionOnly ? 'left join' : 'join'} invoice_batch_approval_deliveries d on d.recipient_id=rec.id left join invoice_batch_approval_reads rd on rd.recipient_id=rec.id and rd.user_id=rec.user_id where rec.user_id=$1 and i.organization_id=$2 and i.legal_entity_id=$3 and ${sourceScope} ${delegationScope} ${completionScope} and ${completionOnly ? "e.event_key='approval.completed'" : 'rec.in_app'} and ($4::uuid is null or rec.id>$4) and ($5::uuid is null or rec.id=$5) order by rec.id limit 21`,
      args,
    )
  ).rows;
  if (completionOnly) return regular;
  if (!availability.timing_receipts) return regular;
  const timing = (await c.query(`select 'invoice-batch-approval' kind,r.id,
    'invoice-batch-approval/'||c.instance_id||'/'||c.stage||'/'||
      case when e.kind='Overdue' then 'approval.overdue_or_escalated/deadline' else 'approval.action_required/reminder' end as "eventId",
    c.instance_id as "instanceId",c.batch_id as "batchId",c.stage as "transitionSequence",
    case when e.kind='Overdue' then 'approval.overdue_or_escalated' else 'approval.action_required' end as "eventKey",
    case when e.kind='Overdue' then 'CONTROL_MANDATORY' else 'ACTION_REQUIRED' end as "policyClass",
    case when e.kind='Overdue' then 'deadline' else 'reminder' end as "operationId",
    r.template_id as "templateId",r.locale,r.title,r.body,r.reasons,'Required' as "channelDecision",
    r.id as "deliveryId",'Delivered' as "deliveryStatus",a.created_at as "createdAt",rd.read_at as "readAt",
    e.kind='Reminder' as reminder
    from invoice_stage_notice_receipts r join invoice_stage_notice_events e on e.id=r.event_id
    join invoice_stage_notice_attempts a on (a.event_id,a.attempt)=(r.event_id,r.attempt)
    join invoice_stage_notice_clocks c on c.action_id=e.action_id join invoice_draft_batches b on b.id=c.batch_id
    left join invoice_stage_notice_reads rd on rd.recipient_id=r.id
    where r.user_id=$1 and c.organization_id=$2 and c.legal_entity_id=$3
      and ($4::uuid is null or r.id>$4) and ($5::uuid is null or r.id=$5)
      and invoice_timing_reader(b,$1,$6) ${timingDelegationScope} order by r.id limit 21`,args)).rows;
  return [...regular, ...timing.map(({reminder,...row}) => reminder ? {...row,reminder} : row)];
};
