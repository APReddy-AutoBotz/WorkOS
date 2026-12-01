import {retainerIssueGrant} from './retainer-eligibility.mjs';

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
      with pending as (
        select s.id,s.starts_on,s.ends_on,v.currency,price.amount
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
          and not exists (select 1 from billing_eligibility_events ev
            where ev.organization_id=s.organization_id and ev.legal_entity_id=s.legal_entity_id
              and ev.contract_id=s.contract_id and ev.source_type='RETAINER_PERIOD'
              and ev.retainer_period && daterange(s.starts_on,s.ends_on,'[]'))
      ), ordered as (
        select starts_on,max(ends_on) over (order by starts_on,id rows between unbounded preceding and 1 preceding) prior_end
        from pending
      ), overlap as (
        select exists (select 1 from ordered where starts_on<=prior_end) present
      ), totals as (
        select currency,count(*)::int statement_count,trim_scale(sum(amount))::text amount
        from pending group by currency
      )
      select jsonb_build_object('overlappingPeriods',present,'totals',case when not present then (
        select coalesce(jsonb_agg(jsonb_build_object('currency',currency,'count',statement_count,'amount',amount)
          order by currency),'[]'::jsonb) from totals
      ) end) from overlap
    ) end summary
  `, [organizationId,legalEntityId,contractId,req.user.sub,req.user.activeRole,permissions]);
  return summary;
}
