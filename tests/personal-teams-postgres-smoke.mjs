import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {activity,authorization,settings,oid,tenant,key} from './support/personal-teams-fixture.mjs';
import {commercialFixture as f,withCommercialDatabase,migrateCommercialDatabase,withCommercialApi} from './support/commercial-drafting-test.mjs';
import {seedCapacity,capacityDefinition,insertLegacyCapacityLeave} from './support/worker-capacity-test.mjs';
import {personalAnswer,personalCommand,personalBrief} from '../server/modules/integrations/personal-week.mjs';
import {readDailyLoad,readPlannedDays} from '../server/modules/planning/own-planned-load.mjs';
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
  // An older, completed week with a legacy uncategorized entry and no capacity profile.
  const approved=shiftCapacityDate(previous,-7);
  const header=randomUUID();
  await pool.query(`insert into timesheets(id,employee_id,week_ending,status,total_hours,billable_hours,organization_id,legal_entity_id)
    values($1,$2,$3,'Approved',0.75,0,$4,$5)`,[header,f.ownerId,approved,f.organizationId,f.legalEntityId]);
  await pool.query(`insert into timesheet_entries(timesheet_id,work_type,work_date,hours,remark,billable,client_name)
    values($1,'Client Misc Task',$2,0.75,'Private fixture remark',false,'Private fixture client')`,[header,approved]);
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
      const explanation=ask('How is my utilization calculated?');
      const explanations=[];
      const explainOptions={...options,connector:{send:async(_address,text,replyId)=>explanations.push({text,replyId})}};
      await receivePersonalMessage(explainOptions,explanation);
      await receivePersonalMessage(explainOptions,explanation);
      assert.equal(explanations.length,1);
      const answer=explanations[0].text;
      assert.equal(explanations[0].replyId,explanation.id);
      assert.ok(answer.includes(shiftCapacityDate(approved,-6)+' to '+approved));
      assert.match(answer,/Unavailable[\s\S]*0\.75h approved[\s\S]*Needs verification · 0\.75h/);
      assert.match(answer,/no recorded category[\s\S]*capacity profile[\s\S]*administrator/);
      assert.doesNotMatch(answer,/Private fixture|APPROVED_|CAPACITY_|%|7\.25h/);
      const actuals=(await pool.query("select * from personal_teams_receipts where intent='actual'")).rows;
      assert.equal(actuals.length,2);
      assert.ok(actuals.every(row=>row.employee_id===f.ownerId && row.state==='Accepted'));
      assert.doesNotMatch(JSON.stringify(actuals),/calculated|approved work|0\.75h/);
      const withoutProjects={...explainOptions,getEffectivePermissionsForUser:async()=>needed.filter(p=>p!=='projects.view')};
      await assert.rejects(receivePersonalMessage(withoutProjects,ask(explanation.text)),{statusCode:403});
      assert.equal(explanations.length,1,'no second reply after permission loss');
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
      const rangeQuery=ask('When can I fit six hours in the next 7 days?');
      await receivePersonalMessage(interactive,rangeQuery);
      await receivePersonalMessage(interactive,rangeQuery);
      assert.equal(replies.length,3,'one answer for repeated capacity activity');
      assert.equal(replies[2].replyId,rangeQuery.id);
      assert.ok(replies[2].text.includes(today+' to '+shiftCapacityDate(today,6)+' UTC'));
      assert.ok(replies[2].text.includes(today+' · 4h'));
      assert.ok(replies[2].text.includes(tomorrow+' · 2h'));
      assert.match(replies[2].text,/No time booked/);
      assert.equal(await post(activity('Can I take on 5h today?')),200);
      const plans=(await pool.query("select * from personal_teams_receipts where intent='plan'")).rows;
      assert.equal(plans.length,5);
      assert.ok(!JSON.stringify(plans).includes(rangeQuery.text));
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
      assert.equal(await post(activity(rangeQuery.text)),403);
      assert.equal(await post(activity('Explain my utilization')),403);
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

      const spoken=activity('I worked 90 minutes on AT1 today #ISS-1');
      assert.equal(await post(spoken),200);
      assert.equal(await post(spoken),200);
      assert.equal(await count('personal_teams_previews'),2,'one normalized preview despite activity replay');
      const {rows:[relative]}=await pool.query('select receipt_id from personal_teams_previews where expires_at>now()');
      const link='/api/v1/my-teams-preview/'+relative.receipt_id;
      assert.equal((await request(link)).status,403);
      const normalized=await request(link,reader);
      const weekday=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][new Date(today+'T00:00:00Z').getUTCDay()];
      assert.deepEqual(normalized.body,{employeeId:f.ownerId,weekEnding:end,entry:'log '+weekday+' 1.5h on AT1 #ISS-1'});
      assert.ok(!JSON.stringify((await pool.query("select * from personal_teams_receipts where intent='entry'")).rows).includes('ISS-1'));
      await receivePersonalMessage(interactive,ask('log 10 minutes on AT1 today'));
      assert.match(replies.at(-1).text,/cannot be expressed exactly/);
      assert.doesNotMatch(replies.at(-1).text,/teamsPreview/);
      assert.equal(await count('personal_teams_previews'),2,'never persist an inexact duration');

      // Eight hours across eight days, even when only seven dates were requested.
      await pool.query('update projects set start_date=$2 where id=$1',[f.projectId,today]);
      const req={today,user:{employeeRecordId:f.ownerId},organizationScope:{organizationId:f.organizationId,legalEntityId:f.legalEntityId}};
      const scenario=personalCommand('What happens if this assignment is extended by two weeks?');
      const testPlan=await pool.connect();
      try {
        await testPlan.query('begin');
        const addPlan=(start,finish,percent)=>testPlan.query(`insert into project_allocations
          (id,employee_id,project_id,percentage,start_date,end_date,billable,status,organization_id,legal_entity_id)
          values($1,$2,$3,$4,$5,$6,false,'Active',$7,$8)`,[randomUUID(),f.ownerId,f.projectId,percent,
          shiftCapacityDate(today,start),shiftCapacityDate(today,finish),f.organizationId,f.legalEntityId]);
        await addPlan(0,0,50);
        await addPlan(1,1,75);
        const extended=await personalAnswer(testPlan,req,scenario,options);
        assert.match(extended,/Keep 50% · 28h additional work/);
        assert.ok(extended.includes('1 overloaded day (1 new). First conflict · '+tomorrow+' · 1h over'));
        assert.doesNotMatch(extended,/legacy|billable|contract|SYNTHETIC/i);
        assert.match(await personalAnswer(testPlan,req,scenario,{...options,buildProjectScopeWhere:()=> 'false'}),/couldn’t verify/);
        await testPlan.query('update projects set end_date=$2 where id=$1',[f.projectId,tomorrow]);
        assert.match(await personalAnswer(testPlan,req,scenario,options),/couldn’t verify/);
        await addPlan(0,0,25);
        assert.match(await personalAnswer(testPlan,req,scenario,options),/Choose one active assignment/);
      } finally {await testPlan.query('rollback');testPlan.release();}
      const allocation=await request('/api/allocations',{method:'POST',body:{
        employee_id:f.ownerId,project_id:f.projectId,fixed_hours:'8',start_date:today,
        end_date:shiftCapacityDate(today,7),billable:false,status:'Active'}});
      assert.equal(allocation.status,200,JSON.stringify(allocation.body));
      const extensionPreview=personalCommand('What if I extend SYNTHETIC-COMMERCIAL-LEGACY by one week?');
      const snapshots=()=>pool.query('select * from project_allocations order by id').then(r=>r.rows);
      const original=await snapshots();
      const fixed=await personalAnswer(pool,req,extensionPreview,options);
      assert.match(fixed,/Keep 8h total · 3\.733333h moves into these dates/);
      assert.match(fixed,/No daily overload/);
      assert.deepEqual(await snapshots(),original);
      assert.match(await personalAnswer(pool,req,personalCommand('What if I extend UNKNOWN by two weeks?'),options),/Choose one active assignment/);
      const client=await pool.connect();
      try {
        await client.query('begin isolation level repeatable read read only');
        let reads=0;
        const counted={query:(...args)=>{reads++;return client.query(...args);}};
        const single=await readDailyLoad(counted,req,f.ownerId,today,options);
        const singleReads=reads;
        assert.equal(single.plannedHours,'1');
        reads=0;
        const days=await readPlannedDays(counted,req,f.ownerId,today,shiftCapacityDate(today,6),options);
        assert.equal(reads,singleReads,'one range should use the same query count as one day');
        assert.equal(days.length,7);
        assert.ok(days.every(day=>day.plannedHours==='1' && day.eligibleHours==='4'));
        const handoff=await personalAnswer(null,req,personalCommand('Who can take on 16h of C++ next week?'),options);
        assert.ok(handoff.endsWith('/planning#team-fit?hours=16&skill=C%2B%2B'));
        assert.ok(!handoff.includes(f.ownerId));
        const result=await personalAnswer(client,req,personalCommand('my capacity this week'),options);
        assert.ok(result.startsWith(today+' to '+end+' UTC'));
        const refused=await personalAnswer(client,req,personalCommand(rangeQuery.text),{...options,buildProjectScopeWhere:()=> 'false'});
        assert.match(refused,/verify the full plan/);
        assert.doesNotMatch(refused,/remaining|earliest|split|planned|%|\dh/i);
        await assert.rejects(readPlannedDays(client,req,f.ownerId,today,shiftCapacityDate(today,7),options),RangeError);
      } finally {
        await client.query('rollback');
        client.release();
      }
      const late=shiftCapacityDate(today,6);
      // The fixed allocation already uses one of the four hours on each date.
      await pool.query(`insert into project_allocations(id,employee_id,project_id,percentage,start_date,end_date,billable,status,organization_id,legal_entity_id)
        values($1,$2,$3,100,$4,$4,false,'Active',$5,$6)`,[randomUUID(),f.ownerId,f.projectId,late,f.organizationId,f.legalEntityId]);
      const alerts={utilization:true,follow_ups:false};
      const onlyConflicts={...options,settings:{...options.settings,low:null}};
      const brief=await personalBrief(pool,req,alerts,onlyConflicts);
      assert.deepEqual(brief.signals,['over_capacity']);
      assert.ok(brief.text.includes(late+' · 5h planned / 4h eligible (125%) · 1h over'));
      assert.doesNotMatch(brief.text,/AT1|Below|reason/);
      assert.equal(await personalBrief(pool,req,{},options),null);
      assert.equal(await personalBrief(pool,req,alerts,{...options,buildProjectScopeWhere:()=> 'false'}),null);
      const compareWeeks=personalCommand('Why did my utilization change?');
      const notReady=await personalAnswer(pool,req,compareWeeks,options);
      assert.match(notReady,/I need approved weeks ending/);
      assert.doesNotMatch(notReady,/%|Private fixture/);
      const history=await pool.connect();
      try {
        await history.query('begin');
        const asOf=shiftCapacityDate(approved,-7);
        for (const date of [asOf,shiftCapacityDate(asOf,-7)]) {
          await history.query(`insert into timesheets(employee_id,week_ending,status,total_hours,billable_hours,organization_id,legal_entity_id)
            values($1,$2,'Approved',0,0,$3,$4)`,[f.ownerId,date,f.organizationId,f.legalEntityId]);
        }
        const flat=await personalAnswer(history,{...req,today:asOf},compareWeeks,options);
        // Approved zero hours cannot produce a measured zero without a capacity history.
        assert.match(flat,/couldn’t verify/);
        assert.doesNotMatch(flat,/%|Unchanged/);
        const unknown=await personalAnswer(history,{...req,today:approved},compareWeeks,options);
        assert.match(unknown,/couldn’t verify/);
        assert.doesNotMatch(unknown,/%|0\.75|Private fixture/);
      } finally {await history.query('rollback');history.release();}
      const missing=personalCommand('Show my missing hours today');
      assert.match(await personalAnswer(pool,req,missing,options),/4h unrecorded/);
      const scratch=await pool.connect();
      try {
        await scratch.query('begin');
        const log=randomUUID();
        await scratch.query(`insert into timesheets(id,employee_id,week_ending,status,total_hours,billable_hours,organization_id,legal_entity_id)
          values($1,$2,$3,'Draft',1.5,0,$4,$5)`,[log,f.ownerId,end,f.organizationId,f.legalEntityId]);
        assert.match(await personalAnswer(scratch,req,missing,options),/couldn’t reconcile/);
        await scratch.query(`insert into timesheet_entries(timesheet_id,work_type,work_date,hours,remark,billable,project_id)
          values($1,'Project Work',$2,1.5,'Synthetic confidential work',false,$3)`,[log,today,f.projectId]);
        const gap=await personalAnswer(scratch,req,missing,options);
        assert.match(gap,/Draft[\s\S]*2\.5h unrecorded/);
        assert.doesNotMatch(gap,/AT1|confidential|project/i);
        const hidden=await personalAnswer(scratch,req,missing,{...options,buildProjectScopeWhere:()=> 'false'});
        assert.match(hidden,/couldn’t reconcile/);
        assert.doesNotMatch(hidden,/Draft|1\.5h|2\.5h/);
      } finally {await scratch.query('rollback');scratch.release();}
      await insertLegacyCapacityLeave(pool,'synthetic-quiet-day',today,today,1);
      assert.equal(await personalBrief(pool,req,alerts,onlyConflicts),null);
      assert.match(await personalAnswer(pool,req,missing,options),/No eligible capacity/);
      const afterLeave=await personalAnswer(pool,req,personalCommand('When can I fit two hours in the next seven days?'),options);
      assert.match(afterLeave,/Earliest day for 2h/);
      assert.ok(afterLeave.split('\n')[1].endsWith(tomorrow));
      assert.doesNotMatch(afterLeave,/leave|legacy|reason|synthetic/i);
      assert.deepEqual(await preferences(),[prefs]);
      assert.equal(await count('timesheets'),before);
  });
});
console.log('Personal Teams mounted API, ownership, replay, expiry, revoked authority, daily coalescing and opt-out passed.');
