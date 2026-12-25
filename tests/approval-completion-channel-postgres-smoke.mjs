import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {runMigrations} from '../server/migrate.mjs';
import {readChannelHealth} from '../server/delivery-health.mjs';
import {processApprovalCompletionQueueRecovery} from '../server/modules/notifications/protected-approval-channel-worker.mjs';
import {enqueueApprovalNoticeChannels} from '../server/modules/notifications/protected-approval-channel-queue.mjs';
import {expectedMigrationsFrom} from './support/expected-migrations.mjs';
import {
  commercialFixture as scope, migrateCommercialDatabase, withCommercialApi, withCommercialDatabase, withCommercialMigrationsThrough,
} from './support/commercial-drafting-test.mjs';
import {
  WORK_APPROVAL_BASE, adoptStagedPolicy, prepareStagedWork, seedWorkApproval, submitStagedWork,
  workApprovalWorkers,
} from './support/work-approval-test.mjs';

const key = 'approval.completed';
const settings = '/api/notifications/approval-completion-channels/' + key;
const privateReason = 'Synthetic private approval evidence';
const preRecoveryMigration = '171_wos07_informational_digests';
const recoveryMigration = '172_wos07_approval_completion_queue_recovery';
const ok = (response, status = 200) => {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body;
};

await withCommercialDatabase(async ({pool, databaseUrl}) => {
  await withCommercialMigrationsThrough(168,rootDir => runMigrations({pool,rootDir,logger:{log(){}}}));
  const {identities: ids, today} = await seedWorkApproval(pool);
  await pool.query(`insert into user_permission_grants(user_id,permission_key)
    values($1,'settings.manage') on conflict do nothing`, [ids.manager.id]);

  const deliveries = async instanceId => (await pool.query(`select d.account_id,d.channel,d.channel_decision,d.status,
    d.id,d.recipient_reasons,d.operation_id,d.canonical_template_id,d.canonical_locale,
    r.user_id,r.reasons,r.template_id,r.locale,a.outcome,a.code
    from approval_completion_channel_deliveries d
    join approval_completion_channel_sources r on (r.source_kind,r.recipient_id)=(d.source_kind,d.in_app_recipient_id)
    left join approval_completion_channel_attempts a on a.delivery_id=d.id
    where r.source_id=$1 order by d.account_id,d.channel`, [instanceId])).rows;
  const evidence = async instanceId => (await pool.query(`select e.id,e.operation_id,r.user_id,r.in_app,r.channel_decision
    from work_approval_events e join work_approval_recipients r on r.event_id=e.id
    where e.instance_id=$1 and e.event_key=$2 order by r.user_id`, [instanceId,key])).rows;

  const recoveryState = async failureId => (await pool.query(`
    select attempts,status,next_attempt_at from approval_completion_queue_recovery_state where id=$1
  `,[failureId])).rows[0];
  async function makeRecoveryDue(failureId) {
    const client = await pool.connect();
    try {
      await client.query('begin');
      await client.query('alter table approval_completion_queue_recovery_attempts disable trigger retain_approval_completion_queue_recovery_attempt');
      await client.query(`update approval_completion_queue_recovery_attempts
        set attempted_at=clock_timestamp()-interval '1 day' where failure_id=$1`,[failureId]);
      await client.query('alter table approval_completion_queue_recovery_attempts enable trigger retain_approval_completion_queue_recovery_attempt');
      await client.query('commit');
    } catch (error) {
      await client.query('rollback');
      throw error;
    } finally {
      client.release();
    }
  }

  let opted, withdrawn, revoked, failed, retainedFailure, failureId;
  await withCommercialApi({databaseUrl, identities:ids}, async ({request}) => {
    for (const module of ['notifications','teams']) {
      ok(await request('/api/organization-setup/module-releases/' + module, {
        method:'PUT', body:{enabled:true,expectedRevision:0,evidence:'Synthetic release'},
      }),201);
    }
    await prepareStagedWork(request, ids, today);
    await adoptStagedPolicy(request, ids, today);
    const decide = async (instanceId, identity, decision = 'Approved') => {
      const path = WORK_APPROVAL_BASE + '/instances/' + instanceId;
      const {ownerKey,instance} = ok(await request(path,{identity}));
      const command = {expectedOwnerKey:ownerKey,expectedSourceToken:instance.sourceToken,
        expectedSequence:instance.state.sequence,requestId:randomUUID(),decision,reason:privateReason};
      const send = () => request(path + '/decisions',{method:'POST',identity,body:command});
      ok(await send(),201);
      return send;
    };
    const pass = async (instanceId) => {
      await decide(instanceId,ids.manager);
      assert.deepEqual(await deliveries(instanceId),[]);
      return decide(instanceId,ids.second);
    };
    const create = async (identity, extra) => (await submitStagedWork(request,identity,today,extra)).instance.id;
    const preference = (identity, inApp, email, teams) => request('/api/notification-preferences', {
      identity,method:'POST',body:{employee_id:identity.employeeRecordId,event_type:key,in_app:inApp,email,teams},
    }).then(result => ok(result));

    const historical = await create(ids.locked);
    await decide(historical,ids.manager);
    await decide(historical,ids.second);
    const retainedBeforeUpgrade = await evidence(historical);
    assert.equal(retainedBeforeUpgrade.length,1);
    const migrateThroughDigest = () => withCommercialMigrationsThrough(preRecoveryMigration,
      rootDir=>runMigrations({pool,rootDir,logger:{log(){}}}));
    assert.deepEqual((await migrateThroughDigest()).applied,
      expectedMigrationsFrom('169_wos07_approval_completion_channels').filter(version=>version<=preRecoveryMigration));
    assert.deepEqual(await evidence(historical),retainedBeforeUpgrade);
    assert.deepEqual((await migrateThroughDigest()).applied,[]);
    const policy = {
      expectedOrganizationId:scope.organizationId,expectedLegalEntityId:scope.legalEntityId,expectedRevision:0,
      mode:'Optional',locale:'en-GB',subject:'Approval completed',body:'Review your approvals in the signed-in workspace.',
      reason:'Synthetic prospective completion policy',
    };
    const publish = (channel, body, identity) => request(settings + '/' + channel,{method:'PUT',body,identity});
    assert.equal((await publish('Email',{...policy,mode:'Required'})).status,400);
    assert.equal((await publish('Email',policy,ids.first)).status,403);
    assert.equal((await publish('Email',{...policy,expectedLegalEntityId:scope.otherLegalEntityId})).status,409);
    for (const channel of ['Email','Teams']) ok(await publish(channel,policy),201);
    assert.deepEqual(await deliveries(historical),[]);
    for (const identity of [ids.first,ids.correction,ids.optional]) {
      await pool.query(`insert into teams_user_links(employee_id,teams_user_id,teams_tenant_id)
        values($1,$2,'tenant-fixture')`,[identity.employeeRecordId,randomUUID()]);
    }
    assert.equal((await preference(ids.first,false,true,true)).in_app,false);
    opted = await create(ids.first);
    const replay = await pass(opted);
    const retained = await deliveries(opted);
    assert.deepEqual(retained.map(row => [row.channel,row.channel_decision,row.status]), [
      ['Email','Enabled','Pending'],['Teams','Enabled','Pending'],
    ]);
    assert(retained.every(row => row.user_id === ids.first.id && row.account_id === row.user_id
      && row.template_id === row.canonical_template_id && row.locale === row.canonical_locale));
    assert.deepEqual(retained[0].recipient_reasons.sort(),['affected_worker','requester']);
    ok(await replay());
    assert.deepEqual((await deliveries(opted)).map(row => row.id),retained.map(row => row.id));
    const [receipt] = await evidence(opted);
    assert.deepEqual([receipt.in_app,receipt.channel_decision],[false,'SuppressedPreference']);
    // Cross an otherwise valid operation with the wrong instance or recipient.
    // Inspect the isolated failure record before rolling back each probe.
    const {rows:[recipient]} = await pool.query(
      'select id from work_approval_recipients where event_id=$1 and user_id=$2',[receipt.id,receipt.user_id]);
    for (const [workInstanceId,recipientId,expected] of [
      [opted,recipient.id,0], [historical,recipient.id,1], [opted,randomUUID(),1],
      [undefined,recipient.id,1], [opted,undefined,1],
    ]) {
      const probe = await pool.connect();
      try {
        await probe.query('begin');
        await enqueueApprovalNoticeChannels(probe,{organizationScope:scope},{
          eventKey:key,sourceKind:'Work',workInstanceId,recipientId,operationId:receipt.operation_id,
        });
        const failures = await probe.query(`select code from approval_completion_channel_enqueue_failures
          where operation_id=$1 and source_kind='Work'`,[receipt.operation_id]);
        assert.deepEqual(failures.rows,expected ? [{code:'COMPLETION_CHANNEL_ENQUEUE_UNAVAILABLE'}] : []);
      } finally {
        await probe.query('rollback');
        probe.release();
      }
    }
    assert(!ok(await request(WORK_APPROVAL_BASE + '/inbox',{identity:ids.first})).notifications
      .some(row => row.eventId === receipt.id));

    await assert.rejects(pool.query(`insert into approval_completion_channel_deliveries(
      organization_id,legal_entity_id,policy_id,channel,source_kind,event_id,in_app_recipient_id,
      account_id,employee_id,link_generation,operation_id,canonical_template_id,canonical_locale,
      recipient_reasons,destination_fingerprint,channel_decision,status,next_attempt_at)
      select organization_id,legal_entity_id,policy_id,channel,source_kind,event_id,in_app_recipient_id,
        account_id,employee_id,link_generation,operation_id,'forged-template',canonical_locale,
        recipient_reasons,destination_fingerprint,channel_decision,status,next_attempt_at
      from approval_completion_channel_deliveries where id=$1`,[retained[0].id]),{code:'ANC01'});

    await preference(ids.correction,true,true,false);
    withdrawn = await create(ids.requester,{employee_id:workApprovalWorkers.correction});
    await pass(withdrawn);
    assert.deepEqual((await evidence(withdrawn)).map(row => row.user_id).sort(),[ids.requester.id,ids.correction.id].sort());
    await preference(ids.correction,true,false,false);

    await preference(ids.optional,true,true,false);
    revoked = await create(ids.optional);
    await pass(revoked);
    await pool.query('update user_organization_scopes set active=false where user_id=$1',[ids.optional.id]);

    const rejected = await create(ids.legacyImport);
    await decide(rejected,ids.manager,'Rejected');
    assert.deepEqual(await deliveries(rejected),[]);
    assert.deepEqual(await evidence(rejected),[]);

    await preference(ids.versionedImport,true,true,false);
    failed = await create(ids.versionedImport);
    await pool.query(`create function refuse_completion_channel() returns trigger language plpgsql as $$
      begin raise exception 'Synthetic queue refusal'; end $$;
      create trigger refuse_completion_channel before insert on approval_completion_channel_deliveries
      for each row execute function refuse_completion_channel()`);
    try {
      const replayFailedApproval = await pass(failed);
      assert.deepEqual(await deliveries(failed),[]);
      retainedFailure = await evidence(failed);
      assert.deepEqual(retainedFailure.map(row => row.in_app),[true]);
      assert.equal(ok(await request(settings)).enqueueFailures,1);
      assert.equal(ok(await request(settings)).enqueueRecovery,undefined);
      assert.deepEqual((await migrateCommercialDatabase(pool)).applied,expectedMigrationsFrom(recoveryMigration));
      assert.deepEqual(ok(await request(settings)).enqueueRecovery,{pending:1,recovered:0,exhausted:0});
      const {rows:[original]} = await pool.query(`select id, operation_id from approval_completion_channel_enqueue_failures
        where organization_id=$1 and legal_entity_id=$2`,[scope.organizationId,scope.legalEntityId]);
      failureId = original.id;
      assert.equal(original.operation_id,retainedFailure[0].operation_id);
      await Promise.all(Array.from({length:3},()=>processApprovalCompletionQueueRecovery(pool)));
      const state = await recoveryState(failureId);
      assert.deepEqual([state.attempts,state.status],[1,'Pending']);
      assert(state.next_attempt_at.getTime()>Date.now());
      await processApprovalCompletionQueueRecovery(pool);
      assert.deepEqual(await recoveryState(failureId),state);
      assert.deepEqual(await deliveries(failed),[]);
      ok(await replayFailedApproval());
      assert.deepEqual(await evidence(failed),retainedFailure);
      assert.equal(ok(await request(settings)).enqueueFailures,1);
    } finally {
      await pool.query('drop trigger refuse_completion_channel on approval_completion_channel_deliveries; drop function refuse_completion_channel()');
    }
    const {rows:[foreign]} = await pool.query(`
      insert into approval_completion_channel_enqueue_failures(organization_id,legal_entity_id,source_kind,operation_id,code)
      values($1,$2,'Work',$3,'COMPLETION_CHANNEL_ENQUEUE_UNAVAILABLE') returning id
    `,[scope.organizationId,scope.otherLegalEntityId,retainedFailure[0].operation_id]);
    for (let attempt=1;attempt<=8;attempt++) {
      await processApprovalCompletionQueueRecovery(pool);
      const state = await recoveryState(foreign.id);
      assert.equal(state.attempts,attempt);
      assert.equal(state.status,attempt===8 ? 'Exhausted' : 'Pending');
      if (attempt<8) await makeRecoveryDue(foreign.id);
    }
    assert.equal((await recoveryState(foreign.id)).next_attempt_at,null);
    await processApprovalCompletionQueueRecovery(pool);
    assert.equal((await recoveryState(foreign.id)).attempts,8);
    assert.deepEqual(await deliveries(failed),[]);
    assert.deepEqual(ok(await request(settings)).enqueueRecovery,{pending:1,recovered:0,exhausted:0});
    await makeRecoveryDue(failureId);
    await pool.query(`create function refuse_test_recovery_audit() returns trigger language plpgsql as $$
      begin raise exception 'Synthetic recovery audit refusal'; end $$;
      create trigger refuse_test_recovery_audit before insert on audit_logs for each row
      when (new.action='Retry Approval Completion Queue') execute function refuse_test_recovery_audit()`);
    try {
      await assert.rejects(processApprovalCompletionQueueRecovery(pool),/Synthetic recovery audit refusal/);
      assert.equal((await recoveryState(failureId)).attempts,1);
      assert.deepEqual(await deliveries(failed),[]);
    } finally {
      await pool.query('drop trigger refuse_test_recovery_audit on audit_logs; drop function refuse_test_recovery_audit()');
    }
    console.log('Final-only completion, prospective configuration, required-mode denial, scoped source, independent preferences, exact replay and isolated enqueue refusal passed.');
  });

  // Sample a mix of delivery states, then restore the original queue for the worker.
  const client = await pool.connect();
  try {
    await client.query('begin');
    const read = async () => (await readChannelHealth(client)).queues.approvalCompletions;
    const {rows:queued} = await client.query(`update approval_completion_channel_deliveries
      set status='Sending',next_attempt_at=null,attempt_count=1 where status='Pending' returning id`);
    assert.equal(queued.length,4);
    assert.equal((await read()).sending,4);
    const [retry,uncertain,failedSend,future] = queued.map(row => row.id);
    await client.query(`insert into approval_completion_channel_attempts
      (delivery_id,attempt,provider,started_at,outcome,code,settled_at)
      select id,attempt,'mock',stamp-interval '1 second',outcome,code,stamp from (values
        ($1::uuid,1,'NotDelivered','PROVIDER_REJECTED',now()-interval '1 minute'),
        ($2::uuid,1,'Unconfirmed','PROVIDER_UNCONFIRMED',now()),
        ($3::uuid,1,'NotDelivered','PROVIDER_REJECTED',now()-interval '16 minutes'),
        ($4::uuid,1,'NotDelivered','PROVIDER_REJECTED',now()+interval '1 hour')
      ) sample(id,attempt,outcome,code,stamp)`,[retry,uncertain,failedSend,future]);
    await client.query(`update approval_completion_channel_deliveries
      set status=case id when $1 then 'Unconfirmed' else 'Failed' end where id in ($1,$2)`,[uncertain,failedSend]);
    await client.query(`update approval_completion_channel_deliveries
      set status='Pending', next_attempt_at=now()+interval '1 hour' where id in ($1,$2)`,[retry,future]);
    assert.deepEqual(await read(),{pending:2,retrying:2,due:0,oldestDueSeconds:null,sending:0,
      failed:1,unconfirmed:1,attempts15m:{refused:1,unconfirmed:1}});
  } finally {
    await client.query('rollback');
    client.release();
  }
  const initial = (await readChannelHealth(pool)).queues.approvalCompletions;
  assert.equal(initial.due,4);
  assert.ok(initial.oldestDueSeconds >= 0 && initial.oldestDueSeconds !== null);
  await withCommercialApi({databaseUrl, identities:ids, runBackgroundWorkers:true}, async ({request}) => {
    const deadline = Date.now() + 65_000;
    let rows;
    do {
      rows = (await Promise.all([opted,withdrawn,revoked,failed].map(deliveries))).flat();
      if (rows.some(row=>row.account_id===ids.versionedImport.id) &&
          rows.every(row => !['Pending','Sending'].includes(row.status))) break;
      await delay(350);
    } while (Date.now() < deadline);
    assert.deepEqual(rows.filter(row => row.account_id === ids.first.id)
      .map(row => [row.channel,row.outcome]),[['Email','Accepted'],['Teams','Accepted']]);
    assert.deepEqual(rows.filter(row => row.account_id === ids.correction.id)
      .map(row => [row.channel,row.status,row.code]),[
      ['Email','Suppressed','PREFERENCE_WITHDRAWN'],['Teams','Suppressed',null],
    ]);
    assert.deepEqual(rows.filter(row => row.account_id === ids.optional.id)
      .map(row => [row.channel,row.status,row.code]),[
      ['Email','Suppressed','RECIPIENT_NOT_AUTHORIZED'],['Teams','Suppressed',null],
    ]);
    assert(rows.filter(row => row.account_id === ids.requester.id).every(row => row.status === 'Suppressed' && !row.outcome));
    assert.deepEqual(rows.filter(row=>row.account_id===ids.versionedImport.id)
      .map(row=>[row.channel,row.status,row.outcome,row.operation_id]),[
      ['Email','Accepted','Accepted',retainedFailure[0].operation_id],
      ['Teams','Suppressed',null,retainedFailure[0].operation_id],
    ]);
    assert.deepEqual(await evidence(failed),retainedFailure);
    assert.deepEqual(await recoveryState(failureId),{attempts:2,status:'Recovered',next_attempt_at:null});
    const {rows:recoveryAudit}=await pool.query(`select user_id,active_role,source,organization_id,legal_entity_id,correlation_id,
      operation_id,old_value,new_value,reason from audit_logs where action='Retry Approval Completion Queue' and entity_id=$1
      order by (new_value->>'attempt')::int`,[failureId]);
    const lineage={failureId,sourceKind:'Work',sourceOperationId:retainedFailure[0].operation_id};
    assert.deepEqual(recoveryAudit,['Unavailable','Recovered'].map((outcome,i)=>({
      user_id:'system',active_role:'system',source:'System',organization_id:scope.organizationId,legal_entity_id:scope.legalEntityId,
      correlation_id:lineage.sourceOperationId,operation_id:'approval-completion-recovery/'+failureId+'/'+(i+1),
      old_value:{...lineage,attempt:i,status:'Pending'},
      new_value:{...lineage,attempt:i+1,status:i===0?'Pending':'Recovered',outcome},
      reason:i===0?'COMPLETION_CHANNEL_ENQUEUE_UNAVAILABLE':null,
    })));
    assert.deepEqual(ok(await request(settings)).enqueueRecovery,{pending:0,recovered:1,exhausted:0});
    await processApprovalCompletionQueueRecovery(pool);
    assert.equal((await recoveryState(failureId)).attempts,2);
    const {attempts} = ok(await request(settings + '/attempts'));
    assert.equal(attempts.filter(item => item.outcome === 'Accepted').length,3);
    assert.deepEqual((await readChannelHealth(pool)).queues.approvalCompletions,{
      pending:0,retrying:0,due:0,oldestDueSeconds:null,sending:0,failed:0,unconfirmed:0,
      attempts15m:{refused:0,unconfirmed:0},
    });
    assert(!JSON.stringify(attempts).includes(privateReason));
    console.log('Email and Teams accepted exactly once with In-app disabled. Preference withdrawal and scope revocation suppressed dispatch.');
    console.log('Approval enqueue recovery passed populated upgrade, concurrent claim, backoff, scope isolation, exhaustion and exact delivery.');
  });
});
