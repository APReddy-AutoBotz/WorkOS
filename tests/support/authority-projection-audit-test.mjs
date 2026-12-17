import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {recordAuditEvent} from '../../server/modules/audit/audit-record.mjs';

export async function verifyDirectOwnerLossAudit(pool, scope, entityType, entityId, cause) {
  const {rows}=await pool.query(`select user_id=session_user as direct_actor, active_role, source,
    organization_id, legal_entity_id, old_value, new_value, operation_id, correlation_id, reason
    from audit_logs where action='Record Commercial Owner Loss' and entity_type=$1 and entity_id=$2`,
  [entityType,entityId]);
  assert.equal(rows.length,1);
  const [record]=rows;
  assert.equal(record.direct_actor,true);
  assert.equal(record.source,'Database');
  assert.equal(record.organization_id,scope.organizationId);
  assert.equal(record.legal_entity_id,scope.legalEntityId);
  assert.equal(record.operation_id,`commercial-owner-loss/${entityType}/${entityId}`);
  assert.match(record.correlation_id,/^database-authority\/[0-9]+$/);
  assert.equal(record.reason,cause);
  assert.deepEqual(record.old_value,{authorityLossRecorded:false});
  assert.deepEqual(record.new_value,{authorityLossRecorded:true,cause});
}

export async function seedReviewerGenerationAccount(pool, scope) {
  const account=randomUUID();
  const worker='synthetic-reviewer-audit-worker';
  await pool.query(`insert into employees(id,employee_id,name,email,designation,department,country,primary_country_director_id,status,organization_id,legal_entity_id)
    values($1,$1,'Synthetic reviewer audit worker','reviewer-generation@example.test','Reviewer','Finance','US','director-commercial','Active',$2,$3)`,
  [worker,scope.organizationId,scope.legalEntityId]);
  await pool.query("insert into users(id,username,email,status) values($1,'synthetic-reviewer-audit-account','reviewer-generation-account@example.test','Active')",[account]);
  return {account,worker};
}

export async function verifyReviewerGenerationAudit(pool, scope, actor) {
  const {account,worker}=await seedReviewerGenerationAccount(pool,scope);
  const query=`select id,user_id,active_role,source,organization_id,legal_entity_id,old_value,new_value,correlation_id,
    user_id=session_user as direct_actor
    from audit_logs where action='Record Reviewer Identity Generation' and entity_id=$1 order by (new_value->>'generation')::int`;
  const evidence=async()=>(await pool.query(query,[account])).rows;
  const setLink=(client,employeeId)=>client.query('update users set employee_record_id=$1 where id=$2',[employeeId,account]);
  const request=()=>({user:{sub:actor.id,username:actor.username,activeRole:actor.role},organizationScope:scope,
    operationId:randomUUID(),correlationId:randomUUID()});
  const parent=(client,origin)=>recordAuditEvent(client,origin,{module:'Identity',action:'Record Worker Link',entityType:'User',
    entityId:account,oldValue:{linked:false},newValue:{linked:true},details:'Synthetic reviewer link change'});

  const client=await pool.connect();
  const linked=request();
  let parentId;
  try {
    await client.query('begin');
    await setLink(client,worker);
    await client.query('savepoint reviewer_link_audit');
    await parent(client,linked);
    await client.query('release savepoint reviewer_link_audit');
    const {rows:[root]}=await client.query(`select a.id,marker.transaction_key
      from audit_logs a join authority_audit_origins marker on marker.audit_id=a.id
      where a.operation_id=$1`,[linked.operationId]);
    parentId=root.id;
    assert.ok(root.transaction_key);
    await client.query('commit');

    const [first]=await evidence();
    assert.deepEqual([first.user_id,first.active_role,first.source,first.organization_id,first.legal_entity_id,first.correlation_id],
      [actor.id,actor.role,'Database',null,null,linked.correlationId]);
    assert.deepEqual(first.old_value,{generation:0,linkState:'Unlinked'});
    assert.deepEqual(first.new_value,{generation:1,linkState:'Linked',originOperationId:linked.operationId,originAuditId:parentId});
    await assert.rejects(client.query(`insert into authority_audit_origins(audit_id,transaction_key)
      values($1,authority_audit_transaction_key())`,[first.id]),{code:'23514'});
    await assert.rejects(client.query('update authority_audit_origins set transaction_key=$1 where audit_id=$2',
      [root.transaction_key,parentId]),/immutable/);

    await client.query('begin');
    await client.query(`create function refuse_test_reviewer_generation() returns trigger language plpgsql as $$
      begin raise exception 'Synthetic reviewer audit refusal'; end $$;
      create trigger refuse_test_reviewer_generation before insert on audit_logs for each row
      when (new.action='Record Reviewer Identity Generation') execute function refuse_test_reviewer_generation()`);
    await setLink(client,null);
    await assert.rejects(client.query('commit'),/Synthetic reviewer audit refusal/);
    assert.equal((await client.query('select employee_record_id from users where id=$1',[account])).rows[0].employee_record_id,worker);
    assert.equal((await evidence()).length,1);

    // Reusing the connection in a new transaction cannot reuse the application origin.
    await setLink(client,null);
    const [,second]=await evidence();
    assert.equal(second.direct_actor,true);
    assert.equal(second.source,'Database');
    assert.deepEqual(second.old_value,{generation:1,linkState:'Linked'});
    assert.deepEqual(second.new_value,{generation:2,linkState:'Unlinked'});
    assert.match(second.correlation_id,/^database-authority\/[0-9]+$/);

    await client.query('begin');
    await setLink(client,worker);
    await parent(client,request());
    await parent(client,request());
    await client.query('commit');
    const [,,third]=await evidence();
    assert.equal(third.direct_actor,true);
    assert.deepEqual(third.new_value,{generation:3,linkState:'Linked'},'Ambiguous operations must remain unattributed to a request');
    await client.query('begin');
    await setLink(client,null);
    const repeated=request();
    await parent(client,repeated);
    await parent(client,repeated);
    await client.query('commit');
    const [,,,fourth]=await evidence();
    assert.equal(fourth.user_id,actor.id);
    assert.equal(fourth.correlation_id,repeated.correlationId);
    assert.deepEqual(fourth.new_value,{generation:4,linkState:'Unlinked',originOperationId:repeated.operationId});
    assert((await evidence()).every(row=>!JSON.stringify(row).includes(worker)));
    await assert.rejects(client.query(`insert into invoice_reviewer_link_changes(account_id,generation,prior_linked,link_state)
      values($1,5,true,'Removed')`,[account]),{code:'TBE01'});
  } finally {
    await client.query('rollback').catch(()=>{});
    client.release();
  }
}
