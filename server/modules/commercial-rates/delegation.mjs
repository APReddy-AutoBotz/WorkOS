const iso = value => value == null ? null : new Date(value).toISOString();

export async function commercialDelegationAvailable(c) {
  const { rows: [schema] } = await c.query(
    "select to_regclass('public.commercial_delegation_bindings') is not null as ready",
  );
  return schema.ready;
}

export async function commercialDelegationEvidence(c, instanceId, stage, transitions) {
  if (!await commercialDelegationAvailable(c)) return [];
  const { rows: bindings } = await c.query(`select b.id,b.stage,d.id as "delegationId",
    d.delegator_user_id as "delegatorUserId",d.definition->>'delegateUserId' as "delegateUserId",
    d.definition->>'role' as role,d.definition->>'startsAt' as "startsAt",d.definition->>'endsAt' as "endsAt",
    r.created_at as "revokedAt",coalesce(b.stage=$2 and commercial_delegation_eligible(b,clock_timestamp()),false) as eligible
    from commercial_delegation_bindings b join canonical_delegations d on d.id=b.delegation_id
    left join canonical_delegation_revocations r on r.delegation_id=d.id
    where b.instance_id=$1 order by b.stage`,[instanceId,stage]);
  if (bindings.length && transitions.length) {
    const { rows: proofs } = await c.query(`select transition_id,binding_id from commercial_delegated_decisions
      where transition_id=any($1::uuid[])`,[transitions.map(row=>row.id)]);
    const proofByTransition = new Map(proofs.map(row=>[row.transition_id,row.binding_id]));
    for (const transition of transitions) {
      const bindingId = proofByTransition.get(transition.id);
      if (bindingId) transition.delegationBindingId = bindingId;
    }
  }
  return bindings.map(binding=>({...binding,revokedAt:iso(binding.revokedAt)}));
}

export async function commercialStageDelegate(c, instanceId, stage, observedAt) {
  if (!await commercialDelegationAvailable(c)) return null;
  const { rows: [stageRecipient] } = await c.query(`select lock_commercial_stage_delegate(i,$2,$3) as actor
    from commercial_candidate_approval_instances i where i.id=$1`,[instanceId,stage,observedAt]);
  return stageRecipient?.actor ?? null;
}
