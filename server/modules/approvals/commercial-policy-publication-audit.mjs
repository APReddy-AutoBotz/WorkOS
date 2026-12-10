const policyTables = {
  candidate: 'commercial_candidate_approval_policies',
  tm: 'tm_billing_eligibility_policies',
  milestone: 'milestone_billing_policies',
  invoice: 'invoice_batch_approval_policies',
};

export async function commercialPolicyPublicationAudit(client, kind, policyId, scope, legacy) {
  const { rows: [{ version }] } = await client.query(`
    select set_config('workos.commercial_policy_publication_audit', case when exists(
      select 1 from schema_migrations where id = '177_wos06_commercial_policy_publication_audits'
    ) then 'v1' else '' end, true) as version
  `);
  if (!version) return legacy;

  if (!Object.hasOwn(policyTables, kind)) throw new Error('Unknown commercial review policy kind.');
  const table = policyTables[kind];
  const { rows: [{ evidence }] } = await client.query(`
    select commercial_policy_publication_audit_values(
      to_jsonb(previous), to_jsonb(published), $4::jsonb, $5::jsonb
    ) as evidence
    from ${table} published
    left join ${table} previous on previous.id = published.previous_id
      and previous.organization_id = published.organization_id and previous.legal_entity_id = published.legal_entity_id
    where published.id = $1 and published.organization_id = $2 and published.legal_entity_id = $3
  `, [policyId, ...scope, legacy.oldValue ?? null, legacy.newValue]);
  return evidence;
}
