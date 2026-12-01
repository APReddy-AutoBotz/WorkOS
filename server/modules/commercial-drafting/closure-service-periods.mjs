import {periodIssueGrant} from './service-period-eligibility.mjs';

export async function readUnregisteredApprovedServicePeriods(client, req, contractId) {
  const {organizationId, legalEntityId} = req.organizationScope;
  const {rows: [{totals}]} = await client.query(`
    select case when invoice_notice_actor_has($1,$2,$4::uuid,$5,'commercial.contracts.view')
      and invoice_notice_actor_has($1,$2,$4::uuid,$5,$6)
      and exists (select 1 from commercial_contract_versions v
        where v.organization_id=$1 and v.legal_entity_id=$2 and v.contract_id=$3 and v.model='managed_service')
    then (
      select coalesce(jsonb_agg(jsonb_build_object('currency',currency,'count',review_count,'amount',amount)
        order by currency),'[]'::jsonb)
      from (
        select r.currency,count(*)::int review_count,trim_scale(sum(r.amount))::text amount
        from commercial_service_period_reviews r
        where r.organization_id=$1 and r.legal_entity_id=$2 and r.contract_id=$3 and r.decision='Approved'
          and not exists (select 1 from billing_eligibility_events ev
            where ev.organization_id=r.organization_id and ev.legal_entity_id=r.legal_entity_id
              and ev.contract_id=r.contract_id and ev.source_type='MANAGED_SERVICE_PERIOD'
              and ev.service_period_review_id=r.id)
        group by r.currency
      ) remaining
    ) end totals
  `, [organizationId,legalEntityId,contractId,req.user.sub,req.user.activeRole,periodIssueGrant]);
  return totals;
}
