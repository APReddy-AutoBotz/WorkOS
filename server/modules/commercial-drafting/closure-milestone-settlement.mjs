import {retainedBillingConfirmationExists,retainedBillingItemMatches} from './closure-billing.mjs';
import {confirmedRegisterItem} from './closure-billing-preflight.mjs';
import {currentReversalReviewSql,reversalReviewStateSql} from '../invoice-export/reversal-review.mjs';

const DETAIL_LIMIT = 200;

export const readMilestoneSettlement = (client,req,engagementIds) => readSettlement(client,req,engagementIds,false);

export const readClosureMilestoneDependencies = (client,req,engagementIds) => readSettlement(client,req,engagementIds,true);

const milestoneBlockerProjection = `select array_remove(array[
  case when exists (
    select 1 from commercial_milestones m
    where m.organization_id=$1 and m.legal_entity_id=$2 and m.engagement_id=any($5::text[])
      and not exists (select 1 from accepted a where a.milestone_id=m.id)
  ) then 'milestonesAwaitingAcceptance' end,
  case when bool_or(evidence is null or not acceptance_verified) then 'unverifiedMilestoneSettlement' end,
  case when bool_or((evidence->>'missingRegistration')::int>0 or (evidence->>'pendingConfirmation')::int>0)
    then 'milestoneChargesAwaitingSettlement' end,
  case when bool_or((evidence->>'pendingCorrections')::int>0) then 'milestoneCorrectionsAwaitingApproval' end,
  case when bool_or((evidence->>'correctionsAwaitingRegistration')::int>0) then 'milestoneCreditsAwaitingRegistration' end
],null) from milestones`;

const milestoneDetailProjection = `select jsonb_build_object(
  'acceptedCount',count(*)::int,
  'reconciledCount',count(*) filter(where reconciled)::int,
  'unverifiedCount',count(*) filter(where evidence is null)::int,
  'truncated',count(*)>$6,
  'milestones',(select coalesce(jsonb_agg(to_jsonb(detail) order by reconciled,"engagementId",code,"milestoneId"),'[]'::jsonb)
    from (select "milestoneId","engagementId","engagementCode",code,evidence,reconciled
      from milestones order by reconciled,"engagementId",code,"milestoneId" limit $6) detail)
) from milestones`;

async function readSettlement(client, req, engagementIds, preflight) {
  const {organizationId, legalEntityId}=req.organizationScope;
  const args=[organizationId,legalEntityId,req.user.sub,req.user.activeRole,engagementIds];
  if (!preflight) args.push(DETAIL_LIMIT);
  const {rows:[{milestoneSettlement}]}=await client.query(`
    select case when milestone_billing_actor_valid($1,$2,$3::uuid,$4,'viewer')
      and invoice_csv_actor_valid($1,$2,$3::uuid,$4,'view')
      and invoice_notice_actor_has($1,$2,$3::uuid,$4,'commercial.invoice_drafts.prepare') then (
      with accepted as materialized (
        select event.id, milestone.id as milestone_id, milestone.code, event.engagement_id, engagement.code as engagement_code,
          event.currency, event.amount,
          exists (
            select 1 from milestone_billing_policies policy
            join milestone_billing_transitions final on final.id=event.milestone_decision_id
              and final.instance_id=review.id and final.decision='Approved'
              and final.sequence=jsonb_array_length(policy.definition->'stages')
            where policy.id=review.policy_id and policy.organization_id=$1 and policy.legal_entity_id=$2
              and policy.engagement_id=milestone.engagement_id
              and event.currency=milestone.currency and event.amount=milestone.amount
              and event.billing_evidence->>'milestoneId'=milestone.id
          ) as acceptance_verified
        from commercial_milestones milestone
        join milestone_billing_instances review on review.milestone_id=milestone.id
          and review.organization_id=milestone.organization_id and review.legal_entity_id=milestone.legal_entity_id
          and review.engagement_id=milestone.engagement_id
        join billing_eligibility_events event on event.milestone_instance_id=review.id
          and event.organization_id=review.organization_id and event.legal_entity_id=review.legal_entity_id
          and event.engagement_id=review.engagement_id and event.source_type='MILESTONE_ACCEPTANCE'
        join commercial_engagements engagement on engagement.id=event.engagement_id
          and engagement.organization_id=event.organization_id and engagement.legal_entity_id=event.legal_entity_id
        where milestone.organization_id=$1 and milestone.legal_entity_id=$2 and milestone.engagement_id=any($5::text[])
      ), event_checks as (
        select accepted.id as charge_id, ev.id, ev.amount, item.id is not null as registered,
          ${preflight?confirmedRegisterItem:retainedBillingConfirmationExists()} as confirmed,
          ev.currency=accepted.currency and not exists (
            select 1 from invoice_draft_occupancies occ
            where occ.item_id=item.id and occ.item_version=item.version and not exists (
              select 1 from invoice_draft_batches batch where batch.id=occ.batch_id
                and batch.organization_id=$1 and batch.legal_entity_id=$2 and batch.engagement_id=accepted.engagement_id
                and not exists (
                  select 1 from invoice_draft_lines member where member.batch_id=batch.id
                    and invoice_source_historical_visible($1,$2,member,$3::uuid,$4) is not true
                )
            )
          ) as visible
        from accepted
        join billing_eligibility_events ev on ev.organization_id=$1 and ev.legal_entity_id=$2
          and ev.engagement_id=accepted.engagement_id and (
            ev.id=accepted.id or (ev.reverses_event_id=accepted.id and ev.source_type in ('FULL_LINE_REVERSAL','CHARGE_ADJUSTMENT'))
          )
        left join approved_unbilled_items item on ${retainedBillingItemMatches}
      ), ledger as (
        select charge_id, bool_and(visible) as visible,
          count(*) filter(where not registered)::int as missing_registration,
          count(*) filter(where registered and not confirmed)::int as pending_confirmation,
          trim_scale(coalesce(sum(amount) filter(where id<>charge_id and registered),0))::text as registered_credits,
          trim_scale(sum(amount) filter(where confirmed))::text as confirmed_net
        from event_checks group by charge_id
      ), correction_checks as (
        select accepted.id as charge_id,
          case when review.id is null then 'Pending'
            else ${reversalReviewStateSql('review.id',"policy.definition->'stages'")} end as state,
          exists (
            select 1 from invoice_reversal_decisions decision
            join billing_eligibility_events credit on credit.reversal_decision_id=decision.id
              and credit.reverses_event_id=accepted.id and credit.organization_id=$1 and credit.legal_entity_id=$2
              and credit.engagement_id=accepted.engagement_id and credit.source_type in ('FULL_LINE_REVERSAL','CHARGE_ADJUSTMENT')
            where decision.review_id=review.id and decision.decision='Approved'
              and decision.sequence=jsonb_array_length(policy.definition->'stages')
          ) as issued
        from accepted
        join invoice_draft_lines original on original.event_id=accepted.id
          and original.organization_id=$1 and original.legal_entity_id=$2
        join invoice_line_reversal_requests request on request.line_id=original.id
          and request.organization_id=$1 and request.legal_entity_id=$2
        left join invoice_reversal_reviews review on review.request_id=request.id
          and review.organization_id=$1 and review.legal_entity_id=$2 and ${currentReversalReviewSql('review')}
        left join invoice_batch_approval_policies policy on policy.id=review.policy_id
          and policy.organization_id=$1 and policy.legal_entity_id=$2 and policy.engagement_id=accepted.engagement_id
      ), corrections as (
        select charge_id, count(*) filter(where state='Pending')::int as pending,
          count(*) filter(where state='Approved' and not issued)::int as awaiting_registration
        from correction_checks group by charge_id
      ), milestones as (
        select accepted.milestone_id as "milestoneId",accepted.engagement_id as "engagementId",
          accepted.engagement_code as "engagementCode",accepted.code,accepted.acceptance_verified,
          case when ledger.visible then jsonb_build_object(
            'currency',accepted.currency,'charge',trim_scale(accepted.amount)::text,'registeredCredits',ledger.registered_credits,
            'confirmedNet',ledger.confirmed_net,'missingRegistration',ledger.missing_registration,
            'pendingConfirmation',ledger.pending_confirmation,'pendingCorrections',coalesce(corrections.pending,0),
            'correctionsAwaitingRegistration',coalesce(corrections.awaiting_registration,0)
          ) end as evidence,
          ledger.visible and ledger.missing_registration=0 and ledger.pending_confirmation=0
            and coalesce(corrections.pending,0)=0 and coalesce(corrections.awaiting_registration,0)=0 as reconciled
        from accepted join ledger on ledger.charge_id=accepted.id
        left join corrections on corrections.charge_id=accepted.id
      )
      ${preflight?milestoneBlockerProjection:milestoneDetailProjection}
    ) end as "milestoneSettlement"`,args);
  return milestoneSettlement;
}
