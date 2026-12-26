import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {readFile} from 'node:fs/promises';
import {startFixtureServer} from './support/compiled-fixture-server.mjs';
import {chromium} from 'playwright';
import {withCommercialDatabase,migrateCommercialDatabase,withCommercialApi,commercialFixture as f} from './support/commercial-drafting-test.mjs';
import {seedCapacity} from './support/worker-capacity-test.mjs';
import {seedWorkPeriods,workAllocation} from './support/work-assignment-test.mjs';
import {grantAmendmentPermissions,createAmendmentHierarchy} from './support/commercial-amendments-test.mjs';
import {workPermissions} from './support/work-assignment-test.mjs';
import {parseCsv} from './support/csv-output-test.mjs';
import {verifyWorklogAuditExport} from './support/worklog-audit-export.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
const hostile='\t=SUM(1,2)';
const approvalDesk='/api/v1/timesheets/approval-desk';
const approvalDeskRoute='**'+approvalDesk+'*';
const exportPath=approvalDesk+'/export';
const exportAction='Export Timesheet Approval';
const sha256=content=>createHash('sha256').update(content).digest('hex');
const exportResponse=page=>page.waitForResponse(response=>
  new URL(response.url()).pathname===exportPath && response.request().method()==='POST');
await withCommercialDatabase(async({pool,databaseUrl})=>{
 await migrateCommercialDatabase(pool);
 const {identities,today}=await seedCapacity(pool);
 await seedWorkPeriods(pool,today);await grantAmendmentPermissions(pool);
 await pool.query("insert into role_permissions(role_name,permission_key,enabled) values ('Admin','reports.export',true) on conflict(role_name,permission_key) do update set enabled=true");
 await withCommercialApi({databaseUrl,identities},async({baseUrl:apiUrl,request,tokenFor})=>{

  const roots=await createAmendmentHierarchy(request,'SYN-CSV-EXPORT');
  assert.equal((await request('/api/allocations',{method:'POST',body:workAllocation(roots.project.id,today)})).status,200);
  const entries=[hostile,'Ordinary "quoted", note'].map(remark=>({work_type:'Project Work',project_id:roots.project.id,category:'Synthetic export test',work_date:today,hours:1,remark,billable:false}));
  const saved=await request('/api/timesheets',{method:'POST',identity:identities.reader,body:{employee_id:f.ownerId,week_ending:today,status:'Submitted',entries}});
  assert.equal(saved.status,200,JSON.stringify(saved.body));
  const pending=await request(approvalDesk);
  assert.equal(pending.status,200,JSON.stringify(pending.body));
  assert.deepEqual(pending.body.rows.map(row=>[row.id,row.status,row.entries.length]),[[saved.body.id,'Submitted',2]]);
  assert.ok(pending.body.weeks.includes(today)&&pending.body.weeks.includes('2020-03-15'));
  const approved=await request(approvalDesk+'?status=Approved');
  assert.equal(approved.status,200,JSON.stringify(approved.body));
  assert.deepEqual(approved.body.rows.map(row=>row.id),[f.timesheetId]);
  assert.deepEqual(approved.body.weeks,pending.body.weeks);
  const otherWeek=await request(approvalDesk+'?status=Approved&week='+today);
  assert.equal(otherWeek.status,200);
  assert.deepEqual(otherWeek.body,{rows:[],weeks:pending.body.weeks,nextCursor:null});
  assert.equal((await request(approvalDesk,{identity:identities.reader})).status,403);
  assert.equal((await request(approvalDesk+'?status=Draft')).status,400);
  assert.equal((await request(approvalDesk+'?week=2026-02-30')).status,400);
  assert.equal((await request(approvalDesk+'?ids='+saved.body.id+','+saved.body.id)).status,400);
  const otherScope={organizationId:f.organizationId,legalEntityId:f.otherLegalEntityId};
  assert.equal((await request(approvalDesk,{scope:otherScope})).status,403);
  await pool.query('insert into user_organization_scopes(user_id,organization_id,legal_entity_id,active) values($1,$2,$3,true)',
    [identities.manager.id,otherScope.organizationId,otherScope.legalEntityId]);
  const crossScope=await request(approvalDesk+'?ids='+saved.body.id,{scope:otherScope});
  assert.equal(crossScope.status,200);
  assert.deepEqual(crossScope.body,{rows:[],weeks:[],nextCursor:null});
  const readPage=(change={},options={},query='status=Submitted') => request(approvalDesk+'?'+query,{
    ...options,method:'POST',body:{workerSearch:'',projectSearch:'',cursor:null,...change},
  });
  const firstPage=await readPage();
  assert.equal(firstPage.status,200,JSON.stringify(firstPage.body).slice(0,300));
  assert.deepEqual(firstPage.body.rows.map(row=>row.id),[saved.body.id]);
  assert.deepEqual(firstPage.body.weeks,pending.body.weeks);
  assert.equal(firstPage.body.nextCursor,null);
  assert.deepEqual((await readPage({projectSearch:roots.project.name.toUpperCase()})).body.rows.map(row=>row.id),[saved.body.id]);
  for (const filter of [{workerSearch:'%'},{projectSearch:'%'},{projectSearch:'synthetic missing project'}]) {
    assert.deepEqual((await readPage(filter)).body.rows,[]);
  }
  for (const filter of [{workerSearch:['x']},{projectSearch:'x'.repeat(201)},{cursor:{id:saved.body.id}},{ids:[saved.body.id]}]) {
    assert.equal((await readPage(filter)).status,400);
  }
  for (const query of ['status=Draft','status=Approved&week=2025-02-29','status=Submitted&after='+saved.body.id]) {
    assert.equal((await readPage({}, {}, query)).status,400);
  }
  assert.equal((await readPage({}, {identity:identities.reader})).status,403);
  assert.deepEqual((await readPage({}, {scope:otherScope})).body,{rows:[],weeks:[],nextCursor:null});
  // Use the worker linked to the managed project and the synthetic regional owner.
  for (const role of ['CountryDirector','ProjectManager']) {
    await pool.query('insert into roles(name) values($1) on conflict(name) do nothing',[role]);
    await pool.query('insert into user_roles(user_id,role_id) select $1,id from roles where name=$2',[identities.reader.id,role]);
    await pool.query(`insert into role_permissions(role_name,permission_key,enabled)
      select $1,key,true from unnest($2::text[]) key on conflict(role_name,permission_key) do update set enabled=true`,
    [role,['timesheets.submit','employees.view','projects.view']]);
    if (role==='CountryDirector') {
      const unassigned=await readPage({}, {identity:identities.reader,role});
      assert.deepEqual(unassigned.body,{rows:[],weeks:[],nextCursor:null});
      await pool.query("update employees set designation='Regional Lead' where id=$1",[f.ownerId]);
    }
    const scoped=await readPage({}, {identity:identities.reader,role});
    assert.equal(scoped.status,200,JSON.stringify(scoped.body).slice(0,200));
    assert.deepEqual(scoped.body.rows.map(row=>row.id),[saved.body.id],role);
    if (role==='CountryDirector') await pool.query("update employees set designation='Manager' where id=$1",[f.ownerId]);
    await pool.query('delete from user_roles where user_id=$1 and role_id in (select id from roles where name=$2)',[identities.reader.id,role]);
    assert.equal((await readPage({}, {identity:identities.reader,role})).status,403);
  }
  const sourceSnapshot=async()=>{
   const rows={};for(const table of ['timesheets','timesheet_entries','work_submission_evidence'])
    rows[table]=(await pool.query(`select to_jsonb(t) value from ${table} t order by to_jsonb(t)::text`)).rows;
   return rows;
  };
  const before=await sourceSnapshot();
  const fixtureServer = await startFixtureServer({root, fixtures: ['timesheet-export'], application: true, apiUrl, modules: {csv: 'src/lib/csv.ts'}});
  let browser;
  try {
   browser=await chromium.launch({headless:true,
     ...(process.env.WORKOS_CHROMIUM_PATH ? {executablePath:process.env.WORKOS_CHROMIUM_PATH} : {})});
   const context=await browser.newContext({acceptDownloads:true});
   await context.addInitScript(({identity,token,scope,permissions})=>{
    sessionStorage.setItem('workos_session',JSON.stringify({id:identity.id,employeeId:identity.id,name:'Synthetic export operator',role:'Admin',permissionRole:'Admin',permissions}));
    sessionStorage.setItem('workos_api_token',token);
    sessionStorage.setItem('workos_organization_scope',JSON.stringify(scope));
   },{identity:identities.manager,token:tokenFor(identities.manager),scope:{organizationId:f.organizationId,legalEntityId:f.legalEntityId},permissions:workPermissions});
   const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
   const directoryRequests=[];
   page.on('request', req=>{
     const path=new URL(req.url()).pathname;
     if (['/api/employees','/api/projects','/api/allocations'].includes(path)) directoryRequests.push(path);
   });
   await page.goto(`${fixtureServer.url}/tests/fixtures/timesheet-export.html`,{waitUntil:'domcontentloaded',timeout:60000});
   await page.locator('tbody tr').filter({hasText:today}).waitFor();
   const reviewButton = page.getByRole('button', {name: new RegExp('^Review .* for ' + today + '$')});
   for (const width of [320, 390, 768, 1440]) {
     await page.setViewportSize({width, height: 844});
     await page.locator('#root').evaluate(root => { root.style.padding = '16px'; });
     assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
       'The queue fits at ' + width);
     await reviewButton.press('Enter');
     const panel = page.getByRole('region', {name: 'Submission Audit'});
     await panel.waitFor();
     assert(await panel.getByRole('heading',{name:'Submission Audit'}).evaluate(el => document.activeElement === el));
     assert.equal(await panel.getByText('Planned Capacity', {exact:true}).count(), 0);
     assert.equal(await panel.getByText('Client Effort', {exact:true}).count(), 0);
     assert.equal(await panel.getByText('Non-billable', {exact:true}).count(),
       pending.body.rows[0].entries.filter(entry => !entry.billable).length);
     assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
       'The audit panel fits at ' + width);
     await panel.getByRole('button',{name:'Request changes'}).click();
     const correction = page.getByRole('dialog');
     await correction.getByLabel('Rejection reason').waitFor();
     assert(await correction.evaluate(el => el.scrollWidth <= el.clientWidth));
     await page.keyboard.press('Escape');
     await correction.waitFor({state:'hidden'});
     assert(await panel.getByRole('button',{name:'Request changes'}).evaluate(el => document.activeElement === el));
     await panel.getByRole('button',{name:'Close submission'}).click();
     assert(await reviewButton.evaluate(el => document.activeElement === el));
   }
   await page.locator('select').nth(1).selectOption('Approved');
   await page.locator('tbody tr').filter({hasText:'2020-03-15'}).waitFor();
   assert.equal(await page.locator('tbody tr').filter({hasText:today}).count(),0);
   await page.locator('select').nth(1).selectOption('Submitted');
   await page.locator('tbody tr').filter({hasText:today}).waitFor();
   await page.locator('select').first().selectOption(today);
   const exportButton = page.getByRole('button',{name:'Export CSV',exact:true});
   const saveFile = async () => {
     const download=page.waitForEvent('download'), pending=exportResponse(page);
     await exportButton.click();
     const response=await pending, result=await response.json();
     assert.equal(response.status(),200,JSON.stringify(result));
     const file=await download, csv=await readFile(await file.path(),'utf8');
     assert.equal(result.csv,csv);
     assert.equal(result.sha256,sha256(csv));
     assert.equal(result.formatVersion,'workos.timesheet-approval/1');
     assert.equal(file.suggestedFilename(),result.fileName);
     const {rows:[receipt]}=await pool.query(`
       select a.new_value, a.user_id, a.legal_entity_id, h.total_rows, h.file_name from audit_logs a
       join import_export_logs h on h.id=a.import_batch_id
       where a.action=$1 and a.correlation_id=$2
     `,[exportAction,response.headers()['x-correlation-id']]);
     assert.equal(receipt.user_id,identities.manager.id);
     assert.equal(receipt.legal_entity_id,f.legalEntityId);
     assert.equal(receipt.file_name,result.fileName);
     assert.equal(receipt.new_value.sourceDate,result.sourceDate);
     assert.equal(receipt.new_value.sha256,result.sha256);
     assert.equal(receipt.new_value.bytes,Buffer.byteLength(csv));
     assert.equal(receipt.total_rows,result.recordCount);
     const {expectedDigest,...filters}=response.request().postDataJSON();
     assert.equal(receipt.new_value.reportToken,expectedDigest);
     assert.deepEqual(receipt.new_value.filters,filters);
     return {csv,file,result,response,filters};
   };
   const {csv,file,response:accepted,filters}=await saveFile();
   assert.ok(csv.includes('"\'\t=SUM(1,2)"'),'Spreadsheet formula/control prefixes must be marked as literal text');
   assert.ok(csv.includes('"Ordinary ""quoted"", note"'),'Ordinary text and CSV field boundaries remain intact');
   assert.ok(csv.startsWith('"Employee","EmployeeId"'),'Headers use the same field quoting');
   assert.match(file.suggestedFilename(),/^timesheet-approval-export-\d{4}-\d{2}-\d{2}\.csv$/);
   const headers=['Employee','EmployeeId','WeekEnding','Status','ProjectOrClient','WorkType','Category','Date','Hours','Remark','ApprovedBy','RejectedBy','RejectionReason'];
   assert.deepEqual(filters,{status:'Submitted',week:today,workerSearch:'',projectSearch:'',timesheetIds:[saved.body.id]});
   const parsed=parseCsv(csv);assert.deepEqual(parsed[0],headers);
   assert.equal(parsed.length,3,'Selected week excludes the legacy approved record');
   assert.ok(parsed.slice(1).every(row=>row.length===13&&row[2]===today&&row[8]==='1'));
   assert.deepEqual(parsed.slice(1).map(row=>row[9]).sort(),["'"+hostile,'Ordinary "quoted", note'].sort());

   const body=accepted.request().postDataJSON();
   const exportRequest=(command=body,options={})=>request(exportPath,{method:'POST',body:command,...options});
   const counts=async()=> (await pool.query(`
     select (select count(*)::int from import_export_logs where channel='Timesheet Approval') history,
       (select count(*)::int from audit_logs where action=$1) audits
   `,[exportAction])).rows[0];
   assert.equal((await exportRequest(body,{identity:identities.reader})).status,403);
   assert.equal((await exportRequest(body,{scope:otherScope})).status,409);
   assert.equal((await exportRequest({...body,status:'Approved'})).status,409);
   assert.equal((await exportRequest({...body,week:'2020-03-15'})).status,409);
   assert.equal((await exportRequest({...body,projectSearch:'Synthetic unmatched project'})).status,409);
   assert.equal((await exportRequest({...body,timesheetIds:[saved.body.id,saved.body.id]})).status,400);
   assert.equal((await exportRequest({...body,organizationId:f.organizationId})).status,400);
   await pool.query("update role_permissions set enabled=false where role_name='Admin' and permission_key='reports.export'");
   try {
     assert.equal((await exportRequest()).status,403);
   } finally {
     await pool.query("update role_permissions set enabled=true where role_name='Admin' and permission_key='reports.export'");
   }
   const {rows:[worker]}=await pool.query('select name from employees where id=$1',[f.ownerId]);
   await pool.query("update employees set name='Synthetic changed export name' where id=$1",[f.ownerId]);
   try {
     const reply=exportResponse(page);
     await exportButton.click();
     const stale=await reply;
     assert.equal(stale.status(),409);
     assert.equal((await stale.json()).csv,undefined);
     await page.getByText('Timesheet approval results changed. Reload approvals before exporting.').waitFor();
   } finally {
     await pool.query('update employees set name=$2 where id=$1',[f.ownerId,worker.name]);
   }
   await pool.query(`create function synthetic_refuse_ops_audit() returns trigger language plpgsql
     as $$begin raise exception 'Synthetic Ops receipt refusal'; end$$;
     create trigger synthetic_refuse_ops_audit before insert on audit_logs for each row
     when (new.action = 'Export Timesheet Approval') execute function synthetic_refuse_ops_audit()`);
   try {
     const refused=await exportRequest();
     assert.equal(refused.status,503,JSON.stringify(refused.body));
     assert.equal(refused.body.csv,undefined);
   } finally {
     await pool.query('drop trigger synthetic_refuse_ops_audit on audit_logs; drop function synthetic_refuse_ops_audit()');
   }
   assert.deepEqual(await counts(),{history:1,audits:1},'denial and audit rollback leave both receipt counts unchanged');
   const projectSearch=page.getByPlaceholder('Search by keyword');
   await projectSearch.fill(roots.project.name);
   const filtered=await saveFile();
   assert.equal(filtered.csv,csv);
   assert.equal(filtered.filters.projectSearch,roots.project.name);
   await projectSearch.fill('');
   await page.getByPlaceholder('Search by name').fill('synthetic-no-matching-worker');
   await page.getByText('No matching submissions', {exact:true}).waitFor();
   const empty=await saveFile();
   assert.deepEqual(parseCsv(empty.csv),[headers],'Empty export has headers and no fabricated row');
   assert.equal(empty.filters.workerSearch,'synthetic-no-matching-worker');
   assert.deepEqual(await counts(),{history:3,audits:3});
   assert.deepEqual(await sourceSnapshot(),before,'Export does not modify work or approval evidence');
   await page.getByPlaceholder('Search by name').fill('');
   let committed, releaseReceipt, responseReleased;
   const whenCommitted=new Promise(resolve=>{ committed=resolve; });
   const waitForRelease=new Promise(resolve=>{ releaseReceipt=resolve; });
   const whenReleased=new Promise(resolve=>{ responseReleased=resolve; });
   const heldRoute='**'+exportPath;
   await page.route(heldRoute,async route=>{
     const response=await route.fetch();
     committed(response.status());
     await waitForRelease;
     try { await route.fulfill({response}); } catch { /* The browser can abort the already committed request. */ }
     finally { responseReleased(); }
   });
   const prematureDownload=()=>{ lateDownloads+=1; };
   let lateDownloads=0;
   page.on('download',prematureDownload);
   try {
     await exportButton.click();
     assert.equal(await whenCommitted,200);
     assert.deepEqual(await counts(),{history:4,audits:4});
     await page.getByPlaceholder('Search by name').fill('synthetic-new-filter');
   } finally { releaseReceipt(); }
   await whenReleased;
   await page.unroute(heldRoute);
   await exportButton.waitFor();
   assert.equal(lateDownloads,0,'An already committed response is discarded after the view changes');
   page.off('download',prematureDownload);
   const sharedDownload=page.waitForEvent('download');
   await page.evaluate(async()=>{const {downloadCsv}=await import('/tests/fixtures/csv.js');downloadCsv('synthetic-shared-export.csv',[{'\t=1+1':'\ufeff＝1+1',normal:'comma, "quote"\nnext'}]);});
   const shared=await sharedDownload;
   assert.equal(shared.suggestedFilename(),'synthetic-shared-export.csv');
   assert.deepEqual(parseCsv(await readFile(await shared.path(),'utf8')),[["'\t=1+1",'normal'],["'\ufeff＝1+1",'comma, "quote"\nnext']]);
   const largeWorker='synthetic-ops-export-volume';
   const largeWorkerName='Synthetic Ops volume worker';
   await pool.query(`
     insert into employees(id,employee_id,name,email,designation,department,country,primary_country_director_id,status,organization_id,legal_entity_id)
     values($1,'SYN-OPS-VOLUME',$2,'ops-volume@example.test','Consultant','Delivery','US','director-commercial','Active',$3,$4)
   `,[largeWorker,largeWorkerName,f.organizationId,f.legalEntityId]);
   await pool.query(`
     insert into timesheets(employee_id,week_ending,status,total_hours,billable_hours,organization_id,legal_entity_id)
     select $1,date '2022-10-30' - (n*7),'Submitted',20,0,$2,$3 from generate_series(0,124) n
   `,[largeWorker,f.organizationId,f.legalEntityId]);
   await pool.query(`
     insert into timesheet_entries(id,timesheet_id,project_id,work_type,work_date,hours,remark,billable)
     select ('dec00000-0000-4000-8000-'||lpad(e.entry_number::text,12,'0'))::uuid,t.id,$2,'Project Work',
       t.week_ending - 6 + (e.position/12),0.25,'Synthetic entry '||e.entry_number,false
     from timesheets t cross join generate_series(0,79) n
     cross join lateral (select n as position, ((date '2022-10-30'-t.week_ending)/7)*80+n as entry_number) e
     where t.employee_id=$1
   `,[largeWorker,roots.project.id]);
   const largeFilter={workerSearch:largeWorkerName};
   const firstHundred=await readPage(largeFilter);
   assert.equal(firstHundred.status,200,JSON.stringify(firstHundred.body).slice(0,250));
   assert.equal(firstHundred.body.rows.length,100);
   const {nextCursor}=firstHundred.body;
   assert.equal(nextCursor.id,firstHundred.body.rows.at(-1).id);
   const continuation={...largeFilter,cursor:nextCursor};
   assert.equal((await readPage(continuation,{scope:otherScope})).status,409);
   assert.equal((await readPage({...continuation,workerSearch:''})).status,409);
   assert.equal((await readPage({...continuation,cursor:{...nextCursor,id:saved.body.id}})).status,409);
   const sorted=(await pool.query('select id from timesheets where employee_id=$1 order by week_ending desc',[largeWorker])).rows.map(row=>row.id);
   const remainder=await readPage(continuation);
   assert.equal(remainder.status,200);
   assert.equal(remainder.body.nextCursor,null);
   assert.deepEqual([...firstHundred.body.rows,...remainder.body.rows].map(row=>row.id),sorted);
   await pool.query('update timesheets set updated_at=updated_at+interval \'1 second\' where id=$1',[sorted[0]]);
   const stalePage=await readPage(continuation);
   assert.equal(stalePage.status,409);
   assert.equal(stalePage.body.rows,undefined);

   await page.reload();
   await page.locator('tbody tr').filter({hasText:largeWorkerName}).first().waitFor();
   const searchComplete=page.waitForResponse(r=>new URL(r.url()).pathname===approvalDesk &&
     r.request().method()==='POST' && r.request().postDataJSON().workerSearch===largeWorkerName);
   await page.getByPlaceholder('Search by name').fill(largeWorkerName);
   assert.equal((await searchComplete).status(),200);
   const more=page.getByRole('button',{name:'Load more timesheets',exact:true});
   await more.waitFor();
   await page.getByRole('button',{name:'Bulk Approve',exact:true}).click();
   const firstSelection=page.getByRole('region',{name:'Bulk approval preview'});
   await firstSelection.getByText(/Only the submitted records shown/).waitFor();
   assert.equal(await firstSelection.locator('li').count(),100);
   assert.equal(await more.isDisabled(),true);
   await firstSelection.getByRole('button',{name:'Cancel'}).click();
   const firstFile=await saveFile();
   assert.deepEqual(firstFile.filters.timesheetIds,sorted.slice(0,100));
   assert.equal(firstFile.result.recordCount,8000);
   await more.press('Enter');
   await page.waitForFunction(() => document.querySelector('tbody').rows.length===125);
   assert.equal(await more.count(),0);
   assert.deepEqual(directoryRequests,[],'Approval pages must not download entire directories');
   assert.ok(await page.locator('tbody tr').nth(100).locator('button').evaluate(button=>button===document.activeElement));
   const largeDownload=page.waitForEvent('download'), largeAudit=exportResponse(page);
   const responsive = await exportButton.evaluate(button => new Promise(resolve => {
     button.click();
     setTimeout(() => {
       const input = document.querySelector('input[placeholder="Search by name"]');
       input.focus();
       resolve(button.disabled && document.activeElement === input);
     }, 0);
   }));
   assert.equal(responsive, true, 'The browser accepts input while confirming a large export');
   const largeResponse=await largeAudit, largeResult=await largeResponse.json();
   assert.equal(largeResponse.status(),200,JSON.stringify(largeResult).slice(0,500));
   assert.deepEqual(largeResponse.request().postDataJSON().timesheetIds,sorted);
   const largeCsv=await readFile(await (await largeDownload).path(),'utf8');
   const largeRows=parseCsv(largeCsv);
   assert.deepEqual(largeRows[0],headers);
   assert.equal(largeRows.length,10001);
   assert.equal(largeResult.sha256,sha256(largeCsv));
   assert.ok(largeRows.slice(1).every((row,i)=>row.length===13 && row[9]==='Synthetic entry '+i));

   let cancelledDownloads=0;
   page.on('download', () => { cancelledDownloads++; });
   const beforeCancel=await counts();
   await exportButton.evaluate(button => {
     button.click();
     setTimeout(() => window.dispatchEvent(new Event('workos:organization-scope-switch-requested')),0);
   });
   const reloadApprovals=page.getByRole('button',{name:'Reload approvals'});
   await reloadApprovals.waitFor();
   assert.equal(await page.locator('tbody tr').count(),0);
   assert.equal(await exportButton.count(),0);
   assert.equal(cancelledDownloads,0);
   assert.deepEqual(await counts(),beforeCancel);
   await reloadApprovals.click();
   await more.waitFor();
   await pool.query("update role_permissions set enabled=false where role_name='Admin' and permission_key='employees.view'");
   try {
     const revoked=page.waitForResponse(r=>new URL(r.url()).pathname===approvalDesk);
     await more.click();
     assert.equal((await revoked).status(),403);
     await page.getByText('Approval records could not be loaded.').waitFor();
     assert.equal(await page.locator('tbody tr').count(),0);
     assert.equal(await exportButton.count(),0);
     assert.equal(await page.getByRole('button',{name:'Bulk Approve',exact:true}).count(),0);
   } finally {
     await pool.query("update role_permissions set enabled=true where role_name='Admin' and permission_key='employees.view'");
   }
   await pool.query('delete from timesheets where employee_id=$1',[largeWorker]);
   await reloadApprovals.click();
   const submittedRow = page.locator('tbody tr').filter({hasText:today});
   await submittedRow.click();
   await page.getByRole('button',{name:'Request changes'}).click();
   await page.locator('textarea').fill('Synthetic correction');
   let decisions = 0;
   page.on('request', req => { if (req.method()==='PATCH' && new URL(req.url()).pathname.endsWith('/status')) decisions++; });
   await page.evaluate(() => sessionStorage.setItem('workos_organization_scope',JSON.stringify({organizationId:'synthetic-other',legalEntityId:'synthetic-other'})));
   await page.getByRole('button',{name:'Send Back'}).click();
   await reloadApprovals.waitFor();
   assert.equal(await page.locator('textarea, tbody tr').count(),0);
   assert.equal(decisions,0);
   assert.equal((await pool.query('select status from timesheets where id=$1',[saved.body.id])).rows[0].status,'Submitted');
   const expectClosedQueue = async tab => {
     const recovery = tab.getByRole('region',{name:'Approval queue out of date',exact:true});
     await recovery.waitFor();
     const reload = recovery.getByRole('button',{name:'Reload approvals'});
     await tab.waitForFunction(()=>document.activeElement?.getAttribute('aria-describedby')==='approval-reload-reason');
     assert.ok(await reload.evaluate(el=>el===document.activeElement));
     assert.equal(await tab.getByRole('region',{name:'Approval queue',exact:true}).count(),0);
     assert.equal(await tab.getByText(/shown · .* awaiting review/).count(),0);
     assert.equal(await tab.locator('#submission-detail').count(),0);
     for(const name of ['Export CSV','Bulk Approve'])assert.ok(await tab.getByRole('button',{name,exact:true}).isDisabled());
     assert.ok(await tab.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   };
   // Success for another rejection reason or approval scope is unconfirmed.
   for(const correction of [true,false]){
     await reloadApprovals.click();
     await submittedRow.click();
     await page.route('**/api/timesheets/*/status',route=>route.fulfill({status:200,json:{
       id:saved.body.id,status:correction?'Rejected':'Approved',organization_id:f.organizationId,
       legal_entity_id:correction?f.legalEntityId:'unrelated',rejection_reason:correction?'Different reason':null
     }}),{times:1});
     if(correction){
       await page.getByRole('button',{name:'Request changes'}).click();
       await page.locator('textarea').fill('Synthetic correction');
       await page.getByRole('button',{name:'Send Back'}).click();
     }else{
       await page.getByRole('button',{name:'Approve',exact:true}).click();
     }
     await page.getByText('The latest decision status could not be confirmed. Reload approvals before retrying.').waitFor();
     await expectClosedQueue(page);
     assert.ok(await page.getByRole('button',{name:'Bulk Approve',exact:true}).isDisabled());
     assert.equal((await pool.query('select status from timesheets where id=$1',[saved.body.id])).rows[0].status,'Submitted');
   }
   assert.equal(decisions,2);
   // Another reviewer requests a correction while this browser retains the original submission.
   await reloadApprovals.click();
   await submittedRow.click();
   const otherReview = await context.newPage();
   otherReview.on('pageerror',e=>errors.push(e.message));
   await otherReview.setViewportSize({width:375,height:812});
   await otherReview.goto(page.url());
   await otherReview.locator('tbody tr').filter({hasText:today}).click();
   const decisionPath = '/api/timesheets/'+saved.body.id+'/status';
   const reject = await request(decisionPath,{method:'PATCH',body:{status:'Rejected',reason:'Synthetic revision',expected_write_token:saved.body.write_token}});
   assert.equal(reject.status,200,JSON.stringify(reject.body));
   const priorDecisions = () => pool.query('select count(*)::int n from work_submission_decisions');
   const afterRejection = (await priorDecisions()).rows;
   const closed = otherReview.waitForResponse(r=>new URL(r.url()).pathname===decisionPath && r.request().method()==='PATCH');
   await otherReview.getByRole('button',{name:'Approve',exact:true}).click();
   const refusal = await closed;
   assert.equal(refusal.status(),422);
   assert.equal((await refusal.json()).code,'WORK_REVIEW_NO_LONGER_PENDING');
   await otherReview.getByText('This timesheet is no longer awaiting review. Reload approvals and choose All Statuses to check the outcome.').waitFor();
   await expectClosedQueue(otherReview);
   await otherReview.keyboard.press('Enter');
   await otherReview.getByRole('region',{name:'Approval queue',exact:true}).waitFor();
   assert.equal(await otherReview.locator('tbody tr').filter({hasText:today}).count(),0);
   await otherReview.getByRole('combobox',{name:'Status',exact:true}).selectOption('All');
   await otherReview.locator('tbody tr').filter({hasText:today}).getByText('Rejected',{exact:true}).waitFor();
   assert.deepEqual((await priorDecisions()).rows,afterRejection);
   await otherReview.close();
   const revised = await request('/api/timesheets',{method:'POST',identity:identities.reader,body:{
     employee_id:f.ownerId,week_ending:today,status:'Submitted',entries:entries.map(entry=>({...entry,remark:'Corrected work'}))}});
   assert.equal(revised.status,200,JSON.stringify(revised.body));
   assert.notEqual(revised.body.write_token,saved.body.write_token);
   assert.equal(revised.body.id,saved.body.id);
   const retainedBefore = await sourceSnapshot();
   const decisionCounts = async () => (await pool.query(`select
     (select count(*) from work_submission_decisions) decisions,
     (select count(*) from audit_logs where module='Timesheets' and entity_id=$1) audits`,[saved.body.id])).rows[0];
   const countsBefore = await decisionCounts();
   const staleResponse = page.waitForResponse(r=>new URL(r.url()).pathname===decisionPath && r.request().method()==='PATCH');
   await page.getByRole('button',{name:'Approve',exact:true}).click();
   const conflict = await staleResponse;
   assert.equal(conflict.request().postDataJSON().expected_write_token,saved.body.write_token);
   assert.equal(conflict.status(),409);
   await page.getByText('This timesheet changed after you reviewed it. Reload approvals and review the revised work.').waitFor();
   assert.equal((await conflict.json()).code,'WORK_REVIEW_VERSION_CHANGED');
   await expectClosedQueue(page);
   const staleRejection = await request(decisionPath,{method:'PATCH',body:{
     status:'Rejected',reason:'Synthetic delayed review',expected_write_token:saved.body.write_token}});
   assert.equal(staleRejection.status,409);
   assert.equal((await request(decisionPath,{method:'PATCH',body:{status:'Approved',expected_write_token:null}})).status,400);
   assert.deepEqual(await sourceSnapshot(),retainedBefore);
   assert.deepEqual(await decisionCounts(),countsBefore);
   decisions = 0;
   // Give the fixture team lead one direct report in the selected legal entity.
   const lead = identities.denied;
   const leadWorker = 'synthetic-approval-team-lead';
   await pool.query(`insert into employees(id,employee_id,name,email,designation,department,country,primary_country_director_id,status,organization_id,legal_entity_id)
     values($1,'SYN-REVIEW-LEAD','Synthetic review lead','review-lead@example.test','Consultant','Delivery','US','director-commercial','Active',$2,$3)`,[leadWorker,f.organizationId,f.legalEntityId]);
   await pool.query('update users set employee_record_id=$1,employee_id=$2 where id=$3',[leadWorker,'SYN-REVIEW-LEAD',lead.id]);
   await pool.query('update employees set reporting_manager_id=$1 where id=$2',[leadWorker,f.ownerId]);
   const leadPermissions = ['employees.view','projects.view','allocations.view','timesheets.submit','timesheets.approve','reports.export'];
   await pool.query(`insert into role_permissions(role_name,permission_key,enabled)
     select 'TeamLead',key,true from unnest($1::text[]) key on conflict(role_name,permission_key) do update set enabled=true`,[leadPermissions]);
   const leadContext = await browser.newContext();
   try {
     await leadContext.addInitScript(({worker,permissions,token,scope})=>{
       sessionStorage.setItem('workos_session',JSON.stringify({id:worker,employeeId:'SYN-REVIEW-LEAD',name:'Synthetic review lead',role:'TeamLead',permissionRole:'TeamLead',permissions}));
       sessionStorage.setItem('workos_api_token',token);
       sessionStorage.setItem('workos_organization_scope',JSON.stringify(scope));
     },{worker:leadWorker,permissions:leadPermissions,token:tokenFor(lead),scope:{organizationId:f.organizationId,legalEntityId:f.legalEntityId}});
     const teamPage = await leadContext.newPage();
     await teamPage.goto(fixtureServer.url+'/tests/fixtures/timesheet-export.html');
     await teamPage.locator('tbody tr').filter({hasText:today}).click();
     const leadExport=exportResponse(teamPage);
     await teamPage.getByRole('button',{name:'Export CSV',exact:true}).click();
     const leadCsv=await leadExport;
     assert.equal(leadCsv.status(),200);
     const leadCommand=leadCsv.request().postDataJSON();
     assert.deepEqual(leadCommand.timesheetIds,[saved.body.id]);
     await teamPage.getByRole('button',{name:'Load retained history'}).click();
     await teamPage.getByRole('article',{name:'Retained submission 2'}).waitFor();
     await teamPage.getByRole('article',{name:'Retained submission 1'}).waitFor();
     const historyPath = '/api/v1/timesheets/'+saved.body.id+'/submissions?view=direct-report-review';
     await pool.query('update employees set reporting_manager_id=null where id=$1',[f.ownerId]);
     assert.equal((await request(historyPath,{identity:lead})).status,404);
     const empty = await request('/api/timesheets?view=direct-report-review',{identity:lead});
     assert.equal(empty.status,200);
     assert.deepEqual(empty.body,[]);
     const emptyDesk = await request(approvalDesk+'?status=All',{identity:lead});
     assert.equal(emptyDesk.status,200);
     assert.deepEqual(emptyDesk.body,{rows:[],weeks:[],nextCursor:null});
     assert.deepEqual((await readPage({}, {identity:lead})).body,{rows:[],weeks:[],nextCursor:null});
     const lostScope=await exportRequest(leadCommand,{identity:lead});
     assert.equal(lostScope.status,409);
     assert.equal(lostScope.body.csv,undefined);
     const hiddenId = await request(approvalDesk+'?ids='+saved.body.id,{identity:lead});
     assert.equal(hiddenId.status,200);
     assert.deepEqual(hiddenId.body,{rows:[],weeks:[],nextCursor:null});
     await pool.query('update employees set reporting_manager_id=$1 where id=$2',[leadWorker,f.ownerId]);
     // A reporting-line change after preview invalidates only the affected decision.
     const secondWorker = 'synthetic-second-direct-report';
     await pool.query(`insert into employees(id,employee_id,name,email,designation,department,country,primary_country_director_id,status,organization_id,legal_entity_id,reporting_manager_id)
       values($1,$1,'Second direct report','second-report@example.test','Consultant','Delivery','US','director-commercial','Active',$2,$3,$4)`,
       [secondWorker,f.organizationId,f.legalEntityId,leadWorker]);
     const second = await request('/api/timesheets',{method:'POST',body:{employee_id:secondWorker,week_ending:today,status:'Submitted',
       entries:[{work_type:'Client Misc Task',client_name:'Synthetic client',work_date:today,hours:1,remark:'Synthetic second report',billable:false}]}});
     assert.equal(second.status,200,JSON.stringify(second.body));
     await teamPage.reload();
     await teamPage.getByRole('button',{name:'Bulk Approve',exact:true}).click();
     const selection = teamPage.getByRole('region',{name:'Bulk approval preview'});
     await selection.getByText('Approve 2 submitted timesheets from the selected filters?').waitFor();
     await pool.query('update employees set reporting_manager_id=null where id=$1',[f.ownerId]);
     const denied = teamPage.waitForResponse(r => new URL(r.url()).pathname===decisionPath && r.request().method()==='PATCH');
     await selection.getByRole('button',{name:'Confirm bulk approval'}).click();
     assert.equal((await denied).status(),403);
     await teamPage.getByText('Bulk review complete. 1 of 2 timesheets currently approved.').waitFor();
     await teamPage.getByText('View individual outcomes').click();
     await teamPage.getByText('Timesheet outside current view · Unavailable · Approval denied').waitFor();
     await teamPage.getByText(/Approved · Decision acknowledged/).waitFor();
     assert.deepEqual((await pool.query('select id,status from timesheets where id=any($1::uuid[]) order by status',
       [[saved.body.id,second.body.id]])).rows,[{id:second.body.id,status:'Approved'},{id:saved.body.id,status:'Submitted'}]);
     await pool.query('update employees set reporting_manager_id=$1 where id=$2',[leadWorker,f.ownerId]);
     await pool.query("update role_permissions set enabled=false where role_name='TeamLead' and permission_key='timesheets.approve'");
     assert.equal((await request(historyPath,{identity:lead})).status,403);
     assert.equal((await request(approvalDesk,{identity:lead})).status,403);
     assert.equal((await readPage({}, {identity:lead})).status,403);
     assert.equal((await exportRequest(leadCommand,{identity:lead})).status,403);
   } finally { await leadContext.close(); }
   const previousWeek = (await pool.query("select to_char(ends_on,'YYYY-MM-DD') as day from reporting_periods where id='period-work-previous'")).rows[0].day;
   const previous = await request('/api/timesheets',{identity:identities.reader,method:'POST',body:{
     employee_id:f.ownerId,week_ending:previousWeek,status:'Submitted',entries:[{work_type:'Client Misc Task',
       client_name:'Synthetic client',work_date:previousWeek,hours:1,remark:'Synthetic work',billable:false}]}});
   assert.equal(previous.status,200,JSON.stringify(previous.body));
   await reloadApprovals.click();
   const bulk = page.getByRole('button',{name:'Bulk Approve',exact:true});
   await bulk.click();
   const preview = page.getByRole('region',{name:'Bulk approval preview'});
   await preview.getByText('Approve 2 submitted timesheets from the selected filters?').waitFor();
   await preview.getByRole('button',{name:'Cancel'}).click();
   assert.equal(decisions,0);
   const decisionRoute = '**/api/timesheets/*/status';
   await page.route(decisionRoute,async route => {
     const expectedVersion = route.request().url().includes(previous.body.id) ? previous.body.write_token : revised.body.write_token;
     assert.equal(route.request().postDataJSON().expected_write_token,expectedVersion);
     if (route.request().url().includes(previous.body.id)) {
       const accepted = await route.fetch();
       assert.equal(accepted.status(),200);
       await route.abort('failed'); // The server committed before its acknowledgement was lost.
     } else {
       if(decisions<=2){
         // Transport success for a different record cannot acknowledge this one.
         await route.fulfill({status:200,json:{id:previous.body.id,organization_id:f.organizationId,
           legal_entity_id:f.legalEntityId,status:'Approved'}});
       }else{
         await route.fulfill({status:503,json:{error:'Synthetic interruption'}});
       }
     }
   });
   await bulk.click();
   await preview.getByRole('button',{name:'Confirm bulk approval'}).evaluate(button => { button.click(); button.click(); });
   await page.getByText('Bulk review complete. 1 of 2 timesheets currently approved.').waitFor();
   await page.getByText('View individual outcomes').click();
   await page.getByText(new RegExp(previousWeek+' · Approved · No acknowledgement')).waitFor();
   await page.getByText(new RegExp(today+' · Submitted · No acknowledgement')).waitFor();
   assert.equal(decisions,2);

   await page.route(approvalDeskRoute,route=>route.fulfill({status:503,json:{error:'Synthetic refresh failure'}}));
   await bulk.click();
   await preview.getByRole('button',{name:'Confirm bulk approval'}).click();
   await reloadApprovals.waitFor();
   assert.ok(await bulk.isDisabled());
   assert.equal(decisions,3);
   const checkSaved=page.getByRole('button',{name:'Check saved decisions',exact:true});
   assert.equal(await checkSaved.count(),1,'A failed bulk refresh needs a targeted read without another decision');
   const recovery=page.getByRole('region',{name:'Review bulk decisions'});
   assert.equal(await page.getByRole('region',{name:'Approval queue'}).count(),0);
   assert.equal(await exportButton.isDisabled(),true);
   const beforeCheck=await decisionCounts();
   const reads=[];
   page.on('request',req=>{
     const url=new URL(req.url());
     if(url.pathname===approvalDesk) reads.push([req.method(),url.searchParams.get('ids')]);
   });
   await page.setViewportSize({width:320,height:680});
   assert(await recovery.evaluate(el=>el.scrollWidth<=el.clientWidth && el.getBoundingClientRect().right<=innerWidth));
   await checkSaved.press('Enter');
   const failedCheck=recovery.getByText(/Could not verify saved decisions/);
   await failedCheck.waitFor();
   assert.deepEqual(reads,[['GET',saved.body.id]]);
   await page.unroute(approvalDeskRoute);

   // A successful HTTP response with a different scope, person or selection
   // cannot provide a current status for any member of the original review.
   for(const mismatch of ['organization_id','legal_entity_id','employee_id','week_ending','id','duplicate','status']){
     await page.route(approvalDeskRoute,async route=>{
       const response=await route.fetch();
       const result=await response.json();
       assert.equal(result.rows.length,1);
       if(mismatch==='duplicate')result.rows.push({...result.rows[0]});
       else result.rows[0][mismatch]='unrelated';
       await route.fulfill({response,json:result});
     },{times:1});
     const received=page.waitForResponse(r=>new URL(r.url()).pathname===approvalDesk);
     await checkSaved.click();
     await received;
     await failedCheck.waitFor();
     assert.equal(await recovery.getByRole('listitem').count(),0);
   }

   await checkSaved.evaluate(button=>{button.click();button.click();});
   await recovery.getByText('0 of 1 currently approved.',{exact:false}).waitFor();
   const result=recovery.getByRole('listitem');
   assert.match(await result.innerText(),/Submitted/);
   assert.match(await result.innerText(),/No acknowledgement/);
   assert(await recovery.evaluate(el=>el.scrollWidth<=el.clientWidth));
   assert.deepEqual(reads,Array.from({length:9},()=>['GET',saved.body.id]));
   assert.equal(decisions,3);
   assert.deepEqual(await decisionCounts(),beforeCheck);
   assert.ok(await bulk.isDisabled());

   let releaseCheck;
   const holdCheck=new Promise(resolve=>{releaseCheck=resolve;});
   let gotCheck;
   const checking=new Promise(resolve=>{gotCheck=resolve;});
   await page.route(approvalDeskRoute,async route=>{
     const response=await route.fetch();
     gotCheck(response.status());
     await holdCheck;
     await route.fulfill({response});
   },{times:1});
   await checkSaved.click();
   try{
     assert.equal(await Promise.race([checking,delay(15000,null,{ref:false})]),200);
     assert.equal(await result.count(),0);
     await page.evaluate(()=>window.dispatchEvent(new Event('workos:organization-scope-switch-requested')));
     await recovery.waitFor({state:'detached'});
   }finally{releaseCheck();}
   await page.waitForLoadState('networkidle');
   assert.equal(await result.count(),0);
   assert.equal(decisions,3);
   await page.setViewportSize({width:1440,height:900});
   await page.route(approvalDeskRoute,route=>route.fulfill({status:503,json:{error:'Synthetic refresh failure'}}));
   await reloadApprovals.click();
   await page.getByText('Approval records could not be loaded.').waitFor();
   assert.equal(await bulk.count(),0);
   await page.unroute(approvalDeskRoute);
   await page.unroute(decisionRoute);
   // A decision already accepted by the server keeps its original scope even if the UI closes.
   await reloadApprovals.click();
   await submittedRow.click();
   let releaseDecision;
   const holdResponse = new Promise(resolve => { releaseDecision = resolve; });
   let received;
   const serverDecision = new Promise(resolve => { received = resolve; });
   await page.route('**/api/timesheets/*/status',async route => {
     const headers = route.request().headers();
     const response = await route.fetch();
     received({status:response.status(),organization:headers['x-organization-id'],entity:headers['x-legal-entity-id']});
     await holdResponse;
     await route.fulfill({response});
   });
   await page.getByRole('button',{name:'Approve',exact:true}).click();
   try {
     const receipt = await Promise.race([serverDecision,delay(15000,null,{ref:false})]);
     assert.deepEqual(receipt,{status:200,organization:f.organizationId,entity:f.legalEntityId});
     await page.evaluate(() => window.dispatchEvent(new Event('workos:organization-scope-switch-requested')));
     await reloadApprovals.waitFor();
   } finally { releaseDecision(); }
   await page.waitForLoadState('networkidle');
   assert.equal(await page.locator('tbody tr').count(),0);
   assert.equal((await pool.query('select status from timesheets where id=$1',[saved.body.id])).rows[0].status,'Approved');
   assert.deepEqual(errors,[]);
   await verifyWorklogAuditExport({pool,request,tokenFor,identities,browser,browserUrl:fixtureServer.url,scope:f});
  }finally{await browser?.close();await fixtureServer.close();}
 });
});
console.log('Timesheet Ops Export real browser/API/SQL: CSV integrity, responsive export, stale decisions, partial bulk approval, scoped receipts and read-only decision recovery passed.');
