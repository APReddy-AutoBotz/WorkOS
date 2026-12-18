import {startFixtureServer} from './compiled-fixture-server.mjs';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {assertRouting, routingCommand} from './check-risk-routing.mjs';
import {setTimeout as delay} from 'node:timers/promises';
import {processFixedFeeWarnings} from '../../server/modules/commercial-drafting/fixed-fee-risk-worker.mjs';
import {WORK_APPROVAL_BASE} from './work-approval-test.mjs';
import {commercialFixture,withCommercialApi} from './commercial-drafting-test.mjs';
import {assertCommercialRiskIntent,seedCommercialRiskEmailPolicy} from './commercial-risk-channels-test.mjs';

export async function verifyRiskDelivery({pool,request,engagement,identities,today,baseUrl,tokenFor,databaseUrl}) {
  const count=async table=>(await pool.query('select count(*)::int n from '+table)).rows[0].n;
  assert.equal(await count('fixed_fee_risk_events'),0);
  const scope=async(user,active)=>pool.query('update user_organization_scopes set active=$2 where user_id=$1 and legal_entity_id=$3',
    [user.id,active,commercialFixture.legalEntityId]);
  const {reader,second,requester}=identities;
  await seedCommercialRiskEmailPolicy(pool,identities.manager.id);
  await pool.query(`insert into notification_preferences(employee_id,event_type,in_app) values($1,'commercial.risk_threshold_breached',false)
    on conflict(employee_id,event_type) do update set in_app=false`,[commercialFixture.ownerId]);
  await pool.query(`update notification_preferences set teams=true where employee_id=$1 and event_type='commercial.risk_threshold_breached'`,
    [commercialFixture.ownerId]);
  await pool.query(`insert into teams_user_links(employee_id,teams_user_id,teams_tenant_id)
    values ($1,'synthetic-fixed-fee-risk-owner','synthetic-risk-tenant')`,[commercialFixture.ownerId]);
  await pool.query(`insert into commercial_risk_channel_policies(organization_id,legal_entity_id,event_key,revision,channel,
      mode,locale,subject,body,actor_id,active_role,reason)
    values($1,$2,'commercial.risk_threshold_breached',1,'Teams','Optional','en','Synthetic risk notification',
      'Open the signed-in workspace.',$3,'Admin','Synthetic Teams preference exercise')`,
    [commercialFixture.organizationId,commercialFixture.legalEntityId,identities.manager.id]);
  const inbox=async identity=>{
    const result=await request(WORK_APPROVAL_BASE+'/inbox',{identity});
    assert.equal(result.status,200,JSON.stringify(result.body));
    return {rows:result.body.notifications.filter(n=>n.kind==='fixed-fee-risk'),owner:result.body.ownerKey};
  };
  const path='/engagements/'+engagement.id+'/fixed-fee-risk-notice-policy';
  const {latest}= (await request(path)).body;
  for (const user of [second,requester]) {
    const worker='synthetic-risk-'+user.id;
    await pool.query(`insert into employees(id,employee_id,name,email,designation,department,country,primary_country_director_id,status,organization_id,legal_entity_id)
      values($1,$1,'Synthetic reviewer',$2,'Reviewer','Delivery','US','director-commercial','Active',$3,$4)`,
      [worker,worker+'@example.test',commercialFixture.organizationId,commercialFixture.legalEntityId]);
    await pool.query('update users set employee_record_id=$2 where id=$1',[user.id,worker]);
  }
  const policy=await request(path,{method:'POST',body:{expectedVersion:latest.version,effectiveFrom:today,
    manager:{userId:second.id,role:'Admin'},finance:{userId:requester.id,role:'Admin'},
    locale:'en',title:'Budget warning',body:'Review this engagement.',reason:'Assign separate scoped owners'}});
  assert.equal(policy.status,201,JSON.stringify(policy.body));
  await pool.query(`create function reject_test_risk_event() returns trigger language plpgsql as $$begin
      raise exception 'Synthetic deferred risk event failure'; end $$;
    create constraint trigger reject_test_risk_event after insert on fixed_fee_risk_events
      deferrable initially deferred for each row execute function reject_test_risk_event()`);
  await processFixedFeeWarnings(pool);
  assert.equal(await count('fixed_fee_risk_events'),0);
  assert.equal(await count('fixed_fee_risk_dispatch'),0);
  assert.deepEqual((await pool.query('select failure,next_check>now() as delayed from fixed_fee_risk_scans')).rows,
    [{failure:'EVALUATION_UNAVAILABLE',delayed:true}]);
  await pool.query('drop trigger reject_test_risk_event on fixed_fee_risk_events');
  await pool.query('update fixed_fee_risk_scans set next_check=now()');
  await scope(second,false);
  assertRouting(databaseUrl,commercialFixture,'fixedFee',engagement.id,'RECIPIENTS_UNAVAILABLE');
  await processFixedFeeWarnings(pool);
  assert.equal(await count('fixed_fee_risk_events'),2);
  assert.equal(await count('fixed_fee_risk_inbox'),0);
  assert.equal(await count('commercial_risk_channel_deliveries'),0);
  assert.deepEqual((await pool.query('select distinct failure from fixed_fee_risk_dispatch')).rows,[{failure:'RECIPIENTS_UNAVAILABLE'}]);
  const statusPath='/engagements/'+engagement.id+'/fixed-fee-risk-deliveries';
  const status=await request(statusPath);
  assert.deepEqual(status.body.events.map(e=>e.failure),['RECIPIENTS_UNAVAILABLE','RECIPIENTS_UNAVAILABLE']);
  assert.equal((await request(statusPath,{identity:reader})).status,403);
  await scope(second,true);
  assertRouting(databaseUrl,commercialFixture,'fixedFee',engagement.id,'RESOLVED');
  const {organizationId,legalEntityId} = commercialFixture;
  const mixed = routingCommand(databaseUrl, JSON.stringify({organizationId,legalEntityId,sources:[
    {kind:'fixedFee',sourceId:engagement.id},
    {kind:'serviceMargin',sourceId:engagement.id},
  ]}));
  assert.equal(mixed.status,2,mixed.stderr);
  assert.deepEqual(JSON.parse(mixed.stdout).checks,[
    {position:1,kind:'fixedFee',status:'RESOLVED'},
    {position:2,kind:'serviceMargin',status:'RECIPIENTS_UNAVAILABLE'},
  ]);
  assertRouting(databaseUrl,{...commercialFixture,legalEntityId:commercialFixture.otherLegalEntityId},
    'fixedFee',engagement.id,'POLICY_UNAVAILABLE');
  await pool.query(`create function reject_test_risk_receipt() returns trigger language plpgsql as $$begin
    if 'finance_billing_owner'=any(new.reasons) then raise exception 'Synthetic receipt failure'; end if; return new;end $$;
    create trigger reject_test_risk_receipt before insert on fixed_fee_risk_inbox for each row execute function reject_test_risk_receipt()`);
  const retry=()=>pool.query("update fixed_fee_risk_dispatch set next_attempt=now() where delivered_at is null");
  await retry();await processFixedFeeWarnings(pool);
  assert.equal(await count('fixed_fee_risk_inbox'),0);
  assert.deepEqual((await pool.query('select distinct failure from fixed_fee_risk_dispatch')).rows,[{failure:'DELIVERY_UNAVAILABLE'}]);
  await pool.query('drop trigger reject_test_risk_receipt on fixed_fee_risk_inbox');
  await pool.query(`create constraint trigger reject_test_risk_receipt after insert on fixed_fee_risk_inbox
    deferrable initially deferred for each row execute function reject_test_risk_receipt()`);
  await retry();await processFixedFeeWarnings(pool);
  assert.equal(await count('fixed_fee_risk_inbox'),0);
  assert.deepEqual((await pool.query('select distinct attempts,failure,next_attempt>now() delayed from fixed_fee_risk_dispatch')).rows,
    [{attempts:3,failure:'DELIVERY_UNAVAILABLE',delayed:true}]);
  await pool.query('drop trigger reject_test_risk_receipt on fixed_fee_risk_inbox');
  await retry();await Promise.all([processFixedFeeWarnings(pool),processFixedFeeWarnings(pool)]);
  await pool.query('update fixed_fee_risk_scans set next_check=now()');
  await processFixedFeeWarnings(pool);
  assert.equal(await count('fixed_fee_risk_events'),2);
  assert.equal(await count('fixed_fee_risk_inbox'),6);
  assert.equal(await count('commercial_risk_channel_deliveries'),12);
  const attempts=await pool.query(`select attempt,failure,count(*)::int n from fixed_fee_risk_delivery_attempts
    group by attempt,failure order by attempt`);
  const recovered=await request(statusPath);
  assert.deepEqual(recovered.body.events[0].history.map(h=>[h.attempt,h.failure]),[[4,null],[3,'DELIVERY_UNAVAILABLE'],[2,'DELIVERY_UNAVAILABLE'],[1,'RECIPIENTS_UNAVAILABLE']]);
  assert.deepEqual(attempts.rows,[{attempt:1,failure:'RECIPIENTS_UNAVAILABLE',n:2},
    {attempt:2,failure:'DELIVERY_UNAVAILABLE',n:2},{attempt:3,failure:'DELIVERY_UNAVAILABLE',n:2},{attempt:4,failure:null,n:2}]);
  await assert.rejects(pool.query('delete from fixed_fee_risk_delivery_attempts where attempt=1'));
  for (const [user,reason] of [[reader,'engagement_owner'],[second,'commercial_manager'],[requester,'finance_billing_owner']]) {
    const {rows,owner}=await inbox(user);
    assert.deepEqual(rows.map(n=>n.metric).sort(),['effort','laborCost']);
    for (const row of rows) {
      assert.deepEqual(row.reasons,[reason]);
      assert.equal(row.eventKey,'commercial.risk_threshold_breached');
      assert.equal(row.channelDecision,'Required');
      assert.equal(row.templateId,policy.body.latest.id);
      await assertCommercialRiskIntent(pool,'FixedFeeRisk',row.id,user.id,row.eventId,row.reasons);
    }
    const ack=await request(WORK_APPROVAL_BASE+'/inbox/'+rows[0].id+'/read',{identity:user,method:'POST',body:{expectedOwnerKey:owner}});
    assert.equal(ack.status,200,JSON.stringify(ack.body));assert.ok(ack.body.notification.readAt);
  }
  const fixture=await startFixtureServer({root:fileURLToPath(new URL('../../',import.meta.url)),fixtures:['commercial-approval-inbox'],apiUrl:baseUrl});
  let browser;
  try {
    const {chromium}=await import(process.env.WORKOS_PLAYWRIGHT_MODULE||'playwright');
    browser=await chromium.launch({headless:true,...(process.env.WORKOS_CHROMIUM_PATH?{executablePath:process.env.WORKOS_CHROMIUM_PATH}:{})});
    const page=await browser.newPage();
    await page.addInitScript(({session,scope,token})=>{
      sessionStorage.setItem('workos_session',JSON.stringify(session));
      sessionStorage.setItem('workos_organization_scope',JSON.stringify(scope));
      sessionStorage.setItem('workos_api_token',token);
    },{session:{id:'synthetic-risk-'+requester.id,userName:requester.username,name:'Synthetic reviewer',role:'Admin',permissionRole:'Admin',permissions:['notifications.view','employees.view']},
      scope:{organizationId:commercialFixture.organizationId,legalEntityId:commercialFixture.legalEntityId},token:tokenFor(requester)});
    await page.goto(fixture.url+'/tests/fixtures/commercial-approval-inbox.html');
    await page.getByRole('button',{name:'Load my governed notifications'}).click();
    await page.getByText('Engagement '+engagement.id+' · Delivery hours warning').waitFor();
    await page.getByText('Engagement '+engagement.id+' · Labor cost warning').waitFor();
    const unread=page.getByRole('article').filter({hasText:'Budget warning'}).filter({hasText:'Unread'});
    await unread.getByRole('button',{name:/Mark governed notification read/}).click();
    await unread.waitFor({state:'detached'});
  } finally {await browser?.close();await fixture.close();}
  const outsider=await inbox(identities.manager);
  assert.equal(outsider.rows.length,0);
  const [retained]=(await inbox(reader)).rows;
  const otherRead=await request(WORK_APPROVAL_BASE+'/inbox/'+retained.id+'/read',{identity:identities.manager,method:'POST',body:{expectedOwnerKey:outsider.owner}});
  assert.equal(otherRead.status,404);
  await assert.rejects(pool.query('update fixed_fee_risk_dispatch set delivered_at=null where event_id=$1',[retained.eventId]));

  await scope(second,false);
  assert.equal((await inbox(reader)).rows.length,2);
  try {
    await withCommercialApi({databaseUrl,identities,runBackgroundWorkers:true,onServerError:message=>console.error(message)}, async ({request:runtimeRequest}) => {
      for (const module of ['notifications','teams']) {
        const release = await runtimeRequest(`/api/organization-setup/module-releases/${module}`, {method:'PUT',
          body:{enabled:true,expectedRevision:0,evidence:'Synthetic commercial risk delivery'}});
        assert.equal(release.status,201,JSON.stringify(release.body));
      }
      const deliveries = async () => (await pool.query(`select d.account_id,d.channel,d.channel_decision,d.status,a.code
        from commercial_risk_channel_deliveries d left join commercial_risk_channel_attempts a
        on (a.delivery_id,a.attempt)=(d.id,d.attempt_count) where d.source_kind='FixedFeeRisk'`)).rows;
      let rows;
      const deadline=Date.now()+70_000;
      do {
        rows=await deliveries();
        if (rows.length===12 && rows.every(row=>['Accepted','Suppressed'].includes(row.status))) break;
        await delay(750);
      } while (Date.now()<deadline);
      assert.equal(rows.length,12);
      assert.equal(rows.filter(r=>r.status==='Accepted' && r.channel==='Email').length,4);
      assert.equal(rows.filter(r=>r.status==='Accepted' && r.channel==='Teams' && r.account_id===reader.id).length,2);
      assert.equal(rows.filter(r=>r.status==='Suppressed' && r.account_id===second.id && r.code==='RECIPIENT_NOT_AUTHORIZED').length,2);
      assert.equal(rows.filter(r=>r.channel_decision==='SuppressedPreference' && r.status==='Suppressed').length,4);
    });
  } finally { await scope(second,true); }
}
