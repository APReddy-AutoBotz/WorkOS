import {billingRegisterSources,retainedBillingItemMatches} from './closure-billing.mjs';
import {retainedTmProjectBinding} from './closure-billing-preflight.mjs';

export async function readApprovedCreditsAwaitingRegistration(client, req, engagementIds, projectId) {
  const {organizationId, legalEntityId}=req.organizationScope;
  const args=[organizationId, legalEntityId, req.user.sub, req.user.activeRole];
  const {rows:[{mode}]}=await client.query(`
    select case when invoice_csv_actor_valid($1,$2,$3::uuid,$4,'view')
      and invoice_notice_actor_has($1,$2,$3::uuid,$4,'commercial.invoice_drafts.prepare') then
      case when to_regprocedure('public.invoice_credit_source(uuid)') is not null then 'current'
           when to_regprocedure('public.full_line_reversal_source(uuid)') is not null then 'full_line'
      end
    end mode
  `,args);
  if (!mode) return null;
  const source=mode==='current'?'invoice_credit_source':'full_line_reversal_source';

  const {rows}=await client.query(`
    select credit.currency,count(*)::int count,trim_scale(sum(credit.amount))::text amount
    from invoice_draft_batches batch
    join invoice_draft_lines line on line.batch_id=batch.id
      and line.organization_id=batch.organization_id and line.legal_entity_id=batch.legal_entity_id
    join invoice_line_reversal_requests requested on requested.line_id=line.id
      and requested.organization_id=line.organization_id and requested.legal_entity_id=line.legal_entity_id
    join invoice_reversal_reviews review on review.request_id=requested.id
      and review.organization_id=requested.organization_id and review.legal_entity_id=requested.legal_entity_id
    cross join lateral public.${source}(review.id) credit
    where batch.organization_id=$1 and batch.legal_entity_id=$2 and batch.engagement_id=any($5::text[])
      and credit.organization_id=batch.organization_id and credit.legal_entity_id=batch.legal_entity_id
      and credit.engagement_id=batch.engagement_id and credit.original_event=line.event_id
      and not exists (
        select 1 from billing_eligibility_events issued
        where issued.reversal_decision_id=credit.final_decision
          and issued.organization_id=credit.organization_id and issued.legal_entity_id=credit.legal_entity_id
      )
      and not exists (
        select 1 from invoice_draft_lines member
        where member.batch_id=batch.id
          and invoice_source_line_visible($1,$2,batch.id,member.item_id,$3::uuid,$4) is not true
      )
      and ($6::text is null or line.source_type<>'TM_SNAPSHOT' or exists (
        select 1 from commercial_tm_valuations valuation
        where valuation.id=line.snapshot_id and valuation.organization_id=line.organization_id
          and valuation.legal_entity_id=line.legal_entity_id and valuation.engagement_id=batch.engagement_id
          and valuation.source_evidence->>'projectId'=$6
      ))
    group by credit.currency order by credit.currency
  `,[...args,engagementIds,projectId]);
  return rows;
}

// Scope starts at the retained decision so a broken source or missing issuance
// can never be hidden by the canonical source function returning no row.
export async function readClosureApprovedCreditDependencies(client,req,engagementIds,projectId) {
  const {organizationId,legalEntityId}=req.organizationScope;
  const {rows}=await client.query(`
    with engagements as materialized (
      select id,model from commercial_engagements
      where organization_id=$1 and legal_entity_id=$2 and id=any($5::text[])
    )
    select case when invoice_csv_actor_valid($1,$2,$3::uuid,$4,'view') is true
      and invoice_notice_actor_has($1,$2,$3::uuid,$4,'commercial.invoice_drafts.prepare') is true
      and not exists (
        select 1 from jsonb_to_recordset($7::jsonb) kind(model text,permission text)
        where exists(select 1 from engagements e where e.model=kind.model)
          and invoice_notice_actor_has($1,$2,$3::uuid,$4,kind.permission) is not true
      ) then (
      with evidence as (
        select coalesce(source.final_decision=decision.id and source.original_event=original.id
          and source.organization_id=$1 and source.legal_entity_id=$2 and source.engagement_id=policy.engagement_id
          and source.engagement_id=batch.engagement_id and batch.contract_id=source.contract_id and batch.client_id=source.client_id
          and (original.source_type<>'TM_SNAPSHOT' or binding.id is not null)
          and not exists (
            select 1 from invoice_draft_lines member where member.batch_id=batch.id
              and invoice_source_historical_visible($1,$2,member,$3::uuid,$4) is not true
          ),false) as verified,
          exists (
            select 1 from billing_eligibility_events ev
            join approved_unbilled_items item on ${retainedBillingItemMatches}
            where ev.organization_id=$1 and ev.legal_entity_id=$2 and ev.engagement_id=source.engagement_id
              and ev.contract_id=source.contract_id and ev.client_id=source.client_id
              and ev.reversal_decision_id=decision.id and ev.reverses_event_id=source.original_event
              and ev.currency=source.currency and ev.amount=source.amount
              and ev.source_type=case when source.evidence ? 'adjustmentKind' then 'CHARGE_ADJUSTMENT' else 'FULL_LINE_REVERSAL' end
              and ev.billing_evidence->>'reviewId'=review.id::text
              and ev.billing_evidence->>'decisionId'=decision.id::text
              and ev.billing_evidence->>'originalLineId'=line.id::text
              and ev.billing_evidence->>'originalBatchId'=batch.id::text
          ) as registered
        from invoice_reversal_reviews review
        left join invoice_batch_approval_policies policy on policy.id=review.policy_id
          and policy.organization_id=$1 and policy.legal_entity_id=$2
        join lateral (
          select final.id,final.sequence,final.decision from invoice_reversal_decisions final
          where final.review_id=review.id order by final.sequence desc limit 1
        ) decision on decision.decision='Approved'
          and (policy.id is null or decision.sequence>=jsonb_array_length(policy.definition->'stages'))
        left join invoice_line_reversal_requests request on request.id=review.request_id
          and request.organization_id=$1 and request.legal_entity_id=$2
        left join invoice_draft_lines line on line.id=request.line_id and line.organization_id=$1 and line.legal_entity_id=$2
        left join invoice_draft_batches batch on batch.id=line.batch_id and batch.organization_id=$1 and batch.legal_entity_id=$2
        left join billing_eligibility_events original on original.id=line.event_id and original.source_type=line.source_type
          and original.organization_id=$1 and original.legal_entity_id=$2 and original.engagement_id=batch.engagement_id
        ${retainedTmProjectBinding}
        left join lateral public.invoice_credit_source(review.id) source on true
        where review.organization_id=$1 and review.legal_entity_id=$2
          and exists(select 1 from engagements e where e.id in (policy.engagement_id,batch.engagement_id))
          and ($6::text is null or original.source_type is distinct from 'TM_SNAPSHOT'
            or binding.project_id is null or binding.project_id=$6)
      )
      select array_remove(array[
        case when bool_or(verified and not registered) then 'approvedCreditsAwaitingRegistration' end,
        case when bool_or(not verified) then 'unverifiedApprovedCreditSource' end
      ],null) from evidence
    ) end as blockers`,[organizationId,legalEntityId,req.user.sub,req.user.activeRole,engagementIds,projectId,JSON.stringify(billingRegisterSources)]);
  return rows[0].blockers;
}
