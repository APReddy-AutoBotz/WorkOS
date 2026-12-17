export async function commercialReviewDelegationAvailable(c) {
  const {rows:[schema]}=await c.query(
    "select to_regclass('public.commercial_review_delegation_bindings') is not null as ready",
  );
  return schema.ready;
}

export async function commercialReviewStageDelegate(c,draftId,stage) {
  const {rows:[{userId}]}=await c.query('select lock_commercial_review_stage_delegate($1,$2) as "userId"',[draftId,stage]);
  return userId;
}

export async function commercialReviewDelegations(c,draftId,currentStage) {
  const {rows}=await c.query(`select b.id,b.stage,g.id as "delegationId",g.delegator_user_id as "delegatorUserId",
    g.definition->>'delegateUserId' as "delegateUserId",g.definition->>'role' as role,
    g.definition->>'startsAt' as "startsAt",g.definition->>'endsAt' as "endsAt",r.created_at as "revokedAt",
    coalesce(b.stage=$2 and p.id=budget_approval_current_policy(p.organization_id,p.legal_entity_id,p.entity_type,p.entity_id)
      and commercial_review_delegation_eligible(b,statement_timestamp()),false) as eligible
    from commercial_review_delegation_bindings b join canonical_delegations g on g.id=b.delegation_id
    join budget_approval_drafts d on d.id=b.draft_id join budget_approval_policies p on p.id=d.policy_id
    left join canonical_delegation_revocations r on r.delegation_id=g.id
    where b.draft_id=$1 order by b.stage`,[draftId,currentStage]);
  return rows;
}

export function commercialReviewCanDecide(state,stages,actor) {
  const stage=stages[state.stage];
  return stage?.role===actor.role && (stage.userId===actor.userId || state.delegations?.some(binding=>
    binding.eligible&&binding.stage===state.stage&&binding.delegateUserId===actor.userId)) || false;
}
