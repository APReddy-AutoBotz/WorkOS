// Only SQL placeholders or fixed query references are passed to this fragment.
export function adoptedRateMatches({organizationId, legalEntityId, rateKind, workDate, currency, unit, subjectId, contractId}, projection = 'c.priority') {
  return `
    select ${projection}
    from commercial_rate_candidates c
    join commercial_rate_adoptions a on
      (a.organization_id,a.legal_entity_id,a.candidate_id)=(c.organization_id,c.legal_entity_id,c.id)
    where (c.organization_id,c.legal_entity_id,c.kind,c.currency,c.unit)=
      (${organizationId},${legalEntityId},${rateKind},${currency},${unit})
      and ${workDate}::date between c.effective_from and c.effective_to
      and (
        (c.kind='cost' and c.binding_type='worker' and c.binding_id=${subjectId})
        or (c.kind='billing' and (
          (c.binding_type='engagement' and c.binding_id=${subjectId})
          or (c.binding_type='contract' and c.binding_id=${contractId})
        ))
      )
    order by c.priority desc,c.id limit 2`;
}

export const adoptedRateResult = `
  case when count(*)=0 then 'missing'
    when count(*)=2 and min(priority)=max(priority) then 'conflict'
    else 'source'
  end`;

export function rateSourceReadPermissions(kind) {
  return ['commercial.contracts.view', kind === 'billing' ? 'commercial.rate_candidates.view' : 'commercial.cost_candidates.view',
    ...(kind === 'cost' ? ['employees.view'] : [])];
}
