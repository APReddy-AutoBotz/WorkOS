import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {runMigrations} from '../server/migration-runner.mjs';
import {recordAuditEvent} from '../server/modules/audit/audit-record.mjs';
import {recordLegacyNotification} from '../server/modules/notifications/legacy-channel-delivery.mjs';
import {processLegacyNotificationChannels} from '../server/modules/notifications/protected-approval-channel-worker.mjs';
import {commercialFixture as f, withCommercialApi, withCommercialDatabase, withCommercialMigrationsThrough,
  migrateCommercialDatabase, seedCommercialReferences, seedCommercialIdentities} from './support/commercial-drafting-test.mjs';
import {expectedMigrationsFrom} from './support/expected-migrations.mjs';

// The API fixture starts in test mode. Give its worker the same release decisions.
process.env.WORKOS_RELEASE_ENVIRONMENT = 'test';
await withCommercialDatabase(async ({pool,databaseUrl}) => {
  await withCommercialMigrationsThrough(191, rootDir => runMigrations({pool,rootDir,logger:{log() {}}}));
  await seedCommercialReferences(pool);
  const {manager,reader} = await seedCommercialIdentities(pool);
  await pool.query('update users set employee_record_id=$2 where id=$1',[reader.id,f.ownerId]);
  await pool.query("insert into notification_events(id,recipient_employee_id,event_type,title,body) values('historic',$1,'ApprovalDecided','Historical notice','Existing inbox receipt')",[f.ownerId]);
  const historical = (await pool.query("select * from notification_events where id='historic'")).rows;
  assert.deepEqual((await migrateCommercialDatabase(pool)).applied,expectedMigrationsFrom('192_wos07_legacy_notification_channel_delivery'));
  assert.deepEqual((await migrateCommercialDatabase(pool)).applied,[]);
  assert.deepEqual((await pool.query("select * from notification_events where id='historic'")).rows,historical);
  assert.equal((await pool.query('select * from legacy_notification_channel_deliveries')).rowCount,0);

  const release = (module,revision,enabled) => pool.query(`
    insert into module_release_decisions (organization_id,environment,module,revision,enabled,evidence,owner_id)
    values($1,$2,$3,$4,$5,'Synthetic legacy delivery check',$6)
  `,[f.organizationId,process.env.WORKOS_RELEASE_ENVIRONMENT ?? process.env.APP_MODE ?? 'development',module,revision,enabled,manager.id]);
  await release('teams',1,true);
  await release('notifications',1,true);
  await pool.query("insert into teams_user_links(employee_id,teams_user_id,teams_tenant_id,status) values($1,'synthetic-recipient','synthetic-tenant','Linked')",[f.ownerId]);
  const preference = (key,email,teams) => pool.query(`
    insert into notification_preferences(employee_id,event_type,email,teams) values($1,$2,$3,$4)
    on conflict(employee_id,event_type) do update set email=excluded.email,teams=excluded.teams
  `,[f.ownerId,key,email,teams]);
  const calls = [];
  let behavior = async () => ({statusCode:202});
  async function send(channel, message) {
    const {rows:[receipt]} = await pool.query(`
      select d.status, n.entity_id from legacy_notification_channel_attempts a
      join legacy_notification_channel_deliveries d on d.id=a.delivery_id join notification_events n on n.id=d.notification_id
      join approval_records src on (src.entity_type,src.entity_id)=(n.entity_type,n.entity_id)
      where a.id=$1 and exists(select 1 from notification_delivery_attempts i where i.notification_id=n.id and i.channel='InApp')
    `,[message.requestId]);
    assert.equal(receipt?.status,'Sending');
    calls.push({channel,message,source:receipt.entity_id});
    return behavior(channel);
  }
  const providers = {modeFor:()=>'graph',teamsTenantId:'synthetic-tenant',
    sendEmail:(_provider,message)=>send('Email',message),sendTeams:(_provider,message)=>send('Teams',message)};
  const drain = () => processLegacyNotificationChannels(pool,providers);
  const statuses = async source => (await pool.query(`
    select d.channel,d.status,d.attempt_count from legacy_notification_channel_deliveries d
    join notification_events n on n.id=d.notification_id where n.entity_id=$1 order by d.channel
  `,[source])).rows.map(row=>[row.channel,row.status,row.attempt_count]);
  async function reserve(eventType, {rollback=false,scope=f,repeat=false}={}) {
    const client = await pool.connect();
    const entityId = randomUUID();
    const entityType = eventType==='AllocationChangeApproved' ? 'AllocationChange' : 'LeaveRequest';
    const notice = {eventType,entityType,entityId,recipientEmployeeId:f.ownerId,title:'Synthetic notice',body:'Synthetic message'};
    const req = {organizationScope:scope,operationId:randomUUID(),correlationId:randomUUID(),
      user:{sub:manager.id,username:manager.username,activeRole:manager.role}};
    try {
      await client.query('begin');
      await client.query('insert into approval_records(entity_type,entity_id,subject_employee_id) values($1,$2,$3)',[entityType,entityId,f.ownerId]);
      await recordLegacyNotification(client,req,notice,recordAuditEvent);
      if (repeat) await recordLegacyNotification(client,req,notice,recordAuditEvent);
      if (rollback) {
        await drain();
        assert.deepEqual(calls.filter(call=>call.source===entityId),[]);
        throw Error('Synthetic source rollback');
      }
      await client.query('commit');
    } catch (error) {
      await client.query('rollback');
      if (!rollback || error.message!=='Synthetic source rollback') throw error;
    } finally {
      client.release();
    }
    return entityId;
  }
  const key = 'ApprovalRequested';
  await preference(key,true,true);
  const rolledBack = await reserve(key,{rollback:true});
  await drain();
  assert.equal(calls.length,0);
  for (const table of ['approval_records','notification_events']) {
    assert.equal((await pool.query(`select 1 from ${table} where entity_id=$1`,[rolledBack])).rowCount,0);
  }
  await assert.rejects(reserve(key,{scope:{organizationId:f.organizationId,legalEntityId:f.otherLegalEntityId}}),/scoped source recipient/);
  for (const eventType of [key,'ApprovalDecided','AllocationChangeApproved']) {
    await preference(eventType,true,true);
    const source = await reserve(eventType,{repeat:true});
    assert.deepEqual(await statuses(source),[['Email','Pending',0],['Teams','Pending',0]]);
    // The compatibility projection can lag an effective, active profile.
    await pool.query("update legal_entities set status='Inactive' where id=$1",[f.legalEntityId]);
    try {
      await Promise.all([drain(),drain()]);
    } finally {
      await pool.query("update legal_entities set status='Active' where id=$1",[f.legalEntityId]);
    }
    assert.deepEqual(await statuses(source),[['Email','Accepted',1],['Teams','Accepted',1]]);
    assert.equal(calls.filter(call=>call.source===source).length,2);
    assert.equal((await pool.query('select 1 from notification_events where entity_id=$1',[source])).rowCount,1);
  }

  const inactive = await reserve(key);
  const {rows:[inactiveProfile]} = await pool.query(
    "update legal_entity_profile_versions set status='Inactive' where organization_id=$1 and legal_entity_id=$2 returning id",
    [f.organizationId,f.legalEntityId],
  );
  assert.ok(inactiveProfile);
  try {
    await drain();
    assert.deepEqual(calls.filter(call=>call.source===inactive),[], 'inactive effective scope must stop provider delivery');
    assert.deepEqual(await statuses(inactive),[['Email','Suppressed',1],['Teams','Suppressed',1]]);
    const refused = await pool.query(
      "select a.code from legacy_notification_channel_attempts a join legacy_notification_channel_deliveries d on d.id=a.delivery_id join notification_events n on n.id=d.notification_id where n.entity_id=$1",
      [inactive],
    );
    assert.deepEqual(refused.rows,[{code:'RECIPIENT_NOT_AUTHORIZED'},{code:'RECIPIENT_NOT_AUTHORIZED'}]);
    const inbox = await pool.query(
      "select 1 from notification_delivery_attempts a join notification_events n on n.id=a.notification_id where n.entity_id=$1 and a.channel='InApp'",
      [inactive],
    );
    assert.equal(inbox.rowCount,1);
  } finally {
    await pool.query("update legal_entity_profile_versions set status='Active' where id=$1",[inactiveProfile.id]);
  }

  const retry = await reserve(key);
  behavior = async channel => {
    if (channel==='Teams') throw Error('Synthetic lost receipt');
    throw Object.assign(Error('Synthetic refusal'),{deliveryOutcome:'NotDelivered',statusCode:429,retryAfterSeconds:240});
  };
  await drain();
  assert.deepEqual(await statuses(retry),[['Email','Pending',1],['Teams','Unconfirmed',1]]);
  assert.equal((await pool.query("select 1 from legacy_notification_channel_deliveries where status='Pending' and next_attempt_at>now()+interval '230 seconds'")).rowCount,1);
  const {rows:[queued]} = await pool.query(`select d.notification_id,d.next_attempt_at from legacy_notification_channel_deliveries d
    join notification_events n on n.id=d.notification_id where n.entity_id=$1 and d.channel='Email'`,[retry]);
  await withCommercialApi({databaseUrl,identities:{manager,reader}},async ({request}) => {
    const route = '/api/notification-delivery-attempts';
    assert.equal((await request(route,{identity:reader})).status,403);
    const readHistory = async () => {
      const response = await request(route);
      assert.equal(response.status,200,JSON.stringify(response.body));
      return response.body.filter(row=>row.notification_id===queued.notification_id);
    };
    const before = await readHistory();
    const refused = before.find(row=>row.channel==='Email');
    assert.equal(refused.status,'Failed');
    assert.equal(refused.nextAttemptAt,queued.next_attempt_at.toISOString());
    const uncertain = before.find(row=>row.channel==='Teams');
    assert.ok(uncertain.reconciliationAttemptId);
    assert.equal(uncertain.nextAttemptAt,undefined);
    behavior = async () => ({statusCode:202});
    await drain();
    assert.equal(calls.filter(call=>call.source===retry).length,2);
    await pool.query("update legacy_notification_channel_deliveries set next_attempt_at=now() where status='Pending'");
    await Promise.all([drain(),drain()]);
    const after = await readHistory();
    assert.ok(after.every(row=>row.nextAttemptAt===undefined));
    assert.equal(after.find(row=>row.id===refused.id).status,'Failed');
    assert.equal(after.filter(row=>row.channel==='Email' && row.status==='Delivered').length,1);
    assert.equal(after.find(row=>row.id===uncertain.id).reconciliationAttemptId,uncertain.reconciliationAttemptId);
  });
  assert.deepEqual(await statuses(retry),[['Email','Accepted',2],['Teams','Unconfirmed',1]]);
  assert.equal(calls.filter(call=>call.source===retry && call.channel==='Teams').length,1);

  const changed = await reserve(key);
  await pool.query("update employees set email='synthetic-changed@example.test' where id=$1",[f.ownerId]);
  await pool.query('delete from teams_user_links where employee_id=$1',[f.ownerId]);
  await pool.query("insert into teams_user_links(employee_id,teams_user_id,teams_tenant_id,status) values($1,'synthetic-recipient','synthetic-tenant','Linked')",[f.ownerId]);
  await drain();
  assert.deepEqual(await statuses(changed),[['Email','Suppressed',1],['Teams','Suppressed',1]]);

  const withdrawn = await reserve(key);
  await preference(key,false,true);
  await release('teams',2,false);
  await drain();
  assert.deepEqual(await statuses(withdrawn),[['Email','Suppressed',1],['Teams','Suppressed',1]]);
  await preference(key,true,true);
  const disabled = await reserve(key);
  await release('notifications',2,false);
  await drain();
  assert.deepEqual(await statuses(disabled),[['Email','Suppressed',1]]);
  await release('notifications',3,true);
  const unauthorized = await reserve(key);
  await pool.query('update user_organization_scopes set active=false where user_id=$1',[reader.id]);
  await drain();
  assert.deepEqual(await statuses(unauthorized),[['Email','Suppressed',1]]);
  await pool.query('update user_organization_scopes set active=true where user_id=$1',[reader.id]);
  const relinked = await reserve(key);
  await pool.query('update users set employee_record_id=null where id=$1',[reader.id]);
  await pool.query('update users set employee_record_id=$2 where id=$1',[reader.id,f.ownerId]);
  await drain();
  assert.deepEqual(await statuses(relinked),[['Email','Suppressed',1]]);
  assert.equal(calls.length,9);

  const readWorkerAudit = async source => (await pool.query(`
    select a.action,a.user_id,a.active_role,a.source,a.organization_id,a.legal_entity_id,a.operation_id,a.correlation_id,
      a.old_value,a.new_value,a.reason,t.id as attempt_id,d.operation_id as source_operation
    from legacy_notification_channel_deliveries d join notification_events n on n.id=d.notification_id
    join legacy_notification_channel_attempts t on t.delivery_id=d.id
    join audit_logs a on a.operation_id='notification-channel/' || t.id and a.entity_id=d.id::text
    where n.entity_id=$1 order by a.action`,[source])).rows;
  const claimRefused = await reserve(key);
  await pool.query(`create function refuse_test_channel_audit() returns trigger language plpgsql as $$
    begin raise exception 'Synthetic channel audit refusal'; end $$;
    create trigger refuse_test_channel_claim before insert on audit_logs for each row
    when (new.action='Claim Notification Channel Attempt') execute function refuse_test_channel_audit()`);
  await assert.rejects(drain(),/Synthetic channel audit refusal/);
  assert.deepEqual(await statuses(claimRefused),[['Email','Pending',0]]);
  assert.deepEqual(await readWorkerAudit(claimRefused),[]);
  assert.equal(calls.filter(call=>call.source===claimRefused).length,0);
  await pool.query('drop trigger refuse_test_channel_claim on audit_logs');
  await drain();
  assert.deepEqual(await statuses(claimRefused),[['Email','Accepted',1]]);
  assert.equal(calls.filter(call=>call.source===claimRefused).length,1);

  // The provider accepted but the audit and result transaction could not commit.
  const interrupted = await reserve(key);
  await pool.query("alter table legacy_notification_channel_attempts alter started_at set default clock_timestamp()-interval '3 minutes'");
  await pool.query(`create trigger refuse_test_channel_settlement before insert on audit_logs for each row
    when (new.action='Settle Notification Channel Attempt') execute function refuse_test_channel_audit()`);
  await assert.rejects(drain(),/Synthetic channel audit refusal/);
  await pool.query('drop trigger refuse_test_channel_settlement on audit_logs; drop function refuse_test_channel_audit()');
  assert.deepEqual(await statuses(interrupted),[['Email','Sending',1]]);
  assert.deepEqual((await readWorkerAudit(interrupted)).map(row=>row.action),['Claim Notification Channel Attempt']);
  await Promise.all([drain(),drain()]);
  assert.deepEqual(await statuses(interrupted),[['Email','Unconfirmed',1]]);
  assert.equal(calls.filter(call=>call.source===interrupted).length,1);
  const transitions=await readWorkerAudit(interrupted);
  assert.deepEqual(transitions.map(row=>[row.action,row.old_value.status,row.old_value.attempt,row.new_value.status,row.new_value.attempt,row.reason]),[
    ['Claim Notification Channel Attempt','Pending',0,'Sending',1,null],
    ['Settle Notification Channel Attempt','Sending',1,'Unconfirmed',1,'ATTEMPT_EXPIRED'],
  ]);
  for (const row of transitions) {
    assert.deepEqual([row.user_id,row.active_role,row.source,row.organization_id,row.legal_entity_id,row.correlation_id],
      ['system','system','System',f.organizationId,f.legalEntityId,row.source_operation]);
    assert.equal(row.new_value.attemptId,row.attempt_id);
    assert.equal(row.new_value.ledger,'LegacyNotification');
    assert.equal(row.new_value.provider,'graph');
    assert.equal(row.new_value.sourceOperationId,row.source_operation);
    assert.equal(Object.hasOwn(row.new_value,'recipient'),false);
  }
  await assert.rejects(pool.query("delete from legacy_notification_channel_attempts where outcome='Accepted'"),{code:'55000'});
});
console.log('Legacy approval and allocation notices passed atomicity, scope, preferences, releases, link changes, concurrent dispatch, backoff, ambiguous receipt recovery and populated upgrade.');
