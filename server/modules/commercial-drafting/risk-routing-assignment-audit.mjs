export async function riskRoutingAssignmentAuditValues(client, family, id, prior, scope) {
  const {rows: [{version}]} = await client.query(`
    select set_config('workos.commercial_risk_assignment_audit', case when exists (
      select 1 from schema_migrations where id = '181_wos07_commercial_risk_routing_assignment_audits'
    ) then 'v1' else '' end, true) as version
  `);
  if (!version) return {oldValue:prior?{versionId:prior.id}:null,newValue:{versionId:id}};

  const {organizationId,legalEntityId}=scope;
  const {rows:[values]} = await client.query(`
    select old_value as "oldValue", new_value as "newValue"
    from commercial_risk_assignment_audit_values($1,$2,$3,$4)
  `, [id,organizationId,legalEntityId,family]);
  return values;
}
