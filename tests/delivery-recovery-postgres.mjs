import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {captureDeliveryRecovery} from '../server/delivery-recovery.mjs';
import {withCommercialDatabase, migrateCommercialDatabase} from './support/commercial-drafting-test.mjs';

await withCommercialDatabase(async ({pool, databaseUrl}) => {
  function run(args, input, status) {
    const result = spawnSync(process.execPath, ['server/delivery-recovery.mjs', ...args], {
      encoding: 'utf8', timeout: 20000, input,
      env: {...process.env, NODE_ENV: 'test', APP_MODE: 'test', DATABASE_URL: databaseUrl, PGSSLMODE: 'disable'},
    });
    assert.equal(result.status, status);
    if (status === 1) {
      assert.equal(result.stdout, '');
      assert.equal(result.stderr.trim(), '{"error":"DELIVERY_RECOVERY_UNAVAILABLE"}');
      return;
    }
    assert.equal(result.stderr, '');
    assert.doesNotMatch(result.stdout, /private|synthetic|postgres|@/i);
    return result.stdout;
  }
  const capture = () => run(['--capture'], '', 0);
  const compare = (input, status) => JSON.parse(run(['--compare'], input, status));
  run(['--capture'], '', 1);
  await migrateCommercialDatabase(pool);
  const empty = capture();
  assert.deepEqual(compare(empty, 0), {matches:true, deliveries:0, attempts:0, unsettledDeliveries:0, unsettledAttempts:0});
  for (const bad of ['', 'private', empty + empty, empty.replace('"version":1', '"version":2'),
    empty.replace('"attempts":0', '"attempts":0,"attempts":0'), ' '.repeat(4096) + empty]) {
    run(['--compare'], bad, 1);
  }
  run(['--compare', 'private'], empty, 1);

  // Cross a cursor page with claims and their corresponding attempts.
  await pool.query(`with events as (
      insert into notification_events(event_type,title,body)
      select 'synthetic','Sample','Private detail' from generate_series(1,513) returning id
    ) insert into legacy_notification_channel_deliveries
      (notification_id,organization_id,legal_entity_id,employee_id,operation_id,channel,subject,body)
      select events.id,entity.organization_id,entity.id,'synthetic','synthetic','Email','Private subject','Private body'
      from events cross join (select organization_id,id from legal_entities limit 1) entity`);
  await pool.query(`insert into legacy_notification_channel_attempts(delivery_id,attempt,provider)
    select id,1,'mock' from legacy_notification_channel_deliveries`);
  const pending = capture();
  assert.deepEqual(compare(pending, 2), {matches:true, deliveries:513, attempts:513, unsettledDeliveries:513, unsettledAttempts:513});
  assert.equal(compare(empty, 2).matches, false);
  await pool.query("update legacy_notification_channel_deliveries set status='Sending',attempt_count=1,next_attempt_at=null");
  assert.equal(compare(capture(), 2).unsettledAttempts, 513);
  await pool.query("update legacy_notification_channel_attempts set outcome='Suppressed',settled_at=now()");
  await pool.query("update legacy_notification_channel_deliveries set status='Suppressed'");
  const settled = capture();
  assert.deepEqual(compare(settled, 0), {matches:true, deliveries:513, attempts:513, unsettledDeliveries:0, unsettledAttempts:0});
  assert.equal(compare(pending, 2).matches, false);
  await pool.query("update legacy_notification_channel_deliveries set body='Changed private body'");
  assert.equal(compare(settled, 2).matches, false);
  // In this disposable database, model restored states without dispatching.
  // The digest provider journey separately checks real membership and retries.
  for (const table of ['approval_completion_channel_deliveries', 'invoice_success_channel_deliveries',
    'informational_digest_deliveries', 'informational_digest_members']) {
    await pool.query('alter table ' + table + ' rename to original_' + table);
    await pool.query('create table ' + table + ' as select * from original_' + table + ' with no data');
  }
  await pool.query(`
    insert into approval_completion_channel_deliveries (id,status,next_attempt_at,digest_due_at)
      values (gen_random_uuid(),'Pending','infinity',now());
    insert into invoice_success_channel_deliveries (id,status,next_attempt_at,digest_due_at)
      values (gen_random_uuid(),'Pending','infinity',now());
    insert into informational_digest_deliveries (id,status) values (gen_random_uuid(),'Suppressed');
  `);
  assert.equal(compare(capture(), 2).unsettledDeliveries, 2, 'Parked without a bundle');
  await pool.query(`
    insert into informational_digest_members (id,bundle_id,position,approval_delivery_id)
      select gen_random_uuid(),b.id,1,d.id from informational_digest_deliveries b, approval_completion_channel_deliveries d;
    insert into informational_digest_members (id,bundle_id,position,invoice_delivery_id)
      select gen_random_uuid(),b.id,2,d.id from informational_digest_deliveries b, invoice_success_channel_deliveries d;
  `);
  const suppressed = capture();
  assert.equal(compare(suppressed, 0).unsettledDeliveries, 0);
  await pool.query('update informational_digest_members set id=gen_random_uuid()');
  assert.equal(compare(suppressed, 2).matches, false, 'Membership changed with identical counts');
  await pool.query("update informational_digest_deliveries set status='Unconfirmed'");
  assert.equal(compare(capture(), 2).unsettledDeliveries, 3);
  await pool.query("update informational_digest_deliveries set status='Accepted'");
  assert.equal(compare(capture(), 0).unsettledDeliveries, 0);
  await pool.query("update invoice_success_channel_deliveries set next_attempt_at=now()");
  assert.equal(compare(capture(), 2).unsettledDeliveries, 1, 'Immediate work cannot inherit bundle status');
  await pool.query(`insert into legacy_notification_channel_attempts(delivery_id,attempt,provider,outcome,settled_at)
    select delivery_id,2,'mock','Unconfirmed',now() from legacy_notification_channel_attempts limit 1`);
  assert.equal(compare(capture(), 2).unsettledAttempts, 1);

  const client = await pool.connect();
  const reader = 'recovery_reader_' + randomBytes(8).toString('hex');
  try {
    await client.query('create role ' + reader);
    try {
      await client.query('grant select on all tables in schema public to ' + reader);
      await client.query('set role ' + reader);
      assert.equal((await captureDeliveryRecovery(client)).deliveries, 516);
      await client.query('reset role');
      await client.query('alter table informational_digest_members enable row level security');
      await client.query('set role ' + reader);
      await assert.rejects(captureDeliveryRecovery(client), /Incomplete ledger/);
      await client.query('reset role');
      await client.query('alter table informational_digest_members disable row level security');
      await client.query('alter table legacy_notification_channel_deliveries enable row level security');
      await client.query('set role ' + reader);
      await assert.rejects(captureDeliveryRecovery(client), /Incomplete ledger/);
    } finally {
      await client.query('reset role');
      await client.query('drop owned by ' + reader);
      await client.query('drop role ' + reader);
    }
  } finally {
    client.release();
  }
  await pool.query('alter table informational_digest_attempts rename to hidden_attempts');
  run(['--compare'], settled, 1);
  await pool.query('create view informational_digest_attempts as select * from hidden_attempts where false');
  run(['--capture'], '', 1);
});
console.log('Delivery recovery comparison passed with complete, stale, unresolved, filtered and unavailable ledgers.');
