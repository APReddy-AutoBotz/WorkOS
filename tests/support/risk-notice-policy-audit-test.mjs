import assert from 'node:assert/strict';

const references=(policy,sourceId)=>({
  policyId:policy.id,sourceId,version:policy.version,effectiveFrom:policy.effectiveFrom,locale:policy.locale,
});

export async function assertRiskNoticePolicyAudit({pool,scope,actor,action,entityType,sourceId,policy,prior=null,changes}) {
  const {rows}=await pool.query(`
    select module,entity_type,user_id,active_role,organization_id,legal_entity_id,source,
      correlation_id,operation_id,old_value,new_value
    from audit_logs where action=$1 and entity_id=$2
  `,[action,policy.id]);
  assert.equal(rows.length,1,action);
  const [audit]=rows;
  assert.deepEqual([audit.module,audit.entity_type,audit.user_id,audit.active_role,audit.organization_id,audit.legal_entity_id,audit.source],
    ['Commercial Notifications',entityType,actor.id,actor.role,scope.organizationId,scope.legalEntityId,'Web']);
  assert.ok(audit.correlation_id && audit.operation_id);
  assert.deepEqual(audit.old_value,prior?references(prior,sourceId):null);
  assert.deepEqual(audit.new_value,{...references(policy,sourceId),...changes});
}

export async function verifyRiskNoticePolicyRevisions({pool,scope,actor,action,entityType,sourceId,prior,publish,read}) {
  const target={pool,scope,actor,action,entityType,sourceId};
  await assertRiskNoticePolicyAudit({...target,policy:prior,changes:{
    managerChanged:true,financeChanged:true,templateChanged:true,
  }});
  const {manager,finance,title,body}=prior;
  const effectiveFrom=new Date(Date.parse(prior.effectiveFrom)+86_400_000).toISOString().slice(0,10);
  const next={expectedVersion:prior.version,effectiveFrom,manager,finance,title,body,locale:'fr',
    reason:'Change the retained template locale'};
  await pool.query(`
    create function discard_test_risk_notice_prior() returns trigger language plpgsql as $$
    begin
      new.old_value := null;
      return new;
    end $$;
    create trigger discard_test_risk_notice_prior before insert on audit_logs for each row
      when(new.module='Commercial Notifications' and new.old_value is not null and new.new_value ? 'templateChanged')
      execute function discard_test_risk_notice_prior();
  `);
  try {
    const denied=await publish(next);
    assert.equal(denied.status,409,JSON.stringify(denied.body));
    assert.equal((await read()).body.latest.id,prior.id);
    assert.equal((await pool.query(`
      select 1 from audit_logs where action=$1 and organization_id=$2 and legal_entity_id=$3
        and new_value->>'sourceId'=$4 and new_value->'version'=$5::jsonb
    `,[action,scope.organizationId,scope.legalEntityId,sourceId,String(prior.version+1)])).rowCount,0);
  } finally {
    await pool.query('drop trigger discard_test_risk_notice_prior on audit_logs; drop function discard_test_risk_notice_prior()');
  }
  const published=await publish(next);
  assert.equal(published.status,201,JSON.stringify(published.body));
  const policy=published.body.latest;
  assert.deepEqual([policy.version,policy.effectiveFrom,policy.locale],[prior.version+1,effectiveFrom,'fr']);
  assert.deepEqual((await publish(next)).body,published.body);
  assert.equal((await publish({...next,locale:'de'})).status,409);
  await assertRiskNoticePolicyAudit({...target,policy,prior,changes:{
    managerChanged:false,financeChanged:false,templateChanged:true,
  }});
}
