import assert from 'node:assert/strict';

export function tmPolicyAuditSnapshot(policy) {
  const {capAmount,...definition}=policy.definition;
  return {policyId:policy.id,engagementId:policy.engagementId,sequence:policy.sequence,
    effectiveFrom:policy.effectiveFrom,definition};
}

export async function assertTmPublicationAudit(pool,{scope,actor,id,kind,headers,before,after}) {
  const {rows}=await pool.query(`select action,entity_type,user_id,active_role,organization_id,legal_entity_id,
    source,operation_id,correlation_id,reason,created_at,old_value,new_value
    from audit_logs where module='T&M Valuation' and entity_id=$1`,[id]);
  assert.equal(rows.length,1);
  const [audit]=rows;
  const [action,type]=kind==='policy'?['Configure Policy','TMPolicy']:['Retain Period','TMPeriod'];
  assert.deepEqual([audit.action,audit.entity_type,audit.user_id,audit.active_role,
    audit.organization_id,audit.legal_entity_id,audit.source],
  [action,type,actor.id,actor.role,scope.organizationId,scope.legalEntityId,'Web']);
  assert.equal(audit.correlation_id,headers.get('x-correlation-id'));
  assert.equal(audit.operation_id,headers.get('x-operation-id'));
  assert.ok(audit.reason && audit.created_at instanceof Date);
  assert.deepEqual(audit.old_value,before);
  assert.deepEqual(audit.new_value,after);
}

export async function withMissingTmPublicationPredecessor(pool,run) {
  await pool.query(`
    create function omit_tm_publication_predecessor() returns trigger language plpgsql as $$
    begin new.old_value := null; return new; end $$;
    create trigger omit_tm_publication_predecessor before insert on audit_logs
    for each row when (new.module='T&M Valuation' and new.action in ('Configure Policy','Retain Period'))
    execute function omit_tm_publication_predecessor()
  `);
  try {
    return await run();
  } finally {
    await pool.query('drop trigger omit_tm_publication_predecessor on audit_logs; drop function omit_tm_publication_predecessor()');
  }
}
