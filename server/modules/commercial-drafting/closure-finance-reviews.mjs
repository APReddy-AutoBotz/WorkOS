import {currentReversalReviewSql,reversalReviewStateSql} from '../invoice-export/reversal-review.mjs';
import {billingRegisterSources} from './closure-billing.mjs';
import {retainedTmProjectBinding} from './closure-billing-preflight.mjs';

const completeOriginalInvoiceVisible = `not exists (
  select 1 from invoice_draft_lines member where member.batch_id=batch.id
    and invoice_source_line_visible($1,$2,batch.id,member.item_id,$3::uuid,$4) is not true
)`;
const retainedProjectMatches = `($6::text is null or exists (
  select 1 from billing_eligibility_events event
  join billing_eligibility_events original on original.id=coalesce(event.reverses_event_id,event.id)
    and original.organization_id=event.organization_id and original.legal_entity_id=event.legal_entity_id
    and original.engagement_id=event.engagement_id
  where event.id=line.event_id and event.organization_id=batch.organization_id
    and event.legal_entity_id=batch.legal_entity_id and event.engagement_id=batch.engagement_id
    and (original.source_type<>'TM_SNAPSHOT' or exists (
      select 1 from commercial_tm_valuations valuation where valuation.id=original.snapshot_id
        and valuation.organization_id=original.organization_id and valuation.legal_entity_id=original.legal_entity_id
        and valuation.engagement_id=original.engagement_id and valuation.source_evidence->>'projectId'=$6
    ))
))`;

export async function readPendingFinanceReviews(client, req, engagementIds, projectId) {
  const {organizationId, legalEntityId}=req.organizationScope;
  const actor=[organizationId,legalEntityId,req.user.sub,req.user.activeRole];
  const {rows:[access]}=await client.query(`
    select invoice_draft_actor_valid($1,$2,$3::uuid,$4,'view') as batches,
      invoice_csv_actor_valid($1,$2,$3::uuid,$4,'view')
        and invoice_notice_actor_has($1,$2,$3::uuid,$4,'commercial.invoice_drafts.prepare') as credits,
      to_regprocedure('public.invoice_reserved_batch_visible(invoice_draft_batches,uuid,text)')
        is not null as "reservedScope"
  `,actor);
  if (!access.batches && !access.credits) return {pendingInvoiceBatchApprovals:null,pendingInvoiceCreditReviews:null};

  // Retained contract charges remain visible when a review has stale source pins.
  // The earlier reader remains available on schemas predating reserved-line visibility.
  const reviewScope=access.reservedScope
    ? `case when batch.source_type in ('TM_SNAPSHOT','FULL_LINE_REVERSAL') then ${completeOriginalInvoiceVisible}
         else invoice_reserved_batch_visible(batch,$3::uuid,$4) end`
    : completeOriginalInvoiceVisible;
  const {rows:[counts]}=await client.query(`
    with scoped_batches as materialized (
      select id from invoice_draft_batches
      where organization_id=$1 and legal_entity_id=$2 and engagement_id=any($5::text[])
    )
    select case when $7::boolean then (
      select count(*)::int from scoped_batches scoped join invoice_draft_batches batch on batch.id=scoped.id
      where invoice_batch_governed_state(batch.id)='Under Review'
        and exists (select 1 from invoice_draft_lines line where line.batch_id=batch.id
          and line.organization_id=batch.organization_id and line.legal_entity_id=batch.legal_entity_id
          and ${retainedProjectMatches})
        and ${reviewScope}
    ) end as "pendingInvoiceBatchApprovals",
    case when $8::boolean then (
      select count(*)::int from scoped_batches scoped join invoice_draft_batches batch on batch.id=scoped.id
      join invoice_draft_lines line on line.batch_id=batch.id
        and line.organization_id=batch.organization_id and line.legal_entity_id=batch.legal_entity_id
      join invoice_line_reversal_requests requested on requested.line_id=line.id
        and requested.organization_id=line.organization_id and requested.legal_entity_id=line.legal_entity_id
      join invoice_reversal_reviews review on review.request_id=requested.id
        and review.organization_id=requested.organization_id and review.legal_entity_id=requested.legal_entity_id
        and ${currentReversalReviewSql('review')}
      join invoice_batch_approval_policies policy on policy.id=review.policy_id
        and policy.organization_id=review.organization_id and policy.legal_entity_id=review.legal_entity_id
        and policy.engagement_id=batch.engagement_id
      where ${reversalReviewStateSql('review.id',"policy.definition->'stages'")}='Pending'
        and ${retainedProjectMatches} and ${completeOriginalInvoiceVisible}
    ) end as "pendingInvoiceCreditReviews"
  `,[...actor,engagementIds,projectId,access.batches,access.credits]);
  return counts;
}

export async function readClosureFinanceApprovalDependencies(client,req,engagementIds,projectId) {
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
      with batches as materialized (
        select batch.id,batch.engagement_id,batch as reserved_batch,
          invoice_batch_governed_state(batch.id)='Under Review' as under_review
        from invoice_draft_batches batch join engagements e on e.id=batch.engagement_id
        where batch.organization_id=$1 and batch.legal_entity_id=$2
      ), candidates as materialized (
        select batch.* from batches batch where batch.under_review or exists (
          select 1 from invoice_draft_lines member join invoice_line_reversal_requests requested on requested.line_id=member.id
            and requested.organization_id=$1 and requested.legal_entity_id=$2
          where member.batch_id=batch.id and member.organization_id=$1 and member.legal_entity_id=$2
        )
      ), scoped_lines as materialized (
        select line.id,line.batch_id,
          ($6::text is null or original.source_type is distinct from 'TM_SNAPSHOT'
            or binding.project_id is null or binding.project_id=$6) as in_project,
          original.id is not null and (original.source_type<>'TM_SNAPSHOT' or binding.id is not null)
            -- For these two models historical visibility requires an export.
            -- A pending invoice has only its immutable reservation and eligibility event.
            and case when batch.under_review and line.source_type in ('FIXED_FEE_INSTALLMENT','MANAGED_SERVICE_PERIOD')
              then invoice_reserved_line_visible(batch.reserved_batch,line,$3::uuid,$4)
                and (line.source_type<>'MANAGED_SERVICE_PERIOD'
                  or ev.service_period_review_id::text=line.billing_evidence->>'reviewId')
              else invoice_source_historical_visible($1,$2,line,$3::uuid,$4)
            end is true as verified
        from candidates batch
        join invoice_draft_lines line on line.batch_id=batch.id and line.organization_id=$1 and line.legal_entity_id=$2
        left join billing_eligibility_events ev on ev.id=line.event_id and ev.organization_id=$1 and ev.legal_entity_id=$2
          and ev.engagement_id=batch.engagement_id
        left join billing_eligibility_events original on original.id=coalesce(ev.reverses_event_id,ev.id)
          and original.organization_id=$1 and original.legal_entity_id=$2 and original.engagement_id=batch.engagement_id
        ${retainedTmProjectBinding}
      ), line_coverage as (
        select batch_id,bool_or(in_project) as in_project,bool_and(verified) as verified from scoped_lines group by batch_id
      ), pending as (
        select 'invoice' as kind,coalesce(coverage.verified,false) as verified
        from candidates batch left join line_coverage coverage on coverage.batch_id=batch.id
        where batch.under_review and coalesce(coverage.in_project,true)
        union all
        select 'credit',coverage.verified and (review.id is null or policy.id is not null)
        from candidates batch
        join scoped_lines line on line.batch_id=batch.id and line.in_project
        join line_coverage coverage on coverage.batch_id=batch.id
        join invoice_line_reversal_requests requested on requested.line_id=line.id
          and requested.organization_id=$1 and requested.legal_entity_id=$2
        left join invoice_reversal_reviews review on review.request_id=requested.id
          and review.organization_id=$1 and review.legal_entity_id=$2 and ${currentReversalReviewSql('review')}
        left join invoice_batch_approval_policies policy on policy.id=review.policy_id
          and policy.organization_id=$1 and policy.legal_entity_id=$2 and policy.engagement_id=batch.engagement_id
        where review.id is null or policy.id is null or ${reversalReviewStateSql('review.id',"policy.definition->'stages'")}='Pending'
      )
      select array_remove(array[
        case when bool_or(verified and kind='invoice') then 'invoiceApprovalsAwaitingDecision' end,
        case when bool_or(verified and kind='credit') then 'creditReviewsAwaitingDecision' end,
        case when bool_or(not verified) then 'unverifiedFinanceApprovalSource' end
      ],null) from pending
    ) end as blockers`,[organizationId,legalEntityId,req.user.sub,req.user.activeRole,engagementIds,projectId,JSON.stringify(billingRegisterSources)]);
  return rows[0].blockers;
}
