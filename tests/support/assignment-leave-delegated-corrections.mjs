import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {adoptDelegation,createAssignmentDelegationSources,decideDelegationInstance,delegationDefinition,delegationOk,
  prepareDelegationInputs,readDelegationInstance,revokeDelegation,seedDelegationFixture,waitForDelegationStart} from './canonical-delegation-test.mjs';
import {commercialFixture as scope,migrateCommercialDatabase,withCommercialApi,withCommercialDatabase} from './commercial-drafting-test.mjs';
import {createLeave} from './leave-approval-test.mjs';
import {WORK_APPROVAL_BASE} from './work-approval-test.mjs';

const correctionKey='approval.rejected_or_correction_required';

export async function verifyAssignmentLeaveDelegatedCorrections() {
  await withCommercialDatabase(async ({pool,databaseUrl})=>{
    await migrateCommercialDatabase(pool);
    const fixture=await seedDelegationFixture(pool);
    const ids=fixture.identities;
    const requesterWorker='synthetic-assignment-correction-requester';
    await pool.query(`insert into employees(id,employee_id,name,email,designation,department,country,primary_country_director_id,status,organization_id,legal_entity_id)
      values($1,$1,'Synthetic correction requester',$2,'Planner','Delivery','US','director-commercial','Active',$3,$4)`,
    [requesterWorker,`${requesterWorker}@example.test`,scope.organizationId,scope.legalEntityId]);
    await pool.query('update users set employee_record_id=$2,employee_id=$2 where id=$1',[ids.requester.id,requesterWorker]);
    Object.assign(ids.requester,{employeeRecordId:requesterWorker,employeeId:requesterWorker});

    const deliveries=[];
    await withCommercialApi({enableLeave:true,databaseUrl,identities:ids},async ({request})=>{
      const inputs=await prepareDelegationInputs(request,fixture);
      delegationOk(await request('/api/organization-setup/module-releases/notifications',{method:'PUT',body:{
        enabled:true,expectedRevision:0,evidence:'Synthetic assignment and leave correction transport rehearsal',
      }}),201);
      delegationOk(await request('/api/notifications/protected-approval-channels/Email',{method:'PUT',body:{
        expectedOrganizationId:scope.organizationId,expectedLegalEntityId:scope.legalEntityId,expectedRevision:0,
        mode:'Required',locale:'en-US',subject:'Synthetic correction notice',body:'Open the signed-in workspace to review your notice.',
        reason:'Synthetic assignment and leave correction rehearsal',
      }}),201);
      const definition=delegationDefinition(fixture,{sourceKinds:['Creation','Leave','Material'],workerIds:[scope.ownerId]});
      const {delegation}=delegationOk(await adoptDelegation(request,ids.manager,definition),201);
      await waitForDelegationStart(delegation.definition);
      const sources=await createAssignmentDelegationSources(request,fixture,inputs);
      sources.push(['Leave',(await createLeave(request,fixture)).instance]);
      const decisionEvidence=[];
      const inbox=async identity=>delegationOk(await request(`${WORK_APPROVAL_BASE}/inbox`,{identity})).notifications;

      for (const [kind,instance] of sources) {
        const [binding]=instance.delegations;
        assert.equal(binding.delegationId,delegation.id,kind);
        assert.equal(binding.eligible,true,kind);
        const requestId=randomUUID();
        const reject=()=>decideDelegationInstance(request,ids.delegate,kind,instance,'Rejected',requestId);
        const {receipt}=delegationOk(await reject(),201);
        assert.equal(receipt.actorId,ids.delegate.id,kind);
        assert.equal(receipt.delegationBindingId,binding.id,kind);
        assert.equal(receipt.outcome.status,'Rejected',kind);
        assert.deepEqual(delegationOk(await reject()).receipt,receipt);
        decisionEvidence.push({kind,instanceId:instance.id,receipt});

        const leave=kind==='Leave';
        const expected=leave?[[ids.reader,['affected_worker','requester']]]:
          [[ids.requester,['requester']],[ids.reader,['affected_worker']]];
        const sourceKind=leave?'Leave':'Assignment';
        const rows=(await pool.query(`select id,account_id,event_id,in_app_recipient_id,operation_id,recipient_reasons,channel_decision,status
          from protected_approval_channel_deliveries where source_kind=$1 and operation_id=$2 and channel='Email'`,
        [sourceKind,receipt.operationId])).rows;
        assert.equal(rows.length,expected.length,kind);
        assert.equal(new Set(rows.map(row=>row.event_id)).size,1,kind);
        for (const [identity,reasons] of expected) {
          const matches=(await inbox(identity)).filter(n=>n.instanceId===instance.id&&n.eventKey===correctionKey);
          assert.equal(matches.length,1,kind);
          const [notice]=matches;
          assert.deepEqual(notice.reasons,reasons,kind);
          assert.equal(notice.operationId,receipt.operationId,kind);
          assert.equal(notice.channelDecision,'Required',kind);
          const projection=rows.find(row=>row.account_id===identity.id);
          assert(projection,kind);
          assert.deepEqual(projection,{id:projection.id,account_id:identity.id,event_id:notice.eventId,
            in_app_recipient_id:notice.id,operation_id:notice.operationId,recipient_reasons:reasons,
            channel_decision:'Required',status:'Pending'},kind);
          deliveries.push(projection.id);
        }
        assert(!(await inbox(ids.delegate)).some(n=>n.instanceId===instance.id&&n.eventKey===correctionKey),kind);
      }
      delegationOk(await revokeDelegation(request,ids.manager,delegation.id),201);
      for (const {kind,instanceId,receipt} of decisionEvidence) {
        const history=await readDelegationInstance(request,kind,instanceId,ids.manager);
        assert.equal(history.transitions[0].id,receipt.id,kind);
        assert.equal(history.transitions[0].actorId,ids.delegate.id,kind);
        assert.equal(history.transitions[0].delegationBindingId,receipt.delegationBindingId,kind);
        assert(history.delegations[0].revokedAt,kind);
      }
    });

    await withCommercialApi({enableLeave:true,databaseUrl,identities:ids,runBackgroundWorkers:true},async ()=>{
      const deadline=Date.now()+68000;
      let attempts;
      do {
        ({rows:attempts}=await pool.query(`select d.id,d.status,a.attempt,a.provider,a.outcome
          from protected_approval_channel_deliveries d left join protected_approval_channel_attempts a on a.delivery_id=d.id
          where d.id=any($1::uuid[]) order by d.id,a.attempt`,[deliveries]));
        if (attempts.length===deliveries.length&&attempts.every(row=>row.status==='Accepted')) break;
        await delay(300);
      } while (Date.now()<deadline);
      assert.deepEqual(attempts,[...deliveries].sort().map(id=>({id,status:'Accepted',attempt:1,provider:'mock',outcome:'Accepted'})));
    });
    console.log('Delegated assignment creation, material change and leave corrections retained their required recipients and accepted mock Emails.');
  });
}
