// Installment numbers belong to the contract across versions. Finance selects
// a billing engagement at registration, so this schedule is a contract read.
export async function readOutstandingInstallments(client, req, contractId, checkedOn) {
  const {organizationId, legalEntityId} = req.organizationScope;
  const {rows} = await client.query(`
    select v.id as "contractVersionId", v.currency,
      count(*) filter (where (entry.value->>'dueOn')::date <= $4)::int as "dueCount",
      trim_scale(coalesce(sum((entry.value->>'amount')::numeric) filter
        (where (entry.value->>'dueOn')::date <= $4),0))::text as "dueAmount",
      count(*) filter (where (entry.value->>'dueOn')::date > $4)::int as "futureCount",
      trim_scale(coalesce(sum((entry.value->>'amount')::numeric) filter
        (where (entry.value->>'dueOn')::date > $4),0))::text as "futureAmount"
    from (select contract_version_id from commercial_lifecycle_events
      where organization_id=$1 and legal_entity_id=$2 and entity_type='Contract' and entity_id=$3
        and effective_on<=$4::date order by sequence desc limit 1) lifecycle
    left join lateral (select contract_version_id from commercial_amendments
      where organization_id=$1 and legal_entity_id=$2 and entity_type='Contract' and entity_id=$3
        and effective_on<=$4::date order by sequence desc limit 1) amendment on true
    join commercial_contract_versions v on v.id=coalesce(amendment.contract_version_id,lifecycle.contract_version_id)
      and v.organization_id=$1 and v.legal_entity_id=$2 and v.contract_id=$3
    left join lateral (
      select part.value from jsonb_array_elements(v.installments) with ordinality part(value,installment)
      where not exists (select 1 from billing_eligibility_events ev
        where ev.organization_id=$1 and ev.legal_entity_id=$2 and ev.contract_id=$3
          and ev.source_type='FIXED_FEE_INSTALLMENT' and (ev.billing_evidence->>'installment')::int=part.installment)
    ) entry on true
    where invoice_notice_actor_has($1,$2,$5::uuid,$6,'commercial.fixed_fee_eligibility.issue')
      and v.model='fixed_fee' and jsonb_array_length(v.installments)>0
      and fixed_fee_schedule_preserves_issued($1,$2,$3,v.installments)
    group by v.id,v.currency
  `, [organizationId,legalEntityId,contractId,checkedOn,req.user.sub,req.user.activeRole]);
  return rows[0] ?? null;
}
