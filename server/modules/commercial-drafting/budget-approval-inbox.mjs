const messages = {
  'commercial.approval_required':['Budget approval required','Complete and submit the saved budget proposal.'],
  'approval.action_required':['Budget review assigned','Review the current stage for the saved budget proposal.'],
  'approval.rejected_or_correction_required':['Budget proposal returned','Inspect the protected decision before preparing a replacement proposal.'],
  'approval.completed':['Budget review complete','The proposer can adopt the reviewed amendment from its workspace.'],
};

export async function budgetApprovalInboxRows(c,req,{after=null,id=null}={}) {
  const {rows:[schema]}=await c.query("select to_regclass('public.budget_approval_notices') is not null ready");
  if (!schema.ready) return [];
  const {rows}=await c.query(`select n.id,'budget-approval' as kind,n.event_id as "eventId",n.draft_id as "draftId",
    n.operation_id as "operationId",n.event_key as "eventKey",n.transition_sequence as "transitionSequence",
    n.template_version as "templateVersion",p.entity_type as "sourceType",p.entity_id as "sourceId",
    n.reasons,n.channel_decision as "channelDecision",n.id as "deliveryId",'Delivered' as "deliveryStatus",
    n.created_at as "createdAt",rd.read_at as "readAt"
    from budget_approval_notices n join budget_approval_drafts d on d.id=n.draft_id
    join budget_approval_policies p on p.id=d.policy_id left join budget_approval_notice_reads rd on rd.recipient_id=n.id
    where n.recipient_id=$1 and (p.organization_id,p.legal_entity_id)=($2,$3) and $6=any(n.roles)
    and n.channel_decision<>'SuppressedPreference' and ($4::uuid is null or n.id>$4) and ($5::uuid is null or n.id=$5)
    and budget_approval_actor_valid($2,$3,$1,$6,array['commercial.contracts.view','notifications.view']) order by n.id limit 21`,
  [req.user.sub,req.organizationScope.organizationId,req.organizationScope.legalEntityId,after,id,req.user.activeRole]);
  return rows.map(row=>({...row,locale:'en',
    policyClass:row.eventKey==='approval.completed'?'INFORMATIONAL':'ACTION_REQUIRED',
    title:messages[row.eventKey][0],body:messages[row.eventKey][1]}));
}
