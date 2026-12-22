import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {startFixtureServer} from './support/compiled-fixture-server.mjs';
import {chromium} from 'playwright';
import {commercialFixture as f,withCommercialDatabase,migrateCommercialDatabase,withCommercialApi} from './support/commercial-drafting-test.mjs';
import {workPermissions} from './support/work-assignment-test.mjs';
import {seedCategory,categoryCatalog} from './support/work-category-test.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),path='/api/v1/work-categories/catalogs';

class CategoryFixtureDateChanged extends Error {}

const runJourney = () => withCommercialDatabase(async({pool,databaseUrl})=>{await migrateCommercialDatabase(pool);const{identities,today}=await seedCategory(pool);await withCommercialApi({databaseUrl,identities},async({baseUrl:apiUrl,request,tokenFor})=>{
 const assertFixtureDate = serverDate => {
  assert.match(serverDate,/^\d{4}-\d{2}-\d{2}$/);
  if (serverDate > today) throw new CategoryFixtureDateChanged(`Work category fixture day ${today} elapsed before the server read on ${serverDate}.`);
  assert.equal(serverDate,today,'The browser fixture and server use the same UTC day');
 };
 const checkFixtureDate = async () => {
  const catalog = await request(path);
  assert.equal(catalog.status,200,JSON.stringify(catalog.body));
  assertFixtureDate(catalog.body.serverDate);
 };
 assert.equal((await request('/api/allocations',{method:'POST',body:{employee_id:f.ownerId,project_id:f.projectId,percentage:20,start_date:today,end_date:today,billable:true,status:'Active'}})).status,200);assert.equal((await request('/api/v1/work-capture-modes/settings',{method:'POST',body:{expectedLatestId:null,enabledModes:['daily','weekly']}})).status,201);
 const fixtureServer=await startFixtureServer({root,fixtures:['work-category'],apiUrl,publicEnv:{VITE_APP_MODE:'production',VITE_ALLOW_TEST_FALLBACK:'false'}});let browser;
 try{const baseUrl=fixtureServer.url;browser=await chromium.launch({headless:true});const make=async identity=>{const c=await browser.newContext({viewport:{width:1800,height:1200},timezoneId:'Pacific/Kiritimati'});await c.addInitScript(({session,scope,token})=>{sessionStorage.setItem('workos_session',JSON.stringify(session));sessionStorage.setItem('workos_organization_scope',JSON.stringify(scope));sessionStorage.setItem('workos_api_token',token);},{session:{id:identity===identities.reader?f.ownerId:identity.id,employeeId:identity.employeeId??identity.id,name:'Synthetic category operator',role:identity.role,permissionRole:identity.role,permissions:identity===identities.reader?['timesheets.submit','projects.view','employees.view']:workPermissions},scope:{organizationId:f.organizationId,legalEntityId:f.legalEntityId},token:tokenFor(identity)});const p=await c.newPage();p.setDefaultTimeout(20000);return{c,p};},admin=await make(identities.manager),worker=await make(identities.reader),errors=[],external=[];for(const p of[admin.p,worker.p]){p.on('pageerror',e=>errors.push(e.message));p.on('request',r=>{if(/^https?:/.test(r.url())&&new URL(r.url()).origin!==baseUrl)external.push(r.url());});}const reply=(p,path,method='POST')=>p.waitForResponse(r=>new URL(r.url()).pathname===path&&r.request().method()===method),mutate=async(p,name,path='/api/timesheets',method='POST')=>{const r=reply(p,path,method);await p.getByRole('button',{name,exact:true}).click();const v=await r;assert.equal(v.status(),200,await v.text());return v.json();};
 await admin.p.goto(baseUrl+'/tests/fixtures/work-category.html');
 const [initialCatalog] = await Promise.all([
  reply(admin.p,path,'GET'),
  admin.p.getByRole('button',{name:'Configure work categories',exact:true}).click(),
 ]);
 assert.equal(initialCatalog.status(),200,await initialCatalog.text());
 assertFixtureDate((await initialCatalog.json()).serverDate);
 const panel=admin.p.getByRole('region',{name:'Work categories',exact:true});await panel.getByText('No catalog: legacy work remains unmapped.',{exact:true}).waitFor();assert.equal(await panel.getByLabel('Category catalog action',{exact:true}).inputValue(),'');await panel.getByLabel('Category catalog action',{exact:true}).selectOption('on');
 const contextNames={client_description:'Client and task',project:'Project',none:'Non-client work'};
 // The real settings form creates all seven explicitly entered definitions.
 for(let i=0;i<categoryCatalog.categories.length;i++){const c=categoryCatalog.categories[i];await panel.getByRole('button',{name:'Add category definition',exact:true}).click();const row=panel.getByRole('group',{name:`Category definition ${i+1}`,exact:true});await row.getByLabel('Stable code',{exact:true}).fill(c.code);await row.getByLabel('Category label',{exact:true}).fill(c.label);await row.getByLabel('Category kind',{exact:true}).selectOption(c.kind);await row.getByLabel('Active definition',{exact:true}).selectOption(String(c.active));for(const context of c.contexts)await row.getByLabel(contextNames[context],{exact:true}).check();await row.getByLabel('Billability constraint',{exact:true}).selectOption(c.billability);await row.getByLabel('Utilization after approval',{exact:true}).selectOption(String(c.includeInUtilization));}
 await panel.getByLabel('Category Weekly activation date',{exact:true}).selectOption(today);await panel.getByLabel('Category adoption reason',{exact:true}).fill('Synthetic seven-kind browser adoption');
 const catalogWrites=[];
 admin.p.on('request',r=>{if(new URL(r.url()).pathname===path&&r.method()==='POST')catalogWrites.push(r.postDataJSON())});
 const clickCatalog=name=>panel.getByRole('button',{name,exact:true}).click();
 const fits=async width=>{
   await admin.p.setViewportSize({width,height:900});
   assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth&&el.getBoundingClientRect().right<=innerWidth),'Category panel width '+width);
 };
 await fits(320);
 const code=panel.getByLabel('Stable code',{exact:true}).first();
 await code.fill('NONBILL');
 await clickCatalog('Review catalog');
 await panel.getByText('Use a different stable code for each category.',{exact:true}).waitFor();
 await code.fill('BILL');
 await clickCatalog('Review catalog');
 const review=panel.getByRole('region',{name:'Catalog review'});
 await review.getByRole('heading',{name:'Review catalog for '+today}).waitFor();
 assert.equal(await review.getByRole('listitem').count(),7);
 assert.equal(await review.getByText('Included in utilization',{exact:true}).count(),3);
 assert.doesNotMatch(await review.innerText(),/project_bound|client_description|non_billable|buyer_defined/);
 assert.ok(await review.getByRole('heading').evaluate(el=>el===document.activeElement));
 await fits(768);
 await clickCatalog('Edit draft');
 assert.equal(await code.inputValue(),'BILL');
 assert.equal(await panel.getByLabel('Category adoption reason').inputValue(),'Synthetic seven-kind browser adoption');
 await clickCatalog('Review catalog');
 await fits(1440);
 assert.equal(catalogWrites.length,0);
 let pending=reply(admin.p,path);
 await clickCatalog('Save catalog');
 const adopted=await pending;
 if (adopted.status() === 409 && (await adopted.json()).code === 'WORK_CATEGORY_STALE') await checkFixtureDate();
 assert.equal(adopted.status(),201,await adopted.text());
 assert.equal(catalogWrites.length,1);
 assert.deepEqual(catalogWrites[0].definition,categoryCatalog);
 await panel.getByText(/Catalog saved/).waitFor();
 assert.equal(await panel.getByRole('button',{name:'Save catalog'}).count(),0);
 await panel.getByRole('button',{name:'Reload categories',exact:true}).click();await panel.getByText(/Catalog 1, effective/).waitFor();
 const history=panel.getByRole('region',{name:'Category catalog history'});
 assert.equal(await history.getByRole('listitem').count(),7);
 await fits(320);
 await fits(1800);
 await worker.p.goto(baseUrl+'/tests/fixtures/work-category.html');const ready=()=>worker.p.getByRole('button',{name:'Save Draft',exact:true}).waitFor({state:'visible'});await ready();await worker.p.getByRole('button',{name:'Detailed editor',exact:true}).click();await worker.p.getByLabel('Capture mode',{exact:true}).selectOption('daily');const opts=await worker.p.getByLabel('Work date',{exact:true}).locator('option').allTextContents();const selected=await worker.p.getByLabel('Work date',{exact:true}).inputValue();
 const selectedDay = opts[Number(selected)] ?? '';
 if (!selectedDay.includes(today)) await checkFixtureDate();
 assert.match(selectedDay,new RegExp(today));
 const weekday = selectedDay.split(' ')[0];
 await worker.p.getByText('Quick entry',{exact:true}).click();
 const quick = worker.p.getByLabel('Quick entry lines');
 await quick.fill(weekday+' 2h internal');
 const addPreview = worker.p.getByRole('button',{name:'Add 2h to editor'});
 assert.equal(await addPreview.count(),0);
 const lineCategory=worker.p.getByLabel('Category for line 1');
 assert.equal(await lineCategory.locator('option[value="BILL"]').count(),0);
 await lineCategory.selectOption('CAT0');
 await addPreview.waitFor();
 await quick.fill(weekday+' 2h internal #SYN-8');
 assert.equal(await lineCategory.inputValue(),'');
 await lineCategory.selectOption('CAT0');
 await addPreview.click();
 const addedRow=worker.p.locator('tbody tr').last();
 assert.equal(await addedRow.getByLabel('Category '+weekday,{exact:true}).inputValue(),'CAT0');
 assert.equal(await addedRow.getByPlaceholder('0.0',{exact:true}).inputValue(),'2');
 await worker.p.getByRole('button',{name:'Reload work',exact:true}).click();
 await worker.p.getByRole('button',{name:'Discard and reload',exact:true}).click();
 await worker.p.waitForFunction(()=>document.querySelector('select[aria-label="Capture mode"]')?.disabled===false);
 await worker.p.getByLabel('Capture mode',{exact:true}).selectOption('daily');
 await worker.p.getByLabel('Work date',{exact:true}).selectOption(selected);
 const dayName=['Saturday','Sunday','Monday','Tuesday','Wednesday','Thursday','Friday'][Number(selected)];let row=worker.p.locator('tbody tr').first();await row.getByLabel('Category '+dayName,{exact:true}).selectOption('BILL');await row.getByPlaceholder('0.0',{exact:true}).fill('1');await worker.p.getByRole('button',{name:'Add Client Misc Task',exact:true}).click();row=worker.p.locator('tbody tr').last();await row.getByPlaceholder('Client Name...',{exact:true}).fill('Synthetic descriptive category client');await row.getByLabel('Category '+dayName,{exact:true}).selectOption('NONBILL');await row.getByPlaceholder('0.0',{exact:true}).fill('0.5');await worker.p.getByRole('button',{name:'Add Non-client Work',exact:true}).click();row=worker.p.locator('tbody tr').last();await row.getByLabel('Category '+dayName,{exact:true}).selectOption('CAT0');let saved=await mutate(worker.p,'Save Draft');await worker.p.getByText('Draft timesheet saved.',{exact:true}).waitFor();assert.equal(saved.entries.length,3);assert.deepEqual(saved.entries.map(e=>e.category_code),['BILL','NONBILL','CAT0']);const original=saved.entries.map(e=>({code:e.category_code,ref:e.category_reference,type:e.work_type,hours:e.hours}));await worker.p.getByLabel('Capture mode',{exact:true}).selectOption('weekly');saved=await mutate(worker.p,'Save Draft');assert.deepEqual(saved.entries.map(e=>({code:e.category_code,ref:e.category_reference,type:e.work_type,hours:e.hours})),original);await worker.p.getByRole('button',{name:'Reload work',exact:true}).click();await ready();await worker.p.getByRole('region',{name:'Preserved off-grid entries',exact:true}).getByText(/Synthetic CAT0/).waitFor();
 // A valid partial initial period ends today: named API submit, real approver rejection,
 // named API correction/resubmit, real approver approval and retained UI inspection.
 const entries=original.map((e,i)=>({work_type:e.type,project_id:i===0?f.projectId:null,client_name:i===1?'Synthetic descriptive category client':null,category_code:e.code,work_date:today,hours:e.hours,billable:i===0,remark:'Synthetic governed submission'}));const post=async values=>request('/api/timesheets',{method:'POST',identity:identities.reader,body:{employee_id:f.ownerId,week_ending:today,status:'Submitted',entries:values}});let submitted=await post(entries);assert.equal(submitted.status,200,JSON.stringify(submitted.body));const id=submitted.body.id,first=(await pool.query('select * from work_submission_evidence where timesheet_id=$1 order by sequence',[id])).rows[0];const selectReview=async()=>{await admin.p.getByRole('button',{name:'Review classified work',exact:true}).click();const line=admin.p.locator('tbody tr').filter({hasText:today});await line.waitFor();await line.click();};await selectReview();await admin.p.getByText(/Category: Synthetic BILL/).waitFor();await admin.p.getByRole('button',{name:'Request changes',exact:true}).click();await admin.p.getByLabel('Rejection reason',{exact:true}).fill('Synthetic category correction');await mutate(admin.p,'Send Back','/api/timesheets/'+id+'/status','PATCH');submitted=await post(entries.map((e,i)=>i===2?{...e,category_code:'CAT1'}:e));assert.equal(submitted.status,200,JSON.stringify(submitted.body));await admin.p.getByRole('button',{name:'Capture classified work',exact:true}).click();await selectReview();await mutate(admin.p,'Approve','/api/timesheets/'+id+'/status','PATCH');await admin.p.locator('select').last().selectOption('All');await admin.p.locator('tbody tr').filter({hasText:today}).click();await admin.p.getByRole('region',{name:'Retained work history',exact:true}).getByRole('button',{name:'Load retained history',exact:true}).click();await admin.p.getByRole('article',{name:'Retained submission 1',exact:true}).getByText(/Category: Synthetic CAT0/).waitFor();await admin.p.getByRole('article',{name:'Retained submission 2',exact:true}).getByText(/Category: Synthetic CAT1/).waitFor();assert.deepEqual((await pool.query('select * from work_submission_evidence where id=$1',[first.id])).rows[0],first);
 // Real CSV preview/apply uses a distinct scoped worker; the governed record is inspected in PostgreSQL.
 await pool.query("insert into employees(id,employee_id,name,email,designation,department,country,primary_country_director_id,status,organization_id,legal_entity_id)values('synthetic-category-import','SYN-CAT-IMPORT','Synthetic category import worker','synthetic-category-import@example.test','Consultant','Delivery','US','director-commercial','Active',$1,$2)",[f.organizationId,f.legalEntityId]);await admin.p.getByRole('button',{name:'Import classified work',exact:true}).click();const csv=`employeeId,weekEnding,workType,projectId,clientName,category,categoryCode,date,hours,remark,billable,status,rejectionReason\nsynthetic-category-import,${today},Non-client Work,,,Supplied text is not authority,CAT3,${today},0,Synthetic classified CSV,false,Draft,\nsynthetic-category-import,${today},Non-client Work,,,Supplied text is not authority,CAT4,${today},0,Synthetic classified CSV,false,Draft,\n`;pending=reply(admin.p,'/api/v1/imports/timesheets/apply');await admin.p.locator('input[type=file]').nth(4).setInputFiles({name:'synthetic-category.csv',mimeType:'text/csv',buffer:Buffer.from(csv)});let imported=await pending;assert.equal(imported.status(),200,await imported.text());assert.equal((await imported.json()).validRows,2);pending=reply(admin.p,'/api/v1/imports/timesheets/apply');await admin.p.getByRole('button',{name:'Apply Valid Rows',exact:true}).click();imported=await pending;assert.equal(imported.status(),200,await imported.text());assert.equal((await imported.json()).validRows,2);const recorded=(await pool.query("select e.* from timesheet_entries e join timesheets t on t.id=e.timesheet_id where t.employee_id='synthetic-category-import' order by category_code")).rows;assert.deepEqual(recorded.map(e=>e.category_code),['CAT3','CAT4']);assert.deepEqual(recorded.map(e=>e.category),['Synthetic CAT3','Synthetic CAT4']);assert(recorded.every(e=>e.billable===false));
 // A late accepted catalog write cannot repopulate the old owner's screen.
 await admin.p.getByRole('button',{name:'Configure work categories',exact:true}).click();await panel.getByText(/Catalog 1, effective/).waitFor();await panel.getByLabel('Category catalog action',{exact:true}).selectOption('off');const next=(await panel.getByLabel('Category Weekly activation date',{exact:true}).locator('option').nth(1).getAttribute('value'))||await panel.getByLabel('Category Weekly activation date',{exact:true}).locator('option').nth(1).textContent();await panel.getByLabel('Category Weekly activation date',{exact:true}).selectOption(next);await panel.getByLabel('Category adoption reason',{exact:true}).fill('Synthetic late explicit off');const blocker=await pool.connect();try{await blocker.query('begin');await blocker.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[`commercial-lifecycle:${f.organizationId}:${f.legalEntityId}`]);const outgoing=admin.p.waitForRequest(r=>new URL(r.url()).pathname===path&&r.method()==='POST');pending=reply(admin.p,path);await clickCatalog('Review catalog');
 await review.getByText(/Categories off/).waitFor();
 assert.equal(await review.getByRole('listitem').count(),0);
 await clickCatalog('Save catalog');await outgoing;await admin.p.evaluate(()=>window.dispatchEvent(new Event('workos:organization-scope-switch-requested')));await panel.getByText('Access or scope changed. Reload categories explicitly.',{exact:true}).waitFor();await blocker.query('commit');assert.equal((await pending).status(),201);assert.equal(await panel.getByRole('article').count(),0);assert.equal(await panel.getByRole('form').count(),0);}finally{await blocker.query('rollback');blocker.release();}
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);await admin.c.close();await worker.c.close();
 }finally{await browser?.close();await fixtureServer.close();}
});});

try {
 await runJourney();
} catch (error) {
 if (!(error instanceof CategoryFixtureDateChanged)) throw error;
 console.log(`${error.message} Repeating once with a fresh disposable database.`);
 await runJourney();
}
console.log('Category actual settings seven-kind adoption, named Employee daily and whole-header weekly Drafts with hidden weekend/zero preservation, actual CSV preview/apply, named API submit/correct and real approver rejection/approval/retained history passed. Synthetic session/navigation only; no fake clock, UI-submission or UAT claim.');
