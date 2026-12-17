export async function beginStagedReviewAudit(client, request, migration) {
  const {rows:[{available}]}=await client.query(
    'select exists(select 1 from schema_migrations where id=$1) available',[migration]);
  if (available) await client.query("select set_config('workos.staged_source_review_audit',$1,true)",
    [JSON.stringify({operationId:request.operationId,role:request.user.activeRole})]);
  return available;
}

export function stagedReviewAuditValues(request,row,enabled,before,after,transition={}) {
  if (!enabled) return {before,after};
  const refs={sourceId:request.params.id,policyId:row.policy_id,termsWitness:row.witness};
  const {sourceType,...decision}=transition;
  if (sourceType) refs.sourceType=sourceType;
  return {before:before?{...refs,...before}:null,after:{...refs,...after,...decision}};
}
