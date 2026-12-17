import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {recordAuditEvent} from '../server/modules/audit/audit-record.mjs';
import {runMigrations} from '../server/migrate.mjs';
import {createOperationalAlertRoute} from '../server/modules/integrations/operational-alert-route.mjs';
import {integrationAlertEventKey, processIntegrationAlerts} from '../server/modules/integrations/integration-alert-service.mjs';
import {startFixtureServer} from './support/compiled-fixture-server.mjs';
import {expectedMigrationsFrom} from './support/expected-migrations.mjs';
import {commercialFixture as f, migrateCommercialDatabase, seedCommercialIdentities, seedCommercialReferences,
  withCommercialApi, withCommercialDatabase, withCommercialMigrationsThrough} from './support/commercial-drafting-test.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const base = '/api/v1/integration-alerts';
const inbox = '/api/v1/work-approvals/inbox';
const must = (reply, status = 200) => {
  assert.equal(reply.status, status, JSON.stringify(reply.body));
  return reply.body;
};
const assignment = identity => ({userId:identity.id, role:identity.role});

async function verifyInboxInChromium({apiUrl, identity, token, incident}) {
  const fixture = await startFixtureServer({root, fixtures:['work-approval'], apiUrl});
  let browser;
  try {
    browser = await chromium.launch({headless:true,...(process.env.WORKOS_CHROMIUM_PATH ? {executablePath:process.env.WORKOS_CHROMIUM_PATH} : {})});
    const context = await browser.newContext();
    await context.addInitScript(({identity, token, scope}) => {
      sessionStorage.setItem('workos_session', JSON.stringify({id:identity.employeeRecordId ?? identity.id, userName:identity.username,
        name:'Synthetic operations owner', role:identity.role, permissionRole:identity.role, permissions:['notifications.view']}));
      sessionStorage.setItem('workos_organization_scope', JSON.stringify(scope));
      sessionStorage.setItem('workos_api_token', token);
    }, {identity, token, scope:{organizationId:f.organizationId, legalEntityId:f.legalEntityId}});
    const page = await context.newPage();
    await page.goto(fixture.url + '/tests/fixtures/work-approval.html');
    await page.getByRole('button', {name:'My notifications', exact:true}).click();
    const panel = page.getByRole('region', {name:'Canonical work approval notifications', exact:true});
    const load = panel.getByRole('button', {name:'Load my governed notifications', exact:true});
    await load.click();
    const card = panel.getByRole('article').filter({hasText:incident});
    await card.getByText(new RegExp(integrationAlertEventKey + '.*OPERATIONAL_CRITICAL')).waitFor();
    await card.getByText(/operations_owner.*In-app Required.*Unread/).waitFor();
    await card.getByRole('button', {name:/Mark governed notification read/}).click();
    await card.getByText(/In-app Required.*Read /).waitFor();
    await load.click();
    await card.getByText(/In-app Required.*Read /).waitFor();
  } finally {
    await browser?.close();
    await fixture.close();
  }
}

await withCommercialDatabase(async ({pool, databaseUrl}) => {
  await withCommercialMigrationsThrough(148, rootDir => runMigrations({pool, rootDir, logger:{log(){}}}));
  await seedCommercialReferences(pool);
  const {rows:[oldFailure]} = await pool.query(`insert into integration_event_logs
    (provider,event_type,status,organization_id,legal_entity_id) values('email','EmailNotificationFailed','Failed',$1,$2)
    returning id,response_payload,created_at`, [f.organizationId,f.legalEntityId]);
  const providerMigration = '149_wos07_integration_provider_alerts';
  const checkpoint = await withCommercialMigrationsThrough(providerMigration, rootDir => runMigrations({pool, rootDir, logger:{log(){}}}));
  assert.deepEqual(checkpoint.applied, [providerMigration]);
  assert.deepEqual((await migrateCommercialDatabase(pool)).applied, expectedMigrationsFrom(providerMigration).slice(1));
  const retained = await pool.query('select id,response_payload,created_at from integration_event_logs where id=$1', [oldFailure.id]);
  assert.deepEqual(retained.rows, [oldFailure]);
  const ids = await seedCommercialIdentities(pool);
  const admin = ids.manager, operations = ids.reader;
  await pool.query(`insert into role_permissions(role_name,permission_key,enabled)
    select 'Admin',key,true from unnest($1::text[]) key on conflict (role_name,permission_key) do update set enabled=true`,
  [['settings.manage', 'permissions.manage', 'integrations.identity', 'notifications.view', 'notifications.manage', 'employees.view']]);
  await pool.query(`insert into role_permissions(role_name,permission_key,enabled) values('Employee','notifications.view',true)
    on conflict (role_name,permission_key) do update set enabled=true`);
  operations.employeeRecordId = f.ownerId;
  await pool.query('update users set employee_record_id=$2 where id=$1', [operations.id, f.ownerId]);
  await pool.query(`insert into notification_preferences(employee_id,event_type,in_app,email,teams)
    values($1,$2,false,false,false)`, [f.ownerId, integrationAlertEventKey]);
  const other = {organizationId:f.organizationId, legalEntityId:f.otherLegalEntityId};
  await pool.query('insert into user_organization_scopes(user_id,organization_id,legal_entity_id) values ($1,$2,$3)',
  [admin.id, other.organizationId, other.legalEntityId]);

  const incidentCount = async () => (await pool.query('select count(*)::int n from integration_alert_incidents')).rows[0].n;
  const operationsScope = active => pool.query('update user_organization_scopes set active=$2 where user_id=$1', [operations.id, active]);
  const endpoint = 'https://operations.example.invalid/alerts';
  const sends = [], appliedByReceiver = new Map();
  let accept = false;
  const route = createOperationalAlertRoute({endpoint, token:randomUUID(), async fetchImpl(_target, input) {
    const payload = JSON.parse(input.body);
    assert.equal(input.headers['idempotency-key'], payload.operationId);
    sends.push(payload);
    if (!accept) return Response.json({status:'accepted', operationId:randomUUID()});
    const applied = appliedByReceiver.get(payload.operationId);
    if (applied) assert.deepEqual(payload, applied);
    else appliedByReceiver.set(payload.operationId, payload);
    return Response.json({status:'accepted', operationId:payload.operationId});
  }});
  const options = {route, sources:{graph_email:true, graph_teams:true}, audit:recordAuditEvent,
    logError:(code) => { throw new Error(code); }};
  const run = changes => processIntegrationAlerts(pool, {...options, ...changes});
  const makeDue = () => pool.query('update integration_alert_dispatch set next_attempt_at=now() where accepted_at is null');

  await withCommercialApi({databaseUrl, identities:ids, emailProvider:'graph', teamsProviderFixture:true, opsAlertReceiver:true},
    async ({request, baseUrl, tokenFor}) => {
      const definition = {requestId:randomUUID(), expectedPolicyId:null, enabled:true, failureLimit:2, windowMinutes:5,
        integrationAdministrator:assignment(admin), operationsOwner:assignment(operations), locale:'en-GB',
        subject:'{{provider}} requires attention', message:'{{failureCount}} failures in {{windowMinutes}} minutes.', reason:'Synthetic provider alert policy'};
      const adopt = (provider, body = definition, otherOptions = {}) => request(`${base}/policies/${provider}`, {method:'PUT', body, ...otherOptions});
      const status = async provider => must(await request(base + '/policies')).policies.find(p => p.provider === provider);
      const publicState = policy => {
        const {subject, message, integrationAdministrator, operationsOwner, ...snapshot} = policy;
        return snapshot;
      };
      const verifyPolicyAudit = async (reply, before, reason, changes={}) => {
        const {policy} = must(reply);
        const {rows} = await pool.query(`select organization_id,legal_entity_id,user_id,active_role,
          source,entity_type,operation_id,correlation_id,reason,old_value,new_value
          from audit_logs where (module,action,entity_id)=('Integrations','Configure Provider Degradation Alert',$1)`,
        [policy.id]);
        assert.deepEqual(rows,[{
          organization_id:f.organizationId, legal_entity_id:f.legalEntityId, user_id:admin.id,
          active_role:admin.role, source:'Web', entity_type:'IntegrationAlertPolicy', reason,
          operation_id:reply.response.headers.get('x-operation-id'),
          correlation_id:reply.response.headers.get('x-correlation-id'),
          old_value:before ? publicState(before) : null,
          new_value:{...publicState(policy), integrationAdministratorChanged:false,
            operationsOwnerChanged:false, subjectChanged:false, messageChanged:false, deliveryRouteChanged:false, ...changes},
        }]);
        return policy;
      };
      assert.equal(must(await request(base + '/policies')).policies.length, 0);
      assert.equal((await adopt('graph_email', definition, {identity:operations})).status, 403);
      assert.equal((await adopt('graph_email', definition, {scope:other})).status, 403);
      assert.equal((await adopt('graph_email', {...definition, endpoint})).status, 400);
      assert.equal((await adopt('graph_email', {...definition, subject:'{{responsePayload}}'})).status, 400);
      assert.equal((await adopt('finance_https', definition)).status, 409);

      const adoption = await Promise.all([adopt('graph_email'), adopt('graph_email')]);
      assert.deepEqual(adoption.map(reply=>must(reply).replayed).sort(),[false,true]);
      const emailPolicy = await verifyPolicyAudit(adoption.find(reply=>!reply.body.replayed), null, definition.reason);
      assert.deepEqual(adoption.find(reply=>reply.body.replayed).body.policy,emailPolicy);
      assert.equal(must(await adopt('graph_email')).replayed, true);
      assert.equal((await adopt('graph_email', {...definition, windowMinutes:6})).status, 409);
      assert.equal((await adopt('graph_email', {...definition, requestId:randomUUID()})).status, 409);

      for (const module of ['notifications', 'teams']) {
        const released = await request(`/api/organization-setup/module-releases/${module}`, {method:'PUT',
          body:{enabled:true,expectedRevision:0,evidence:'Synthetic alert journey release'}});
        assert.ok([200,201].includes(released.status), JSON.stringify(released.body));
      }
      const send = (title, channel) => request('/api/notifications/test-delivery', {method:'POST',
        body:{employee_id:f.ownerId, title, channels:['InApp',channel]}});
      const refusedMail = async () => must(await send('Synthetic rejected mail', 'Email'));
      // Other scopes, old observations and local configuration failures are not transport evidence for this policy.
      await pool.query(`insert into integration_event_logs(provider,event_type,status,response_payload,organization_id,legal_entity_id,created_at)
        values ('email','EmailNotificationFailed','Failed','{"mode":"graph"}',$1,$2,now()),
               ('email','EmailNotificationFailed','Failed','{"mode":"graph"}',$1,$3,now()-interval '6 minutes'),
               ('email','EmailNotificationFailed','Failed',null,$1,$3,now())`, [f.organizationId,f.otherLegalEntityId,f.legalEntityId]);
      await refusedMail();
      await run();
      assert.equal((await status('graph_email')).failures, 1);
      assert.equal(await incidentCount(), 0);

      await operationsScope(false);
      await refusedMail();
      await run();
      assert.equal((await status('graph_email')).unavailable, 'RECIPIENT_UNAVAILABLE');
      assert.equal(await incidentCount(), 0);
      assert.equal(sends.length, 0);
      await operationsScope(true);
      const errors = [];
      await pool.query(`create function synthetic_alert_outbox_refusal() returns trigger language plpgsql as $$
        begin raise exception 'Synthetic alert outbox persistence refusal'; end $$;
        create trigger synthetic_alert_outbox_refusal before insert on integration_alert_dispatch
        for each row execute function synthetic_alert_outbox_refusal()`);
      try {
        await run({logError:code => errors.push(code)});
        assert.deepEqual(errors, ['INTEGRATION_ALERT_OBSERVATION_FAILED']);
        assert.equal(await incidentCount(), 0);
        assert.equal((await pool.query('select 1 from integration_alert_recipients')).rowCount, 0);
        assert.equal(sends.length, 0);
      } finally {
        await pool.query('drop trigger synthetic_alert_outbox_refusal on integration_alert_dispatch');
        await pool.query('drop function synthetic_alert_outbox_refusal()');
      }
      await Promise.all([run(),run()]);
      const {incidentId} = await status('graph_email');
      assert.ok(incidentId);
      assert.equal(await incidentCount(), 1);
      assert.equal(sends.length, 1);
      assert.equal(sends[0].operationId, `integration-alert/${incidentId}`);
      assert.equal(sends[0].policyClass, 'OPERATIONAL_CRITICAL');
      assert.equal(sends[0].failures, 2);
      assert.equal(JSON.stringify(sends[0]).includes('private-mail'), false);

      const noticeFor = async identity => must(await request(inbox, {identity})).notifications.filter(n => n.kind === 'integration-alert');
      const [notice] = await noticeFor(admin);
      assert.deepEqual(notice.reasons, ['integration_administrator']);
      assert.equal(notice.title, 'Graph Email requires attention');
      assert.equal(notice.body, '2 failures in 5 minutes.');
      assert.equal(notice.channelDecision, 'Required');
      const [opsNotice] = await noticeFor(operations);
      assert.deepEqual(opsNotice.reasons, ['operations_owner']);
      assert.equal(opsNotice.eventId, incidentId);
      assert.equal(must(await request(inbox, {scope:other})).notifications.filter(n => n.kind === 'integration-alert').length,0);
      assert.equal(must(await request(base + '/incidents', {scope:other})).incidents.length,0);
      await assert.rejects(pool.query('insert into integration_alert_reads (recipient_id,user_id) values($1,$2)', [opsNotice.id,admin.id]));
      if (!process.argv.includes('--api-only')) await verifyInboxInChromium({apiUrl:baseUrl, identity:operations, token:tokenFor(operations), incident:incidentId});
      const currentInbox = must(await request(inbox));
      assert.equal((await request(`${inbox}/${opsNotice.id}/read`, {method:'POST', body:{expectedOwnerKey:currentInbox.ownerKey}})).status,404);

      await makeDue();
      await run({route:{destinationHash:'a'.repeat(64), deliver() { throw new Error('Unexpected redirection'); }}});
      assert.equal((await status('graph_email')).alertLastResult, 'route_unavailable');

      // Model the effective-date boundary of a scheduled retirement. The
      // compatibility projection stays active until a same-day setup write.
      const {rows:[currentProfile]} = await pool.query(`update legal_entity_profile_versions set effective_to=current_date
        where legal_entity_id=$1 and current_date between effective_from and coalesce(effective_to,'infinity'::date)
        returning id`, [f.legalEntityId]);
      assert.ok(currentProfile);
      await pool.query(`insert into legal_entity_profile_versions
        (legal_entity_id,organization_id,legal_name,country_code,status,reporting_currency,address,effective_from)
        select legal_entity_id,organization_id,legal_name,country_code,'Inactive',reporting_currency,address,current_date + 1
        from legal_entity_profile_versions where id=$1`, [currentProfile.id]);
      await pool.query("update legal_entity_profile_versions set status='Inactive' where id=$1", [currentProfile.id]);
      const {rows:[legacyEntity]} = await pool.query('select status from legal_entities where id=$1', [f.legalEntityId]);
      assert.equal(legacyEntity.status, 'Active');
      try {
        await makeDue();
        await run();
        assert.equal(sends.length, 1, 'an inactive effective profile must stop external retry');
        const {rows:[authority]} = await pool.query(
          "select integration_alert_identity_current($1,$2,$3,$4,'notifications.view') as current",
          [f.organizationId,f.legalEntityId,operations.id,operations.role]);
        assert.equal(authority.current, false);
        const {rows:[held]} = await pool.query(
          'select attempt, result from integration_alert_attempts where incident_id=$1 order by attempt desc limit 1', [incidentId]);
        assert.deepEqual(held, {attempt:3,result:'route_unavailable'});
      } finally {
        await pool.query("update legal_entity_profile_versions set status='Active' where id=$1", [currentProfile.id]);
      }

      // Today’s active profile controls the reactivated entity even while
      // the legacy row still reflects a prior inactive version.
      await pool.query("update legal_entities set status='Inactive' where id=$1", [f.legalEntityId]);
      const {rows:[resumedAuthority]} = await pool.query(
        "select integration_alert_identity_current($1,$2,$3,$4,'notifications.view') as current",
        [f.organizationId,f.legalEntityId,operations.id,operations.role]);
      assert.equal(resumedAuthority.current, true);
      accept = true;
      await makeDue();
      await pool.query(`create function refuse_test_provider_alert_audit() returns trigger language plpgsql as $$
        begin raise exception 'Synthetic provider alert dispatch audit refusal'; end $$;
        create trigger refuse_test_provider_alert_audit before insert on audit_logs for each row
        when (new.action='Dispatch Provider Degradation Alert')
        execute function refuse_test_provider_alert_audit()`);
      try {
        await assert.rejects(run(), {code:'P0001', message:'Synthetic provider alert dispatch audit refusal'});
        assert.deepEqual(sends, [sends[0], sends[0]]);
        assert.deepEqual([...appliedByReceiver.values()], [sends[0]]);
        const afterRefusal = await status('graph_email');
        assert.equal(afterRefusal.alertLastResult, 'route_unavailable');
        assert.equal(afterRefusal.alertAttempts, 3);
        assert.equal(afterRefusal.alertAcceptedAt, null);
        const {rowCount} = await pool.query('select from integration_alert_attempts where incident_id=$1 and attempt=4', [incidentId]);
        assert.equal(rowCount, 0);
      } finally {
        await pool.query(`drop trigger refuse_test_provider_alert_audit on audit_logs;
          drop function refuse_test_provider_alert_audit()`);
      }
      await Promise.all([run(),run()]);
      assert.deepEqual(sends, [sends[0], sends[0], sends[0]]);
      assert.deepEqual([...appliedByReceiver.values()], [sends[0]]);
      const accepted = await status('graph_email');
      assert.equal(accepted.alertLastResult, 'accepted');
      assert.equal(accepted.alertAttempts, 4);
      assert.ok(accepted.alertAcceptedAt);
      await pool.query("update legal_entities set status='Active' where id=$1", [f.legalEntityId]);
      const dispatchEvidence = await pool.query(`select a.attempt, a.result,
          l.user_id, l.active_role, l.source, l.organization_id, l.legal_entity_id, l.correlation_id, l.old_value, l.new_value
        from integration_alert_attempts a left join audit_logs l
          on l.operation_id=$2 and l.action='Dispatch Provider Degradation Alert' and (l.new_value->>'attempt')::int=a.attempt
        where a.incident_id=$1 order by a.attempt`, [incidentId,sends[0].operationId]);
      assert.deepEqual(dispatchEvidence.rows, ['unconfirmed','route_unavailable','route_unavailable','accepted'].map((result,index)=>({
        attempt:index+1, result, user_id:'system', active_role:'system', source:'System',
        organization_id:f.organizationId, legal_entity_id:f.legalEntityId, correlation_id:sends[0].correlationId,
        old_value:{status:'pending', attempt:index},
        new_value:{status:result, attempt:index+1, provider:'graph_email'},
      })));

      const revision = {...definition, requestId:randomUUID(), expectedPolicyId:emailPolicy.id,
        operationsOwner:assignment(admin), subject:'Synthetic revised {{provider}} alert'};
      const beforeRevision = await status('graph_email');
      await pool.query(`create function refuse_incomplete_provider_policy_audit() returns trigger language plpgsql as $$
        begin
          if new.action='Configure Provider Degradation Alert' then new.new_value:=new.new_value-'locale'; end if;
          return new;
        end $$;
        create trigger refuse_incomplete_provider_policy_audit before insert on audit_logs
        for each row execute function refuse_incomplete_provider_policy_audit()`);
      try {
        const rejected = await adopt('graph_email', revision);
        assert.equal(rejected.status,503,JSON.stringify(rejected.body));
        assert.deepEqual(await status('graph_email'),beforeRevision);
        assert.equal((await pool.query('select id from integration_alert_policies where request_id=$1',[revision.requestId])).rowCount,0);
        assert.equal((await pool.query('select id from audit_logs where operation_id=$1',
          [rejected.response.headers.get('x-operation-id')])).rowCount,0);
      } finally {
        await pool.query(`drop trigger refuse_incomplete_provider_policy_audit on audit_logs;
          drop function refuse_incomplete_provider_policy_audit()`);
      }
      const updated = await verifyPolicyAudit(await adopt('graph_email',revision),emailPolicy,revision.reason,
        {operationsOwnerChanged:true,subjectChanged:true});
      assert.equal(must(await adopt('graph_email',revision)).replayed,true);
      await run();
      assert.equal(await incidentCount(), 1, 'policy updates cannot reopen a continuing breach');
      await pool.query(`update integration_event_logs set created_at=now()-interval '6 minutes'
        where provider='email' and legal_entity_id=$1`, [f.legalEntityId]);
      await run();
      assert.equal((await status('graph_email')).incidentId, null);
      assert.equal((await pool.query('select policy_id from integration_alert_recoveries where incident_id=$1', [incidentId])).rows[0].policy_id, updated.id);
      await refusedMail();
      await refusedMail();
      await run();
      assert.equal(await incidentCount(), 2);
      assert.equal((await noticeFor(admin)).filter(n => n.reasons.length === 2).length, 1);

      const teamsPolicy = must(await adopt('graph_teams', {...definition, requestId:randomUUID(), failureLimit:1})).policy;
      must(await send('Synthetic rejected Teams activity', 'Teams'));
      await run();
      assert.equal((await status('graph_teams')).failures, 0, 'an absent Teams link is not a provider failure');
      await pool.query("insert into teams_user_links(employee_id,teams_user_id,status) values($1,'synthetic-alert-target','Linked')", [f.ownerId]);
      must(await send('Synthetic rejected Teams activity', 'Teams'));
      await run();
      assert.equal((await status('graph_teams')).failures, 1);
      assert.equal(await incidentCount(), 3);
      const disable = {requestId:randomUUID(), expectedPolicyId:teamsPolicy.id, enabled:false, reason:'Synthetic pause'};
      const disabled = await verifyPolicyAudit(await adopt('graph_teams',disable),teamsPolicy,disable.reason);
      assert.equal(disabled.enabled, false);
      assert.equal((await status('graph_teams')).enabled, false);
    });
});
console.log('Scoped provider alerts passed threshold, mandatory recipients, in-app acknowledgement, outage recovery and safe route retries.');
