export async function riskNoticePolicyAuditValues(client, family, saved, prior, scope) {
  const {rows: [{version}]} = await client.query(`
    select set_config('workos.commercial_risk_notice_policy_audit', case when exists (
      select 1 from schema_migrations where id = '180_wos07_commercial_risk_notice_policy_audits'
    ) then 'v1' else '' end, true) as version
  `);
  if (!version) return {oldValue:prior?{policyId:prior.id}:null,newValue:{policyId:saved.id}};

  const {organizationId,legalEntityId}=scope;
  const {rows:[values]} = await client.query(`
    select old_value as "oldValue", new_value as "newValue"
    from commercial_risk_notice_policy_audit_values($1,$2,$3,$4)
  `, [saved.id,organizationId,legalEntityId,family]);
  return values;
}
