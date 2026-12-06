export async function tmPublicationAudit(client,request,kind,id,legacyValue) {
  const {rows:[{context}]}=await client.query(`
    select set_config('workos.tm_publication_audit',case when exists (
      select from schema_migrations where id='205_wos06_tm_valuation_publication_audit'
    ) then $1 else '' end,true) as context
  `,[JSON.stringify({recordKind:kind,correlationId:request.correlationId})]);
  if (!context) return {newValue:legacyValue};
  const {organizationId,legalEntityId}=request.organizationScope;
  const {rows:[values]}=await client.query(`
    select old_value as "oldValue",new_value as "newValue" from tm_publication_audit_values($1,$2,$3,$4)
  `,[id,organizationId,legalEntityId,kind]);
  return values;
}
