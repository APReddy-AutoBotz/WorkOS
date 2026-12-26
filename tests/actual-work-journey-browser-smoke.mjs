import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {readFile} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import {startFixtureServer} from './support/compiled-fixture-server.mjs';
import {chromium} from 'playwright';
import {commercialFixture as f,withCommercialDatabase,migrateCommercialDatabase,withCommercialApi} from './support/commercial-drafting-test.mjs';
import {workPermissions} from './support/work-assignment-test.mjs';
import {seedActualWork,adoptActualInputs,actualEntries} from './support/actual-work-test.mjs';
import {shiftCapacityDate} from '../shared/worker-capacity.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),report='/api/v1/actual-work/workers/'+f.ownerId,own='/api/v1/my-actual-work',sha=v=>createHash('sha256').update(v).digest('hex');
await withCommercialDatabase(async({pool,databaseUrl})=>{await migrateCommercialDatabase(pool);const{identities,today}=await seedActualWork(pool),workerPermissions=['employee_workspace.view','employees.view','projects.view','timesheets.submit','leave.self_service','notifications.view'];await pool.query("insert into role_permissions(role_name,permission_key,enabled)select 'Employee',key,true from unnest($1::text[])key on conflict(role_name,permission_key)do update set enabled=true",[workerPermissions]);await pool.query("insert into system_settings(key,value)values('expectedWeeklyHours','8')on conflict(key)do update set value='8'");await withCommercialApi({databaseUrl,identities},async({baseUrl:apiUrl,request,tokenFor})=>{
 await adoptActualInputs(request,today);assert.equal((await request('/api/v1/work-capture-modes/settings',{method:'POST',body:{expectedLatestId:null,enabledModes:['daily','weekly']}})).status,201);
 const fixtureServer=await startFixtureServer({root,fixtures:['actual-work'],apiUrl,publicEnv:{VITE_APP_MODE:'production',VITE_ALLOW_TEST_FALLBACK:'false'}});let browser;
 try{const baseUrl=fixtureServer.url;browser=await chromium.launch({headless:true});const contexts=[],errors=[],external=[],downloads=[];const make=async(identity,permissions)=>{const c=await browser.newContext({viewport:{width:1800,height:1300},timezoneId:'Pacific/Kiritimati',acceptDownloads:true});contexts.push(c);await c.addInitScript(({session,scope,token})=>{sessionStorage.setItem('workos_session',JSON.stringify(session));sessionStorage.setItem('workos_organization_scope',JSON.stringify(scope));sessionStorage.setItem('workos_api_token',token);},{session:{id:identity===identities.reader?f.ownerId:identity.id,employeeId:identity.employeeId??identity.id,name:'Synthetic actual operator',role:identity.role,permissionRole:identity.role,permissions},scope:{organizationId:f.organizationId,legalEntityId:f.legalEntityId},token:tokenFor(identity)});const p=await c.newPage();p.setDefaultTimeout(20000);p.on('pageerror',e=>errors.push(e.message));p.on('download',d=>downloads.push(d));p.on('request',r=>{if(/^https?:/.test(r.url())&&new URL(r.url()).origin!==baseUrl)external.push(r.url());});return p;};const worker=await make(identities.reader,workerPermissions),admin=await make(identities.manager,[...workPermissions,'reports.view_utilization','employees.manage']),reply=(p,path,method='POST')=>p.waitForResponse(r=>new URL(r.url()).pathname===path&&r.request().method()===method),mutate=async(p,name,path='/api/timesheets',method='POST')=>{const wait=reply(p,path,method);await p.getByRole('button',{name,exact:true}).click();const r=await wait;assert.equal(r.status(),200,await r.text());return r.json();};
 await worker.goto(baseUrl+'/tests/fixtures/actual-work.html');await worker.getByRole('button',{name:'Save Draft',exact:true}).waitFor();await worker.getByLabel('Capture mode',{exact:true}).selectOption('daily');const selected=Number(await worker.getByLabel('Work date',{exact:true}).inputValue()),dayName=['Saturday','Sunday','Monday','Tuesday','Wednesday','Thursday','Friday'][selected];let row=worker.locator('tbody tr').first();await row.getByLabel('Category '+dayName,{exact:true}).selectOption('BILL');await row.getByPlaceholder('0.0',{exact:true}).fill('2');await worker.getByRole('button',{name:'Add Non-client Work',exact:true}).click();row=worker.locator('tbody tr').last();await row.getByLabel('Category '+dayName,{exact:true}).selectOption('CAT0');await row.getByPlaceholder('0.0',{exact:true}).fill('1');await worker.getByRole('button',{name:'Add Client Misc Task',exact:true}).click();row=worker.locator('tbody tr').last();await row.getByPlaceholder('Client Name...',{exact:true}).fill('Synthetic actual descriptive client');await row.getByLabel('Category '+dayName,{exact:true}).selectOption('NONBILL');await row.getByPlaceholder('0.0',{exact:true}).fill('3');await mutate(worker,'Save Draft');await worker.getByText('Draft timesheet saved.',{exact:true}).waitFor();await worker.getByLabel('Capture mode',{exact:true}).selectOption('weekly');await mutate(worker,'Save Draft');await worker.getByText('Draft timesheet saved.',{exact:true}).waitFor();
 // On the weekly closing date the next submission promotes this same header.
 const drafts=(await pool.query(`select h.id,h.week_ending::text ending,trim_scale(sum(e.hours))::text hours
   from timesheets h join timesheet_entries e on e.timesheet_id=h.id
   where h.employee_id=$1 and h.status='Draft' and e.work_date=$2 group by h.id,h.week_ending`,[f.ownerId,today])).rows;
 assert.equal(drafts.length,1);
 assert.equal(drafts[0].hours,'6');
 // A short initial Weekly ending today supports real named API submission/correction;
 // the draft and submission share a header when today is the weekly closing date.
 const post=entries=>request('/api/timesheets',{method:'POST',identity:identities.reader,body:{employee_id:f.ownerId,week_ending:today,status:'Submitted',entries}});let submitted=await post(actualEntries(today));assert.equal(submitted.status,200,JSON.stringify(submitted.body));const header=submitted.body.id,first=(await pool.query('select * from work_submission_evidence where timesheet_id=$1 order by sequence',[header])).rows[0];const selectReview=async()=>{await admin.getByRole('button',{name:'Review composite work',exact:true}).click();const line=admin.locator('tbody tr').filter({hasText:today});await line.waitFor();await line.click();};await admin.goto(baseUrl+'/tests/fixtures/actual-work.html');await selectReview();await admin.getByRole('button',{name:'Request changes',exact:true}).click();await admin.getByLabel('Rejection reason',{exact:true}).fill('Synthetic actual correction');await mutate(admin,'Send Back','/api/timesheets/'+header+'/status','PATCH');submitted=await post(actualEntries(today,{hours:'1.5'}));assert.equal(submitted.status,200,JSON.stringify(submitted.body));await admin.getByRole('button',{name:'Enter composite work',exact:true}).click();await selectReview();await mutate(admin,'Approve','/api/timesheets/'+header+'/status','PATCH');assert.deepEqual((await pool.query('select * from work_submission_evidence where id=$1',[first.id])).rows[0],first);

 // Real import preview/apply, then the unchanged approval API, supplies a distinct
 // worker's billable-only vector where both calculations have the same inputs.
 const importedWorker='synthetic-actual-import';await pool.query("insert into employees(id,employee_id,name,email,designation,department,country,primary_country_director_id,status,organization_id,legal_entity_id)values($1,'SYN-ACT-IMPORT','Synthetic actual import worker','synthetic-actual-import@example.test','Consultant','Delivery','US','director-commercial','Active',$2,$3)",[importedWorker,f.organizationId,f.legalEntityId]);await adoptActualInputs(request,today,importedWorker);await admin.getByRole('button',{name:'Import composite work',exact:true}).click();const csv=`employeeId,weekEnding,workType,projectId,clientName,category,categoryCode,date,hours,remark,billable,status,rejectionReason\n${importedWorker},${today},Project Work,${f.projectId},,,BILL,${today},2,Synthetic actual imported billable,true,Draft,\n`;let importWait=reply(admin,'/api/v1/imports/timesheets/apply');await admin.locator('input[type=file]').nth(4).setInputFiles({name:'synthetic-actual-work.csv',mimeType:'text/csv',buffer:Buffer.from(csv)});let importReply=await importWait;assert.equal(importReply.status(),200,await importReply.text());{const body=await importReply.json();assert.equal(body.validRows,1,JSON.stringify(body));}importWait=reply(admin,'/api/v1/imports/timesheets/apply');await admin.getByRole('button',{name:'Apply Valid Rows',exact:true}).click();importReply=await importWait;assert.equal(importReply.status(),200,await importReply.text());{const body=await importReply.json();assert.equal(body.validRows,1,JSON.stringify(body));}const imported=(await request('/api/timesheets')).body.find(t=>t.employee_id===importedWorker);assert.equal(imported.entries[0].category_code,'BILL');let importedSubmitted=await request('/api/timesheets',{method:'POST',body:{employee_id:importedWorker,week_ending:today,status:'Submitted',entries:imported.entries}});assert.equal(importedSubmitted.status,200,JSON.stringify(importedSubmitted.body));assert.equal((await request('/api/timesheets/'+importedSubmitted.body.id+'/status',{method:'PATCH',body:{status:'Approved'}})).status,200);
 await admin.getByRole('button',{name:'Actual report',exact:true}).click();await admin.getByRole('button',{name:'Use governed period',exact:true}).click();const panel=admin.getByRole('region',{name:'Governed actual work report',exact:true}),live=panel.getByRole('article',{name:'Current governed actual calculation',exact:true});await panel.getByRole('button',{name:'Load governed workers',exact:true}).click();await panel.getByLabel('Governed actual worker',{exact:true}).selectOption(f.ownerId);await panel.getByLabel('Actual period starts',{exact:true}).fill(today);await panel.getByLabel('Actual period ends',{exact:true}).fill(today);const calculate=async()=>{const wait=reply(admin,report+'/period','GET');await panel.getByRole('button',{name:'Calculate governed actual',exact:true}).click();const r=await wait;assert.equal(r.status(),200,await r.text());return r.json();};
 // A period before adoption has unknown capacity. A period crossing adoption must identify only the uncovered day.
 const reportStart = panel.getByLabel('Actual period starts', {exact:true});
 const reportEnd = panel.getByLabel('Actual period ends', {exact:true});
 const previousDay = shiftCapacityDate(today, -1);
 const oldSize = admin.viewportSize();
 await reportStart.fill(shiftCapacityDate(today, -7));
 await reportEnd.fill(previousDay);
 const beforeProfile = (await calculate()).result;
 assert.equal(beforeProfile.status, 'unavailable');
 assert.equal(beforeProfile.percentage, null);
 assert.ok(beforeProfile.capacity.days.every(day => day.reasonCodes.includes('CAPACITY_PROFILE_NOT_ADOPTED')));
 await live.getByText(/A capacity profile is missing for 7 of 7 days/).waitFor();
 await live.getByText('Daily work and capacity', {exact:true}).press('Enter');
 const breakdown = live.getByRole('region', {name:'Daily breakdown'});
 await breakdown.waitFor();
 assert.equal(await breakdown.getByText('No capacity profile', {exact:true}).count(), 7);
 await live.getByText('Calculation and source details', {exact:true}).click();
 await live.getByText(beforeProfile.sourceToken, {exact:true}).waitFor();
 for (const width of [320, 768, 1440]) {
   await admin.setViewportSize({width, height:900});
   assert.ok(await panel.evaluate(element => element.scrollWidth <= element.clientWidth), 'Report fits at '+width);
   assert.ok(await live.evaluate(element => element.scrollWidth <= element.clientWidth), 'Result fits at '+width);
   assert.ok(await breakdown.evaluate(element => element.scrollWidth <= element.clientWidth), 'Daily coverage fits at '+width);
 }
 await admin.setViewportSize(oldSize);
 await reportStart.fill(previousDay);
 assert.equal(await live.count(), 0);
 await reportEnd.fill(today);
 const acrossProfile = (await calculate()).result;
 assert.equal(acrossProfile.status, 'unavailable');
 assert.equal(acrossProfile.capacity.days[1].status, 'available');
 await live.getByText(/A capacity profile is missing for 1 of 2 days/).waitFor();
 await live.getByText('Daily work and capacity', {exact:true}).click();
 await breakdown.getByRole('row').filter({hasText:previousDay}).getByText('No capacity profile', {exact:true}).waitFor();
 assert.equal(await breakdown.getByText('No capacity profile', {exact:true}).count(), 1);
 await reportStart.fill(today);
 assert.equal(await live.count(), 0);
 const baselineWait=reply(admin,'/api/v1/actual-work/workers/'+importedWorker+'/period','GET');await panel.getByLabel('Governed actual worker',{exact:true}).selectOption(importedWorker);await panel.getByRole('button',{name:'Calculate governed actual',exact:true}).click();const baselineReply=await baselineWait;assert.equal(baselineReply.status(),200,await baselineReply.text());const baseline=(await baselineReply.json()).result;assert.equal(baseline.percentage.displayPercent,'25');assert.equal(baseline.includedHoursExact,'2');assert.equal(baseline.eligibleAvailableHoursExact,'8');const compatBaseline=(await request('/api/reports/actual-utilization')).body.rows.find(r=>r.id===importedWorker);assert.equal(Number(compatBaseline.actual_utilization),25,'explicit matching billable-only compatibility vector');await panel.getByLabel('Governed actual worker',{exact:true}).selectOption(f.ownerId);const initial=await calculate();assert.equal(initial.result.includedHoursExact,'3.5');assert.equal(initial.result.eligibleAvailableHoursExact,'8');assert.equal(initial.result.percentage.displayPercent,'43.75');assert.equal(header===drafts[0].id,drafts[0].ending===today);assert.equal(initial.result.controls.hoursByStatus.Draft,header===drafts[0].id?'0':'6');await live.getByText(/43.75% \(rounded display\)/).waitFor();
 const legacy=await request('/api/reports/actual-utilization');assert.equal(legacy.status,200);const legacyRow=legacy.body.rows.find(r=>r.id===f.ownerId);assert.equal(Number(legacyRow.actual_utilization),25,'compatibility billable/global8 denominator vector');assert.equal(initial.result.controls.knownIncludedHoursExact,'3.5');assert.equal(initial.result.controls.knownExcludedHoursExact,'3');
 await live.getByLabel('Actual calculation/export reason',{exact:true}).fill('Synthetic composite governed actual');let pending=reply(admin,report+'/evidence'),dl=admin.waitForEvent('download');await live.getByRole('button',{name:'Retain calculation and download CSV',exact:true}).click();let response=await pending;assert.equal(response.status(),201,await response.text());const retained=await response.json(),file=await dl,bytes=await readFile(await file.path());assert.equal(sha(bytes),retained.evidence.artifact.sha256);assert.equal(bytes.toString('utf8'),retained.csv);assert.equal(Object.hasOwn(response.request().postDataJSON(),'result'),false);const frozen=(await pool.query('select * from actual_work_evidence where id=$1',[retained.evidence.id])).rows[0];
 pending=reply(worker,own+'/latest','GET');
 await worker.getByRole('button',{name:'Own selected period',exact:true}).click();
 response=await pending;
 assert.equal(response.status(),200,await response.text());
 const latestResult=(await response.json()).period.result;
 assert.equal(latestResult.endsOn,today);
 assert.equal(latestResult.includedHoursExact,'3.5');
 assert.equal(latestResult.eligibleAvailableHoursExact,null);
 const employeeSummary=worker.getByRole('region',{name:'Latest approved work utilization',exact:true});
 const plan=worker.getByRole('region',{name:'Current planned load',exact:true});
 const verifyPeriods=async()=>{
   assert.equal(await worker.getByText('Utilization State',{exact:true}).count(),0);
   assert.equal(await plan.getByText('Daily plan',{exact:true}).count(),1);
   assert.equal(await employeeSummary.getByText('Latest approved week',{exact:true}).count(),1);
   assert.equal(await employeeSummary.locator('.status-badge').count(),0);
 };
 await employeeSummary.getByText('Unavailable',{exact:true}).waitFor();
 await verifyPeriods();
 const answers=worker.getByRole('region',{name:'Ask about my week'});
 const verifyExplanation=async region=>{
   await region.getByText('Total approved',{exact:true}).waitFor();
   assert.deepEqual(await region.locator('dt').allTextContents(),['Total approved','Included in utilization','Excluded by category']);
   assert.deepEqual(await region.locator('dd').allTextContents(),['6.5h','3.5h','3h']);
   assert.equal(await region.getByText('Eligible capacity',{exact:true}).count(),0);
   await region.getByText(/Your capacity profile does not cover every day/).waitFor();
   await region.getByText(/Ask your administrator to review this week/).waitFor();
   assert.doesNotMatch(await region.innerText(),/CAPACITY_|APPROVED_|no recorded category/);
 };
 await verifyExplanation(employeeSummary);
 await employeeSummary.getByText(shiftCapacityDate(today,-6)+' to '+today,{exact:true}).waitFor();
 await answers.getByRole('button',{name:'My utilization'}).press('Enter');
 await verifyExplanation(answers);
 for(const width of [320,768,1280,1440]){
   await worker.setViewportSize({width,height:900});
   for(const region of [answers,employeeSummary,plan]){
     assert.ok(await region.evaluate(el=>el.scrollWidth<=el.clientWidth && el.getBoundingClientRect().right<=innerWidth));
   }
   if(width>=768){
     assert.ok(await employeeSummary.evaluate(el=>el.clientWidth>=272),'Keep room for the week and refresh action');
   }
 }
 await worker.setViewportSize({width:1800,height:1300});
 await worker.getByRole('button',{name:'Work & Utilization',exact:true}).click();
 await verifyExplanation(employeeSummary);
 await verifyPeriods();
 await worker.getByRole('button',{name:'Overview',exact:true}).click();
 const hold=Promise.withResolvers(),waiting=Promise.withResolvers(),latestPath='**/api/v1/my-actual-work/latest';
 await worker.route(latestPath,async route=>{
   const actual=await route.fetch();waiting.resolve();
   await hold.promise;
   await route.fulfill({response:actual});
 });
 try{
   pending=reply(worker,own+'/latest','GET');
   await employeeSummary.getByRole('button',{name:'Refresh actual utilization',exact:true}).click();
   await waiting.promise;
   await worker.evaluate(()=>window.dispatchEvent(new Event('workos:organization-scope-switch-requested')));
   hold.resolve();
   assert.equal((await pending).status(),200);
   await employeeSummary.getByText('Latest approved work week could not be loaded.',{exact:true}).waitFor();
   for(const region of [employeeSummary,answers]){
     assert.equal(await region.locator('dt,dd').count(),0);
     assert.equal(await region.getByText(/Your capacity profile/).count(),0);
   }
 }finally{
   hold.resolve();await worker.unroute(latestPath);
 }
 await employeeSummary.getByRole('button',{name:'Refresh actual utilization',exact:true}).click();
 await verifyExplanation(employeeSummary);
 const ownPanel=worker.getByRole('region',{name:'My authoritative period',exact:true});await ownPanel.getByLabel('My period starts',{exact:true}).fill(today);await ownPanel.getByLabel('My period ends',{exact:true}).fill(today);pending=reply(worker,'/api/v1/my-work-planning','GET');await ownPanel.getByRole('button',{name:'Load my period',exact:true}).click();assert.equal((await pending).status(),200);const actualOwn=worker.getByRole('region',{name:'My governed actual work',exact:true});pending=reply(worker,own+'/period','GET');await actualOwn.getByRole('button',{name:'Calculate my governed actual',exact:true}).click();response=await pending;assert.equal(response.status(),200,await response.text());const mine=await response.json();assert.equal(mine.result.sourceToken,initial.result.sourceToken);await actualOwn.getByRole('article',{name:'Current governed actual calculation',exact:true}).getByText(/43.75%/).waitFor();assert.equal(await actualOwn.getByRole('button',{name:'Retain calculation and download CSV',exact:true}).count(),0);await actualOwn.getByRole('button',{name:'Load retained actual calculations',exact:true}).click();await actualOwn.getByRole('article',{name:'Retained actual calculation 1',exact:true}).getByText(/43.75%/).waitFor();assert.equal(await actualOwn.getByRole('button',{name:'Download retained actual CSV 1',exact:true}).count(),0);
 // Change a report input after retention. A promoted Friday header is read-only, so use the approved per-date absence on that path.
 const recordKnownAbsence=()=>pool.query("insert into leave_requests(id,employee_id,leave_type_id,start_date,end_date,total_days,status,reason)values('synthetic-composite-known-absence',$1,'leave-type-annual',$2,$2,1,'Approved','Synthetic existing explicit per-date absence fixture')",[f.ownerId,today]);
 if(header===drafts[0].id){
   await worker.getByRole('button',{name:'Enter composite work',exact:true}).click();
   await worker.getByText('This week is approved. Hours are read-only.',{exact:true}).waitFor();
   const modes=worker.getByRole('group',{name:'Capture mode',exact:true});
   const entries=worker.getByRole('region',{name:'Time entries',exact:true});
   await modes.getByRole('button',{name:'Day',exact:true}).click();
   await entries.getByRole('heading',{name:/ · 6\.5h$/}).waitFor();
   await entries.getByText('Synthetic included nonclient work',{exact:true}).filter({visible:true}).waitFor();
   await entries.getByText('1.5h',{exact:true}).filter({visible:true}).waitFor();
   assert.equal(await entries.locator('input,select,textarea,[contenteditable=true]').count(),0);
   assert.equal(await entries.getByRole('button',{name:/Add time|Edit|Delete/}).count(),0);
   await modes.getByRole('button',{name:'Week',exact:true}).click();
   const week=entries.getByRole('table',{name:'Weekly entries',exact:true});
   assert.equal(await week.getByRole('row',{name:/Total hours/}).getByRole('cell').last().innerText(),'6.5h');
   assert.equal(await entries.locator('input,select,textarea,button,[contenteditable=true]').count(),0);
   await recordKnownAbsence();
 }else{
   await worker.getByRole('button',{name:'Enter composite work',exact:true}).click();await worker.getByRole('button',{name:'Save Draft',exact:true}).waitFor();await worker.getByLabel('Capture mode',{exact:true}).selectOption('daily');await worker.locator('tbody tr').first().getByPlaceholder('0.0',{exact:true}).fill('2.5');await mutate(worker,'Save Draft');await worker.getByText('Draft timesheet saved.',{exact:true}).waitFor();
 }
 await live.getByLabel('Actual calculation/export reason',{exact:true}).fill('Synthetic stale actual export');pending=reply(admin,report+'/evidence');await live.getByRole('button',{name:'Retain calculation and download CSV',exact:true}).click();assert.equal((await pending).status(),409);await panel.getByText(/Retain\/export not confirmed/).waitFor();assert.equal(downloads.length,1);assert.equal((await pool.query('select count(*)::int n from actual_work_evidence')).rows[0].n,1);await panel.getByRole('button',{name:'Load retained actual calculations',exact:true}).click();await panel.getByRole('article',{name:'Retained actual calculation 1',exact:true}).getByText(/43.75%/).waitFor();dl=admin.waitForEvent('download');await panel.getByRole('button',{name:'Download retained actual CSV 1',exact:true}).click();assert.equal(sha(await readFile(await(await dl).path())),retained.evidence.artifact.sha256);assert.deepEqual((await pool.query('select * from actual_work_evidence where id=$1',[frozen.id])).rows[0],frozen);
 // Existing approved per-date absence fixture is a source-read vector, not a new
 // weekend intake/approval journey: legacy intake remains Monday-Friday.
 if(header!==drafts[0].id)await recordKnownAbsence();const absent=await calculate();assert.equal(absent.result.includedHoursExact,'3.5');assert.equal(absent.result.eligibleAvailableHoursExact,'0');assert.equal(absent.result.status,'not_applicable');await live.getByText('Not applicable',{exact:true}).waitFor();assert.deepEqual((await pool.query('select * from actual_work_evidence where id=$1',[frozen.id])).rows[0],frozen);
 await live.getByText('No eligible hours in this period', {exact:true}).waitFor();
 assert.equal(await live.getByText(/A capacity profile is missing/).count(),0);
 // A late successful proof write remains in its original server scope and cannot
 // repopulate or download into the changed browser owner.
 await live.getByLabel('Actual calculation/export reason',{exact:true}).fill('Synthetic late actual proof');const blocker=await pool.connect();try{await blocker.query('select pg_advisory_lock(hashtextextended($1,0))',[`actual-work-evidence:${f.organizationId}:${f.legalEntityId}:${f.ownerId}`]);const sent=admin.waitForRequest(r=>new URL(r.url()).pathname===report+'/evidence'&&r.method()==='POST');pending=reply(admin,report+'/evidence');await live.getByRole('button',{name:'Retain calculation and download CSV',exact:true}).click();await sent;await admin.evaluate(()=>window.dispatchEvent(new Event('workos:organization-scope-switch-requested')));await panel.getByText('Access or scope changed. Reload governed actual work explicitly.',{exact:true}).waitFor();await blocker.query('select pg_advisory_unlock(hashtextextended($1,0))',[`actual-work-evidence:${f.organizationId}:${f.legalEntityId}:${f.ownerId}`]);assert.equal((await pending).status(),201);assert.equal(await panel.getByRole('article').count(),0);assert.equal(downloads.length,2);}finally{await blocker.query('select pg_advisory_unlock_all()');blocker.release();}
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);for(const c of contexts)await c.close();
 }finally{await browser?.close();await fixtureServer.close();}
 });});
console.log('Actual-work real named Employee daily/weekly Drafts, named API submit/correct and real approver UI, governed report/own same-period ratio, real CSV import/approval and matching compatibility vector, deliberate compatibility difference, retained server CSV/hash/history, stale export after a source change and known per-date absence/late-owner suppression passed. No fixture is called weekend intake, no fake clock/owner UAT or full E2/E3 acceptance claimed.');
