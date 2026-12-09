import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {runMigrations} from '../../server/migrate.mjs';
import {commercialFixture as f,withCommercialMigrationsThrough,migrateCommercialDatabase,withCommercialApi} from './commercial-drafting-test.mjs';
import {expectedMigrationsFrom} from './expected-migrations.mjs';
import {WORK_APPROVAL_BASE as base,seedWorkApproval,prepareStagedWork,adoptStagedPolicy,stagedDefinition,submitStagedWork,readApprovalOwner} from './work-approval-test.mjs';

export async function verifyWorkStageReassignment({pool,databaseUrl}) {
  await withCommercialMigrationsThrough(227,rootDir=>runMigrations({pool,rootDir,logger:{log(){}}}));
  const {today,identities:ids}=await seedWorkApproval(pool);
  const manager=ids.manager,previousReviewer=ids.second,worker=ids.first,replacement=ids.requester;
  await withCommercialApi({databaseUrl,identities:ids},async({request})=>{
    const expect=async(pending,status)=>{const r=await pending;assert.equal(r.status,status,JSON.stringify(r.body));return r.body;};
    await prepareStagedWork(request,ids,today);
    const policy=await adoptStagedPolicy(request,ids,today,{...stagedDefinition(ids),stageDueMinutes:90,
      reminderLeadMinutes:30,escalationUserId:manager.id});
    const {instance}=await submitStagedWork(request,worker,today);
    const path=base+'/instances/'+instance.id,action=path+'/reassignments';
    const owner=await readApprovalOwner(request,manager);
    const previousOwner=await readApprovalOwner(request,previousReviewer);
    const replacementOwner=await readApprovalOwner(request,replacement);
    const decision=(identity,ownerKey,expectedSequence,extra={})=>request(path+'/decisions',
      {method:'POST',identity,body:{expectedOwnerKey:ownerKey,expectedSourceToken:instance.sourceToken,
        expectedSequence,requestId:randomUUID(),decision:'Approved',reason:'Synthetic stage decision',...extra}});
    await expect(decision(manager,owner,0),201);
    const pendingSource=async()=>(await pool.query(`select (select to_jsonb(s) from timesheets s where s.id=$1) header,
      (select to_jsonb(w) from work_submission_evidence w where w.id=$2) source,
      (select to_jsonb(d) from work_approval_transitions d where d.instance_id=$3 and d.sequence=1) first_decision,
      (select to_jsonb(p) from work_approval_policy_versions p where p.id=$4) policy,
      (select due_at from work_approval_timed_stages where instance_id=$3 and stage=1) due,
      (select jsonb_agg(to_jsonb(r) - 'reassignment_id' - 'reassigned_at' order by r.id)
        from work_approval_recipients r join work_approval_events e on e.id=r.event_id
        where e.instance_id=$3 and e.stage=1 and e.event_key='approval.action_required' and r.user_id=$5) original_recipients`,
      [instance.timesheetId,instance.submissionId,instance.id,policy.id,previousReviewer.id])).rows[0];
    const before=await pendingSource();
    assert(before.first_decision && before.due && before.original_recipients?.length===1);
    assert.deepEqual((await migrateCommercialDatabase(pool)).applied,expectedMigrationsFrom('228_wos05_work_stage_reassignment'));
    assert.deepEqual(await pendingSource(),before);
    const inspect=async()=>(await expect(request(action),200)).inspection;
    assert.deepEqual(await inspect().then(x=>[x.reviewerId,x.reviewerAvailable,x.canReassign,x.candidates]),[previousReviewer.id,true,false,[]]);
    const command={expectedOwnerKey:owner,expectedSourceToken:instance.sourceToken,expectedSequence:1,expectedPriorId:null,
      requestId:randomUUID(),reviewerId:replacement.id,reason:'Synthetic pending reviewer lost access'};
    const assign=body=>request(action,{method:'POST',body});
    await expect(assign(command),409);
    await pool.query('update user_organization_scopes set active=false where user_id=$1 and organization_id=$2 and legal_entity_id=$3',
      [previousReviewer.id,f.organizationId,f.legalEntityId]);
    await expect(request(action,{identity:worker}),403);
    await expect(request(action,{scope:{organizationId:f.organizationId,legalEntityId:'synthetic-unrelated'}}),403);
    const options=await inspect();
    assert.equal(options.reviewerRole,'Admin');
    assert(options.canReassign && options.candidates.some(c=>c.id===replacement.id));
    assert(!options.candidates.some(c=>c.id===worker.id||c.id===manager.id||c.id===previousReviewer.id));
    await expect(assign({...command,expectedSequence:0}),409);
    await expect(assign({...command,reviewerId:manager.id}),403);
    await pool.query(`create function refuse_test_reassignment_audit() returns trigger language plpgsql as $$begin
        new.new_value:=new.new_value-'recipientId';return new;end $$;
      create trigger refuse_test_reassignment_audit before insert on audit_logs for each row
      when(new.action='Reassign Work Approval Stage') execute function refuse_test_reassignment_audit()`);
    try {
      await expect(assign(command),409);
      assert.equal((await pool.query('select count(*)::int n from work_approval_reassignments')).rows[0].n,0);
      assert.equal((await inspect()).reviewerId,previousReviewer.id);
      assert.deepEqual(await pendingSource(),before);
    } finally{
      await pool.query('drop trigger refuse_test_reassignment_audit on audit_logs;drop function refuse_test_reassignment_audit()');
    }
    const attempts=await Promise.all([assign(command),assign(command)]);
    assert.deepEqual(attempts.map(r=>r.status).sort(),[200,201],JSON.stringify(attempts.map(r=>r.body)));
    const receipt=attempts[0].body.receipt;
    assert.deepEqual(attempts[1].body.receipt,receipt);
    assert.equal(receipt.reviewerId,replacement.id);
    assert.equal(receipt.previousReviewerId,previousReviewer.id);
    assert.equal(receipt.stage,1);
    assert.deepEqual(await pendingSource(),before);
    await expect(assign({...command,reason:'Different synthetic reassignment reason'}),409);
    const newInbox=await expect(request(base+'/inbox',{identity:replacement}),200);
    const handoff=newInbox.notifications.find(n=>n.id===receipt.recipientId);
    assert.equal(handoff?.instanceId,instance.id);
    assert.equal(handoff.eventKey,'approval.action_required');
    assert.equal(handoff.channelDecision,'Required');
    await expect(request(base+'/inbox/'+handoff.id+'/read',{method:'POST',identity:replacement,body:{expectedOwnerKey:replacementOwner}}),200);
    const timed=await pool.query('select approver_id,due_at from work_approval_timed_stages where instance_id=$1 and stage=1',[instance.id]);
    assert.equal(timed.rows[0].approver_id,replacement.id);
    assert.equal(timed.rows[0].due_at.toISOString(),before.due.toISOString());
    assert.deepEqual((await pool.query('select recipient_id from work_approval_reminder_candidates where instance_id=$1 and stage=1',
      [instance.id])).rows,[{recipient_id:receipt.recipientId}]);
    await pool.query('update user_organization_scopes set active=true where user_id=$1 and organization_id=$2 and legal_entity_id=$3',
      [previousReviewer.id,f.organizationId,f.legalEntityId]);
    await expect(decision(previousReviewer,previousOwner,1,{expectedReassignmentId:receipt.id}),403);
    await expect(decision(replacement,replacementOwner,1),409);
    const final=await expect(decision(replacement,replacementOwner,1,{expectedReassignmentId:receipt.id}),201);
    assert.equal(final.receipt.actorId,replacement.id);
    assert.equal(final.receipt.outcome.status,'Approved');
    const original=await pendingSource();
    assert.deepEqual(original.source,before.source);
    assert.deepEqual(original.first_decision,before.first_decision);
    assert.deepEqual(original.policy,before.policy);
    assert.deepEqual(original.original_recipients,before.original_recipients);
    assert.equal(original.header.status,'Approved');
    const latest=await expect(request(path),200);
    assert.deepEqual(latest.instance.reassignments,[receipt]);
    await expect(assign({...command,requestId:randomUUID(),expectedPriorId:receipt.id}),409);
    await expect(assign(command),200);
  });
}
