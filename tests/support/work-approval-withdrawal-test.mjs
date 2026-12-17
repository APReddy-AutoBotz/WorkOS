import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {collectOverdueWorkStages,collectWorkStageReminders} from '../../server/modules/approvals/overdue-work.mjs';
import {readClosureWorkforceDependencies} from '../../server/modules/commercial-drafting/closure-workforce.mjs';
import {runMigrations} from '../../server/migrate.mjs';
import {commercialFixture as f,withCommercialMigrationsThrough,migrateCommercialDatabase,withCommercialApi} from './commercial-drafting-test.mjs';
import {WORK_APPROVAL_BASE as api,seedWorkApproval,stagedDefinition,prepareStagedWork,adoptStagedPolicy,submitStagedWork,readApprovalOwner} from './work-approval-test.mjs';
import {expectedMigrationsFrom} from './expected-migrations.mjs';

const expectStatus = (response,status) => {
    assert.equal(response.status,status,JSON.stringify(response.body));
    return response.body;
};

export async function verifyWorkApprovalWithdrawal({pool,databaseUrl}) {
    await withCommercialMigrationsThrough(220,rootDir=>runMigrations({pool,rootDir,logger:{log(){}}}));
    const {identities,today} = await seedWorkApproval(pool);
    const {first:requester,manager,second,locked} = identities;
    const diagnostics = [];
    await withCommercialApi({databaseUrl,identities,onServerError:line=>diagnostics.push(line)},async ({request})=>{
        await prepareStagedWork(request,identities,today);
        const definition={...stagedDefinition(identities),stageDueMinutes:60,reminderLeadMinutes:30};
        const policy=await adoptStagedPolicy(request,identities,today,definition);
        const projectWork={entries:[{project_id:f.projectId,work_type:'Project Work',category_code:'BILL',
            work_date:today,hours:'1.25',billable:true,remark:'Synthetic staged project work'}]};
        const submitProject=()=>submitStagedWork(request,requester,today,projectWork);
        const pendingReview=async(scope=f)=>
            (await readClosureWorkforceDependencies(pool,scope,[f.projectId])).pendingTimesheetApprovals;
        const {instance:original}=await submitProject();
        const beforeUpgradeLocked=await submitStagedWork(request,locked,today);
        assert.ok(original);
        assert.equal(original.canWithdraw,undefined);
        const route=(v,path='')=>api+'/instances/'+v.id+path;
        const inspect=async(v,identity=requester)=>expectStatus(await request(route(v),{identity}),200).instance;
        const decision=async(v,identity)=>request(route(v,'/decisions'),{method:'POST',identity,body:{
            expectedOwnerKey:await readApprovalOwner(request,identity),expectedSourceToken:v.sourceToken,
            expectedSequence:v.state.sequence,requestId:randomUUID(),decision:'Approved',reason:'Synthetic work stage approval',
        }});
        const first=expectStatus(await decision(original,manager),201).receipt;
        const prior=await inspect(original);
        assert.equal(prior.canWithdraw,undefined);
        assert.deepEqual(prior.transitions,[first]);
        const snapshot=()=>pool.query(`select w.*,(select row_to_json(s) from timesheets s where s.id=w.timesheet_id) as sheet,
            (select jsonb_agg(e order by e.id) from timesheet_entries e where e.timesheet_id=w.timesheet_id) as entries,
            (select row_to_json(a) from approval_records a where a.entity_type='Timesheet' and a.entity_id=w.timesheet_id::text) as approval,
            (select jsonb_agg(t order by t.sequence) from work_approval_transitions t where t.instance_id=w.id) as transitions,
            (select jsonb_agg(e order by e.id) from work_approval_events e where e.instance_id=w.id) as events,
            (select row_to_json(s) from work_submission_evidence s where s.id=w.submission_id) as submission
            from work_approval_instances w where w.id=$1`,[original.id]).then(r=>r.rows[0]);
        const upgradeOriginal=await snapshot();
        assert.equal(await pendingReview(),true,'a pending stage blocks closure before the withdrawal migration');
        assert.deepEqual((await migrateCommercialDatabase(pool)).applied,expectedMigrationsFrom('221_wos05_work_approval_withdrawal'));
        assert.deepEqual(await snapshot(),upgradeOriginal);
        assert.deepEqual((await migrateCommercialDatabase(pool)).applied,[]);
        const active=await inspect(original);
        assert.equal(active.canWithdraw,true);
        assert.deepEqual(active.transitions,prior.transitions);
        const requesterOwner=await readApprovalOwner(request,requester);
        const command=(v,expectedOwnerKey=requesterOwner)=>({
            expectedOwnerKey,expectedSourceToken:v.sourceToken,expectedSequence:v.state.sequence,
            requestId:randomUUID(),reason:'Synthetic requester withdrawal for updated reviewer',
        });
        const withdraw=(v,body,identity=requester,scope)=>request(route(v,'/withdrawals'),{method:'POST',identity,body,scope});
        const cmd=command(active);
        expectStatus(await withdraw(active,{...cmd,expectedOwnerKey:await readApprovalOwner(request,second)},second),403);
        await pool.query("insert into user_roles(user_id,role_id) select $1,id from roles where name='Admin'",[requester.id]);
        const requesterAsAdmin={...requester,role:'Admin'};
        const otherRoleOwner=await readApprovalOwner(request,requesterAsAdmin);
        expectStatus(await withdraw(active,{...cmd,expectedOwnerKey:otherRoleOwner},requesterAsAdmin),403);
        expectStatus(await withdraw(active,{...cmd,expectedSequence:0}),409);
        const staleSourceToken=(active.sourceToken.startsWith('0')?'1':'0')+active.sourceToken.slice(1);
        expectStatus(await withdraw(active,{...cmd,expectedSourceToken:staleSourceToken}),409);
        expectStatus(await withdraw(active,cmd,requester,{organizationId:f.organizationId,legalEntityId:f.otherLegalEntityId}),403);
        assert.deepEqual(await snapshot(),upgradeOriginal);

        await pool.query(`create function synthetic_refuse_work_withdrawal_audit() returns trigger language plpgsql as $$
          begin new.new_value:=new.new_value-'timesheetStatus'; return new; end $$;
          create trigger synthetic_refuse_work_withdrawal_audit before insert on audit_logs
          for each row when (new.action='Withdraw Work Approval') execute function synthetic_refuse_work_withdrawal_audit()`);
        try {
            expectStatus(await withdraw(active,cmd),409);
            assert.deepEqual(await snapshot(),upgradeOriginal);
        } finally {
            await pool.query('drop trigger synthetic_refuse_work_withdrawal_audit on audit_logs; drop function synthetic_refuse_work_withdrawal_audit()');
        }

        assert.equal(await pendingReview(),true,'failed withdrawal must still block project closure');
        assert.equal(await pendingReview({...f,legalEntityId:f.otherLegalEntityId}),false);
        await pool.query("update users set status='Inactive' where id=$1",[second.id]);
        const results = await Promise.all([withdraw(active,cmd),withdraw(active,cmd)]);
        await pool.query("update users set status='Active' where id=$1",[second.id]);
        assert.deepEqual(results.map(r=>r.status).sort(),[200,201]);
        const withdrawal=results.find(r=>r.status===201), {instance:cancelled}=withdrawal.body;
        const {withdrawal:receipt}=cancelled;
        assert.deepEqual(cancelled.state,{status:'Cancelled',sequence:1,currentStage:null});
        assert.equal(cancelled.source.currentHeaderStatus,'Rejected');
        assert.deepEqual(cancelled.source.entries,prior.source.entries);
        assert.deepEqual(cancelled.transitions,prior.transitions);
        assert.equal(receipt.actorId,requester.id);
        assert.equal(receipt.activeRole,requester.role);
        assert.equal(receipt.requestId,cmd.requestId);
        assert.equal(receipt.operationId,withdrawal.response.headers.get('x-operation-id'));
        assert.deepEqual(results.find(r=>r.status===200).body,{...withdrawal.body,replayed:true});
        expectStatus(await withdraw(active,{...cmd,reason:'Synthetic changed withdrawal reason'}),409);
        expectStatus(await decision(active,second),409);
        const persisted=await snapshot();
        assert.deepEqual(persisted.events,upgradeOriginal.events);
        assert.deepEqual(persisted.submission,upgradeOriginal.submission);
        assert.deepEqual(persisted.entries,upgradeOriginal.entries);
        assert.equal(persisted.approval.status,'Cancelled');
        assert.equal(persisted.approval.due_at,null);
        assert.equal(persisted.sheet.status,'Rejected');
        assert.equal(await pendingReview(),false,'withdrawn work must no longer block project closure as a pending review');
        const {rows:history}=await pool.query('select status,actor_id,active_role,operation_id,reason from work_submission_decisions where submission_id=$1',[original.submissionId]);
        assert.deepEqual(history,[{status:'Cancelled',actor_id:requester.id,active_role:requester.role,operation_id:receipt.operationId,reason:cmd.reason}]);
        const {rows:audit}=await pool.query(`select source,user_id,active_role,operation_id,correlation_id,reason,old_value,new_value
            from audit_logs where entity_type='WorkApprovalInstance' and entity_id=$1 and action='Withdraw Work Approval'`,[original.id]);
        assert.deepEqual(audit,[{source:'Web',user_id:requester.id,active_role:requester.role,operation_id:receipt.operationId,
            correlation_id:withdrawal.response.headers.get('x-correlation-id'),reason:cmd.reason,
            old_value:{status:'Pending',sequence:1,currentStage:1},
            new_value:{status:'Cancelled',sequence:1,currentStage:null,withdrawalId:receipt.id,sourceToken:original.sourceToken,
                submissionId:original.submissionId,timesheetStatus:'Rejected'}}]);
        const latest=expectStatus(await request(api+'/instances?current=true&timesheetId='+original.timesheetId,{identity:requester}),200);
        assert.deepEqual(latest.instances,[{...cancelled,source:null}]);
        await collectWorkStageReminders(pool);
        await collectOverdueWorkStages(pool);
        assert.equal((await pool.query('select from work_approval_reminder_candidates where instance_id=$1',[original.id])).rowCount,0);
        await assert.rejects(pool.query(`insert into work_approval_overdue_stages(instance_id,stage,due_at)
            select instance_id,stage,due_at from work_approval_timed_stages where instance_id=$1 and stage=1`,[original.id]),{code:'WGA05'});

        // Two effective dates in one test day need a synthetic earlier fixture policy.
        const client=await pool.connect();
        try {
            await client.query('begin');
            await client.query('alter table work_approval_policy_versions disable trigger immutable_work_approval_policy_versions');
            await client.query('update work_approval_policy_versions set effective_from=$1::date-1 where id=$2',[today,policy.id]);
            await client.query('alter table work_approval_policy_versions enable trigger immutable_work_approval_policy_versions');
            await client.query('commit');
        } finally {await client.query('rollback');client.release();}
        const replacementPolicy=expectStatus(await request(api+'/policies',{method:'POST',identity:manager,body:{
            expectedOwnerKey:await readApprovalOwner(request,manager),expectedLatestId:policy.id,effectiveFrom:today,
            definition:{...definition,stages:[...definition.stages].reverse()},reason:'Synthetic replacement reviewer order',
        }}),201).policy;
        const {instance:replacement}=await submitProject();
        assert.equal(await pendingReview(),true,'the replacement review on the same timesheet must block closure');
        assert.equal(replacement.timesheetId,original.timesheetId);
        assert.equal(replacement.submissionSequence,2);
        assert.equal(replacement.policy.id,replacementPolicy.id);
        assert.equal(replacement.policy.stages[0].userId,second.id);
        expectStatus(await decision(replacement,manager),403);

        const race=await Promise.all([withdraw(replacement,command(replacement)),decision(replacement,second)]);
        assert.deepEqual(race.map(r=>r.status).sort(),[201,409]);
        if(race[0].status===201) {
            assert.equal(race[0].body.instance.state.status,'Cancelled');
            expectStatus(await decision(replacement,second),409);
        } else {
            const stageTwo=await inspect(replacement);
            assert.equal(stageTwo.state.sequence,1);
            expectStatus(await decision(stageTwo,manager),201);
            const approved=await inspect(replacement);
            assert.equal(approved.state.status,'Approved');
            expectStatus(await withdraw(approved,command(approved)),409);
        }
        assert.equal(await pendingReview(),false,'finished replacement must not revive the withdrawn review');
        const old=await inspect(original);
        assert.equal(old.source.isCurrentSubmission,false);
        assert.deepEqual(old.withdrawal,receipt);
        const replay=expectStatus(await withdraw(active,cmd),200);
        assert.deepEqual(replay.instance.withdrawal,receipt);
        assert.equal(replay.instance.source.isCurrentSubmission,false);
        const pendingLocked=await inspect(beforeUpgradeLocked.instance,locked);
        const lockCommand=command(pendingLocked,await readApprovalOwner(request,locked));
        await pool.query(`update reporting_periods set status='Submission Closed' where organization_id=$1
            and legal_entity_id=$2 and starts_on<=$3 and ends_on>=$3`,[f.organizationId,f.legalEntityId,today]);
        const unavailable=expectStatus(await withdraw(pendingLocked,lockCommand,locked),409);
        assert.equal(unavailable.error.code,'REPORTING_PERIOD_CLOSED');
        assert.equal((await inspect(pendingLocked,locked)).source.currentHeaderStatus,'Submitted');
        assert.equal((await pool.query('select from work_approval_withdrawals where instance_id=$1',[pendingLocked.id])).rowCount,0);
    }).catch(error=>{console.error('Synthetic work withdrawal diagnostic:',diagnostics.join('').slice(-3500));throw error;});
}
