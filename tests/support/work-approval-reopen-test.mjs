import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {runMigrations} from '../../server/migrate.mjs';
import {commercialFixture as f,withCommercialMigrationsThrough,migrateCommercialDatabase,withCommercialApi} from './commercial-drafting-test.mjs';
import {expectedMigrationsFrom} from './expected-migrations.mjs';
import {WORK_APPROVAL_BASE as base,seedWorkApproval,prepareStagedWork,adoptStagedPolicy,submitStagedWork,readApprovalOwner,stagedWorkEntries} from './work-approval-test.mjs';

export async function verifyWorkApprovalReopen({pool,databaseUrl}) {
  await withCommercialMigrationsThrough(226,rootDir=>runMigrations({pool,rootDir,logger:{log(){}}}));
  const {today,identities}=await seedWorkApproval(pool);
  const admin=identities.manager,worker=identities.first;
  await pool.query(`insert into role_permissions(role_name,permission_key,enabled) select 'Admin',permission,true
    from unnest(array['settings.manage','commercial.contracts.view']) permission on conflict do nothing`);
  await withCommercialApi({databaseUrl,identities},async({request})=>{
    const expect=async(pending,status)=>{const r=await pending;assert.equal(r.status,status,JSON.stringify(r.body));return r.body;};
    const approved=async(person,extra)=>{
      const {instance}=await submitStagedWork(request,person,today,extra);
      for(const identity of [admin,identities.second]){
        const {instance:current}=await expect(request(base+'/instances/'+instance.id),200);
        await expect(request(base+'/instances/'+instance.id+'/decisions',{method:'POST',identity,body:{
          expectedOwnerKey:await readApprovalOwner(request,identity),expectedSourceToken:current.sourceToken,
          expectedSequence:current.state.sequence,requestId:randomUUID(),decision:'Approved',reason:'Synthetic scope approval'}}),201);
      }
      return instance;
    };
    await prepareStagedWork(request,identities,today);
    await adoptStagedPolicy(request,identities,today);
    const instance=await approved(worker);
    const history=async()=>(await pool.query(`select
      (select to_jsonb(s) from work_submission_evidence s where s.id=$1) submission,
      (select to_jsonb(d) from work_submission_decisions d where d.submission_id=$1) decision,
      (select jsonb_agg(to_jsonb(t) order by sequence) from work_approval_transitions t where t.instance_id=$2) stages`,
      [instance.submissionId,instance.id])).rows[0];
    const storedEntries=async()=>(await pool.query('select to_jsonb(e) from timesheet_entries e where timesheet_id=$1 order by id',
      [instance.timesheetId])).rows;
    const originalHistory=await history(),originalEntries=await storedEntries();
    const sourcePath=base+'/instances/'+instance.id,policyPath=base+'/reopen-policy';
    const action=sourcePath+'/reopenings',inspect=async()=>(await expect(request(sourcePath+'/correction-evidence'),200)).correctionEvidence;
    assert.equal((await inspect()).policyAuthority,'unconfigured');
    assert.deepEqual((await migrateCommercialDatabase(pool)).applied,expectedMigrationsFrom('227_wos05_approved_work_reopen'));
    assert.deepEqual(await history(),originalHistory);
    assert.deepEqual(await expect(request(policyPath),200).then(x=>x.policy),null);
    assert.equal((await pool.query("select count(*)::int n from role_permissions where permission_key='timesheets.reopen_approved'")).rows[0].n,0);
    assert.equal((await expect(request(sourcePath+'/correction-evidence'),200)).correctionEvidence.reopen,undefined);
    await pool.query(`insert into role_permissions(role_name,permission_key,enabled) values('Admin','timesheets.reopen_approved',true)`);
    assert.equal((await inspect()).reopen.eligibility,'disabled');
    const owner=await readApprovalOwner(request,admin);
    const configure=(expectedLatestId,enabled)=>request(policyPath,{method:'POST',body:{
      expectedOwnerKey:owner,expectedLatestId,enabled,reason:'Synthetic legal entity correction control'}});
    const first=(await expect(configure(null,true),201)).policy;
    await expect(configure(null,true),409);
    const ready=(await inspect()).reopen;
    assert.equal(ready.eligibility,'eligible',JSON.stringify(await inspect()));
    assert.equal(ready.policyId,first.id);
    const command={expectedOwnerKey:owner,policyId:ready.policyId,inspectionKey:ready.inspectionKey,
      requestId:randomUUID(),reason:'Synthetic approved work correction'};
    const reopen=body=>request(action,{method:'POST',body});
    await expect(request(action,{method:'POST',identity:worker,body:{...command,expectedOwnerKey:await readApprovalOwner(request,worker)}}),403);
    await expect(request(action,{scope:{organizationId:f.organizationId,legalEntityId:'synthetic-unrelated'}}),403);
    await assert.rejects(pool.query("update timesheets set status='Draft' where id=$1",[instance.timesheetId]),{code:'WWP01'});
    const disabled=(await expect(configure(first.id,false),201)).policy;
    await expect(reopen(command),409);
    const current=(await expect(configure(disabled.id,true),201)).policy;
    const fresh=(await inspect()).reopen;
    assert.equal(fresh.policyId,current.id);
    assert.notEqual(fresh.inspectionKey,command.inspectionKey);
    const exact={...command,policyId:fresh.policyId,inspectionKey:fresh.inspectionKey};
    await pool.query(`create function refuse_test_work_reopen_audit() returns trigger language plpgsql as $$begin
      new.new_value:=new.new_value-'reopenId';return new;end $$;
      create trigger refuse_test_work_reopen_audit before insert on audit_logs for each row
      when(new.action='Reopen Approved Timesheet') execute function refuse_test_work_reopen_audit()`);
    try {
      await expect(reopen(exact),409);
      assert.deepEqual(await expect(request(action),200).then(x=>x.receipt),null);
      assert.equal((await pool.query('select status from timesheets where id=$1',[instance.timesheetId])).rows[0].status,'Approved');
    } finally {
      await pool.query('drop trigger refuse_test_work_reopen_audit on audit_logs;drop function refuse_test_work_reopen_audit()');
    }
    const concurrent=await Promise.all([reopen(exact),reopen(exact)]);
    assert.deepEqual(concurrent.map(r=>r.status).sort(),[200,201],JSON.stringify(concurrent.map(x=>x.body)));
    const receipt=concurrent[0].body.receipt;
    assert.deepEqual(concurrent[1].body.receipt,receipt);
    assert.deepEqual(await expect(request(action),200).then(x=>x.receipt),receipt);
    await expect(reopen({...exact,reason:'Different synthetic request material'}),409);
    const {rows:[header]}=await pool.query('select status,approved_by,approved_at,submitted_at from timesheets where id=$1',[instance.timesheetId]);
    assert.deepEqual(header,{status:'Draft',approved_by:null,approved_at:null,submitted_at:null});
    assert.deepEqual(await history(),originalHistory);
    assert.deepEqual(await storedEntries(),originalEntries);
    await expect(request(sourcePath+'/correction-evidence'),409);
    const revised=await submitStagedWork(request,worker,today,{entries:stagedWorkEntries(today,'2.5')});
    assert.equal(revised.instance.timesheetId,instance.timesheetId);
    assert.equal(revised.instance.submissionSequence,instance.submissionSequence+1);
    assert.equal(revised.instance.state.status,'Pending');
    assert.deepEqual(await history(),originalHistory);
    assert.deepEqual(await expect(reopen(exact),200).then(x=>x.receipt),receipt);

    const another=await approved(identities.correction);
    const anotherPath=base+'/instances/'+another.id;
    const open=(await expect(request(anotherPath+'/correction-evidence'),200)).correctionEvidence.reopen;
    assert.equal(open.eligibility,'eligible');
    await pool.query(`insert into reporting_periods(id,organization_id,legal_entity_id,code,name,starts_on,ends_on,status,frequency)
      values('synthetic-work-reopen-month',$1,$2,'SYN-REOPEN-MONTH','Synthetic closed month',$3,$3,'Submission Closed','Monthly')`,
      [f.organizationId,f.legalEntityId,today]);
    assert.equal((await expect(request(anotherPath+'/correction-evidence'),200)).correctionEvidence.reopen.eligibility,'period');
    await expect(request(anotherPath+'/reopenings',{method:'POST',body:{...exact,requestId:randomUUID(),inspectionKey:open.inspectionKey}}),409);
  });
}
