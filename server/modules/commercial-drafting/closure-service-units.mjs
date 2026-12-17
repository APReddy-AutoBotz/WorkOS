import {serviceIssueGrant} from './service-unit-eligibility.mjs';

export async function readUnregisteredServiceUnitCharges(client, req, contractId, engagementIds) {
  const {organizationId, legalEntityId} = req.organizationScope;
  const {rows: [{totals}]} = await client.query(`
    select case when invoice_notice_actor_has($1,$2,$5::uuid,$6,'commercial.contracts.view')
      and invoice_notice_actor_has($1,$2,$5::uuid,$6,$7)
      and exists (select 1 from commercial_contract_versions v
        where v.organization_id=$1 and v.legal_entity_id=$2 and v.contract_id=$3 and v.model='managed_service')
    then (
      select coalesce(jsonb_agg(jsonb_build_object('currency',currency,'count',receipt_count,'amount',amount)
        order by currency),'[]'::jsonb)
      from (
        select src.currency,count(*)::int receipt_count,trim_scale(sum(src.amount))::text amount
        from commercial_service_unit_evidence e
        join commercial_service_unit_reviews r on r.evidence_id=e.id and r.decision='Accepted'
          and r.organization_id=e.organization_id and r.legal_entity_id=e.legal_entity_id
        cross join lateral service_unit_eligibility_source($1,$2,e.engagement_id,e.id,r.id) src
        where e.organization_id=$1 and e.legal_entity_id=$2 and e.contract_id=$3
          and e.engagement_id=any($4::text[])
          and not exists (select 1 from billing_eligibility_events ev
            where ev.organization_id=$1 and ev.legal_entity_id=$2 and ev.contract_id=$3
              and ev.engagement_id=e.engagement_id and ev.source_type='MANAGED_SERVICE_UNIT'
              and ev.service_review_id=r.id)
        group by src.currency
      ) remaining
    ) end totals
  `, [organizationId,legalEntityId,contractId,engagementIds,req.user.sub,req.user.activeRole,serviceIssueGrant]);
  return totals;
}
