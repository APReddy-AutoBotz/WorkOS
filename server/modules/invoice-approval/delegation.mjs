const iso = value => value == null ? null : new Date(value).toISOString();

export async function invoiceDelegationAvailable(c) {
  return Boolean((await c.query("select to_regclass('public.invoice_delegation_bindings') as ready")).rows[0].ready);
}

export async function invoiceDelegationEvidence(c, instanceId, currentStage, transitions) {
  if (!await invoiceDelegationAvailable(c)) return [];
  const bindings = (await c.query(`select b.id,b.stage,d.id as "delegationId",
    d.delegator_user_id as "delegatorUserId",d.definition->>'delegateUserId' as "delegateUserId",
    d.definition->>'role' as role,d.definition->>'startsAt' as "startsAt",d.definition->>'endsAt' as "endsAt",
    r.created_at as "revokedAt",coalesce(b.stage=$2 and invoice_delegation_eligible(b,statement_timestamp()),false) as eligible
    from invoice_delegation_bindings b join canonical_delegations d on d.id=b.delegation_id
    left join canonical_delegation_revocations r on r.delegation_id=d.id
    where b.instance_id=$1 order by b.stage`,[instanceId,currentStage])).rows;
  if (bindings.length && transitions.length) {
    const receipts = (await c.query(`select transition_id,binding_id from invoice_delegated_decisions
      where transition_id=any($1::uuid[])`,[transitions.map(row=>row.id)])).rows;
    const byTransition = new Map(receipts.map(row=>[row.transition_id,row.binding_id]));
    for (const row of transitions) {
      const bindingId = byTransition.get(row.id);
      if (bindingId) row.delegationBindingId = bindingId;
    }
  }
  return bindings.map(row=>({...row,revokedAt:iso(row.revokedAt)}));
}
