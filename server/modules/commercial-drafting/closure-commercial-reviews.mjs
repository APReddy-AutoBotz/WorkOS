import {commercialActiveDraftSql,commercialWithdrawalAvailable} from './commercial-review-withdrawal.mjs';
import {budgetResolutionAvailable,unresolvedBudgetReviewSql} from './budget-review-resolution.mjs';
import {tmValuationReadPermissions} from '../commercial-tm/approved-work.mjs';
import {budgetReviewDecisionPermissions,commercialReviewApplicationPermissions,commercialReviewDecisionPermissions,commercialReviewFinalizerSql,
  commercialReviewOwnerSql,commercialReviewVisibleSql,purchaseOrderReviewReleasePermissions} from './commercial-review-visibility.mjs';

const reviewerPermissions={
  ContractTerms:commercialReviewDecisionPermissions('commercial.contract_term_reviews.decide'),
  PurchaseOrder:commercialReviewDecisionPermissions('commercial.purchase_orders.release'),
  Engagement:budgetReviewDecisionPermissions,
  Project:budgetReviewDecisionPermissions,
  TmValuationPolicy:commercialReviewDecisionPermissions('commercial.tm_policy_reviews.decide',tmValuationReadPermissions),
};

const closurePermissions={
  ContractTerms:commercialReviewApplicationPermissions('commercial.contracts.manage'),
  PurchaseOrder:purchaseOrderReviewReleasePermissions,
  Engagement:['commercial.contracts.view','commercial.amendments.manage'],
  Project:['commercial.contracts.view','commercial.amendments.manage'],
  TmValuationPolicy:tmValuationReadPermissions,
};

const scopedReviewSource=`case p.entity_type
  when 'ContractTerms' then p.entity_id=$5
  when 'PurchaseOrder' then exists(select from commercial_purchase_orders po
    where (po.organization_id,po.legal_entity_id,po.contract_id,po.id)=($1,$2,$5,p.entity_id))
  when 'Engagement' then p.entity_id=any($6::text[])
  when 'Project' then p.entity_id=any($7::text[])
  when 'TmValuationPolicy' then p.entity_id=any($6::text[])
  else false
end`;

const exactApplication=`case p.entity_type
  when 'ContractTerms' then exists(select from commercial_contract_versions terms
    where (terms.organization_id,terms.legal_entity_id,terms.contract_id,terms.term_review_id)=($1,$2,p.entity_id,d.id))
  when 'PurchaseOrder' then exists(select from commercial_purchase_order_releases released
    where (released.organization_id,released.legal_entity_id,released.purchase_order_id,released.release_review_id)=($1,$2,p.entity_id,d.id))
  when 'TmValuationPolicy' then exists(select from commercial_tm_policy_versions valuation
    where (valuation.organization_id,valuation.legal_entity_id,valuation.engagement_id,valuation.policy_review_id)=($1,$2,p.entity_id,d.id))
  else exists(select from commercial_amendments applied
    where (applied.organization_id,applied.legal_entity_id,applied.entity_type,applied.entity_id,applied.budget_approval_id)
      =($1,$2,p.entity_type,p.entity_id,d.id))
end`;

// Inspect the direct amendment pins without locking lifecycle rows or running an application preview.
const budgetSourceCurrent=`exists(
  select 1
  from commercial_contracts contract
  join lateral (
    select e.contract_id from commercial_engagements e
    where p.entity_type='Engagement' and (e.organization_id,e.legal_entity_id,e.id)=($1,$2,p.entity_id)
      and e.origin is distinct from 'legacy-neutral'
    union all
    select b.contract_id from commercial_project_bindings b
    where p.entity_type='Project' and (b.organization_id,b.legal_entity_id,b.project_id)=($1,$2,p.entity_id)
      and b.origin is distinct from 'legacy-neutral'
  ) source on source.contract_id=contract.id
  join lateral (
    select sequence,state from commercial_lifecycle_events
    where (organization_id,legal_entity_id,entity_type,entity_id)=($1,$2,p.entity_type,p.entity_id)
    order by sequence desc limit 1
  ) lifecycle on true
  left join lateral (
    select sequence from commercial_amendments
    where (organization_id,legal_entity_id,entity_type,entity_id)=($1,$2,p.entity_type,p.entity_id)
    order by sequence desc limit 1
  ) amendment on true
  where (contract.organization_id,contract.legal_entity_id)=($1,$2)
    and lifecycle.state<>'Closed'
    and lifecycle.sequence::text=d.command->>'expectedLifecycleSequence'
    and coalesce(amendment.sequence,0)::text=d.command->>'expectedSequence'
    and contract.latest_version::text=d.command->>'expectedContractVersion'
)`;

const currentSource=`case p.entity_type
  when 'ContractTerms' then contract_term_review_current(p,d)
  when 'PurchaseOrder' then d.owner_id=p.owner_user_id
    and po_release_review_owner_valid($1,$2,d.owner_id,p.owner_role,d.owner_employee_id)
    and exists(select from commercial_purchase_orders po where (po.organization_id,po.legal_entity_id,po.id)=($1,$2,p.entity_id)
      and po.created_by=d.proposer_id)
    and not exists(select from commercial_purchase_order_releases released
      where (released.organization_id,released.legal_entity_id,released.purchase_order_id)=($1,$2,p.entity_id))
    and po_release_review_terms($1,$2,p.entity_id)=d.after_terms
  when 'TmValuationPolicy' then tm_valuation_policy_review_current(p,d)
  else d.owner_employee_id=budget_approval_owner($1,$2,p.entity_type,p.entity_id)
    and ${budgetSourceCurrent}
end`;

const actorScope={organization:'$1',legalEntity:'$2',user:'$3::uuid',role:'$4'};
const owner=commercialReviewOwnerSql({...actorScope,
  sourceWorker:"p.entity_type<>'TmValuationPolicy' or d.owner_employee_id=tm.owner_id",
});
const visible=commercialReviewVisibleSql({...actorScope,stageIdentity:'$8::jsonb',
  reviewerPermissions:'array(select jsonb_array_elements_text($9::jsonb->p.entity_type))',
  owner:`p.entity_type in ('Engagement','Project') or (${owner})`,
  finalizer:commercialReviewFinalizerSql({...actorScope,enabled:"p.entity_type='PurchaseOrder'",permissions:'$10::text[]'}),
});

export async function readClosureCommercialReviews(client,req,{contractId,engagementIds,projectIds}) {
  // Older schemas used by staged upgrades lack some of the protected sources.
  const {rows:[schema]}=await client.query(`select
    to_regprocedure('public.commercial_review_delegated_pending_access(uuid,uuid,text)') is not null as "commercialReviewReady",
    to_regclass('public.commercial_review_withdrawals') is not null as "commercialWithdrawalReady",
    to_regclass('public.budget_review_resolutions') is not null as "budgetResolutionReady"`);
  if (!schema.commercialReviewReady) return null;

  const {organizationId,legalEntityId}=req.organizationScope;
  const {sub,activeRole}=req.user;
  const {rows}=await client.query(`
    select p.entity_type as kind,
      count(*) filter(where latest.sequence<jsonb_array_length(p.stages))::int as pending,
      count(*) filter(where latest.sequence=jsonb_array_length(p.stages))::int as "awaitingApplication"
    from budget_approval_policies p
    join budget_approval_drafts d on d.policy_id=p.id
    join lateral (
      select sequence,outcome from budget_approval_transitions
      where draft_id=d.id order by sequence desc limit 1
    ) latest on latest.outcome in ('Submitted','Approved')
    left join commercial_engagements tm on (tm.organization_id,tm.legal_entity_id,tm.id)=($1,$2,p.entity_id)
      and p.entity_type='TmValuationPolicy' and tm.model='time_and_materials' and tm.origin='manual'
      and tm.contract_id is not null
    where (p.organization_id,p.legal_entity_id)=($1,$2)
      and budget_approval_actor_valid($1,$2,$3::uuid,$4,array['commercial.contracts.view'])
      and ${scopedReviewSource} and ${visible} and not ${exactApplication}
      and ${commercialActiveDraftSql(schema.commercialWithdrawalReady,'d')}
      and ${unresolvedBudgetReviewSql(schema.budgetResolutionReady,'d')}
      and (p.entity_type<>'TmValuationPolicy' or (tm.id is not null
        and budget_approval_actor_valid($1,$2,$3::uuid,$4,$11::text[])))
    group by p.entity_type
  `,[organizationId,legalEntityId,sub,activeRole,contractId,engagementIds,projectIds,
    JSON.stringify([{userId:sub,role:activeRole}]),JSON.stringify(reviewerPermissions),
    purchaseOrderReviewReleasePermissions,tmValuationReadPermissions]);
  return Object.fromEntries(rows.map(({kind,...counts})=>[kind,counts]));
}

export async function readClosureCommercialApprovalDependencies(client,req,{contractId,engagementIds,projectIds}) {
  const {organizationId,legalEntityId}=req.organizationScope;
  const {sub,activeRole}=req.user;
  const active=commercialActiveDraftSql(await commercialWithdrawalAvailable(client),'d');
  const unresolved=unresolvedBudgetReviewSql(await budgetResolutionAvailable(client),'d');
  const {rows}=await client.query(`
    with sources as materialized (
      select kind,case kind
        when 'Engagement' then cardinality($6::text[])>0
        when 'Project' then cardinality($7::text[])>0
        when 'TmValuationPolicy' then exists(select from commercial_engagements e
          where (e.organization_id,e.legal_entity_id)=($1,$2) and e.id=any($6::text[])
            and e.model='time_and_materials' and e.origin='manual' and e.contract_id is not null)
          or exists(select from budget_approval_policies p where (p.organization_id,p.legal_entity_id,p.entity_type)=($1,$2,kind)
            and p.entity_id=any($6::text[]))
        else $5::text is not null
      end as applicable,budget_approval_actor_valid($1,$2,$3::uuid,$4,
        array(select jsonb_array_elements_text(value))) as authorized
      from jsonb_each($8::jsonb) as permissions(kind,value)
    ), obligations as (
      select p.entity_type as kind,case
        when p.id is distinct from budget_approval_current_policy($1,$2,p.entity_type,p.entity_id)
          or (${currentSource}) is not true then 'needsRevalidation'
        when latest.sequence=jsonb_array_length(p.stages) then 'approvedAwaitingApplication'
        else 'awaitingDecision'
      end as blocker
      from sources s join budget_approval_policies p on p.entity_type=s.kind
      join budget_approval_drafts d on d.policy_id=p.id
      join lateral (select sequence,outcome from budget_approval_transitions
        where draft_id=d.id order by sequence desc limit 1) latest on latest.outcome in ('Submitted','Approved')
      where s.applicable and s.authorized and (p.organization_id,p.legal_entity_id)=($1,$2)
        and ${scopedReviewSource} and not ${exactApplication} and ${active} and ${unresolved}
    )
    select s.kind,case when s.applicable and not s.authorized then null else
      array(select distinct o.blocker from obligations o where o.kind=s.kind order by o.blocker) end as blockers
    from sources s
  `,[organizationId,legalEntityId,sub,activeRole,contractId,engagementIds,projectIds,JSON.stringify(closurePermissions)]);
  return Object.fromEntries(rows.map(({kind,blockers})=>[kind,blockers]));
}
