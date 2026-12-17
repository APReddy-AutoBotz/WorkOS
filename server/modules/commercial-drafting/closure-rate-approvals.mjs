const rateReadPermissions=['commercial.contracts.view','commercial.rate_candidates.view','approvals.view'];

export async function readClosureRateApprovalDependencies(client,req,{contractId,engagementIds,checkedOn}) {
  if (!contractId) return [];
  const {organizationId,legalEntityId}=req.organizationScope;
  const {rows:[{blockers}]}=await client.query(`
    select case when budget_approval_actor_valid($1,$2,$5::uuid,$6,$7::text[]) then (
      select array(
        select distinct case
          when commercial_candidate_approval_is_current(review) is not true
            or candidate.effective_from<$8::date then 'needsRevalidation'
          when latest.sequence=jsonb_array_length(policy.definition->'stages') then 'approvedAwaitingAdoption'
          else 'awaitingDecision'
        end as blocker
        from commercial_rate_candidates candidate
        join commercial_candidate_approval_instances review
          on (review.organization_id,review.legal_entity_id,review.candidate_id)=($1,$2,candidate.id)
        join commercial_candidate_approval_policies policy
          on (policy.organization_id,policy.legal_entity_id,policy.candidate_id,policy.id)=($1,$2,candidate.id,review.policy_id)
        left join lateral (
          select id,decision,sequence from commercial_candidate_approval_transitions
          where instance_id=review.id order by sequence desc limit 1
        ) latest on true
        where (candidate.organization_id,candidate.legal_entity_id,candidate.kind)=($1,$2,'billing')
          and ((candidate.binding_type='contract' and candidate.binding_id=$3)
            or (candidate.binding_type='engagement' and candidate.binding_id=any($4::text[])))
          and latest.decision is distinct from 'Rejected'
          and not exists (select from commercial_candidate_approval_invalidations invalid where invalid.instance_id=review.id)
          and not exists (
            select from commercial_rate_adoptions adopted
            where (adopted.organization_id,adopted.legal_entity_id,adopted.candidate_id,adopted.approval_id,
                   adopted.owner_event_id,adopted.policy_id,adopted.final_transition_id)
              =($1,$2,candidate.id,review.id,review.owner_event_id,policy.id,latest.id)
              and latest.decision='Approved' and latest.sequence=jsonb_array_length(policy.definition->'stages')
          )
        order by blocker
      )
    ) end as blockers`,[organizationId,legalEntityId,contractId,engagementIds,req.user.sub,req.user.activeRole,rateReadPermissions,checkedOn]);
  return blockers;
}
