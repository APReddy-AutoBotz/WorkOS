import {retainerIssueGrant} from './retainer-eligibility.mjs';
import {periodRegistrationExceptionsSql} from './closure-period-registration.mjs';

export async function readUnregisteredApprovedRetainerPeriods(client, req, contractId, buildEmployeeScopeWhere) {
  const coverage = {entityWide:false};
  buildEmployeeScopeWhere(req, [], 'worker', coverage);
  if (!coverage.entityWide) return null;

  const {organizationId, legalEntityId} = req.organizationScope;
  const permissions = ['commercial.contracts.view','employees.view','reports.view_utilization',
    'commercial.rate_candidates.view',retainerIssueGrant];
  const {rows: [{summary}]} = await client.query(`
    select case when not exists (select 1 from unnest($6::text[]) as required(permission)
      where invoice_notice_actor_has($1,$2,$4::uuid,$5,required.permission) is not true)
      and exists (select 1 from commercial_contract_versions v
        where v.organization_id=$1 and v.legal_entity_id=$2 and v.contract_id=$3 and v.model='retainer')
    then (
      with approved as (
        select s.id,s.contract_id,s.starts_on,s.ends_on,s.version_id,r.id as review_id,v.currency,price.amount
        from commercial_retainer_statements s
        join commercial_retainer_reviews r on r.statement_id=s.id and r.organization_id=s.organization_id
          and r.legal_entity_id=s.legal_entity_id and r.source_hash=s.source_hash and r.decision='Approved'
        join commercial_contract_versions v on v.id=s.version_id and v.organization_id=s.organization_id
          and v.legal_entity_id=s.legal_entity_id and v.contract_id=s.contract_id and v.model='retainer'
        cross join lateral (select (s.evidence->'price'->'periodPrice'->>'total')::numeric amount) price
        where s.organization_id=$1 and s.legal_entity_id=$2 and s.contract_id=$3 and price.amount>0
          and not exists (select 1 from commercial_retainer_statements newer
            where newer.organization_id=s.organization_id and newer.legal_entity_id=s.legal_entity_id
              and newer.contract_id=s.contract_id and newer.version_id=s.version_id
              and newer.starts_on=s.starts_on and newer.sequence>s.sequence)
      ), compared as (
        select a.*,covered.overlapping,covered.matched from approved a
        cross join lateral (
          select count(*)>0 as overlapping,
            coalesce(bool_or(ev.retainer_period=daterange(a.starts_on,a.ends_on,'[]')
              and ev.retainer_review_id=a.review_id and ev.currency=a.currency and ev.amount=a.amount
              and ev.billing_evidence->>'statementId'=a.id::text
              and ev.billing_evidence->>'contractVersionId'=a.version_id),false) as matched
          from billing_eligibility_events ev
          where ev.organization_id=$1 and ev.legal_entity_id=$2 and ev.contract_id=$3
            and ev.source_type='RETAINER_PERIOD' and ev.retainer_period && daterange(a.starts_on,a.ends_on,'[]')
        ) covered
      ), assessed as (
        select c.*,case
          when c.matched then null
          when c.overlapping then 'overlappingRegistration'
          when not exists (
            select from commercial_engagements e
            cross join lateral retainer_eligibility_source($1,$2,c.id,c.review_id,e.id,
              (now() at time zone 'UTC')::date) source
            where (e.organization_id,e.legal_entity_id,e.contract_id)=($1,$2,c.contract_id)
              and e.model='retainer' and e.billable and e.origin='manual'
              and source.currency=c.currency and source.amount=c.amount
          ) then 'noMatchingSource'
        end reason from compared c
      ), pending as (
        select id,starts_on,ends_on,currency,amount from compared where not overlapping
      ), ordered as (
        select starts_on,max(ends_on) over (order by starts_on,id rows between unbounded preceding and 1 preceding) prior_end
        from compared where not matched
      ), overlap as (
        select exists (select 1 from ordered where starts_on<=prior_end) present
      ), totals as (
        select currency,count(*)::int statement_count,trim_scale(sum(amount))::text amount
        from pending group by currency
      )
      select jsonb_build_object('overlappingPeriods',present,'totals',case when not present then (
        select coalesce(jsonb_agg(jsonb_build_object('currency',currency,'count',statement_count,'amount',amount)
          order by currency),'[]'::jsonb) from totals
      ) end,'exceptions',case when present then '[]'::jsonb else (${periodRegistrationExceptionsSql}) end) from overlap
    ) end summary
  `, [organizationId,legalEntityId,contractId,req.user.sub,req.user.activeRole,permissions]);
  return summary;
}
