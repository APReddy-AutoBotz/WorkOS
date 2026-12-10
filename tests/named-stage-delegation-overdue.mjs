import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {commercialFixture as f, withCommercialDatabase, migrateCommercialDatabase, withCommercialApi} from './support/commercial-drafting-test.mjs';
import {prepareStagedWork, stagedDefinition, adoptStagedPolicy, submitStagedWork, readApprovalOwner} from './support/work-approval-test.mjs';
import {seedDelegationFixture, delegationDefinition, adoptDelegation, revokeDelegation, delegationOk, waitForDelegationStart} from './support/canonical-delegation-test.mjs';

await withCommercialDatabase(async ({pool,databaseUrl})=>{
  await migrateCommercialDatabase(pool);
  const fixture=await seedDelegationFixture(pool);
  const {identities:ids,today}=fixture;
  const employee='synthetic-linked-stage-delegate';
  await pool.query(`insert into employees(id,employee_id,name,email,designation,department,country,primary_country_director_id,status,organization_id,legal_entity_id)
    values ($1,$1,'Synthetic stage delegate','synthetic-stage@example.test','Consultant','Delivery','US','director-commercial','Active',$2,$3)`,
  [employee,f.organizationId,f.legalEntityId]);
  await pool.query('update users set employee_record_id=$1,employee_id=$1 where id=$2',[employee,ids.delegate.id]);
  await pool.query(`insert into teams_user_links (employee_id,teams_user_id,teams_tenant_id)
    values ($1,'synthetic-stage-delegate-link','synthetic-stage-tenant')`,[employee]);
  await withCommercialApi({databaseUrl,identities:ids,runBackgroundWorkers:true},async ({request})=>{
    const action='approval.action_required', overdue='approval.overdue_or_escalated';
    const channelPath='/api/notifications/approval-stage-channels/';
    for (const module of ['notifications','teams']) {
      delegationOk(await request('/api/organization-setup/module-releases/'+module,{method:'PUT',
        body:{enabled:true,expectedRevision:0,evidence:'Synthetic approval-stage rehearsal'}}),201);
    }
    const policy={
      expectedOrganizationId:f.organizationId,expectedLegalEntityId:f.legalEntityId,expectedRevision:0,
      mode:'Required',locale:'en-GB',subject:'Review the approvals workspace',
      body:'Open the signed-in workspace to check the retained approval notification.',
      reason:'Synthetic approval-stage channel policy',
    };
    const publish=(event,channel,body=policy,identity=ids.manager)=>
      request(channelPath+event+'/'+channel,{method:'PUT',body,identity});
    assert.equal((await publish(action,'Email',policy,ids.first)).status,403);
    assert.equal((await publish(action,'Email',{...policy,expectedLegalEntityId:f.otherLegalEntityId})).status,409);
    assert.equal((await publish('approval.completed','Email')).status,400);
    delegationOk(await publish(action,'Email'),201);
    delegationOk(await publish(overdue,'Email'),201);
    delegationOk(await publish(overdue,'Teams'),201);
    delegationOk(await publish(action,'Teams',{...policy,mode:'Optional'}),201);
    assert.equal(delegationOk(await request(channelPath+overdue)).policies.length,2);
    assert.deepEqual(delegationOk(await request('/api/notifications/protected-approval-channels')).policies,[]);
    await prepareStagedWork(request,ids,today);
    await adoptStagedPolicy(request,ids,today,{
      ...stagedDefinition(ids),stageDueMinutes:1,escalationUserId:ids.requester.id,
    });
    const cases=[
      {worker:ids.first,delegate:ids.delegate},
      {worker:ids.correction,delegate:ids.requester},
      {worker:ids.optional,delegate:ids.delegate,revoked:true},
    ];
    for(const row of cases){
      const definition=delegationDefinition(fixture,{
        workerIds:[row.worker.employeeRecordId],delegateUserId:row.delegate.id,sourceKinds:['Work'],
      });
      row.grant=delegationOk(await adoptDelegation(request,ids.manager,definition),201).delegation;
    }
    await waitForDelegationStart(cases.at(-1).grant.definition);
    for(const row of cases){
      row.instance=(await submitStagedWork(request,row.worker,today)).instance;
      assert.equal(row.instance.delegations[0].delegationId,row.grant.id);
      if(row.revoked)delegationOk(await revokeDelegation(request,ids.manager,row.grant.id),201);
    }
    const deliveries=async id=>(await pool.query(
      'select id,user_id,reasons from work_approval_overdue_inbox where instance_id=$1 order by user_id',[id])).rows;
    const channelReceipts=async id=>(await pool.query(`
      select d.account_id, d.channel, d.channel_decision, d.status, d.recipient_reasons, p.event_key,
        a.code, a.outcome
      from approval_stage_channel_deliveries d join approval_stage_channel_policies p on p.id=d.policy_id
      left join approval_stage_channel_attempts a on (a.delivery_id,a.attempt)=(d.id,d.attempt_count)
      where d.event_id like 'work-approval/'||$1::text||'/%'
      order by p.event_key,d.account_id,d.channel
    `,[id])).rows;
    const timeout=Date.now()+120_000;
    for(const row of cases){
      let rows=await deliveries(row.instance.id);
      while(!rows.length && Date.now()<timeout){
        await delay(1000);
        rows=await deliveries(row.instance.id);
      }
      const expected={[ids.manager.id]:['current_stage_approver'],[ids.requester.id]:['escalation_target']};
      if(!row.revoked)expected[row.delegate.id]=['current_stage_approver',...(expected[row.delegate.id]??[])];
      assert.equal(rows.length,Object.keys(expected).length);
      assert.deepEqual(Object.fromEntries(rows.map(r=>[r.user_id,r.reasons])),expected);
      const intents=await channelReceipts(row.instance.id);
      const overdueIntents=intents.filter(r=>r.event_key===overdue);
      for (const channel of ['Email','Teams']) {
        const receipts=overdueIntents.filter(r=>r.channel===channel);
        assert.deepEqual(Object.fromEntries(receipts.map(r=>[r.account_id,r.recipient_reasons])),expected);
        assert(receipts.every(r=>r.channel_decision==='Required'));
      }
      if(!row.revoked){
        const receipt=rows.find(r=>r.user_id===row.delegate.id);
        delegationOk(await revokeDelegation(request,ids.manager,row.grant.id),201);
        assert.deepEqual(await deliveries(row.instance.id),rows);
        const ack=delegationOk(await request('/api/v1/work-approvals/inbox/'+receipt.id+'/read',{
          method:'POST',identity:row.delegate,body:{expectedOwnerKey:await readApprovalOwner(request,row.delegate)},
        }));
        assert.equal(ack.notification.id,receipt.id);
        assert(ack.notification.readAt);
      }
    }
    const waitFor=(id,predicate)=>pollChannels(()=>channelReceipts(id),predicate);
    const accepted=await waitFor(cases[0].instance.id,rows=>rows.some(r=>
      r.account_id===ids.delegate.id && r.event_key===action && r.outcome==='Accepted'));
    assert.equal(accepted.filter(r=>r.account_id===ids.delegate.id && r.event_key===action && r.outcome==='Accepted').length,1);
    const optional=accepted.find(r=>r.account_id===ids.delegate.id && r.event_key===action && r.channel==='Teams');
    assert.equal(optional.channel_decision,'SuppressedPreference');
    const revoked=await waitFor(cases[2].instance.id,rows=>rows.some(r=>
      r.account_id===ids.delegate.id && r.event_key===action && r.code==='RECIPIENT_NOT_AUTHORIZED'));
    assert.equal(revoked.filter(r=>r.account_id===ids.delegate.id && r.event_key===overdue).length,0);
    const escalated=await waitFor(cases[0].instance.id,rows=>rows.some(r=>
      r.account_id===ids.delegate.id && r.event_key===overdue && r.channel==='Teams' && r.outcome==='Accepted'));
    assert.equal(escalated.filter(r=>
      r.account_id===ids.delegate.id && r.event_key===overdue && r.channel==='Teams' && r.outcome==='Accepted').length,1);
    const monitor=delegationOk(await request(channelPath+action+'/attempts'));
    assert(monitor.attempts.some(r=>r.outcome==='Accepted'));
  });
});

async function pollChannels(read, predicate) {
  const deadline=Date.now()+45_000;
  do {
    const rows=await read();
    if (predicate(rows)) return rows;
    await delay(500);
  } while (Date.now()<deadline);
  assert.fail('Timed out waiting for the scoped approval-stage delivery receipt.');
}

console.log('Work-stage Email and Teams accepted once, retained each current delegate, combined escalation reasons and excluded a revoked grant.');
