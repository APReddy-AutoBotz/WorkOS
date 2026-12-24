import assert from 'node:assert/strict';
import {randomBytes, randomUUID} from 'node:crypto';
import {verifyLedger} from '../server/pilot-check.mjs';
import {verifyInstalledSchema} from '../server/migration-runner.mjs';
import {spawnSync} from 'node:child_process';
import {readDeliveryHealth, readCommercialRiskHealth, readChannelHealth} from '../server/delivery-health.mjs';
import {checkRoster, coverageSummary, routingCommand} from './support/check-risk-routing.mjs';
import {checkCommercialCoverage, checkCommercialRouting, reconcileCommercialSources} from '../server/modules/commercial-drafting/risk-routing-check.mjs';
import {withCommercialDatabase, migrateCommercialDatabase} from './support/commercial-drafting-test.mjs';

async function verifyPilotPreflight(pool,databaseUrl) {
  // Use only the disposable database. A fresh install needs a separate audited
  // decision before the API may start. The verifier cannot register one.
  const build = 'c'.repeat(40);
  const origin = 'https://pilot.example.test';
  const preflight = (hours = '8') => spawnSync(process.execPath,[
    'server/pilot-check.mjs','--before-start',build,'pilot',origin,
  ],{encoding:'utf8',timeout:20000,env:{
    PATH:process.env.PATH, SystemRoot:process.env.SystemRoot,
    NODE_ENV:'production', APP_MODE:'production', APP_VERSION:'0.0.0', BUILD_SHA:build,
    WORKOS_RELEASE_ENVIRONMENT:'pilot', DATABASE_URL:databaseUrl, PGSSLMODE:'disable',
    IDENTITY_PROVIDER:'entra', ENTRA_TENANT_ID:randomUUID(), ENTRA_CLIENT_ID:randomUUID(),
    ENTRA_CLIENT_SECRET:randomBytes(32).toString('hex'), API_SESSION_SECRET:randomBytes(32).toString('hex'),
    API_SESSION_TTL_HOURS:hours, LOCAL_LOGIN_ENABLED:'false', APP_URL:origin,
    ENTRA_REDIRECT_URI:origin + '/api/auth/entra/callback',
  }});
  const hold = (result, stage) => {
    assert.equal(result.status,1);
    assert.equal(result.stdout,'');
    assert.deepEqual(JSON.parse(result.stderr),{error:'PILOT_CHECK_UNAVAILABLE',stage});
  };
  hold(preflight(),'session-policy');
  assert.equal((await pool.query('select * from deployment_session_policy')).rowCount,0);
  await pool.query('insert into deployment_session_policy(lifetime_ms) values(28800000)');
  hold(preflight('4'),'session-policy');
  const ready = preflight();
  assert.equal(ready.status,0,ready.stderr);
  const report = JSON.parse(ready.stdout);
  assert.equal(report.result,'preflight-passed');
  assert.equal(report.commit,build);
  assert.equal(report.ledger.checked,(await pool.query('select id from schema_migrations')).rowCount);
  assert.equal((await pool.query("select id from audit_logs where action='SetSessionLifetime'")).rowCount,1);
  const client = await pool.connect();
  try {
    await client.query('begin');
    const reader = 'ledger_reader_' + randomBytes(8).toString('hex');
    await client.query('create role ' + reader);
    await client.query('grant usage on schema public to ' + reader);
    await client.query('grant select (id,checksum) on public.schema_migrations to ' + reader);
    await client.query('set local role ' + reader);
    assert.deepEqual(await verifyLedger(client),report.ledger);
    await client.query('reset role');
    for (const value of [null,'0'.repeat(64)]) {
      await client.query('update schema_migrations set checksum=$1 where id=$2',[value,report.ledger.migrationLevel]);
      await assert.rejects(verifyLedger(client));
    }
    await client.query('delete from schema_migrations where id=$1',[report.ledger.migrationLevel]);
    await assert.rejects(verifyLedger(client));
  } finally {
    await client.query('rollback');
    client.release();
  }
}

function cli(databaseUrl, ...args) {
  return spawnSync(process.execPath, ['server/delivery-health.mjs', ...args], {
    encoding: 'utf8', timeout: 15000,
    env: {...process.env, NODE_ENV: 'test', APP_MODE: 'test', DATABASE_URL: databaseUrl, PGSSLMODE: 'disable'},
  });
}

await withCommercialDatabase(async ({pool, databaseUrl}) => {
  const inventory = {
    organizationId:'synthetic-org', legalEntityId:'synthetic-entity',
    sources:['fixedFee','serviceMargin','purchaseOrder','retainer']
      .map(kind=>({kind, sourceId:"unconfigured' OR true --"})),
  };
  const refused = (input, mode) => {
    const result = routingCommand(databaseUrl, input, mode);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr.trim(), '{"error":"DELIVERY_HEALTH_UNAVAILABLE"}');
  };
  const scope = {organizationId:inventory.organizationId,legalEntityId:inventory.legalEntityId};
  refused(JSON.stringify(scope), '--commercial-coverage');
  refused(JSON.stringify(inventory));
  refused(JSON.stringify(inventory), '--commercial-reconcile');
  const missingSchema = cli(databaseUrl);
  assert.equal(missingSchema.status, 1);
  assert.equal(missingSchema.stdout, '');
  assert.deepEqual(JSON.parse(missingSchema.stderr), {error: 'DELIVERY_HEALTH_UNAVAILABLE'});
  const missingRiskSchema = cli(databaseUrl, '--commercial-risk');
  for (const args of [['--channels'], ['--channels', '--commercial-risk']]) {
    const missing = cli(databaseUrl, ...args);
    assert.equal(missing.status, 1);
    assert.equal(missing.stdout, '');
    assert.deepEqual(JSON.parse(missing.stderr), {error:'DELIVERY_HEALTH_UNAVAILABLE'});
  }
  assert.equal(missingRiskSchema.status, 1);
  assert.equal(missingRiskSchema.stdout, '');
  assert.deepEqual(JSON.parse(missingRiskSchema.stderr), {error: 'DELIVERY_HEALTH_UNAVAILABLE'});
  const verify = () => verifyInstalledSchema({databaseUrl, sslMode:'disable'});
  await assert.rejects(verify(), {code:'42P01'});
  assert.equal((await pool.query("select to_regclass('public.schema_migrations') as ledger")).rows[0].ledger, null);
  await migrateCommercialDatabase(pool);
  const installed = await verify();
  const saved = await pool.query('select id, checksum from schema_migrations order by id');
  assert.equal(installed.checked, saved.rowCount);
  assert.equal(installed.migrationLevel, saved.rows.at(-1).id);
  await pool.query("insert into schema_migrations(id) values ('unknown_fixture')");
  await assert.rejects(verify(), {code:'MIGRATION_LEDGER_INVALID'});
  await pool.query("delete from schema_migrations where id='unknown_fixture'");
  assert.deepEqual((await pool.query('select id, checksum from schema_migrations order by id')).rows,saved.rows);
  await verifyPilotPreflight(pool,databaseUrl);
  const empty = coverageSummary(databaseUrl,scope);
  assert.equal(empty.complete,false);
  assert.ok(Object.values(empty.counts).every(row=>row.total===0));
  for (const invalid of [inventory, {...scope,organizationId:' '}, {...scope,asOf:'2020-01-01'}, {}]) {
    refused(JSON.stringify(invalid), '--commercial-coverage');
  }
  for (const sources of [[],[inventory.sources[0],inventory.sources[0]],
    [{kind:'fixedFee',sourceId:'\ud800'}], [{kind:'fixedFee',sourceId:'x',resolved:true}],
    Array.from({length:10001}, (_,i) => ({kind:'retainer',sourceId:String(i)}))]) {
    refused(JSON.stringify({...scope,sources}), '--commercial-reconcile');
  }
  refused(' '.repeat(1048576)+JSON.stringify(inventory),'--commercial-reconcile');
  const unlisted = checkRoster(databaseUrl,scope,inventory.sources,false);
  assert.ok(Object.values(unlisted).every(row => row.missingFromScope === 1 && row.total === 0));
  const batch = Array.from({length:101}, (_,i) => ({kind:'fixedFee',sourceId:String(i)}));
  assert.equal(checkRoster(databaseUrl,scope,batch,false).fixedFee.missingFromScope,101);
  const absent = routingCommand(databaseUrl, JSON.stringify(inventory));
  assert.equal(absent.status, 2, absent.stderr);
  const {sampledAt:routingTime, ...report} = JSON.parse(absent.stdout);
  assert.ok(Number.isFinite(Date.parse(routingTime)));
  assert.deepEqual(report, {
    allListedResolved:false,
    checks:inventory.sources.map(({kind}, i)=>({position:i+1, kind, status:'POLICY_UNAVAILABLE'})),
  });
  for (const input of [
    '', '{', Buffer.from([0xff]), ' '.repeat(65537),
    ...[
      {sources:[]}, {organizationId:' '}, {legalEntityId:null}, {sources:Array(101).fill(inventory.sources[0])},
      {sources:[...inventory.sources,inventory.sources[0]]}, {sources:[{kind:'constructor',sourceId:'x'}]},
      {sources:[{...inventory.sources[0], managerId:'client-supplied'}]}, {asOf:'2000-01-01'},
    ].map(change=>JSON.stringify({...inventory,...change})),
  ]) refused(input);
  const riskSample = cli(databaseUrl, '--commercial-risk');
  assert.equal(riskSample.status, 0, riskSample.stderr);
  const {sampledAt: riskTime, queues} = JSON.parse(riskSample.stdout);
  assert.ok(Number.isFinite(Date.parse(riskTime)));
  assert.deepEqual(Object.keys(queues).sort(), ['fixedFee','purchaseOrder','retainer','serviceMargin']);
  for (const gauges of Object.values(queues)) assert.deepEqual(gauges, {pending:0,due:0,retrying:0,oldestDueSeconds:null});
  const sample = cli(databaseUrl);
  const channels = cli(databaseUrl, '--channels');
  assert.equal(channels.status, 0, channels.stderr);
  const {sampledAt:channelTime, queues:channelQueues} = JSON.parse(channels.stdout);
  assert.ok(Number.isFinite(Date.parse(channelTime)));
  assert.deepEqual(Object.keys(channelQueues).sort(), [
    'approvalCompletions', 'approvalStages', 'assignments', 'commercialPrompts', 'commercialRisks',
    'corrections', 'digests', 'invoiceActions', 'invoiceSuccesses', 'legacy', 'workPeriods',
  ]);
  for (const row of Object.values(channelQueues)) assert.deepEqual(row, {
    pending:0, retrying:0, due:0, oldestDueSeconds:null, sending:0, failed:0, unconfirmed:0,
    attempts15m:{refused:0, unconfirmed:0},
  });
  assert.equal(sample.status, 0, sample.stderr);
  const {sampledAt, ...signals} = JSON.parse(sample.stdout);
  assert.ok(Number.isFinite(Date.parse(sampledAt)));
  assert.deepEqual(signals, {pendingInvoiceAlerts: 0, oldestPendingSeconds: null, integrationFailures15m: 0,
    notificationFailures15m: 0, invoiceNoticeProducerFailures15m: 0, invoiceNoticePersistenceFailures15m: 0});

  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query(`insert into integration_event_logs(provider,event_type,status,created_at)
      select 'synthetic','health-test',status,now()+offset_seconds*interval '1 second'
      from (values ('Failed',-30),('Failed',-1000),('Failed',3600),('Success',-30),('Pending',-30)) v(status,offset_seconds)`);
    await client.query(`with notice as (
      insert into notification_events(event_type,title,body) values ('synthetic','Sample','Private detail') returning id
    ) insert into notification_delivery_attempts(notification_id,channel,status,attempted_at)
      select id,'InApp',status,now()+offset_seconds*interval '1 second' from notice cross join
      (values ('Failed',-30),('Failed',-60),('Failed',-1000),('Failed',3600),('Delivered',-30)) v(status,offset_seconds)`);
    const role = 'health_reader_' + randomBytes(8).toString('hex');
    await client.query('create role ' + role);
    const channelTables = [];
    for (const prefix of [
      'protected_approval_channel', 'work_period_channel', 'approval_stage_channel', 'assignment_notice_channel',
      'commercial_prompt_channel', 'commercial_risk_channel', 'invoice_action_channel', 'approval_completion_channel',
      'invoice_success_channel', 'legacy_notification_channel', 'informational_digest',
    ]) {
      await client.query('grant select (status, next_attempt_at, attempt_count) on public.' + prefix + '_deliveries to ' + role);
      await client.query('grant select (outcome, settled_at) on public.' + prefix + '_attempts to ' + role);
      channelTables.push(prefix + '_deliveries', prefix + '_attempts');
    }
    for (const table of ['fixed_fee_risk_dispatch','po_risk_dispatch','retainer_risk_dispatch','service_margin_risk_dispatch']) {
      await client.query('grant select (next_attempt, failure, delivered_at) on public.' + table + ' to ' + role);
    }
    for (const source of ['(status,created_at) on public.integration_event_logs',
      '(status,attempted_at) on public.notification_delivery_attempts',
      '(id,status,created_at) on public.invoice_export_alert_outbox',
      '(outbox_id,result) on public.invoice_export_operational_alert_attempts',
      '(created_at) on public.invoice_export_notice_producer_failures',
      '(created_at) on public.invoice_export_notice_failures']) {
      await client.query('grant select ' + source + ' to ' + role);
    }
    await client.query('set local role ' + role);
    const health = await readDeliveryHealth(client);
    assert.deepEqual((await readChannelHealth(client)).queues, channelQueues);
    assert.deepEqual((await readCommercialRiskHealth(client)).queues,queues);
    assert.equal(health.integrationFailures15m, 1);
    assert.equal(health.notificationFailures15m, 2);
    await client.query('savepoint check_monitor_permissions');
    await assert.rejects(client.query('select account_id from public.approval_completion_channel_deliveries'), {code:'42501'});
    await client.query('rollback to savepoint check_monitor_permissions');
    await assert.rejects(client.query('select delivery_id from public.approval_completion_channel_attempts'), {code:'42501'});
    await client.query('rollback to savepoint check_monitor_permissions');
    await assert.rejects(checkCommercialCoverage(client,scope), {code:'42501'});
    await client.query('rollback to savepoint check_monitor_permissions');
    await assert.rejects(checkCommercialRouting(client,inventory), {code:'42501'});
    await client.query('rollback to savepoint check_monitor_permissions');
    await assert.rejects(client.query('select event_id from public.po_risk_dispatch'), {code: '42501'});
    await client.query('rollback to savepoint check_monitor_permissions');
    await assert.rejects(client.query('select attempted_at from public.invoice_export_operational_alert_attempts'), {code: '42501'});
    await client.query('rollback to savepoint check_monitor_permissions');
    await assert.rejects(client.query('select request_payload from public.integration_event_logs'), {code: '42501'});
    await client.query('rollback to savepoint check_monitor_permissions');
    await client.query('reset role');

    // A column grant can succeed even when the table policy hides every
    // failure. An incomplete snapshot must not look like an empty queue.
    for (const [table, read] of [
      ...channelTables.map(table => [table, readChannelHealth]),
      ...['integration_event_logs','notification_delivery_attempts','invoice_export_alert_outbox',
        'invoice_export_operational_alert_attempts','invoice_export_notice_producer_failures',
        'invoice_export_notice_failures'].map(table => [table,readDeliveryHealth]),
      ...['fixed_fee_risk_dispatch','po_risk_dispatch','retainer_risk_dispatch',
        'service_margin_risk_dispatch'].map(table => [table,readCommercialRiskHealth]),
    ]) {
      await client.query('savepoint filtered');
      await client.query('alter table public.'+table+' enable row level security');
      await client.query('set local role '+role);
      assert.equal((await client.query('select row_security_active($1::text) active',['public.'+table])).rows[0].active,true);
      await assert.rejects(read(client), {message:'Incomplete delivery monitoring snapshot'});
      await client.query('rollback to savepoint filtered');
    }
    await client.query('set local role '+role);
    assert.equal((await readDeliveryHealth(client)).notificationFailures15m,2);
    assert.deepEqual((await readCommercialRiskHealth(client)).queues,queues);
    await client.query('reset role');

    // Keep the queue reader restricted. A separate synthetic operator can read
    // the inputs, but a filtered inventory must never produce a success.
    const operator = 'coverage_reader_' + randomBytes(8).toString('hex');
    await client.query('create role ' + operator);
    await client.query('grant select on public.commercial_engagements, public.fixed_fee_risk_notice_policies to ' + operator);
    await client.query('alter table public.commercial_engagements enable row level security');
    await client.query('set local role ' + operator);
    assert.equal((await client.query("select row_security_active('public.commercial_engagements') active")).rows[0].active,true);
    await client.query('savepoint roster');
    await assert.rejects(reconcileCommercialSources(client,inventory), error =>
      error.code === '42501' && error.message.includes('row-level security'));
    await client.query('rollback to savepoint roster');
    await assert.rejects(checkCommercialCoverage(client,scope), error =>
      error.code === '42501' && error.message.includes('row-level security'));
  } finally {
    await client.query('rollback');
    client.release();
  }
});
console.log('Delivery monitoring passed empty, rolling-window, restricted-reader and unavailable-schema checks.');
