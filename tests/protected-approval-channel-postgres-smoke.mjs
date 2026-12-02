import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {commercialFixture as f, withCommercialApi, withCommercialDatabase, migrateCommercialDatabase} from './support/commercial-drafting-test.mjs';
import {
  WORK_APPROVAL_BASE, adoptStagedPolicy, prepareStagedWork, readApprovalOwner,
  seedWorkApproval, submitStagedWork, workApprovalWorkers,
} from './support/work-approval-test.mjs';

const settingsPath = '/api/notifications/protected-approval-channels';
const eventKey = 'approval.rejected_or_correction_required';
const externalCopy = 'Open the signed-in workspace to review your approval notification.';
const operationReason = 'Synthetic private correction reason';

await withCommercialDatabase(async ({pool, databaseUrl}) => {
  await migrateCommercialDatabase(pool);
  const {identities, today} = await seedWorkApproval(pool);
  const deliveries = () => pool.query('select * from protected_approval_channel_deliveries order by id').then(result => result.rows);
  const attempts = () => pool.query(`
    select a.*, d.channel, d.account_id, d.status, d.next_attempt_at
    from protected_approval_channel_attempts a join protected_approval_channel_deliveries d on d.id = a.delivery_id
    order by a.started_at, a.id
  `).then(result => result.rows);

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
    const teamsPolicy = configuration('Required', 'Synthetic rejected Teams activity');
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
    const correction = await submitStagedWork(request, identities.requester, today, {employee_id:workApprovalWorkers.correction});
    const requestId = randomUUID();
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
      assert.equal((await reject(correction.instance, requestId)).status, 503);
      assert.deepEqual(await deliveries(), [], 'the failure must roll back any projected delivery');
    } finally {
      await pool.query('drop trigger fail_synthetic_second_protected_recipient on work_approval_recipients');
      await pool.query('drop function fail_synthetic_second_protected_recipient()');
    }
    assert.equal((await reject(correction.instance, requestId)).status, 201);
    assert.equal((await reject(correction.instance, requestId)).status, 200);
    const retained = await deliveries();
    assert.equal(retained.length, 4);
    assert.equal(new Set(retained.map(row => row.operation_id)).size, 1);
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
      if (observed.some(row => row.account_id === identities.correction.id && row.channel === 'Email' && row.outcome === 'Accepted')) break;
      await delay(500);
    }
    const email = observed.filter(row => row.account_id === identities.correction.id && row.channel === 'Email');
    assert.deepEqual(email.map(row => [row.attempt, row.outcome, row.code]),
      [[1, 'NotDelivered', 'PROVIDER_REJECTED'], [2, 'Accepted', null]]);
    assert(email[1].started_at - email[0].settled_at >= 59_000, 'a confirmed refusal observes the one-minute backoff');
    const teams = observed.filter(row => row.account_id === identities.correction.id && row.channel === 'Teams');
    assert.deepEqual(teams.map(row => [row.attempt, row.outcome, row.code]), [[1, 'Unconfirmed', 'PROVIDER_UNCONFIRMED']]);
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
});
console.log('Protected approval channels passed prospective policy, atomic rollback, replay, selected recipient, authorized dispatch, retry, unconfirmed hold and scoped diagnostics.');
