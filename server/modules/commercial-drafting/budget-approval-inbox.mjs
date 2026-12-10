import {commercialActiveDraftSql} from './commercial-review-withdrawal.mjs';
import {commercialReviewStageNoticeInboxRows} from './review-stage-notices.mjs';
import {commercialReviewDelegationAvailable} from './review-delegation.mjs';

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
const contractMessages={
  'commercial.approval_required':['Contract term review required','Submit the saved contract revision for review.'],
  'approval.action_required':['Contract term review assigned','Review the current stage for the saved contract revision.'],
  'approval.rejected_or_correction_required':['Contract term review returned','Inspect the protected decision before preparing a replacement revision.'],
  'approval.completed':['Contract term review complete','The proposer can publish the reviewed revision.'],
};
const tmPolicyMessages={
  'commercial.approval_required':['Valuation policy review required','Submit the saved T&M valuation policy proposal.'],
  'approval.action_required':['Valuation policy review assigned','Review the current stage for the saved valuation policy.'],
  'approval.rejected_or_correction_required':['Valuation policy review returned','Inspect the protected decision before preparing a replacement policy.'],
  'approval.completed':['Valuation policy review complete','The proposer can publish the reviewed policy.'],
};
const noticeStores={
  budget:{kind:'budget-approval',notices:'budget_approval_notices',reads:'budget_approval_notice_reads',
    source:"p.entity_type in ('Engagement','Project')",templates:messages},
  order:{kind:'purchase-order-review',notices:'po_release_review_notices',reads:'po_release_review_notice_reads',
    source:"p.entity_type='PurchaseOrder'",templates:orderMessages},
  contract:{kind:'contract-term-review',notices:'contract_term_review_notices',reads:'contract_term_review_notice_reads',
    source:"p.entity_type='ContractTerms'",templates:contractMessages},
  tmPolicy:{kind:'tm-valuation-policy-review',notices:'tm_valuation_policy_review_notices',reads:'tm_valuation_policy_review_notice_reads',
    source:"p.entity_type='TmValuationPolicy'",templates:tmPolicyMessages},
};

async function readNotices(c,req,after,id,completionOnly,{kind,notices,reads,source,templates},withdrawalsReady) {
  const delegation=await commercialReviewDelegationAvailable(c)
    ? `and (n.event_key<>'approval.action_required' or commercial_review_action_visible(d.id,n.transition_sequence,$1,$6))` : '';
  const {rows}=await c.query(`select n.id,$7::text kind,n.event_id as "eventId",n.draft_id as "draftId",
    n.operation_id as "operationId",n.event_key as "eventKey",n.transition_sequence as "transitionSequence",
    n.template_version as "templateVersion",p.entity_type as "sourceType",p.entity_id as "sourceId",
    n.reasons,n.channel_decision as "channelDecision",n.id as "deliveryId",'Delivered' as "deliveryStatus",
    n.created_at as "createdAt",rd.read_at as "readAt"
    from ${notices} n join budget_approval_drafts d on d.id=n.draft_id
    join budget_approval_policies p on p.id=d.policy_id left join ${reads} rd on rd.recipient_id=n.id
    where ${source} and n.recipient_id=$1 and (p.organization_id,p.legal_entity_id)=($2,$3) and $6=any(n.roles)
    and ${completionOnly ? "n.event_key='approval.completed'" : "n.channel_decision<>'SuppressedPreference'"}
    and ($4::uuid is null or n.id>$4) and ($5::uuid is null or n.id=$5)
    and budget_approval_actor_valid($2,$3,$1,$6,array['commercial.contracts.view','notifications.view'])
    and ($5::uuid is not null or n.event_key<>'approval.action_required' or ${commercialActiveDraftSql(withdrawalsReady,'d')})
    ${delegation} order by n.id limit 21`,
  [req.user.sub,req.organizationScope.organizationId,req.organizationScope.legalEntityId,after,id,req.user.activeRole,kind]);
  return rows.map(row=>{
    const [title,body]=templates[row.eventKey];
    return {...row,locale:'en',policyClass:row.eventKey==='approval.completed'?'INFORMATIONAL':'ACTION_REQUIRED',title,body};
  });
}

export async function budgetApprovalInboxRows(c,req,{after=null,id=null,completionReceipt=false}={}) {
  const completionOnly = completionReceipt && id;
  const {rows:[schema]}=await c.query(`select to_regclass('public.budget_approval_notices') is not null ready,
    to_regclass('public.po_release_review_notices') is not null "purchaseOrderReady",
    to_regclass('public.contract_term_review_notices') is not null "contractTermReady",
    to_regclass('public.tm_valuation_policy_review_notices') is not null "tmPolicyReady",
    to_regclass('public.commercial_review_withdrawals') is not null "commercialWithdrawalReady"`);
  if (!schema.ready) return [];
  const stores=[noticeStores.budget];
  if (schema.purchaseOrderReady) stores.push(noticeStores.order);
  if (schema.contractTermReady) stores.push(noticeStores.contract);
  if (schema.tmPolicyReady) stores.push(noticeStores.tmPolicy);
  const rows=completionOnly ? [] : await commercialReviewStageNoticeInboxRows(c,req,after,id);
  for (const store of stores) rows.push(...await readNotices(c,req,after,id,completionOnly,store,schema.commercialWithdrawalReady));
  return rows.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0).slice(0,21);
}
