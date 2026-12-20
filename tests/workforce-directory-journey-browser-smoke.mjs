import assert from 'node:assert/strict';import {fileURLToPath} from 'node:url';import {startFixtureServer} from './support/compiled-fixture-server.mjs';import {chromium} from 'playwright';
import {commercialFixture as f,withCommercialDatabase,migrateCommercialDatabase,withCommercialApi} from './support/commercial-drafting-test.mjs';import {seedDirectory} from './support/workforce-directory-test.mjs';import {capacityDefinition} from './support/worker-capacity-test.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),path='/api/v1/workforce-directory',ok=(r,status=200)=>{assert.equal(r.status,status,JSON.stringify(r.body));return r.body;};
await withCommercialDatabase(async({pool,databaseUrl})=>{
 await migrateCommercialDatabase(pool);const fx=await seedDirectory(pool),ids=fx.identities;
 await withCommercialApi({databaseUrl,identities:ids,onServerError:s=>process.stderr.write(s)},async({request,tokenFor,baseUrl:apiUrl})=>{
  const cap='/api/v1/worker-capacity/workers/'+f.ownerId,skills='/api/v1/workforce-capabilities/workers/'+f.ownerId;
  ok(await request(cap+'/profiles',{method:'POST',body:{expectedLatestId:null,effectiveFrom:fx.monday,definition:capacityDefinition,reason:'Synthetic prospective directory capacity fixture'}}),201);
  ok(await request(skills,{method:'POST',body:{expectedLatestId:null,profile:{skills:[{skill:'Synthetic hierarchy skill 雪',proficiency:'Buyer-entered level'}],certifications:[],availabilityNote:'Synthetic user-entered planning note'},reason:'Synthetic directory capability fixture'}}),201);
  const tables=['employees','users','user_roles','role_permissions','workforce_capability_versions','worker_capacity_versions','worker_capacity_evidence','project_allocations','timesheets','audit_logs'],snapshot=async()=>Object.fromEntries(await Promise.all(tables.map(async t=>[t,(await pool.query('select to_jsonb(t)v from '+t+' t order by to_jsonb(t)::text')).rows]))),before=await snapshot();
  const fixture=await startFixtureServer({root, fixtures:['workforce-directory'],apiUrl});let browser;
  try{
   const origin=fixture.url;browser=await chromium.launch({headless:true});const c=await browser.newContext({viewport:{width:1600,height:1200},timezoneId:'Pacific/Kiritimati'});await c.addInitScript(({user,scope,token})=>{sessionStorage.setItem('workos_session',JSON.stringify(user));sessionStorage.setItem('workos_organization_scope',JSON.stringify(scope));sessionStorage.setItem('workos_api_token',token);},{user:{id:f.ownerId,employeeId:ids.denied.employeeId,userName:ids.denied.username,name:'Synthetic scoped directory operator',role:'TeamLead',permissionRole:'TeamLead',permissions:['employees.view']},scope:{organizationId:f.organizationId,legalEntityId:f.legalEntityId},token:tokenFor(ids.denied)});
   const p=await c.newPage(),errors=[],external=[],paths=[];p.setDefaultTimeout(25000);p.on('pageerror',e=>errors.push(e.stack??e.message));p.on('request',r=>{if(/^https?:/.test(r.url())){if(new URL(r.url()).origin!==origin)external.push(r.url());paths.push(new URL(r.url()).pathname);}});const reply=(target)=>p.waitForResponse(r=>new URL(r.url()).pathname===target&&r.request().method()==='GET'),body=async(promise,status=200)=>{const r=await promise;assert.equal(r.status(),status,await r.text());return r.json();},region=n=>p.getByRole('region',{name:n,exact:true}),selected=()=>region('Selected directory worker');
   await p.goto(origin+'/tests/fixtures/workforce-directory.html');assert.equal(await p.getByLabel('Directory search',{exact:true}).inputValue(),'');assert(!paths.includes(path));
   const load=async()=>{const pending=reply(path);await p.getByRole('button',{name:'Load scoped directory',exact:true}).click();const out=await body(pending);await region('Current scoped directory').waitFor();return out;},open=async code=>{const pending=reply(path);await p.getByRole('button',{name:'Open reporting context '+code,exact:true}).click();const out=await body(pending);await selected().waitFor();return out;};
   await p.getByLabel('Directory search',{exact:true}).fill('Synthetic visiting fellow');assert.equal((await load()).totalMatching,1);
   await p.getByText('Worker type: Synthetic visiting fellow',{exact:true}).waitFor();
   await p.getByLabel('Directory search',{exact:true}).fill('');
   let page=await load();assert.equal(page.workers.length,20);assert.equal(page.totalMatching,25);let pending=reply(path);await p.getByRole('button',{name:'Next scoped directory page',exact:true}).click();assert.equal((await body(pending)).workers.length,5);pending=reply(path);await p.getByRole('button',{name:'Reload first directory page',exact:true}).click();await body(pending);
   page=await open(ids.reader.employeeId);assert.equal(page.totalMatching,23);assert.equal(page.parent.manager,null);await selected().getByText('No recorded manager is shown in this authorized view.',{exact:true}).waitFor();assert.equal(await p.getByRole('list',{name:'Visible direct reports',exact:true}).getByRole('listitem').count(),20);pending=reply(path);await p.getByRole('button',{name:'Next scoped directory page',exact:true}).click();assert.equal((await body(pending)).workers.length,3);pending=reply(path);await p.getByRole('button',{name:'Reload first directory page',exact:true}).click();await body(pending);await open(ids.reader.employeeId);
   page=await open('SYN-DIR-00');assert.equal(page.workers[0].id,fx.grandchild);await selected().getByRole('button',{name:'Open recorded manager '+ids.reader.employeeId,exact:true}).waitFor();pending=reply(path);await selected().getByRole('button',{name:'Open recorded manager '+ids.reader.employeeId,exact:true}).click();await body(pending);
   await selected().getByRole('button',{name:'Inspect selected worker capabilities',exact:true}).click();const capabilities=region('Worker capabilities');pending=reply(skills);await capabilities.getByRole('button',{name:'Load capabilities',exact:true}).click();await body(pending);await capabilities.getByText('Skills: Synthetic hierarchy skill 雪 (Buyer-entered level)',{exact:true}).first().waitFor();assert.equal(await capabilities.getByRole('button',{name:'Record capability version',exact:true}).count(),0);
   await selected().getByRole('button',{name:'Inspect selected worker capacity',exact:true}).click();const capacity=region('Effective worker capacity');pending=reply(cap+'/profiles');await capacity.getByRole('button',{name:'Load capacity profiles',exact:true}).click();await body(pending);assert.equal(await capacity.getByRole('button',{name:'Adopt capacity profile',exact:true}).count(),0);await capacity.getByLabel('Capacity period starts',{exact:true}).fill(fx.monday);await capacity.getByLabel('Capacity period ends',{exact:true}).fill(fx.dates[4]);pending=reply(cap+'/period');await capacity.getByRole('button',{name:'Calculate period capacity',exact:true}).click();assert.equal((await body(pending)).result.totals.availableHoursExact,'16');await capacity.getByText('Available capacity: 16h · Eligible utilization denominator: 16h',{exact:true}).waitFor();assert.equal(await capacity.getByRole('button',{name:'Retain calculated capacity',exact:true}).count(),0);
   await p.getByLabel('Directory search',{exact:true}).fill('100%_');assert.equal(await selected().count(),0);page=await load();assert.equal(page.workers.length,1);assert.equal(page.workers[0].id,fx.children[0]);await open('SYN-DIR-00');assert.equal(await p.getByLabel('Directory search',{exact:true}).inputValue(),'');assert(!paths.includes('/api/employees'));assert(!paths.includes('/api/allocations'));assert(!paths.includes('/api/leave/requests'));assert.deepEqual(await snapshot(),before,'Directory and original capability/capacity reads are neutral; no new grants or evidence writes');
   // Changed retained relationship fences continuation and clears old handoffs.
   pending=reply(path);await selected().getByRole('button',{name:'Return to scoped directory',exact:true}).click();page=await body(pending);await pool.query("update employees set name=name||' changed'where id=$1",[fx.children[2]]);pending=reply(path);await p.getByRole('button',{name:'Next scoped directory page',exact:true}).click();await body(pending,409);await p.getByText('Directory sources or relationships changed. Reload from the first directory page.',{exact:true}).waitFor();assert.equal(await region('Current scoped directory').count(),0);
   await load();let release,accepted;const held=new Promise(r=>release=r),got=new Promise(r=>accepted=r);await p.route('**/api/v1/workforce-directory?*',async route=>{const response=await route.fetch();accepted();await held;await route.fulfill({response});});pending=reply(path);await p.getByRole('button',{name:'Load scoped directory',exact:true}).click();await got;await p.evaluate(()=>window.dispatchEvent(new Event('workos:organization-scope-switch-requested')));await p.getByText('Account, role or scope changed. Directory and unsent handoffs cleared. Reload explicitly.',{exact:true}).waitFor();release();await body(pending);assert.equal(await region('Current scoped directory').count(),0);assert.equal(await region('Selected workforce handoff').count(),0);assert.equal(await p.getByLabel('Directory search',{exact:true}).inputValue(),'');await p.unroute('**/api/v1/workforce-directory?*');
   await load();await p.evaluate(()=>{const u=JSON.parse(sessionStorage.getItem('workos_session'));sessionStorage.setItem('workos_session',JSON.stringify({...u,role:'HR',permissionRole:'HR'}));window.dispatchEvent(new Event('focus'));});await p.getByText('Account, role or scope changed. Directory and unsent handoffs cleared. Reload explicitly.',{exact:true}).waitFor();assert.equal(await region('Current scoped directory').count(),0);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
   await pool.query("insert into role_permissions(role_name,permission_key,enabled)values('TeamLead','employees.manage',true) on conflict(role_name,permission_key)do update set enabled=true");
   const management=await browser.newContext();
   await management.addInitScript(({user,scope,token})=>{
     sessionStorage.setItem('workos_session',JSON.stringify(user));
     sessionStorage.setItem('workos_organization_scope',JSON.stringify(scope));
     sessionStorage.setItem('workos_api_token',token);
   },{user:{id:f.ownerId,employeeId:ids.denied.employeeId,userName:ids.denied.username,role:'TeamLead',permissionRole:'TeamLead',
     permissions:['employees.view','employees.manage']},scope:{organizationId:f.organizationId,legalEntityId:f.legalEntityId},token:tokenFor(ids.denied)});
   const editor=await management.newPage();
   await editor.clock.setFixedTime(new Date('2001-01-01T12:00:00Z'));
   await editor.goto(origin+'/tests/fixtures/workforce-directory.html');
   await editor.getByRole('button',{name:'Load scoped directory'}).click();
   await editor.getByRole('button',{name:'Open reporting context '+ids.reader.employeeId,exact:true}).click();
   const maintenance=editor.getByRole('region',{name:'Worker type maintenance'});
   assert.equal(await maintenance.getByLabel('Effective date').inputValue(),fx.today);
   await maintenance.getByRole('button',{name:'Load types and assignments'}).click();
   await maintenance.getByLabel('Worker type to assign').selectOption('clear');
   await maintenance.getByLabel('Classification reason').fill('Synthetic worker classification update');
   let firstSubmission=true;
   await editor.route('**/type-assignments',async route=>{
     if(route.request().method()!=='POST'||!firstSubmission)return route.continue();
     firstSubmission=false;
     const response=await route.fetch();
     assert.equal(response.status(),201);
     await route.abort('failed');
   });
   await maintenance.getByRole('button',{name:'Record dated assignment'}).click();
   await maintenance.getByText('Outcome uncertain. Retry the same assignment to recover its receipt.').waitFor();
   const replay=editor.waitForResponse(r=>r.url().endsWith('/type-assignments')&&r.request().method()==='POST');
   await maintenance.getByRole('button',{name:'Retry original assignment'}).click();
   assert.equal((await (await replay).json()).replayed,true);
   await editor.getByRole('region',{name:'Selected directory worker'}).getByText('Worker type: Unclassified',{exact:true}).waitFor();
   const confirmation='Worker type assignment recorded for '+fx.today+' UTC.';
   await editor.getByText(confirmation,{exact:true}).waitFor();
   await editor.getByText(/Matching visible direct reports: 23\./).waitFor();
   await maintenance.getByRole('button',{name:'Load types and assignments'}).click();
   await maintenance.getByRole('list',{name:'Recorded worker type assignments'}).getByText(/Synthetic worker classification update/).waitFor();
   await editor.getByRole('button',{name:'Open reporting context SYN-DIR-01',exact:true}).click();
   await editor.getByText('No direct reports are visible for this worker in your current scope.',{exact:true}).waitFor();
   assert.equal(await editor.getByText(confirmation,{exact:true}).count(),0);
   await editor.setViewportSize({width:375,height:820});
   const tomorrow=new Date(Date.parse(fx.today+'T00:00:00Z')+86400000).toISOString().slice(0,10);
   await maintenance.getByLabel('Effective date').fill(tomorrow);
   await maintenance.getByRole('button',{name:'Load types and assignments'}).click();
   await maintenance.getByLabel('Worker type to assign').selectOption('clear');
   await maintenance.getByLabel('Classification reason').fill('Synthetic future decision');
   for(const width of [320,375,768,1440]){
     await editor.setViewportSize({width,height:820});
     for(const field of ['Directory search','Effective date','Find worker type','Worker type to assign','Classification reason']){
       const control=field==='Worker type to assign'?maintenance.getByRole('combobox',{name:field,exact:true}):editor.getByLabel(field,{exact:true});
       assert.ok(await control.evaluate(el=>{
         const rect=el.getBoundingClientRect();
         return rect.height>=44 && rect.left>=0 && rect.right<=innerWidth && parseFloat(getComputedStyle(el).borderTopWidth)>0;
       }),field+' at '+width);
     }
   }
   await editor.setViewportSize({width:375,height:820});
   await editor.route('**/api/v1/workforce-directory?*',r=>r.fulfill({status:503,json:{}}),{times:1});
   await maintenance.getByRole('button',{name:'Record dated assignment'}).click();
   await editor.getByText('Worker type assignment recorded for '+tomorrow+' UTC. Directory refresh failed. Reload the directory to check history before making another change.',{exact:true}).waitFor();
   assert.equal(await editor.getByRole('button',{name:'Retry original assignment'}).count(),0);
   assert.equal((await pool.query("select count(*)::int n from audit_logs where action='Schedule Worker Type'")).rows[0].n,2);
   await editor.evaluate(()=>window.dispatchEvent(new Event('workos:organization-scope-switch-requested')));
   await editor.getByText(/Account, role or scope changed/).waitFor();
   assert.equal(await editor.getByText(/Worker type assignment recorded/).count(),0);
   await management.close();
   console.log('Scoped directory connected React/API/PostgreSQL receipt:',JSON.stringify({visibleTeamLead:25,directReportPages:[20,3],explicitNestedAndManagerNavigation:true,noHiddenManager:true,literalUnicodeSearch:true,originalCapabilityRead:true,originalProspectiveCapacityRead:'16h',noNewChangeOrExportAuthority:true,readNeutralBeforeSyntheticStaleEdit:true,staleContinuation409:true,lateAccepted200Suppressed:true,activeRoleChangeClears:true,noBroadCompatibilityLoaders:true,noExternalRequests:true,serverClock:true,skewedEditorClock:true,confirmedSaveAfterReadFailure:true,scopeClearsReceipt:true}));await c.close();
  }finally{await browser?.close();await fixture.close();}
 });
});
