import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {startFixtureServer} from './support/compiled-fixture-server.mjs';
import {chromium} from 'playwright';
import {commercialFixture as f,withCommercialDatabase,migrateCommercialDatabase,withCommercialApi} from './support/commercial-drafting-test.mjs';
import {seedCapacity,capacityDefinition,approveCapacityLeave,rejectCalendarHolidayAndRetainLegacyFixture} from './support/worker-capacity-test.mjs';
import {seedWorkPeriods} from './support/work-assignment-test.mjs';
import {shiftCapacityDate} from '../shared/worker-capacity.mjs';
import {currentFridayWorkWeek} from '../shared/own-work-actions.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),route='/api/v1/my-work-planning';
await withCommercialDatabase(async({pool,databaseUrl})=>{
 await migrateCommercialDatabase(pool);const{identities,today,monday,dates}=await seedCapacity(pool);const weekday=new Date(today+'T00:00:00Z').getUTCDay(),currentMonday=shiftCapacityDate(today,weekday===6?2:weekday===0?1:1-weekday),pastMonday=shiftCapacityDate(currentMonday,-7);await seedWorkPeriods(pool,today);await pool.query('update projects set start_date=$1 where id=$2',[shiftCapacityDate(pastMonday,-7),f.projectId]);
 const permissions=['employee_workspace.view','employees.view','projects.view','timesheets.submit','leave.self_service','notifications.view'];await pool.query("insert into role_permissions(role_name,permission_key,enabled)select 'Employee',key,true from unnest($1::text[])key on conflict(role_name,permission_key)do update set enabled=true",[permissions]);
 await withCommercialApi({enableLeave:true, databaseUrl,identities},async({baseUrl:apiUrl,request,tokenFor})=>{
  const allocate=async(id,employee=f.ownerId)=>{const a=await request('/api/allocations',{method:'POST',body:{id,employee_id:employee,project_id:f.projectId,role_on_project:'Synthetic owned role',percentage:20,start_date:pastMonday,end_date:dates[4],billable:false,status:'Active'}});assert.equal(a.status,200,JSON.stringify(a.body));return a.body;};const source=await allocate('synthetic-own-journey-main'),other='synthetic-own-hidden-worker';await pool.query("insert into employees(id,employee_id,name,email,designation,department,country,primary_country_director_id,status,organization_id,legal_entity_id)values($1,$1,'Synthetic hidden worker','synthetic-hidden@example.test','Consultant','Delivery','US','director-commercial','Active',$2,$3)",[other,f.organizationId,f.legalEntityId]);await allocate('synthetic-own-hidden-assignment',other);
  assert.equal((await request('/api/v1/work-capture-modes/settings',{method:'POST',body:{expectedLatestId:null,enabledModes:['weekly','daily']}})).status,201);
  const fixtureServer = await startFixtureServer({root, fixtures: ['own-work-planning'], apiUrl});let browser;
  try{
   const baseUrl=fixtureServer.url;browser=await chromium.launch({headless:true});const c=await browser.newContext({viewport:{width:1600,height:1200},timezoneId:'Pacific/Kiritimati'});await c.addInitScript(({session,scope,token})=>{sessionStorage.setItem('workos_session',JSON.stringify(session));sessionStorage.setItem('workos_organization_scope',JSON.stringify(scope));sessionStorage.setItem('workos_api_token',token);},{session:{id:f.ownerId,employeeId:identities.reader.employeeId,name:'Synthetic worker operator',role:'Employee',permissionRole:'Employee',permissions},scope:{organizationId:f.organizationId,legalEntityId:f.legalEntityId},token:tokenFor(identities.reader)});const p=await c.newPage(),errors=[],external=[];p.setDefaultTimeout(20000);p.on('pageerror',e=>errors.push(e.message));p.on('request',r=>{if(/^https?:/.test(r.url())&&new URL(r.url()).origin!==baseUrl)external.push(r.url());});
   await p.clock.setFixedTime(new Date('2025-02-01T01:00:00Z'));
   await p.goto(baseUrl+'/tests/fixtures/own-work-planning.html?canonical=1');const own=p.getByRole('region',{name:'My authoritative period',exact:true}),load=async(from=monday,to=dates[4])=>{await own.getByLabel('My period starts',{exact:true}).fill(from);await own.getByLabel('My period ends',{exact:true}).fill(to);const reply=p.waitForResponse(r=>new URL(r.url()).pathname===route);await own.getByRole('button',{name:'Load my period',exact:true}).click();const response=await reply;assert.equal(response.status(),200,await response.text());await own.getByRole('region',{name:'Period capacity'}).waitFor();return response.json();};assert.equal(await own.getByLabel('My period starts',{exact:true}).inputValue(),'');assert.equal(await own.getByRole('button',{name:'Load my period',exact:true}).isDisabled(),true);
   const assignmentsPath = '**/api/allocations';
   const recentTimesheetsPath = '**/api/timesheets';
   const failWorkList = route => route.fulfill({
     status:new URL(route.request().url()).pathname==='/api/allocations' ? 403 : 503,
     json:{error:'Synthetic work list failure'},
   });
   await p.route(assignmentsPath,failWorkList);
   await p.route(recentTimesheetsPath,failWorkList);
   try {
     await p.reload();
     await p.getByText('Profile & Identity',{exact:true}).waitFor();
     await p.getByText('Current assignments could not be loaded.',{exact:true}).waitFor();
     await p.getByRole('button',{name:'Work & Utilization',exact:true}).click();
     await p.getByText('Allocation timeline could not be loaded.',{exact:true}).waitFor();
     await p.getByText('Recent timesheets could not be loaded.',{exact:true}).waitFor();
     assert.equal(await p.getByText('No timesheets available yet.',{exact:true}).count(),0);
   } finally {
     await p.unroute(assignmentsPath,failWorkList);
     await p.unroute(recentTimesheetsPath,failWorkList);
   }
   await p.getByRole('button',{name:'Retry employee workspace',exact:true}).click();
   await p.getByText('Recent Timesheets',{exact:true}).waitFor();
   assert.equal(await p.getByText('Some work records could not be loaded.',{exact:true}).count(),0);
   await p.getByRole('button',{name:'Overview',exact:true}).click();
   const personalActions=p.getByRole('region',{name:'My timesheet actions',exact:true});
   await personalActions.getByRole('link',{name:'Start timesheet for '+currentFridayWorkWeek(today),exact:true}).waitFor();
   const answers = p.getByRole('region',{name:'Ask about my week'});
   const question = answers.getByRole('textbox');
   await question.fill('What is my utilization?');
   await question.press('Enter');
   await answers.getByText(/Latest approved week ·/).waitFor();
   await question.fill('Change my utilization to 80%');
   await question.press('Enter');
   await answers.getByText(/cannot change records/).waitFor();
   await answers.getByRole('button',{name:'My plan today'}).click();
   await answers.getByText(/Planned load ·/).waitFor();
   await answers.getByRole('button',{name:'What’s pending?'}).click();
   assert.equal(await answers.getByRole('link',{name:'Start recording work'}).getAttribute('href'),'/timesheets');
   await p.clock.setFixedTime(new Date());
   const capacity = own.getByRole('region', {name:'Period capacity'});
   const checkCapacity = async value => {
     for (const label of ['Available capacity', 'Eligible for utilization']) {
       const metric = capacity.locator('dl > div').filter({hasText:label});
       await metric.locator('dd').waitFor();
       assert.equal(await metric.locator('dd').textContent(),value);
     }
   };
   const start = own.getByLabel('My period starts', {exact:true});
   const end = own.getByLabel('My period ends', {exact:true});
   const submit = own.getByRole('button', {name:'Load my period', exact:true});
   await start.fill(monday);
   await end.fill(shiftCapacityDate(monday,-1));
   await own.getByText('Choose an end date on or after the start date.').waitFor();
   assert.equal(await submit.isDisabled(),true);
   await end.fill(shiftCapacityDate(monday,366));
   await own.getByText('Select a valid period of 366 days or fewer.').waitFor();
   assert.equal(await submit.isDisabled(),true);
   const annual = await load(monday,shiftCapacityDate(monday,365));
   const summary = capacity.locator('summary');
   const daily = capacity.getByRole('list', {name:'My daily available capacity'});
   assert.equal(await daily.isVisible(),false);
   const totals = await capacity.locator('dl').innerText();
   await summary.focus();
   await p.keyboard.press('Enter');
   await daily.waitFor();
   const datesShown = () => daily.locator('time').allTextContents();
   assert.deepEqual(await datesShown(),annual.capacity.days.slice(0,7).map(day=>day.date));
   const previousDates = capacity.getByRole('button',{name:'Previous dates'});
   const nextDates = capacity.getByRole('button',{name:'Next dates'});
   assert.equal(await previousDates.isDisabled(),true);
   await nextDates.click();
   assert.deepEqual(await datesShown(),annual.capacity.days.slice(7,14).map(day=>day.date));
   await previousDates.click();
   const chooseDates = capacity.getByLabel('Show dates');
   assert.equal(await chooseDates.inputValue(),'0');
   await chooseDates.selectOption('364');
   assert.deepEqual(await datesShown(),annual.capacity.days.slice(-2).map(day=>day.date));
   assert.equal(await nextDates.isDisabled(),true);
   assert.equal(await capacity.locator('dl').innerText(),totals);
   await p.setViewportSize({width:375,height:812});
   const checkWidth = async () => {
     const layout = await own.evaluate(panel=>({
       fits: panel.getBoundingClientRect().right <= window.innerWidth && panel.scrollWidth <= panel.clientWidth + 1,
       overflow: Array.from(panel.querySelectorAll('details, dl, fieldset, ul')).filter(el=>el.scrollWidth > el.clientWidth + 1).map(el=>el.tagName),
     }));
     assert.deepEqual(layout,{fits:true,overflow:[]});
   };
   await checkWidth();
   await end.fill(dates[4]);
   assert.equal(await capacity.count(),0);
   await p.setViewportSize({width:1600,height:1200});
   await load();
   await checkCapacity('Unavailable');
   assert.equal(await daily.isVisible(),false);
   await summary.click();
   assert.equal(await chooseDates.count(),0);
   assert.equal((await datesShown()).length,5);
   await summary.click();
   assert.equal(await own.getByText(/synthetic-own-hidden-assignment/).count(),0);await own.getByRole('button',{name:'Inspect my assignment '+source.id,exact:true}).waitFor();
   const cap=await request('/api/v1/worker-capacity/workers/'+f.ownerId+'/profiles',{method:'POST',body:{expectedLatestId:null,effectiveFrom:today,definition:capacityDefinition,reason:'Synthetic own workspace capacity'}});assert.equal(cap.status,201);await approveCapacityLeave(request,dates[1],identities.reader);await rejectCalendarHolidayAndRetainLegacyFixture(pool,request,dates[2],identities.reader);await load();await checkCapacity('10h');await p.getByRole('link',{name:'Compatibility work workspace',exact:true}).click();await p.getByTestId('compatibility-workspace').waitFor();await load();await checkCapacity('10h');await p.getByRole('link',{name:'My workspace',exact:true}).click();await p.getByTestId('canonical-ess').waitFor();await load();await own.getByRole('button',{name:'Inspect my assignment '+source.id,exact:true}).click();const detail=own.getByRole('region',{name:'Assignment versions and capacity',exact:true});await detail.getByRole('button',{name:'Load current assignment',exact:true}).click();await detail.getByRole('article',{name:'Assignment version 1',exact:true}).waitFor();assert.equal(await detail.getByRole('button',{name:'Record guarded assignment version',exact:true}).count(),0);
   // Read-only view can page actual source rows without summing partial pages.
   const fixed=await request('/api/allocations',{method:'POST',body:{id:'synthetic-own-fixed',employee_id:f.ownerId,project_id:f.projectId,fixed_hours:'8',start_date:monday,end_date:dates[4],billable:false,status:'Active'}});
   assert.equal(fixed.status,200,JSON.stringify(fixed.body));await load();
   await own.getByRole('list',{name:'My period assignments',exact:true}).getByText(/^8h total/).waitFor();
   await p.getByRole('link',{name:'Compatibility work workspace',exact:true}).click();
   await p.getByTestId('compatibility-workspace').waitFor();
   await p.getByText('8h total',{exact:true}).waitFor();
   const plannedLoad=p.getByRole('region',{name:'Current planned load',exact:true});
   const planned=p.waitForResponse(response=>new URL(response.url()).pathname===route+'/current-load');
   await plannedLoad.getByRole('button',{name:'Refresh planned load',exact:true}).click();
   const currentLoad=await (await planned).json();
   assert.equal(currentLoad.date,today);
   assert.equal(currentLoad.workerId,f.ownerId);
   await plannedLoad.getByText(currentLoad.displayPercent===null
     ? (currentLoad.status==='not_applicable'?'Not applicable':'Unavailable') : currentLoad.displayPercent+'%',{exact:true}).waitFor();
   assert.equal(await plannedLoad.locator('.status-badge').count(),currentLoad.displayPercent===null ? 0 : 1);
   assert.equal(await plannedLoad.getByText('Daily plan',{exact:true}).count(),1);
   await p.getByRole('link',{name:'My workspace',exact:true}).click();
   await p.getByTestId('canonical-ess').waitFor();
   for(let i=0;i<20;i++)await allocate('synthetic-own-journey-page-'+String(i).padStart(2,'0'));await load();assert.equal(await own.getByRole('list',{name:'My period assignments',exact:true}).getByRole('listitem').count(),20);const next=p.waitForResponse(r=>new URL(r.url()).pathname===route);await own.getByRole('button',{name:'Next own assignments',exact:true}).click();assert.equal((await next).status(),200);await own.getByRole('button',{name:'First own period pages',exact:true}).waitFor();assert.equal(await own.getByRole('list',{name:'My period assignments',exact:true}).getByRole('listitem').count(),2);await own.getByRole('button',{name:'First own period pages',exact:true}).click();await own.getByRole('button',{name:'Next own assignments',exact:true}).waitFor();
   const enter=async(hours,remark,previous=true)=>{const ready=()=>p.waitForFunction(()=>{const e=document.querySelector('select[aria-label="Capture mode"]');return e&&!e.disabled;});await ready();if(previous){await p.getByRole('button',{name:'Previous week',exact:true}).click();await ready();}await p.getByLabel('Capture mode',{exact:true}).selectOption('daily');await p.getByLabel('Work date',{exact:true}).selectOption('2');const row=p.locator('tbody tr').first();await row.locator('select').nth(1).selectOption(f.projectId);await row.getByPlaceholder('0.0',{exact:true}).fill(hours);await p.getByRole('button',{name:'Edit Monday remark',exact:true}).click();await p.getByPlaceholder('Describe your work for this day in detail...',{exact:true}).fill(remark);await p.getByRole('button',{name:'Save Daily Remark',exact:true}).click();await p.getByLabel('Capture mode',{exact:true}).selectOption('weekly');};
   await own.getByRole('link',{name:'Open timesheets',exact:true}).click();await enter('1.25','Synthetic own workspace original');let reply=p.waitForResponse(r=>new URL(r.url()).pathname==='/api/timesheets'&&r.request().method()==='POST');await p.getByRole('button',{name:'Save Draft',exact:true}).click();let saved=await reply;assert.equal(saved.status(),200,await saved.text());const header=(await saved.json()).id;await p.getByRole('link',{name:'My workspace',exact:true}).click();await p.getByTestId('canonical-ess').waitFor();await load(pastMonday,dates[4]);await own.getByText(/Current state: Draft/).waitFor();await own.getByRole('button',{name:'View history for '+shiftCapacityDate(pastMonday,4),exact:true}).click();await own.getByRole('button',{name:'Load retained history',exact:true}).click();await own.getByText('No retained submissions on this page. Earlier work is not assigned an inferred submission or decision history.',{exact:true}).waitFor();
   await own.getByRole('link',{name:'Continue draft timesheet for '+shiftCapacityDate(pastMonday,4),exact:true}).click();const ready=()=>p.waitForFunction(()=>{const e=document.querySelector('select[aria-label="Capture mode"]');return e&&!e.disabled;});await ready();reply=p.waitForResponse(r=>new URL(r.url()).pathname==='/api/timesheets'&&r.request().method()==='POST');await p.getByRole('button',{name:'Submit for Approval',exact:true}).click();saved=await reply;assert.equal(saved.status(),200,await saved.text());const first=(await pool.query('select * from work_submission_evidence where timesheet_id=$1',[header])).rows[0];assert.equal(first.actor_id,identities.reader.id);await p.getByRole('link',{name:'My workspace',exact:true}).click();await p.getByTestId('canonical-ess').waitFor();await load(pastMonday,dates[4]);await own.getByText(/Current state: Submitted/).waitFor();await own.getByText('Latest retained submission 1 · No retained decision',{exact:true}).waitFor();
   assert.equal((await request('/api/timesheets/'+header+'/status',{method:'PATCH',body:{status:'Rejected',reason:'Synthetic own workspace correction request'}})).status,200);
   await personalActions.getByRole('button',{name:'Refresh timesheet actions',exact:true}).click();
   const pastFriday=shiftCapacityDate(pastMonday,4);
   const correction=personalActions.getByRole('link',{name:'Correct rejected timesheet for '+pastFriday,exact:true});
   await correction.waitFor();
   assert.equal(await correction.getAttribute('href'),'/timesheets?savedWeek='+pastFriday);
   await personalActions.getByText('Synthetic own workspace correction request',{exact:true}).waitFor();
   await answers.getByRole('button',{name:'What’s pending?'}).click();
   assert.equal(await answers.getByRole('link',{name:'Review week ending '+pastFriday}).getAttribute('href'),'/timesheets?savedWeek='+pastFriday);
   await answers.getByText('Synthetic own workspace correction request',{exact:true}).waitFor();
   await answers.getByRole('button',{name:'What’s pending?'}).click();
   await load(pastMonday,dates[4]);await own.getByText(/Current state: Rejected/).waitFor();
   const rejectedRow = own.getByRole('list',{name:'My saved work periods'}).getByRole('listitem').filter({hasText:'Current state: Rejected'});
   const savedLink = rejectedRow.getByRole('link',{name:'Correct rejected timesheet for '+pastFriday,exact:true});
   assert.equal(await savedLink.getAttribute('href'),'/timesheets?savedWeek='+pastFriday);
   await p.setViewportSize({width:375,height:812});
   await checkWidth();
   await p.setViewportSize({width:1600,height:1200});
   await own.getByRole('button',{name:'View history for '+shiftCapacityDate(pastMonday,4),exact:true}).click();await own.getByRole('button',{name:'Load retained history',exact:true}).click();await own.getByRole('article',{name:'Retained submission 1',exact:true}).getByText(/Synthetic own workspace correction request/).waitFor();
   await correction.click();
   await enter('2.5','Synthetic pending correction',false);
   const weekUrl = p.url();
   const departure = p.getByRole('dialog',{name:'Leave this week?'});
   const currentWeek = p.getByRole('link',{name:'Open current work week'});
   const mondayHours = p.locator('tbody tr').first().getByPlaceholder('0.0',{exact:true}).first();
   let writesDuringNavigation = 0;
   const countWrites = r => { if (new URL(r.url()).pathname === '/api/timesheets' && r.method() === 'POST') writesDuringNavigation++; };
   p.on('request',countWrites);
   await currentWeek.press('Enter');
   await departure.getByText(/all seven days/).waitFor();
   assert((await departure.innerText()).includes(pastFriday));
   await departure.getByRole('button',{name:'Keep editing'}).click();
   assert.equal(p.url(),weekUrl);
   assert.equal(await mondayHours.inputValue(),'2.5');
   await p.evaluate(() => history.back());
   await departure.getByRole('button',{name:'Keep editing'}).click();
   await p.waitForURL(weekUrl);
   assert.equal(await mondayHours.inputValue(),'2.5');
   await currentWeek.click();
   await departure.getByRole('button',{name:'Discard edits and leave'}).click();
   await p.waitForURL(baseUrl + '/timesheets');
   await p.evaluate(() => history.back());
   await p.waitForURL(weekUrl);
   await ready();
   await p.waitForFunction(() => document.querySelector('tbody input[placeholder="0.0"]')?.value === '1.25');
   assert.equal(await mondayHours.inputValue(),'1.25','immediate return uses saved evidence');
   await mondayHours.fill('3.75');
   await p.evaluate(() => history.forward());
   await departure.getByRole('button',{name:'Keep editing'}).click();
   await p.waitForURL(weekUrl);
   assert.equal(await mondayHours.inputValue(),'3.75');
   await p.getByRole('link',{name:'My workspace',exact:true}).click();
   await departure.getByRole('button',{name:'Discard edits and leave'}).click();
   await correction.waitFor();
   assert.equal(writesDuringNavigation,0);
   p.off('request',countWrites);
   assert.deepEqual((await pool.query('select * from work_submission_evidence where id=$1',[first.id])).rows[0],first);
   await correction.click();await enter('2.5','Synthetic own workspace corrected',false);reply=p.waitForResponse(r=>new URL(r.url()).pathname==='/api/timesheets'&&r.request().method()==='POST');await p.getByRole('button',{name:'Submit for Approval',exact:true}).click();saved=await reply;assert.equal(saved.status(),200,await saved.text());assert.equal((await request('/api/timesheets/'+header+'/status',{method:'PATCH',body:{status:'Approved'}})).status,200);await p.getByRole('link',{name:'My workspace',exact:true}).click();await p.getByTestId('canonical-ess').waitFor();await personalActions.getByRole('link',{name:'Start timesheet for '+currentFridayWorkWeek(today),exact:true}).waitFor();assert.equal(await correction.count(),0);await load(pastMonday,dates[4]);await own.getByText(/Current state: Approved/).waitFor();assert.equal(await own.getByRole('link',{name:'Correct rejected timesheet for '+pastFriday,exact:true}).count(),0);await own.getByText('Latest retained submission 2 · Approved',{exact:true}).waitFor();await own.getByRole('button',{name:'View history for '+shiftCapacityDate(pastMonday,4),exact:true}).click();await own.getByRole('button',{name:'Load retained history',exact:true}).click();await own.getByRole('article',{name:'Retained submission 1',exact:true}).getByText('Comment: Synthetic own workspace original',{exact:true}).waitFor();await own.getByRole('article',{name:'Retained submission 2',exact:true}).getByText('Comment: Synthetic own workspace corrected',{exact:true}).waitFor();assert.deepEqual((await pool.query('select * from work_submission_evidence where id=$1',[first.id])).rows[0],first);
   const actionsPath='**/api/v1/my-work-planning/actions**';
   const requestReached=Promise.withResolvers(),holdActions=Promise.withResolvers();
   await p.route(actionsPath,async route=>{
     const response=await route.fetch();
     requestReached.resolve();
     await holdActions.promise;
     await route.fulfill({response});
   });
   const invalidateActions=()=>p.evaluate(()=>window.dispatchEvent(new Event('workos:organization-scope-switch-requested')));
   const reloadActions=p.getByRole('button',{name:'Reload timesheet actions',exact:true});
   try{
     await invalidateActions();
     const lateActions=p.waitForResponse(r=>new URL(r.url()).pathname===route+'/actions');
     await reloadActions.click();
     await requestReached.promise;
     await invalidateActions();
     await reloadActions.waitFor();
     holdActions.resolve();
     assert.equal((await lateActions).status(),200);
     assert.equal(await personalActions.count(),0,'a late action list cannot reappear after a scope change');
   }finally{
     holdActions.resolve();
     await p.unroute(actionsPath);
   }
   await reloadActions.click();
   await personalActions.getByRole('link',{name:'Start timesheet for '+currentFridayWorkWeek(today),exact:true}).waitFor();
   // Delay a real read in this disposable DB, then invalidate the browser lease.
   const blocker=await pool.connect();let open=false;try{await own.getByLabel('My period starts',{exact:true}).fill(pastMonday);await own.getByLabel('My period ends',{exact:true}).fill(dates[4]);await blocker.query('begin');open=true;await blocker.query('lock table worker_capacity_versions in access exclusive mode');const sent=p.waitForRequest(r=>new URL(r.url()).pathname===route),late=p.waitForResponse(r=>new URL(r.url()).pathname===route);await own.getByRole('button',{name:'Load my period',exact:true}).click();await sent;await p.evaluate(()=>window.dispatchEvent(new Event('workos:organization-scope-switch-requested')));await own.getByText('Access or scope changed. Load your period again.',{exact:true}).waitFor();await blocker.query('commit');open=false;assert.equal((await late).status(),200);assert.equal(await capacity.count(),0);assert.equal(await own.getByRole('article').count(),0);assert.equal(await own.getByLabel('My period starts',{exact:true}).inputValue(),'');}finally{if(open)await blocker.query('rollback');blocker.release();}
   const openSavedWeek = week => p.evaluate(value => {
     history.pushState({}, '', '/timesheets?savedWeek='+value);
     dispatchEvent(new PopStateEvent('popstate'));
   },week);
   await openSavedWeek('2020-01-03');
   await p.getByText('This saved timesheet is unavailable in your current workspace.').waitFor();
   assert(await p.getByRole('button',{name:'Save Draft',exact:true}).isDisabled());
   await openSavedWeek('2020-02-31');
   await p.getByRole('alert').getByRole('link',{name:'Open current week'}).waitFor();
   assert.deepEqual(errors,[]);assert.deepEqual(external,[]);await c.close();
  }finally{await browser?.close();await fixtureServer.close();}
 });
});
console.log('Own worker real canonical ESS and compatibility Employee Workspace capacity, assignments, UTC timesheet actions, saved correction and immutable history passed. Scope changes suppress late action and period reads. Approval/rejection decisions use the existing manager API.');
