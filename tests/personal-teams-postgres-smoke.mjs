import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {activity,authorization,settings,oid,tenant,key} from './support/personal-teams-fixture.mjs';
import {commercialFixture as f,withCommercialDatabase,migrateCommercialDatabase,withCommercialApi} from './support/commercial-drafting-test.mjs';
import {seedCapacity,capacityDefinition} from './support/worker-capacity-test.mjs';
import {seedWorkPeriods} from './support/work-assignment-test.mjs';
import {shiftCapacityDate} from '../shared/worker-capacity.mjs';
import {currentFridayWorkWeek} from '../shared/own-work-actions.mjs';
import {receivePersonalMessage,runDailyChecks} from '../server/modules/integrations/personal-teams-service.mjs';
import {releaseEnvironment} from '../server/modules/module-releases.mjs';

await withCommercialDatabase(async ({pool,databaseUrl})=>{
  await migrateCommercialDatabase(pool);
  const {identities,today,calendarId}=await seedCapacity(pool);
  const end=currentFridayWorkWeek(today);
  await seedWorkPeriods(pool,end);
  const previous=shiftCapacityDate(end,-7);
  await pool.query("update working_calendars set working_days=array[0,1,2,3,4,5,6] where id=$1",[calendarId]);
  await pool.query(`insert into timesheets(employee_id,week_ending,status,total_hours,billable_hours,organization_id,legal_entity_id)
    values($1,$2,'Draft',1,0,$3,$4)`,[f.ownerId,previous,f.organizationId,f.legalEntityId]);
  const needed=['employee_workspace.view','timesheets.submit','employees.view','projects.view','notifications.view'];
  await pool.query(`insert into role_permissions(role_name,permission_key,enabled)
    select role,key,true from unnest(array['Employee','Admin']) role cross join unnest($1::text[]) key
    on conflict(role_name,permission_key) do update set enabled=true`,[needed]);
  await pool.query("insert into identity_provider_links(employee_id,provider,provider_subject) values($1,'entra',$2)",[f.ownerId,oid]);
  await pool.query("insert into teams_user_links(employee_id,teams_user_id,teams_tenant_id) values($1,$2,$3)",[f.ownerId,oid,tenant]);
  const release = async env=>pool.query(`insert into module_release_decisions(organization_id,environment,module,revision,enabled,evidence,owner_id)
    select $1,$2,module,1,true,'Synthetic private channel',$3 from unnest(array['teams','notifications']) module`,
    [f.organizationId,env,identities.manager.id]);
  const count = async table=>Number((await pool.query('select count(*) n from '+table)).rows[0].n);
  const before=await count('timesheets');
  const reader={identity:identities.reader};
  await withCommercialApi({databaseUrl,identities,personalBot:{...settings,key}},
    async({baseUrl,request})=>{
      const token=await authorization();
      const post=async(body,header=token)=>(await fetch(baseUrl+'/api/integrations/teams/messages',{
        method:'POST',headers:{'Content-Type':'application/json',Authorization:header},body:JSON.stringify(body)})).status;
      const query=activity('my plan today');
      assert.equal(await post(query,''),403);
      assert.equal(await post(query),403,'organization release is mandatory');
      await release('test');
      if(releaseEnvironment()!=='test') await release(releaseEnvironment());
      assert.equal(await post(activity('my plan today',{from:{id:'29:x',aadObjectId:randomUUID()}})),403);
      assert.equal(await post(query),200);
      assert.equal(await post(query),200);
      assert.equal(await count('personal_teams_receipts'),1);
      assert.equal(await post(activity('my utilization')),200);
      assert.equal(await post(activity('what’s pending?')),200);
      assert.equal(await post(activity('log Mon 2h internal')),200);
      const {rows:receipts}=await pool.query('select * from personal_teams_receipts');
      assert.equal(receipts.length,4);
      assert.ok(receipts.every(r=>r.state==='Accepted' && r.account_id===identities.reader.id && r.employee_id===f.ownerId));
      assert.ok(!JSON.stringify(receipts).includes('Mon 2h'));
      const id=receipts.find(r=>r.intent==='entry').id;
      const path='/api/v1/my-teams-preview/'+id;
      assert.equal((await request(path,{authenticated:false})).status,401);
      assert.equal((await request(path)).status,403);
      assert.equal((await request(path,{...reader,scope:{...f,legalEntityId:f.otherLegalEntityId}})).status,403);
      const preview=await request(path,reader);
      assert.equal(preview.status,200);
      assert.deepEqual(preview.body,{employeeId:f.ownerId,weekEnding:end,entry:'log Mon 2h internal'});
      await pool.query("update personal_teams_previews set expires_at=now()-interval '1 second'");
      assert.equal((await request(path,reader)).status,403);
      assert.equal(await count('timesheets'),before);
      await pool.query("update role_permissions set enabled=false where role_name='Employee' and permission_key='timesheets.submit'");
      assert.equal(await post(activity('my week')),403);
      await pool.query("update role_permissions set enabled=true where role_name='Employee' and permission_key='timesheets.submit'");
      assert.equal(await post(activity('What needs my attention today?')),200);
      assert.equal(await count('personal_teams_subscriptions'),0,'a preview never opts the employee in');
      assert.equal(await post(activity('follow ups on')),200);
      assert.equal(await post(activity('alerts on')),200);
      const sent=[];
      const options={pool,settings,getEffectivePermissionsForUser:async()=>needed,
        buildEmployeeScopeWhere:(_req,params,alias)=>{params.push(f.ownerId);return alias+'.id=$'+params.length;},
        buildProjectScopeWhere:()=> 'true',connector:{send:async(address,text)=>sent.push({address,text})}};
      const replies=[];
      const interactive={...options,connector:{send:async(address,text,replyId)=>replies.push({address,text,replyId})}};
      const address={conversationId:query.conversation.id,userId:query.from.id,serviceUrl:query.serviceUrl};
      const ask=text=>({oid,address,text,id:randomUUID(),timestamp:new Date().toISOString()});
      const checks=[];
      const previewOptions={...options,connector:{send:async(_address,text)=>checks.push(text)}};
      const peek=()=>ask('my daily check');
      await receivePersonalMessage(previewOptions,peek());
      assert.match(checks[0],/Planned load unavailable/);
      assert.doesNotMatch(checks[0],/No optional|Finish your draft|Below/);
      const compare = 'Can I take on 2.5 more hours tomorrow?';
      await receivePersonalMessage(interactive,ask(compare));
      assert.match(replies[0].text,/Planned load unavailable/);
      assert.doesNotMatch(replies[0].text,/fits|exceeds|remaining/);
      await runDailyChecks(options);
      assert.equal(sent.length,0,'missing capacity must not be inferred as zero');
      const reset=()=>pool.query('update personal_teams_subscriptions set last_checked=null');
      await reset();
      const profile=await request('/api/v1/worker-capacity/workers/'+f.ownerId+'/profiles',{
        method:'POST',body:{expectedLatestId:null,effectiveFrom:today,
          definition:{...capacityDefinition,partTimePercentExact:'70',hoursByWeekdayExact:['4','4','4','4','4','4','4']},
          reason:'Synthetic capacity for private checks'}});
      assert.equal(profile.status,201,JSON.stringify(profile.body));
      const tomorrow=shiftCapacityDate(today,1);
      const decision=ask(compare);
      const preferences=()=>pool.query('select * from personal_teams_subscriptions').then(r=>r.rows);
      const prior=await preferences();
      await receivePersonalMessage(interactive,decision);
      await receivePersonalMessage(interactive,decision);
      assert.equal(replies.length,2,'the same question delivery must not trigger a second reply');
      assert.equal(replies[1].replyId,decision.id);
      assert.equal(replies[1].address.conversationId,address.conversationId);
      assert.ok(replies[1].text.includes(tomorrow+' UTC · 0h planned / 4h eligible'));
      assert.match(replies[1].text,/2.5h planned \(62.5%\) · 1.5h remaining\. No time booked/);
      assert.equal(await post(activity('Can I take on 5h today?')),200);
      const plans=(await pool.query("select * from personal_teams_receipts where intent='plan'")).rows;
      assert.equal(plans.length,4);
      assert.ok(plans.every(r=>r.state==='Accepted' && r.employee_id===f.ownerId));
      assert.ok(!JSON.stringify(plans).includes(compare));
      assert.deepEqual(await preferences(),prior,'questions must not consume daily alerts or change preferences');
      const previewRequest=peek();
      await receivePersonalMessage(previewOptions,previewRequest);
      await receivePersonalMessage(previewOptions,previewRequest);
      assert.equal(checks.length,2,'repeated activity sends one preview');
      assert.match(checks[1],/Preview of both daily checks/);
      assert.match(checks[1],/Follow-ups on · Utilization alerts on\. No settings changed/);
      assert.ok(checks[1].includes('Finish your draft for the week ending '+previous));
      assert.ok(checks[1].includes('Below 50% planned · '+tomorrow));
      assert.deepEqual(await preferences(),prior,'the scheduled check is still due with the original address');
      assert.equal((await pool.query("select count(*)::int n from personal_teams_receipts where intent='brief'")).rows[0].n,0);
      await receivePersonalMessage({...previewOptions,getEffectivePermissionsForUser:async()=>needed.filter(p=>p!=='notifications.view')},peek());
      assert.equal(checks.at(-1),'Daily checks are unavailable.');
      assert.equal(await count('personal_teams_previews'),1,'only the earlier log command created a review');
      await pool.query("update teams_user_links set status='Disabled'");
      assert.equal(await post(activity(compare)),403);
      assert.equal(await post(activity('my daily check')),403);
      await runDailyChecks(options);
      assert.equal(sent.length,0);
      assert.equal(await post(activity('my week')),403);
      await pool.query("update teams_user_links set status='Linked'");
      await reset();
      await Promise.all([runDailyChecks(options),runDailyChecks(options)]);
      assert.equal(sent.length,1);
      assert.equal(sent[0].address.conversationId,query.conversation.id);
      assert.match(sent[0].text,/Finish your draft/);
      assert.ok(sent[0].text.includes(previous));
      assert.match(sent[0].text,/0h planned \/ 4h eligible/);
      await reset();
      await runDailyChecks(options);
      assert.equal(sent.length,1,'same UTC day cannot deliver twice');
      assert.equal(await post(activity('stop')),200);
      const {rows:[prefs]}=await pool.query('select * from personal_teams_subscriptions');
      assert.equal(prefs.follow_ups || prefs.utilization,false);
      assert.deepEqual(prefs.destination,{});
      await receivePersonalMessage(previewOptions,peek());
      assert.match(checks.at(-1),/Follow-ups off · Utilization alerts off\. No settings changed/);
      assert.match(checks.at(-1),/Finish your draft/);
      assert.deepEqual(await preferences(),[prefs],'preview after opt-out cannot restore the destination');
      assert.equal((await pool.query("select count(*)::int n from personal_teams_receipts where intent='brief'")).rows[0].n,1);
      assert.equal((await pool.query("select * from audit_logs where entity_type='PersonalTeamsSubscription'")).rowCount,3);
      assert.equal(await count('timesheets'),before);
  });
});
console.log('Personal Teams mounted API, ownership, replay, expiry, revoked authority, daily coalescing and opt-out passed.');
