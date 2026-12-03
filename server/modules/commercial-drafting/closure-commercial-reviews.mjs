import {tmValuationReadPermissions} from '../commercial-tm/approved-work.mjs';
import {budgetReviewDecisionPermissions,commercialReviewDecisionPermissions,commercialReviewFinalizerSql,
  commercialReviewOwnerSql,commercialReviewVisibleSql,purchaseOrderReviewReleasePermissions} from './commercial-review-visibility.mjs';

const reviewerPermissions={
  ContractTerms:commercialReviewDecisionPermissions('commercial.contract_term_reviews.decide'),
  PurchaseOrder:commercialReviewDecisionPermissions('commercial.purchase_orders.release'),
  Engagement:budgetReviewDecisionPermissions,
  Project:budgetReviewDecisionPermissions,
  TmValuationPolicy:commercialReviewDecisionPermissions('commercial.tm_policy_reviews.decide',tmValuationReadPermissions),
};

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
    to_regprocedure('public.commercial_review_delegated_pending_access(uuid,uuid,text)') is not null as "commercialReviewReady"`);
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
      and case p.entity_type
        when 'ContractTerms' then p.entity_id=$5
        when 'PurchaseOrder' then exists(select from commercial_purchase_orders po
          where (po.organization_id,po.legal_entity_id,po.contract_id,po.id)=($1,$2,$5,p.entity_id))
        when 'Engagement' then p.entity_id=any($6::text[])
        when 'Project' then p.entity_id=any($7::text[])
        when 'TmValuationPolicy' then tm.id=any($6::text[])
          and budget_approval_actor_valid($1,$2,$3::uuid,$4,$11::text[])
        else false
      end and ${visible}
      and not case p.entity_type
        when 'ContractTerms' then exists(select from commercial_contract_versions terms
          where (terms.organization_id,terms.legal_entity_id,terms.contract_id,terms.term_review_id)=($1,$2,p.entity_id,d.id))
        when 'PurchaseOrder' then exists(select from commercial_purchase_order_releases released
          where (released.organization_id,released.legal_entity_id,released.purchase_order_id,released.release_review_id)=($1,$2,p.entity_id,d.id))
        when 'TmValuationPolicy' then exists(select from commercial_tm_policy_versions valuation
          where (valuation.organization_id,valuation.legal_entity_id,valuation.engagement_id,valuation.policy_review_id)=($1,$2,p.entity_id,d.id))
        else exists(select from commercial_amendments applied
          where (applied.organization_id,applied.legal_entity_id,applied.entity_type,applied.entity_id,applied.budget_approval_id)
            =($1,$2,p.entity_type,p.entity_id,d.id))
      end
    group by p.entity_type
  `,[organizationId,legalEntityId,sub,activeRole,contractId,engagementIds,projectIds,
    JSON.stringify([{userId:sub,role:activeRole}]),JSON.stringify(reviewerPermissions),
    purchaseOrderReviewReleasePermissions,tmValuationReadPermissions]);
  return Object.fromEntries(rows.map(({kind,...counts})=>[kind,counts]));
}
