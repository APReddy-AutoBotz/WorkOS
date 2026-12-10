import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {commercialFixture as f} from './commercial-drafting-test.mjs';
import {readApprovalOwner} from './work-approval-test.mjs';
import {ASSIGNMENT_APPROVAL_BASE as base, decideAssignment, proposeAssignment} from './assignment-approval-test.mjs';

const expectStatus = (response,status) => {
    assert.equal(response.status,status,JSON.stringify(response.body));
    return response.body;
};

export async function verifyAssignmentWithdrawals({pool,request,fx,source,policy,definition}) {
    const {requester,manager,second}=fx.identities;
    const ownerKey=await readApprovalOwner(request,requester);
    const inspect=(instance,identity=requester)=>request(base+'/instances/'+instance.id,{identity});
    const withdraw=(instance,body,identity=requester,scope)=>request(base+'/instances/'+instance.id+'/withdrawals',{
        method:'POST',identity,scope,body,
    });
    const command=instance=>({
        expectedOwnerKey:ownerKey,expectedSourceToken:instance.sourceToken,expectedSequence:instance.state.sequence,
        requestId:randomUUID(),reason:'Synthetic withdrawal before replacement review',
    });
    const receipt=async (instance,response,expectedSequence)=>{
        const {instance:withdrawn}=expectStatus(response,201);
        assert.deepEqual(withdrawn.state,{status:'Cancelled',sequence:expectedSequence,currentStage:null});
        assert.equal(withdrawn.canWithdraw,undefined);
        assert.equal(withdrawn.stageDeadline,undefined);
        const evidence=withdrawn.withdrawal;
        assert.equal(evidence.actorId,requester.id);
        assert.equal(evidence.activeRole,requester.role);
        assert.equal(evidence.id,(await pool.query('select id from assignment_approval_withdrawals where instance_id=$1',[instance.id])).rows[0].id);
        const {rows:[audit]}=await pool.query(`select user_id,active_role,operation_id,correlation_id,reason,old_value,new_value
          from audit_logs where action='Withdraw Assignment Proposal' and entity_id=$1`,[instance.id]);
        assert.deepEqual(audit,{
            user_id:requester.id,active_role:requester.role,
            operation_id:response.response.headers.get('x-operation-id'),correlation_id:response.response.headers.get('x-correlation-id'),
            reason:evidence.reason,old_value:{status:'Pending',sequence:expectedSequence,currentStage:expectedSequence},
            new_value:{status:'Cancelled',sequence:expectedSequence,currentStage:null,withdrawalId:evidence.id,sourceToken:instance.sourceToken},
        });
        assert.equal((await pool.query("select status from approval_records where entity_type='AssignmentProposal' and entity_id=$1",[instance.id])).rows[0].status,'Cancelled');
        return withdrawn;
    };

    const previous=await source();
    const material=expectStatus(await proposeAssignment(request,fx,previous,{},randomUUID()),201).instance;
    assert.equal(material.canWithdraw,true);
    assert.equal(expectStatus(await inspect(material,manager),200).instance.canWithdraw,undefined);
    expectStatus(await decideAssignment(request,manager,material),201);
    const pending=expectStatus(await inspect(material),200).instance;
    assert.equal(pending.state.sequence,1);
    assert.equal(pending.reviewerUnavailable,undefined);
    const w=command(pending);
    expectStatus(await withdraw(pending,{...w,expectedOwnerKey:await readApprovalOwner(request,second)},second),403);
    expectStatus(await withdraw(pending,w,requester,{organizationId:f.organizationId,legalEntityId:f.otherLegalEntityId}),403);
    expectStatus(await withdraw(pending,{...w,expectedSequence:0}),409);
    const sourceStart=pending.sourceToken.startsWith('0') ? '1' : '0';
    const staleSourceToken=sourceStart+pending.sourceToken.slice(1);
    expectStatus(await withdraw(pending,{...w,expectedSourceToken:staleSourceToken}),409);

    await pool.query(`create function synthetic_missing_assignment_withdrawal_audit() returns trigger language plpgsql as $$
      begin new.new_value := new.new_value - 'status'; return new; end $$;
      create trigger synthetic_missing_assignment_withdrawal_audit before insert on audit_logs
      for each row when (new.action='Withdraw Assignment Proposal')
      execute function synthetic_missing_assignment_withdrawal_audit()`);
    try {
        expectStatus(await withdraw(pending,w),409);
        assert.deepEqual(expectStatus(await inspect(pending),200).instance,pending);
        assert.equal((await pool.query('select count(*)::int n from assignment_approval_withdrawals where instance_id=$1',[pending.id])).rows[0].n,0);
    } finally {
        await pool.query('drop trigger synthetic_missing_assignment_withdrawal_audit on audit_logs; drop function synthetic_missing_assignment_withdrawal_audit()');
    }

    const accepted=await Promise.all([withdraw(pending,w),withdraw(pending,w)]);
    assert.deepEqual(accepted.map(r=>r.status).sort(),[200,201]);
    const retired=await receipt(pending,accepted.find(r=>r.status===201),1);
    assert.deepEqual(retired.transitions,pending.transitions);
    assert.deepEqual(expectStatus(accepted.find(r=>r.status===200),200).instance,retired);
    expectStatus(await withdraw(pending,{...w,reason:'Synthetic different content'}),409);
    expectStatus(await withdraw(pending,command(pending)),409);
    expectStatus(await decideAssignment(request,second,pending),409);
    assert.deepEqual(await source(),previous);
    assert.deepEqual(expectStatus(await inspect(pending),200).instance,retired);

    // Set up two earlier effective dates in the disposable fixture. Product policy
    // publication still requires a strictly increasing prospective UTC date.
    const agePolicy=async (id,days)=>{
        const client=await pool.connect();
        try {
            await client.query('begin');
            await client.query('alter table assignment_approval_policies disable trigger immutable_assignment_approval_policies');
            await client.query('update assignment_approval_policies set effective_from=$1::date-$2::int where id=$3',[fx.today,days,id]);
            await client.query('alter table assignment_approval_policies enable trigger immutable_assignment_approval_policies');
            await client.query('commit');
        } catch (error) {
            await client.query('rollback');
            throw error;
        } finally { client.release(); }
    };
    await agePolicy(policy.id,2);
    const publish = async (prior,stages) => expectStatus(await request(base+'/policies',{
        method:'POST',identity:manager,body:{
            expectedOwnerKey:await readApprovalOwner(request,manager),
            expectedLatestId:prior.id,effectiveFrom:fx.today,
            definition:{...definition,creationRequired:true,stageDueMinutes:60,stages},
            reason:'Synthetic effective assignment review policy',
        },
    }),201).policy;

    const oldPolicy=await publish(policy,definition.stages);
    await agePolicy(oldPolicy.id,1);
    const create=async (p,comment)=>expectStatus(await request(base+'/creations',{
        method:'POST',identity:requester,body:{
            expectedOwnerKey:ownerKey,expectedPolicyId:p.id,employeeId:f.ownerId,projectId:f.projectId,
            definition:{...retired.proposed,quantityExact:'1',comment},requestId:randomUUID(),reason:'Synthetic governed creation',
        },
    }),201).instance;

    const original=await create(oldPolicy,'Synthetic original creation');
    assert.equal(original.policy.id,oldPolicy.id);
    assert.equal((await pool.query('select count(*)::int n from assignment_leave_open_stage_clocks where instance_id=$1',[original.id])).rows[0].n,1);
    const race=await Promise.all([
        withdraw(original,command(original)),
        decideAssignment(request,manager,original),
    ]);
    assert.deepEqual(race.map(r=>r.status).sort(),[201,409]);
    let closed;
    if(race[0].status===201) {
        closed=await receipt(original,race[0],0);
    } else {
        const next=expectStatus(await inspect(original),200).instance;
        assert.equal(next.state.sequence,1);
        closed=await receipt(next,await withdraw(next,command(next)),1);
    }
    assert.equal((await pool.query('select count(*)::int n from assignment_leave_open_stage_clocks where instance_id=$1',[original.id])).rows[0].n,0);
    const overdue=expectStatus(await request(base+'/creation-instances?timing=overdue',{identity:requester}),200);
    assert.ok(!overdue.instances.some(x=>x.id===original.id));
    expectStatus(await decideAssignment(request,manager,original),409);
    expectStatus(await decideAssignment(request,second,closed),409);

    const currentSource=await source();
    const materialDefinition={...retired.proposed,quantityExact:currentSource.snapshot.quantityExact==='28'?'29':'28'};
    const materialBeforeLoss=expectStatus(await proposeAssignment(request,fx,currentSource,{definition:materialDefinition}),201).instance;
    const creationBeforeLoss=await create(oldPolicy,'Synthetic creation before reviewer loss');
    const priorOwner=await readApprovalOwner(request,second);
    const held=[];
    for (const item of [materialBeforeLoss,creationBeforeLoss]) {
        expectStatus(await decideAssignment(request,manager,item),201);
        const inspected=expectStatus(await inspect(item),200).instance;
        assert.equal(inspected.state.sequence,1);
        assert.equal(inspected.reviewerUnavailable,undefined);
        held.push(inspected);
    }
    const setReviewerScope=active=>pool.query(
        'update user_organization_scopes set active=$4 where user_id=$1 and organization_id=$2 and legal_entity_id=$3',
        [second.id,f.organizationId,f.legalEntityId,active]);
    assert.equal((await setReviewerScope(false)).rowCount,1);
    try {
        for (const item of held) {
            const path=base+(item.operationKind==='Creation'?'/creation-instances/':'/instances/')+item.id;
            const unavailable=expectStatus(await request(path,{identity:requester}),200).instance;
            assert(Date.parse(unavailable.stageDeadline.observedAt)>=Date.parse(item.stageDeadline.observedAt));
            assert.deepEqual(unavailable,{
                ...item,reviewerUnavailable:true,
                stageDeadline:{...item.stageDeadline,observedAt:unavailable.stageDeadline.observedAt},
            });
            const otherViewer=expectStatus(await request(path,{identity:manager}),200).instance;
            assert.equal(otherViewer.reviewerUnavailable,true);
            assert.equal(otherViewer.canWithdraw,undefined);
            expectStatus(await request(base+'/instances/'+item.id+'/decisions',{method:'POST',identity:second,body:{
                expectedOwnerKey:priorOwner,expectedSourceToken:item.sourceToken,expectedSequence:item.state.sequence,
                requestId:randomUUID(),decision:'Approved',reason:'Synthetic former assignment reviewer decision',
            }}),403);
            const withdrawn=await receipt(item,await withdraw(item,command(item)),1);
            assert.deepEqual(withdrawn.transitions,item.transitions);
            assert.equal(withdrawn.reviewerUnavailable,undefined);
            assert.deepEqual(expectStatus(await request(path,{identity:requester}),200).instance,withdrawn);
        }
        assert.deepEqual(await source(),currentSource);
        const replacedPolicy=await publish(oldPolicy,[definition.stages[0]]);
        const freshMaterial=expectStatus(await proposeAssignment(request,fx,await source(),{definition:materialDefinition}),201).instance;
        const replaced=await create(replacedPolicy,'Synthetic replacement creation');
        assert.notEqual(freshMaterial.id,materialBeforeLoss.id);
        assert.notEqual(replaced.id,creationBeforeLoss.id);
        for (const fresh of [freshMaterial,replaced]) {
            const inspected=expectStatus(await inspect(fresh),200).instance;
            assert.equal(inspected.policy.id,replacedPolicy.id);
            assert.equal(inspected.state.sequence,0);
            assert.equal(inspected.reviewerUnavailable,undefined);
            assert.deepEqual(inspected.transitions,[]);
            expectStatus(await decideAssignment(request,manager,fresh),201);
            const effective=expectStatus(await inspect(fresh),200).instance;
            assert.equal(effective.state.status,'Approved');
            assert.equal(effective.reviewerUnavailable,undefined);
            expectStatus(await withdraw(effective,command(effective)),409);
        }
        const {rows}=await pool.query('select id from project_allocations where id=any($1::text[])',
            [[original.assignmentId,creationBeforeLoss.assignmentId,replaced.assignmentId]]);
        assert.deepEqual(rows,[{id:replaced.assignmentId}]);
        assert.deepEqual(expectStatus(await inspect(original),200).instance,closed);
        assert.equal((await source()).snapshot.quantityExact,materialDefinition.quantityExact);
    } finally {
        await setReviewerScope(true);
    }
}
