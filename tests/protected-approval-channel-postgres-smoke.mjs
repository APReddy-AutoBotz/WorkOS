import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {recordAuditEvent} from '../server/modules/audit/audit-record.mjs';
import {processIntegrationAlerts} from '../server/modules/integrations/integration-alert-service.mjs';
import {createOperationalAlertRoute} from '../server/modules/integrations/operational-alert-route.mjs';
import {runMigrations} from '../server/migrate.mjs';
import {adoptDelegation,decideDelegationInstance,delegationDefinition,delegationOk,readDelegationInstance,
  revokeDelegation,waitForDelegationStart} from './support/canonical-delegation-test.mjs';
import {seedCommercialReviewDelegate} from './support/commercial-review-delegation-test.mjs';
import {expectedMigrationsFrom} from './support/expected-migrations.mjs';
import {commercialFixture as f, withCommercialApi, withCommercialDatabase, migrateCommercialDatabase,
  withCommercialMigrationsThrough} from './support/commercial-drafting-test.mjs';
import {
  WORK_APPROVAL_BASE, adoptStagedPolicy, prepareStagedWork, readApprovalOwner,
  seedWorkApproval, submitStagedWork, workApprovalWorkers,
} from './support/work-approval-test.mjs';

const settingsPath = '/api/notifications/protected-approval-channels';
const eventKey = 'approval.rejected_or_correction_required';
const externalCopy = 'Open the signed-in workspace to review your approval notification.';
const operationReason = 'Synthetic private correction reason';
const alertsPath = '/api/v1/integration-alerts';

async function verifyPopulatedProviderUpgrade(pool, manager) {
  const {rows:[before]} = await pool.query(`
    with policy as (
      insert into protected_approval_channel_policies
        (organization_id, legal_entity_id, revision, channel, mode, locale, subject, body, actor_id, active_role, reason)
      values ($1,$2,1,'Email','Required','en','Synthetic earlier notice','Synthetic body',$3,'Admin','Synthetic upgrade case')
      returning id
    ), delivery as (
      insert into protected_approval_channel_deliveries (
        organization_id, legal_entity_id, policy_id, channel, source_kind, event_id, in_app_recipient_id,
        account_id, link_generation, operation_id, canonical_template_id, canonical_locale, recipient_reasons,
        channel_decision, status, attempt_count
      ) select $1,$2,policy.id,'Email','Work',$4,gen_random_uuid(),$3,0,$4,'synthetic-template','en',
        array['requester'],'Required','Failed',1 from policy returning id
    ), attempt as (
      insert into protected_approval_channel_attempts
        (delivery_id, attempt, provider, outcome, code, status_code, started_at, settled_at)
      select delivery.id,1,'graph','NotDelivered','PROVIDER_REJECTED',429,clock_timestamp()-interval '1 second',clock_timestamp()
      from delivery returning *
    )
    select a.id, to_jsonb(a) as evidence from attempt a
  `, [f.organizationId, f.otherLegalEntityId, manager.id, randomUUID()]);
  assert.deepEqual(
    (await migrateCommercialDatabase(pool)).applied,
    expectedMigrationsFrom('160_wos07_protected_notification_provider_alerts'),
  );
  const {rows:[after]} = await pool.query(`
    select to_jsonb(a) - 'graph_failure_observed' as evidence, graph_failure_observed
    from protected_approval_channel_attempts a where a.id = $1
  `, [before.id]);
  assert.deepEqual(after.evidence,before.evidence);
  assert.equal(after.graph_failure_observed,false);
  const {rows:[retained]} = await pool.query(`
    select legal_entity_id, channel from protected_approval_graph_failures where legal_entity_id = $1
  `, [f.otherLegalEntityId]);
  assert.deepEqual(retained,{legal_entity_id:f.otherLegalEntityId,channel:'Email'});
}

async function verifyProviderAlerts(pool, databaseUrl, identities) {
  await pool.query(`insert into user_permission_grants(user_id, permission_key)
    values ($1,'integrations.identity'),($1,'settings.manage') on conflict do nothing`, [identities.manager.id]);
  const {rows:[localPolicy]} = await pool.query(`
    select id from protected_approval_channel_policies where (organization_id, legal_entity_id, channel) = ($1,$2,'Email')
  `, [f.organizationId, f.legalEntityId]);
  for (const observation of [
    {policy:localPolicy.id, entity:f.legalEntityId, provider:'graph', status:429, age:0, observed:false, code:'PROVIDER_REJECTED'},
    {policy:localPolicy.id, entity:f.legalEntityId, provider:'graph', status:null, age:6, observed:true, code:'PROVIDER_UNCONFIRMED'},
    {policy:localPolicy.id, entity:f.legalEntityId, provider:'graph', status:null, age:0, observed:false, code:'ATTEMPT_EXPIRED'},
    {policy:localPolicy.id, entity:f.legalEntityId, provider:'graph', status:null, age:0, observed:false, code:'PROVIDER_REJECTED'},
    {policy:localPolicy.id, entity:f.legalEntityId, provider:'mock', status:429, age:0, observed:false, code:'PROVIDER_REJECTED'},
  ]) {
    await pool.query(`
      with delivery as (
        insert into protected_approval_channel_deliveries (
          organization_id, legal_entity_id, policy_id, channel, source_kind, event_id, in_app_recipient_id,
          account_id, link_generation, operation_id, canonical_template_id, canonical_locale,
          recipient_reasons, channel_decision, status, attempt_count
        ) values ($1,$2,$3,'Email','Work',$4,gen_random_uuid(),$5,0,$4,'synthetic-template','en',
          array['requester'],'Required','Unconfirmed',1) returning id
      )
      insert into protected_approval_channel_attempts (
        delivery_id, attempt, provider, started_at, outcome, code, status_code, settled_at, graph_failure_observed
      ) select delivery.id,1,$6,now()-make_interval(mins=>$7::int)-interval '1 second',
        'Unconfirmed',$8,$9,now()-make_interval(mins=>$7::int),$10
      from delivery
    `, [f.organizationId, observation.entity, observation.policy, randomUUID(), identities.manager.id,
      observation.provider, observation.age, observation.code, observation.status, observation.observed]);
  }

  const messages = [];
  const route = createOperationalAlertRoute({endpoint:'https://operations.example.invalid/alerts', token:randomUUID(),
    async fetchImpl(_target, request) {
      const message = JSON.parse(request.body);
      assert.equal(request.headers['idempotency-key'], message.operationId);
      messages.push(message);
      return Response.json({status:'accepted', operationId:message.operationId});
    }});
  const run = () => processIntegrationAlerts(pool, {
    route, sources:{graph_email:true, graph_teams:true}, audit:recordAuditEvent,
    logError:code => {throw new Error(code);},
  });
  await withCommercialApi({databaseUrl, identities, emailProvider:'graph', teamsProviderFixture:true, opsAlertReceiver:true}, async ({request}) => {
    const assignment = identity => ({userId:identity.id, role:identity.role});
    for (const provider of ['graph_email', 'graph_teams']) {
      const result = await request(alertsPath + '/policies/' + provider, {
        method:'PUT', body:{requestId:randomUUID(), expectedPolicyId:null, enabled:true, failureLimit:1, windowMinutes:5,
          integrationAdministrator:assignment(identities.manager), operationsOwner:assignment(identities.correction),
          locale:'en-GB', subject:'{{provider}} requires attention', message:'{{failureCount}} failures observed.',
          reason:'Synthetic protected delivery health check'},
      });
      assert.equal(result.status, 200, JSON.stringify(result.body));
    }
    const legacy = await request('/api/notifications/test-delivery', {method:'POST',
      body:{employee_id:f.ownerId, title:'Synthetic rejected mail', channels:['Email']}});
    assert.equal(legacy.status,200,JSON.stringify(legacy.body));
    await Promise.all([run(), run()]);
    await run();
    const response = await request(alertsPath + '/incidents');
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.deepEqual(response.body.incidents.map(row => [row.provider,row.failures]).sort(), [['graph_email',3],['graph_teams',1]]);
    assert(response.body.incidents.every(row => row.accepted_at && row.attempt_count === 1));
    assert.deepEqual(messages.map(message => [message.provider,message.failures]).sort(), [['graph_email',3],['graph_teams',1]]);
    assert(messages.every(message => message.legalEntityId === f.legalEntityId && message.policyClass === 'OPERATIONAL_CRITICAL'));
    const operationsInbox = await request(WORK_APPROVAL_BASE + '/inbox',{identity:identities.correction});
    assert.equal(operationsInbox.status,200);
    assert.equal(operationsInbox.body.notifications.filter(row => row.eventKey === 'integration.delivery_failed_or_degraded').length,2);
  });
}

await withCommercialDatabase(async ({pool, databaseUrl}) => {
  await withCommercialMigrationsThrough(159, rootDir => runMigrations({pool,rootDir,logger:{log(){}}}));
  const {identities, today} = await seedWorkApproval(pool);
  await verifyPopulatedProviderUpgrade(pool, identities.manager);
  const delegate = await seedCommercialReviewDelegate(pool,'Admin',[]);
  let correctionReceipt;
  const deliveries = () => pool.query(`select * from protected_approval_channel_deliveries
    where (organization_id, legal_entity_id) = ($1, $2) order by id`, [f.organizationId,f.legalEntityId]).then(result => result.rows);
  const attempts = () => pool.query(`
    select a.*, d.channel, d.account_id, d.status, d.next_attempt_at, d.event_id, d.operation_id
    from protected_approval_channel_attempts a join protected_approval_channel_deliveries d on d.id = a.delivery_id
    where (d.organization_id, d.legal_entity_id) = ($1, $2)
    order by a.started_at, a.id
  `, [f.organizationId,f.legalEntityId]).then(result => result.rows);

  await withCommercialApi({databaseUrl, identities}, async ({request}) => {
    for (const module of ['notifications', 'teams']) {
      const result = await request('/api/organization-setup/module-releases/' + module, {
        method:'PUT', body:{enabled:true, expectedRevision:0, evidence:'Synthetic release rehearsal'},
      });
      assert.equal(result.status, 201, JSON.stringify(result.body));
    }
    await prepareStagedWork(request, identities, today);
    await adoptStagedPolicy(request, identities, today);
    const ownerKey = await readApprovalOwner(request, identities.manager);
    const reject = (instance, requestId) => request(WORK_APPROVAL_BASE + '/instances/' + instance.id + '/decisions', {
      method:'POST', body:{expectedOwnerKey:ownerKey, expectedSourceToken:instance.sourceToken,
        expectedSequence:instance.state.sequence, requestId, decision:'Rejected', reason:operationReason},
    });

    const existing = await submitStagedWork(request, identities.locked, today);
    assert.equal((await reject(existing.instance, randomUUID())).status, 201);
    assert.deepEqual(await deliveries(), []);

    const configuration = (mode, subject) => ({
      expectedOrganizationId:f.organizationId, expectedLegalEntityId:f.legalEntityId, expectedRevision:0,
      mode, locale:'en-GB', subject, body:externalCopy, reason:'Synthetic notification program',
    });
    const emailPolicy = configuration('Optional', 'Synthetic protected approval email');
    const teamsPolicy = configuration('Required', 'Synthetic protected Teams timeout');
    assert.equal((await request(settingsPath + '/Email', {
      method:'PUT', identity:identities.correction, body:emailPolicy,
    })).status, 403);
    assert.equal((await request(settingsPath + '/Email', {
      method:'PUT', body:{...emailPolicy, expectedLegalEntityId:f.otherLegalEntityId},
    })).status, 409);
    assert.equal((await request(settingsPath + '/Email', {
      method:'PUT', body:{...emailPolicy, body:'{{decisionReason}}'},
    })).status, 400);
    await pool.query(`alter table audit_logs add constraint synthetic_channel_policy_audit_refusal
      check (action <> 'Change Protected Approval Channel Policy')`);
    try {
      const refused = await request(settingsPath + '/Email', {method:'PUT', body:emailPolicy});
      assert.deepEqual([refused.status, refused.body], [503, {error:'Protected approval channel settings or evidence are unavailable.'}]);
      assert.deepEqual((await request(settingsPath)).body.policies, []);
    } finally {
      await pool.query('alter table audit_logs drop constraint synthetic_channel_policy_audit_refusal');
    }
    for (const [channel, policy] of [['Email', emailPolicy], ['Teams', teamsPolicy]]) {
      const saved = await request(settingsPath + '/' + channel, {method:'PUT', body:policy});
      assert.equal(saved.status, 201, JSON.stringify(saved.body));
      assert.equal(saved.body.revision, 1);
    }
    assert.equal((await request(settingsPath + '/Email', {method:'PUT', body:emailPolicy})).status, 409);
    assert.deepEqual(await deliveries(), [], 'adoption must not enqueue historical corrections');

    for (const worker of [workApprovalWorkers.correction, workApprovalWorkers.first, workApprovalWorkers.optional]) {
      await pool.query(`
        insert into notification_preferences (employee_id, event_type, in_app, email, teams)
        values ($1, $2, false, true, false)
      `, [worker, eventKey]);
      await pool.query(`
        insert into teams_user_links (employee_id, teams_user_id, teams_tenant_id)
        values ($1, $2, 'tenant-fixture')
      `, [worker, randomUUID()]);
    }
    const definition = delegationDefinition({identities:{...identities,delegate}}, {
      sourceKinds:['Work'], workerIds:[workApprovalWorkers.correction],
    });
    const {delegation} = delegationOk(await adoptDelegation(request,identities.manager,definition),201);
    await waitForDelegationStart(delegation.definition);
    const correction = await submitStagedWork(request, identities.requester, today, {employee_id:workApprovalWorkers.correction});
    const pending = await readDelegationInstance(request,'Work',correction.instance.id,delegate);
    const [binding] = pending.delegations;
    assert.equal(binding.delegationId,delegation.id);
    assert.equal(binding.eligible,true);
    const requestId = randomUUID();
    const rejectAsDelegate = () => decideDelegationInstance(request,delegate,'Work',pending,'Rejected',requestId,operationReason);
    const correctionEvents = () => pool.query(`select id,operation_id,event_key,transition_sequence from work_approval_events
      where instance_id=$1 and transition_sequence>0`,[pending.id]).then(result=>result.rows);
    await pool.query(`
      create function fail_synthetic_second_protected_recipient() returns trigger language plpgsql as $$
      begin
        if exists (select 1 from work_approval_events e where e.id = new.event_id
          and e.event_key = 'approval.rejected_or_correction_required')
          and exists (select 1 from work_approval_recipients r where r.event_id = new.event_id) then
          raise exception 'Synthetic protected recipient failure';
        end if;
        return new;
      end $$;
      create trigger fail_synthetic_second_protected_recipient before insert on work_approval_recipients
      for each row execute function fail_synthetic_second_protected_recipient()
    `);
    try {
      assert.equal((await rejectAsDelegate()).status, 503);
      assert.deepEqual(await deliveries(), [], 'the failure must roll back any projected delivery');
      assert.deepEqual(await correctionEvents(), []);
      assert.deepEqual((await readDelegationInstance(request,'Work',pending.id,delegate)).transitions, []);
    } finally {
      await pool.query('drop trigger fail_synthetic_second_protected_recipient on work_approval_recipients');
      await pool.query('drop function fail_synthetic_second_protected_recipient()');
    }
    const {receipt} = delegationOk(await rejectAsDelegate(),201);
    assert.equal(receipt.actorId,delegate.id);
    assert.equal(receipt.delegationBindingId,binding.id);
    assert.equal(receipt.requestId,requestId);
    assert.equal(receipt.outcome.status,'Rejected');
    assert.deepEqual(delegationOk(await rejectAsDelegate()).receipt,receipt);
    const events = await correctionEvents();
    assert.equal(events.length,1);
    const [event] = events;
    assert.equal(event.event_key,eventKey);
    assert.equal(event.operation_id,receipt.operationId);
    assert.equal(event.transition_sequence,receipt.sequence);
    correctionReceipt = {eventId:event.id,operationId:event.operation_id};
    const {rows:recipients} = await pool.query(`select user_id,reasons,in_app,channel_decision
      from work_approval_recipients where event_id=$1`,[event.id]);
    assert.equal(recipients.length,2);
    for (const [identity,reason] of [[identities.requester,'requester'],[identities.correction,'affected_worker']]) {
      assert.deepEqual(recipients.find(row=>row.user_id===identity.id),{
        user_id:identity.id,reasons:[reason],in_app:true,channel_decision:'Required',
      });
      const inbox = delegationOk(await request(WORK_APPROVAL_BASE + '/inbox',{identity}));
      const matching = inbox.notifications.filter(row=>row.eventId===event.id);
      assert.equal(matching.length,1);
      assert.equal(matching[0].operationId,receipt.operationId);
      assert.deepEqual(matching[0].reasons,[reason]);
    }
    delegationOk(await revokeDelegation(request,identities.manager,delegation.id),201);
    const history = await readDelegationInstance(request,'Work',pending.id,identities.manager);
    assert.equal(history.transitions[0].actorId,delegate.id);
    assert.equal(history.transitions[0].delegationBindingId,binding.id);
    assert(history.delegations[0].revokedAt);
    const retained = await deliveries();
    assert.equal(retained.length, 4);
    assert(retained.every(row=>row.operation_id===receipt.operationId&&row.event_id===event.id));
    assert.deepEqual(retained.filter(row => row.account_id === identities.correction.id)
      .map(row => [row.channel, row.channel_decision, row.recipient_reasons]).sort(),
    [['Email', 'Enabled', ['affected_worker']], ['Teams', 'Required', ['affected_worker']]]);
    assert.equal(retained.find(row => row.account_id === identities.requester.id && row.channel === 'Email').status, 'Suppressed');
    assert.equal(JSON.stringify(retained).includes(operationReason), false);
    const inbox = await request(WORK_APPROVAL_BASE + '/inbox', {identity:identities.correction});
    assert(inbox.body.notifications.some(row => row.eventId === retained[0].event_id && row.channelDecision === 'Required'));

    const revoked = await submitStagedWork(request, identities.first, today);
    assert.equal((await reject(revoked.instance, randomUUID())).status, 201);
    await pool.query('update user_organization_scopes set active = false where user_id = $1', [identities.first.id]);
    const relocated = await submitStagedWork(request, identities.optional, today);
    assert.equal((await reject(relocated.instance, randomUUID())).status, 201);
    await pool.query('update employees set email = $2 where id = $1', [workApprovalWorkers.optional, 'synthetic-new-mailbox@example.test']);
    await pool.query('update teams_user_links set teams_user_id = $2 where employee_id = $1', [workApprovalWorkers.optional, randomUUID()]);
    assert.deepEqual(await attempts(), [], 'a protected decision never invokes the provider transaction');
    const allDeliveries = await deliveries();
    await assert.rejects(pool.query('update protected_approval_channel_deliveries set account_id = $2 where id = $1',
      [allDeliveries[0].id, identities.manager.id]), {code:'23514'});
  });

  await withCommercialApi({databaseUrl, identities, runBackgroundWorkers:true, emailProvider:'graph', teamsProviderFixture:true}, async ({request}) => {
    const deadline = Date.now() + 135_000;
    let observed;
    while (Date.now() < deadline) {
      observed = await attempts();
      if (observed.some(row => row.event_id===correctionReceipt.eventId && row.account_id === identities.correction.id && row.channel === 'Email' && row.outcome === 'Accepted')) break;
      await delay(500);
    }
    const email = observed.filter(row => row.account_id === identities.correction.id && row.channel === 'Email');
    assert.deepEqual(email.map(row => [row.attempt, row.outcome, row.code]),
      [[1, 'NotDelivered', 'PROVIDER_REJECTED'], [2, 'Accepted', null]]);
    assert(email[1].started_at - email[0].settled_at >= 59_000, 'a confirmed refusal observes the one-minute backoff');
    const teams = observed.filter(row => row.account_id === identities.correction.id && row.channel === 'Teams');
    assert.deepEqual(teams.map(row => [row.attempt, row.outcome, row.code]), [[1, 'Unconfirmed', 'PROVIDER_UNCONFIRMED']]);
    assert([...email,...teams].every(row=>row.event_id===correctionReceipt.eventId&&row.operation_id===correctionReceipt.operationId));
    assert.equal(email[0].graph_failure_observed,true);
    assert.equal(teams[0].graph_failure_observed,true);
    assert.equal(teams[0].status_code,null);
    const denied = observed.filter(row => row.account_id === identities.first.id);
    assert.equal(denied.length, 2);
    assert(denied.every(row => row.outcome === 'Suppressed' && row.code === 'RECIPIENT_NOT_AUTHORIZED'));
    const moved = observed.filter(row => row.account_id === identities.optional.id);
    assert.equal(moved.length, 2);
    assert(moved.every(row => row.outcome === 'Suppressed' && row.code === 'DESTINATION_CHANGED'));
    const operational = await request(settingsPath + '/attempts');
    assert.equal(operational.status, 200, JSON.stringify(operational.body));
    assert(operational.body.attempts.some(row => row.attemptId === teams[0].id));
    const publicEvidence = JSON.stringify(operational.body);
    for (const bad of ['@example.test', operationReason, 'synthetic-private', 'destinationFingerprint']) {
      assert.equal(publicEvidence.includes(bad), false);
    }
    assert.equal((await request(settingsPath + '/attempts', {identity:identities.correction})).status, 403);
    assert.equal((await request(settingsPath)).body.unroutableAttempts, 1);
    await assert.rejects(pool.query("update protected_approval_channel_attempts set code = 'ATTEMPT_EXPIRED' where id = $1",
      [teams[0].id]), {code:'23514'});
  });
  const scopeCandidate = identities.versionedImport;
  await pool.query(`insert into notification_preferences(employee_id,event_type,in_app,email,teams)
    values($1,$2,false,true,false)`, [scopeCandidate.employeeRecordId,eventKey]);
  let operationId;
  await withCommercialApi({databaseUrl,identities}, async ({request}) => {
    const {instance} = await submitStagedWork(request,scopeCandidate,today);
    const ownerKey = await readApprovalOwner(request,identities.manager);
    const {receipt} = delegationOk(await request(WORK_APPROVAL_BASE + '/instances/' + instance.id + '/decisions', {
      method:'POST',body:{expectedOwnerKey:ownerKey,expectedSourceToken:instance.sourceToken,
        expectedSequence:instance.state.sequence,requestId:randomUUID(),decision:'Rejected',reason:operationReason},
    }),201);
    operationId = receipt.operationId;
  });
  const {rows:[inactiveProfile]} = await pool.query(
    "update legal_entity_profile_versions set status='Inactive' where organization_id=$1 and legal_entity_id=$2 returning id",
    [f.organizationId,f.legalEntityId],
  );
  assert.ok(inactiveProfile);
  try {
    await withCommercialApi({databaseUrl,identities,runBackgroundWorkers:true,emailProvider:'graph',teamsProviderFixture:true}, async () => {
      const deadline = Date.now()+45_000;
      let delivery;
      while (Date.now()<deadline) {
        delivery = (await attempts()).find(row=>row.operation_id===operationId&&row.channel==='Email');
        if (delivery?.outcome) break;
        await delay(400);
      }
      assert.equal(delivery?.account_id,scopeCandidate.id);
      assert.equal(delivery.outcome,'Suppressed');
      assert.equal(delivery.code,'RECIPIENT_NOT_AUTHORIZED');
      assert.equal(delivery.graph_failure_observed,false);
      const {rows:[receipts]} = await pool.query(`select count(*)::int as total from work_approval_recipients r
        join work_approval_events e on e.id=r.event_id
        where e.operation_id=$1 and r.user_id=$2 and r.in_app and r.channel_decision='Required'`,
        [operationId,scopeCandidate.id]);
      assert.equal(receipts.total,1);
    });
  } finally {
    await pool.query("update legal_entity_profile_versions set status='Active' where id=$1",[inactiveProfile.id]);
  }
  await verifyProviderAlerts(pool, databaseUrl, identities);
});
console.log('Protected approval channels passed prospective policy, atomic rollback, replay, scoped dispatch, retry, unconfirmed hold, scoped diagnostics and provider degradation alerts.');
console.log('Delegated submitted-work correction retained its decision, required requester and worker receipts, and provider attempts under the original operation.');
