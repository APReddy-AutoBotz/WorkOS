import assert from 'node:assert/strict';
import {expectedMigrationsFrom} from './support/expected-migrations.mjs';
import {randomBytes} from 'node:crypto';
import {waitForOrganizationScopeLock} from './support/lifecycle-lock-test.mjs';
import {runMigrations} from '../server/migration-runner.mjs';
import {recordAuditEvent} from '../server/modules/audit/audit-record.mjs';
import {commercialFixture as f, withCommercialApi, withCommercialDatabase, withCommercialMigrationsThrough,
  migrateCommercialDatabase, seedCommercialIdentities, seedCommercialReferences} from './support/commercial-drafting-test.mjs';

const tokens = '/api/integrations/teams-action-tokens';
const check = (reply, status) => {
  assert.equal(reply.status, status, JSON.stringify(reply.body));
  return reply.body;
};

await withCommercialDatabase(async ({pool, databaseUrl}) => {
  await withCommercialMigrationsThrough(190, rootDir => runMigrations({pool, rootDir, logger:{log() {}}}));
  await seedCommercialReferences(pool);
  const identities = await seedCommercialIdentities(pool);
  const {manager, reader} = identities;
  await pool.query(`insert into role_permissions(role_name,permission_key,enabled) values
    ('Admin','integrations.teams_actions',true),('Admin','settings.manage',true)
    on conflict(role_name,permission_key) do update set enabled=true`);
  await pool.query("insert into user_roles(user_id,role_id) select $1,id from roles where name='Admin' on conflict do nothing", [reader.id]);
  await pool.query(`insert into user_organization_scopes(user_id,organization_id,legal_entity_id,active)
    values($1,$2,$3,true)`, [manager.id,f.organizationId,f.otherLegalEntityId]);
  await pool.query(`insert into teams_user_links(employee_id,teams_user_id,status)
    values($1,'synthetic-teams-action-recipient','Linked')`, [f.ownerId]);
  const priorToken = randomBytes(32).toString('hex');
  await pool.query(`insert into teams_action_tokens(id,token,entity_type,entity_id,action,expires_at,organization_id,legal_entity_id)
    values('synthetic-legacy-action',$1,'PortalLink','synthetic-portal','open_portal',now()+interval '1 hour',$2,$3)`,
  [priorToken,f.organizationId,f.legalEntityId]);
  const sentToken = randomBytes(32).toString('hex');
  await pool.query(`insert into teams_action_tokens(id,token,entity_type,entity_id,action,expires_at,organization_id,legal_entity_id)
    values('synthetic-previously-sent-action',$1,'PortalLink','synthetic-portal','open_portal',now()+interval '1 hour',$2,$3)`,
  [sentToken,f.organizationId,f.legalEntityId]);
  const oldTitle = 'Synthetic historic Teams send';
  await pool.query(`insert into notification_events(id,recipient_employee_id,event_type,title,body,entity_type,entity_id)
    values('synthetic-historical-notification',$1,'TeamsAction',$2,$3,'PortalLink','synthetic-portal')`,
  [f.ownerId,oldTitle,`Synthetic private Teams action body\n\nAction link: https://example.invalid/teams/actions/${sentToken}`]);
  await recordAuditEvent(pool,{user:{sub:manager.id,username:manager.username,activeRole:manager.role},organizationScope:f},{
    module:'Integrations',action:'Send Teams Action Notification',entityType:'PortalLink',entityId:'synthetic-portal',source:'Teams',
    details:'Synthetic historical acceptance',newValue:{notificationId:'synthetic-historical-notification',
      recipientEmployeeId:f.ownerId,actionReference:'synthetic-previously-sent-action',deliveryStatus:'Delivered'},
  });
  const snapshotTokens = async () => (await pool.query('select * from teams_action_tokens order by id')).rows;
  const legacyState = await snapshotTokens();
  assert.deepEqual((await migrateCommercialDatabase(pool)).applied, expectedMigrationsFrom('191_wos07_manual_teams_action_delivery'));
  assert.deepEqual((await migrateCommercialDatabase(pool)).applied, []);
  assert.deepEqual(await snapshotTokens(),legacyState);
  assert.equal((await pool.query('select count(*)::int as count from teams_action_send_requests')).rows[0].count,0);
  await pool.query(`create table synthetic_teams_provider_calls (
    title text not null, attempt_id text, reservation_visible boolean not null, result text not null
  )`);

  await withCommercialApi({databaseUrl, identities, teamsProviderFixture:'manual-action',
    onServerError:message=>process.stderr.write(message)}, async ({request}) => {
    const post = (path,body,more={}) => request(path,{method:'POST',body,...more});
    const issue = async () => check(await post(tokens,{entity_type:'PortalLink',entity_id:'synthetic-portal',action:'open_portal',
      target_url:'/approvals',expires_at:new Date(Date.now()+60*60_000).toISOString()}),200);
    const send = (token,title,extra={},more={}) => post(`${tokens}/${encodeURIComponent(token)}/send`,
      {recipient_employee_id:f.ownerId,title,body:'Synthetic private Teams action body',...extra},more);
    const witness = async title => (await pool.query('select attempt_id,reservation_visible,result from synthetic_teams_provider_calls where title=$1', [title])).rows;
    const release = await request('/api/organization-setup/module-releases/teams',{method:'PUT',body:{enabled:true,
      expectedRevision:0,evidence:'Synthetic manual Teams receipt acceptance'}});
    assert.equal(release.status,201,JSON.stringify(release.body));

    const historical = check(await send(sentToken,oldTitle),200);
    assert.equal(historical.notification_id,'synthetic-historical-notification');
    assert.equal(historical.delivery_status,'Delivered');
    assert.equal(historical.delivery_attempt_id,undefined);
    assert.deepEqual(await witness(oldTitle),[]);
    check(await send(sentToken,'Synthetic changed historical send'),409);

    const refusedTitle = 'Synthetic refusal to reserve Teams action';
    await pool.query(`create function synthetic_refuse_action_audit() returns trigger language plpgsql as $$
      begin raise exception 'Synthetic audit insert refused'; end $$;
      create trigger synthetic_refuse_action_reservation before insert on audit_logs for each row
      when (new.action='Reserve Teams Action Notification') execute function synthetic_refuse_action_audit()`);
    try {
      check(await send(priorToken, refusedTitle),500);
      assert.deepEqual(await witness(refusedTitle),[]);
      assert.equal((await pool.query('select count(*)::int as count from teams_action_send_requests')).rows[0].count,0);
      assert.equal((await pool.query("select count(*)::int as count from notification_events where title=$1", [refusedTitle])).rows[0].count,0);
    } finally {
      await pool.query('drop trigger synthetic_refuse_action_reservation on audit_logs');
    }

    const partialTitle = 'Synthetic Teams accepted before completion failure';
    await pool.query(`create trigger synthetic_refuse_action_completion before insert on audit_logs for each row
      when (new.action='Send Teams Action Notification') execute function synthetic_refuse_action_audit()`);
    let partial;
    try {
      partial = check(await send(priorToken,partialTitle),200);
      assert.equal(partial.delivery_status,'Unconfirmed');
      assert.deepEqual(await witness(partialTitle),[{attempt_id:partial.delivery_attempt_id,reservation_visible:true,result:'Accepted'}]);
      assert.equal((await pool.query('select finished_at from teams_action_send_attempts where id=$1',[partial.delivery_attempt_id])).rows[0].finished_at,null);
      assert.equal((await pool.query('select count(*)::int as count from notification_delivery_attempts where notification_id=$1',[partial.notification_id])).rows[0].count,0);
    } finally {
      await pool.query('drop trigger synthetic_refuse_action_completion on audit_logs; drop function synthetic_refuse_action_audit()');
    }
    const recovered = await send(priorToken,partialTitle);
    assert.deepEqual(check(recovered,200),partial);
    assert.equal((await witness(partialTitle)).length,1);
    check(await send(priorToken,'Synthetic changed Teams action'),409);
    check(await send(priorToken,partialTitle,{}, {identity:reader,role:'Admin'}),409);
    check(await send(priorToken,partialTitle,{recipient_employee_id:f.otherOwnerId}),403);
    check(await send(priorToken,partialTitle,{}, {scope:{organizationId:f.organizationId,legalEntityId:f.otherLegalEntityId}}),404);

    const accepted = await issue(), acceptedTitle = 'Synthetic concurrent Teams action';
    const contenders = await Promise.all([send(accepted.token,acceptedTitle),send(accepted.token,acceptedTitle)]);
    const results = contenders.map(reply=>check(reply,200));
    assert(results.some(item=>item.delivery_status==='Delivered'));
    assert.equal(new Set(results.map(item=>item.notification_id)).size,1);
    assert.equal(new Set(results.map(item=>item.delivery_attempt_id)).size,1);
    const receipt = check(await send(accepted.token,acceptedTitle),200);
    assert.equal(receipt.delivery_status,'Delivered');
    assert.deepEqual(await witness(acceptedTitle),[{attempt_id:receipt.delivery_attempt_id,reservation_visible:true,result:'Accepted'}]);
    await pool.query('update teams_action_tokens set used_at=now() where id=$1',[accepted.id]);
    assert.equal(check(await send(accepted.token,acceptedTitle),200).delivery_status,'Delivered');

    const retryable = await issue(), retryTitle = 'Synthetic retryable Teams action';
    const failed = check(await send(retryable.token,retryTitle),200);
    assert.equal(failed.delivery_status,'Failed');
    assert.ok(failed.delivery_retry_at);
    assert.deepEqual(check(await send(retryable.token,retryTitle),200),failed);
    assert.equal((await witness(retryTitle)).length,1);
    const explicit = {retry_after_attempt_id:failed.delivery_attempt_id};
    const tries = await Promise.all([send(retryable.token,retryTitle,explicit),send(retryable.token,retryTitle,explicit)]);
    const next = check(await send(retryable.token,retryTitle,explicit),200);
    assert.equal(next.delivery_status,'Delivered');
    assert.equal(next.notification_id,failed.notification_id);
    assert.notEqual(next.delivery_attempt_id,failed.delivery_attempt_id);
    assert(tries.every(reply=>check(reply,200).delivery_attempt_id===next.delivery_attempt_id));
    const dispatches = await witness(retryTitle);
    assert.equal(dispatches.length,2);
    assert(dispatches.every(item=>item.reservation_visible));
    assert.deepEqual(new Set(dispatches.map(item=>item.result)),new Set(['Accepted','Refused']));

    const scoped = await issue(), scopedTitle = 'Synthetic Teams action awaiting scope';
    const publisher = await pool.connect();
    let sendPending;
    let blocked;
    let profile;
    try {
      await publisher.query('begin');
      await publisher.query(
        'select id from legal_entities where organization_id=$1 and id=$2 for no key update',
        [f.organizationId,f.legalEntityId],
      );
      ({rows:[profile]} = await publisher.query(`
        update legal_entity_profile_versions set status='Inactive'
        where organization_id=$1 and legal_entity_id=$2 and status='Active'
          and current_date between effective_from and coalesce(effective_to,'infinity'::date)
        returning id
      `, [f.organizationId,f.legalEntityId]));
      assert(profile);
      sendPending = send(scoped.token, scopedTitle);
      await waitForOrganizationScopeLock(pool, publisher.processID);
      await publisher.query('commit');

      blocked = check(await sendPending,200);
      assert.equal(blocked.delivery_status,'Failed');
      assert.ok(blocked.delivery_attempt_id);
      assert.deepEqual(await witness(scopedTitle),[]);
      assert.equal((await pool.query('select 1 from notification_events where id=$1',[blocked.notification_id])).rowCount,1);
    } finally {
      await publisher.query('rollback');
      publisher.release();
      await Promise.allSettled([sendPending]);
      if (profile) await pool.query("update legal_entity_profile_versions set status='Active' where id=$1", [profile.id]);
    }
    assert.deepEqual(check(await send(scoped.token,scopedTitle),200),blocked);
    const resumed = check(await send(scoped.token,scopedTitle,{retry_after_attempt_id:blocked.delivery_attempt_id}),200);
    assert.equal(resumed.delivery_status,'Delivered');
    assert.equal(resumed.notification_id,blocked.notification_id);
    assert.notEqual(resumed.delivery_attempt_id,blocked.delivery_attempt_id);
    assert.deepEqual(await witness(scopedTitle),[{attempt_id:resumed.delivery_attempt_id,reservation_visible:true,result:'Accepted'}]);

    const deferred = await issue(), deferredTitle = 'Synthetic deferred Teams action';
    const backoff = check(await send(deferred.token,deferredTitle),200);
    assert.equal(backoff.delivery_status,'Failed');
    assert(new Date(backoff.delivery_retry_at).getTime()>Date.now());
    assert.deepEqual(check(await send(deferred.token,deferredTitle,{retry_after_attempt_id:backoff.delivery_attempt_id}),200),backoff);
    assert.deepEqual(await witness(deferredTitle),[{attempt_id:backoff.delivery_attempt_id,reservation_visible:true,result:'Refused'}]);

    const uncertain = await issue(), uncertainTitle = 'Synthetic uncertain Teams action';
    const unknown = check(await send(uncertain.token,uncertainTitle),200);
    assert.equal(unknown.delivery_status,'Unconfirmed');
    assert.equal(check(await send(uncertain.token,uncertainTitle,{retry_after_attempt_id:unknown.delivery_attempt_id}),200).delivery_status,'Unconfirmed');
    assert.deepEqual(await witness(uncertainTitle),[{attempt_id:unknown.delivery_attempt_id,reservation_visible:true,result:'Accepted'}]);
    const {rows:audits} = await pool.query(`select user_id,active_role,source,old_value,new_value from audit_logs
      where action in ('Reserve Teams Action Notification','Send Teams Action Notification') and new_value->>'notificationId'=$1`,
    [next.notification_id]);
    assert.equal(audits.length,4);
    assert(audits.every(audit=>audit.user_id===manager.id && audit.active_role===manager.role && audit.source==='Teams'));
    assert(!JSON.stringify(audits).includes(retryable.token));
    assert(!JSON.stringify(audits).includes('Synthetic private Teams action body'));
    await assert.rejects(pool.query("update teams_action_send_attempts set delivery_status='Failed' where id=$1",[next.delivery_attempt_id]),{code:'55000'});
  });
});
console.log('Manual Teams action sends passed populated upgrade, durable provider-visible intent, audit rollback, scoped replay, concurrent claiming, explicit retry and ambiguous delivery recovery.');
