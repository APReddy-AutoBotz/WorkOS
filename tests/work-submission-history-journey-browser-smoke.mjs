import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {startFixtureServer} from './support/compiled-fixture-server.mjs';
import {chromium} from 'playwright';
import {commercialFixture as f,withCommercialDatabase,migrateCommercialDatabase,seedCommercialReferences,seedCommercialLegacyWork,seedCommercialIdentities,withCommercialApi} from './support/commercial-drafting-test.mjs';
import {amendmentToday,addUtcDays} from './support/commercial-amendments-test.mjs';
import {workPermissions,grantWorkPermissions,workSnapshot} from './support/work-assignment-test.mjs';
import {openPreviousWorkWeek, waitForWorkEditor} from './support/work-capture-browser.mjs';
const rootDir=fileURLToPath(new URL('../',import.meta.url)),hostile='<script>window.syntheticHistoryExecuted=true</script>';
await withCommercialDatabase(async({pool,databaseUrl})=>{
 await migrateCommercialDatabase(pool);await seedCommercialReferences(pool);await seedCommercialLegacyWork(pool);const identities=await seedCommercialIdentities(pool);await grantWorkPermissions(pool);
 const today=await amendmentToday(pool),weekday=new Date(`${today}T00:00:00Z`).getUTCDay(),currentMonday=addUtcDays(today,weekday===6?2:weekday===0?1:1-weekday),monday=addUtcDays(currentMonday,-7),friday=addUtcDays(monday,4);
 await pool.query("insert into reporting_periods(id,organization_id,legal_entity_id,code,name,starts_on,ends_on,status,frequency) values('history-browser-past',$1,$2,'SYN-HISTORY-PAST','Synthetic history past',$3,$4,'Open','Weekly')",[f.organizationId,f.legalEntityId,addUtcDays(monday,-2),friday]);
 await withCommercialApi({databaseUrl,identities},async({baseUrl:apiUrl,tokenFor,request})=>{
  let header;
  for(let sequence=1;sequence<=12;sequence++){
   const saved=await request('/api/timesheets',{method:'POST',body:{employee_id:f.ownerId,week_ending:friday,status:'Submitted',entries:[{work_type:'Client Misc Task',client_name:'Synthetic retained context',category:'Synthetic retained category',work_date:monday,hours:'0.25000000000000001',remark:sequence===1?hostile:`Synthetic submitted version ${sequence}`,billable:false,evidence_url:`https://example.test/evidence/${sequence}`,work_reference:`TASK-${sequence}`}]}});assert.equal(saved.status,200,JSON.stringify(saved.body));header=saved.body.id;
   if(sequence<12)assert.equal((await request(`/api/timesheets/${header}/status`,{method:'PATCH',body:{status:'Rejected',reason:sequence===1?'Synthetic original correction reason':`Synthetic correction ${sequence}`}})).status,200);
  }
  const approvals = await request('/api/approvals');
  assert.equal(approvals.status,200);
  const pendingReview = approvals.body.find(record => record.entity_type === 'Timesheet' && record.entity_id === header);
  assert.equal(pendingReview.status,'Pending');
  assert.equal(pendingReview.decided_at,null);
  assert.equal(pendingReview.approver_name,null);
  assert.equal((await request('/api/v1/work-capture-modes/settings',{method:'POST',body:{expectedLatestId:null,enabledModes:['weekly','daily']}})).status,201);
  const fixtureServer = await startFixtureServer({root: rootDir, fixtures: ['work-submission-history'], apiUrl});let browser;
  try{
   const baseUrl=fixtureServer.url;browser=await chromium.launch({headless:true});const context=await browser.newContext({viewport:{width:1500,height:1100},timezoneId:'Pacific/Kiritimati'});await context.addInitScript(({session,scope,token})=>{sessionStorage.setItem('workos_session',JSON.stringify(session));sessionStorage.setItem('workos_organization_scope',JSON.stringify(scope));sessionStorage.setItem('workos_api_token',token);},{session:{id:f.ownerId,employeeId:f.ownerId,name:'Synthetic history operator',role:'Admin',permissionRole:'Admin',permissions:workPermissions},scope:{organizationId:f.organizationId,legalEntityId:f.legalEntityId},token:tokenFor(identities.manager)});
   const errors=[],external=[],page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(/^https?:/.test(r.url())&&new URL(r.url()).origin!==baseUrl)external.push(r.url());});
   const panel=()=>page.getByRole('region',{name:'Retained work history',exact:true});
   const ready=()=>waitForWorkEditor(page);
   const past=async()=>{await openPreviousWorkWeek(page,`${baseUrl}/tests/fixtures/work-submission-history.html`);await panel().waitFor();};
   const load=async()=>{await panel().getByRole('button',{name:'Load retained history',exact:true}).click();await panel().getByRole('article',{name:'Retained submission 12',exact:true}).waitFor();};
   await past();assert.equal(await panel().getByRole('article').count(),0,'history is not downloaded or shown until explicitly requested');await panel().getByRole('button',{name:'Load retained history',exact:true}).focus();await page.keyboard.press('Enter');await panel().getByRole('article',{name:'Retained submission 12',exact:true}).waitFor();assert.equal(await panel().getByRole('article').count(),10);await panel().getByText('Comment: Synthetic submitted version 12',{exact:true}).waitFor();await panel().getByText('No retained decision for this submission.',{exact:true}).waitFor();
   await panel().getByRole('button',{name:'Older versions',exact:true}).click();await panel().getByRole('article',{name:'Retained submission 1',exact:true}).waitFor();assert.equal(await panel().getByRole('article').count(),2);await panel().getByText(`Comment: ${hostile}`,{exact:true}).waitFor();await panel().getByText(/Reason: Synthetic original correction reason/).waitFor();assert.equal(await panel().getByRole('article',{name:'Retained submission 1',exact:true}).getByRole('link',{name:'Open retained evidence link',exact:true}).getAttribute('href'),'https://example.test/evidence/1');assert.equal(await page.evaluate(()=>window.syntheticHistoryExecuted),undefined);await panel().getByText('Reference: TASK-1',{exact:true}).waitFor();
   await page.setViewportSize({width:820,height:1000});const bounds=await panel().boundingBox();assert(bounds.width<=820);await page.setViewportSize({width:1500,height:1100});await panel().getByRole('button',{name:'Latest versions',exact:true}).click();await panel().getByRole('article',{name:'Retained submission 12',exact:true}).waitFor();
   // An actual read failure is distinct from successful empty; retry uses real API data.
   await panel().getByRole('button',{name:'Close history',exact:true}).click();const path=`**/api/v1/timesheets/${header}/submissions`;
   await page.route(path,route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Synthetic read outage'})}),{times:1});await panel().getByRole('button',{name:'Load retained history',exact:true}).click();await panel().getByRole('alert').waitFor();assert.equal(await panel().getByRole('article').count(),0);await panel().getByRole('button',{name:'Retry history',exact:true}).click();await panel().getByRole('article',{name:'Retained submission 12',exact:true}).waitFor();
   await page.getByRole('button',{name:'Inspect legacy work',exact:true}).click();await panel().getByRole('button',{name:'Load retained history',exact:true}).click();await panel().getByText('No retained submissions on this page. Earlier work is not assigned an inferred submission or decision history.',{exact:true}).waitFor();
   await page.getByRole('button',{name:'Review work',exact:true}).click();const row=page.locator('tbody tr').filter({hasText:friday});await row.waitFor();await row.click();await load();await panel().getByText('Comment: Synthetic submitted version 12',{exact:true}).waitFor();const before=await workSnapshot(pool);const approved=page.waitForResponse(r=>new URL(r.url()).pathname===`/api/timesheets/${header}/status`&&r.request().method()==='PATCH');await page.getByRole('button',{name:'Approve',exact:true}).click();assert.equal((await approved).status(),200);assert.deepEqual((await workSnapshot(pool)).work_submission_evidence,before.work_submission_evidence);
   await past();await load();await panel().getByRole('article',{name:'Retained submission 12',exact:true}).getByText(/^Approved /).waitFor();
   // A real server response held in flight must not restore old-header/scope content.
   for(const invalidate of ['header','scope']){
    await panel().getByRole('button',{name:'Close history',exact:true}).click();let release,started;const held=new Promise(r=>{release=r;}),arrived=new Promise(r=>{started=r;});await page.route(path,async route=>{const response=await route.fetch();started();await held;await route.fulfill({response});},{times:1});await panel().getByRole('button',{name:'Load retained history',exact:true}).click();await arrived;
    if(invalidate==='header'){await page.getByRole('button',{name:'Previous week',exact:true}).click();await ready();}else{await page.evaluate(()=>window.dispatchEvent(new Event('workos:organization-scope-switch-requested')));await page.getByText('Access or scope changed. Reload work explicitly for the selected legal entity.',{exact:true}).waitFor();}
    const response=page.waitForResponse(r=>new URL(r.url()).pathname===`/api/v1/timesheets/${header}/submissions`);release();await response;assert.equal(await page.getByRole('article',{name:'Retained submission 12',exact:true}).count(),0);if(invalidate==='header'){await past();await load();}
   }
   assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.equal(await page.evaluate(()=>window.syntheticHistoryExecuted),undefined);await context.close();
  }finally{await browser?.close();await fixtureServer.close();}
 });
});
console.log('Retained history real React/API/PostgreSQL worker/approver corrections, immutable approval, bounded older/latest pages, legacy empty, retry, keyboard/narrow text/link rendering and in-flight header/scope invalidation passed.');
