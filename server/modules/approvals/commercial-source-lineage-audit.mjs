async function lineageAuditEnabled(client) {
  const { rows: [{ version }] } = await client.query(`
    select set_config('workos.commercial_source_lineage_audit', case when exists(
      select 1 from schema_migrations where id = '178_wos06_commercial_source_lineage_audits'
    ) then 'v1' else '' end, true) as version
  `);
  return Boolean(version);
}

export async function rateAdoptionAuditValue(client, adoption, scope) {
  if (!await lineageAuditEnabled(client)) {
    return { adoptionId: adoption.id, candidateId: adoption.candidateId, approvalId: adoption.approvalId };
  }
  const { rows: [{ evidence }] } = await client.query(`
    select commercial_rate_adoption_audit_value(a, source) as evidence
    from commercial_rate_adoptions a
    join commercial_rate_candidates source on source.id = a.candidate_id
      and source.organization_id = a.organization_id and source.legal_entity_id = a.legal_entity_id
    where a.id = $1 and a.organization_id = $2 and a.legal_entity_id = $3
  `, [adoption.id, ...scope]);
  return evidence;
}

export async function tmValuationAuditValue(client, valuation, scope) {
  if (!await lineageAuditEnabled(client)) {
    return { valuationId: valuation.id, submissionId: valuation.submissionId, entryId: valuation.entryId };
  }
  const { rows: [{ evidence }] } = await client.query(`
    select commercial_tm_valuation_audit_value(v, p) as evidence
    from commercial_tm_valuations v
    join commercial_tm_policy_versions p on p.id = v.policy_id
      and p.organization_id = v.organization_id and p.legal_entity_id = v.legal_entity_id
    where v.id = $1 and v.organization_id = $2 and v.legal_entity_id = $3
  `, [valuation.id, ...scope]);
  return evidence;
}
