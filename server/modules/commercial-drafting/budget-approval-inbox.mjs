const messages = {
  'commercial.approval_required':['Budget approval required','Complete and submit the saved budget proposal.'],
  'approval.action_required':['Budget review assigned','Review the current stage for the saved budget proposal.'],
  'approval.rejected_or_correction_required':['Budget proposal returned','Inspect the protected decision before preparing a replacement proposal.'],
  'approval.completed':['Budget review complete','The proposer can adopt the reviewed amendment from its workspace.'],
};
const orderMessages={
  'commercial.approval_required':['Purchase order review required','Submit the saved purchase order release proposal.'],
  'approval.action_required':['Purchase order review assigned','Review the current stage for the saved order.'],
  'approval.rejected_or_correction_required':['Purchase order review returned','Inspect the protected decision before preparing a replacement proposal.'],
  'approval.completed':['Purchase order review complete','An authorized reviewer can now release the reviewed order.'],
};

async function readNotices(c,req,after,id,purchaseOrder=false) {
  const kind=purchaseOrder?'purchase-order-review':'budget-approval';
  const notices=purchaseOrder?'po_release_review_notices':'budget_approval_notices';
  const reads=purchaseOrder?'po_release_review_notice_reads':'budget_approval_notice_reads';
  const source=purchaseOrder?"p.entity_type='PurchaseOrder'":"p.entity_type in ('Engagement','Project')";
  const {rows}=await c.query(`select n.id,$7::text kind,n.event_id as "eventId",n.draft_id as "draftId",
    n.operation_id as "operationId",n.event_key as "eventKey",n.transition_sequence as "transitionSequence",
    n.template_version as "templateVersion",p.entity_type as "sourceType",p.entity_id as "sourceId",
    n.reasons,n.channel_decision as "channelDecision",n.id as "deliveryId",'Delivered' as "deliveryStatus",
    n.created_at as "createdAt",rd.read_at as "readAt"
    from ${notices} n join budget_approval_drafts d on d.id=n.draft_id
    join budget_approval_policies p on p.id=d.policy_id left join ${reads} rd on rd.recipient_id=n.id
    where ${source} and n.recipient_id=$1 and (p.organization_id,p.legal_entity_id)=($2,$3) and $6=any(n.roles)
    and n.channel_decision<>'SuppressedPreference' and ($4::uuid is null or n.id>$4) and ($5::uuid is null or n.id=$5)
    and budget_approval_actor_valid($2,$3,$1,$6,array['commercial.contracts.view','notifications.view']) order by n.id limit 21`,
  [req.user.sub,req.organizationScope.organizationId,req.organizationScope.legalEntityId,after,id,req.user.activeRole,kind]);
  return rows.map(row=>{
    const [title,body]=(row.sourceType==='PurchaseOrder'?orderMessages:messages)[row.eventKey];
    return {...row,locale:'en',policyClass:row.eventKey==='approval.completed'?'INFORMATIONAL':'ACTION_REQUIRED',title,body};
  });
}

export async function budgetApprovalInboxRows(c,req,{after=null,id=null}={}) {
  const {rows:[schema]}=await c.query(`select to_regclass('public.budget_approval_notices') is not null ready,
    to_regclass('public.po_release_review_notices') is not null "purchaseOrderReady"`);
  if (!schema.ready) return [];
  const budget=await readNotices(c,req,after,id);
  if (!schema.purchaseOrderReady) return budget;
  const purchaseOrders=await readNotices(c,req,after,id,true);
  return [...budget,...purchaseOrders].sort((a,b)=>a.id.localeCompare(b.id)).slice(0,21);
}
