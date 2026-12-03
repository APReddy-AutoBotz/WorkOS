import {periodIssueGrant} from './service-period-eligibility.mjs';
import {periodRegistrationExceptionsSql} from './closure-period-registration.mjs';

export async function readUnregisteredApprovedServicePeriods(client, req, contractId) {
  const {organizationId, legalEntityId} = req.organizationScope;
  const {rows: [{summary}]} = await client.query(`
    select case when invoice_notice_actor_has($1,$2,$4::uuid,$5,'commercial.contracts.view')
      and invoice_notice_actor_has($1,$2,$4::uuid,$5,$6)
      and exists (select 1 from commercial_contract_versions v
        where v.organization_id=$1 and v.legal_entity_id=$2 and v.contract_id=$3 and v.model='managed_service')
    then (
      with approved as (
        select r.id,r.contract_id,r.version_id,r.starts_on,r.ends_on,r.currency,r.amount
        from commercial_service_period_reviews r
        where r.organization_id=$1 and r.legal_entity_id=$2 and r.contract_id=$3 and r.decision='Approved'
      ), compared as (
        select r.*,registered.exact_review,registered.overlapping,registered.matched from approved r
        cross join lateral (
          select coalesce(bool_or(ev.service_period_review_id=r.id),false) as exact_review,
            coalesce(bool_or(prior.starts_on<=r.ends_on and prior.ends_on>=r.starts_on),false) as overlapping,
            coalesce(bool_or(ev.service_period_review_id=r.id and ev.currency=r.currency and ev.amount=r.amount
              and ev.billing_evidence->>'reviewId'=r.id::text
              and ev.billing_evidence->>'contractVersionId'=r.version_id),false) as matched
          from billing_eligibility_events ev
          join commercial_service_period_reviews prior on prior.id=ev.service_period_review_id
            and (prior.organization_id,prior.legal_entity_id,prior.contract_id)=($1,$2,$3)
          where (ev.organization_id,ev.legal_entity_id,ev.contract_id)=($1,$2,$3)
            and ev.source_type='MANAGED_SERVICE_PERIOD' and prior.starts_on<=r.ends_on and prior.ends_on>=r.starts_on
        ) registered
      ), assessed as (
        select c.*,case
          when c.matched then null
          when c.overlapping then 'overlappingRegistration'
          when not exists (
            select from commercial_engagements e
            cross join lateral service_period_eligibility_source($1,$2,e.id,c.id) source
            where (e.organization_id,e.legal_entity_id,e.contract_id)=($1,$2,c.contract_id)
              and e.model='managed_service' and e.billable
              and source.currency=c.currency and source.amount=c.amount
          ) then 'noMatchingSource'
        end reason from compared c
      ), totals as (
        select currency,count(*)::int as count,trim_scale(sum(amount))::text as amount
        from compared where not exact_review group by currency
      )
      select jsonb_build_object('totals',(
        select coalesce(jsonb_agg(to_jsonb(totals) order by currency),'[]'::jsonb) from totals
      ),'exceptions',(${periodRegistrationExceptionsSql}))
    ) end summary
  `, [organizationId,legalEntityId,contractId,req.user.sub,req.user.activeRole,periodIssueGrant]);
  return summary;
}
