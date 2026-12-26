import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {startFixtureServer} from './support/compiled-fixture-server.mjs';
import {withCommercialDatabase,migrateCommercialDatabase,withCommercialApi,commercialFixture as f}
  from './support/commercial-drafting-test.mjs';
import {seedNativeForecast} from './support/native-forecast-test.mjs';
import {parseCsv} from './support/csv-output-test.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const sha256=value=>createHash('sha256').update(value).digest('hex');
const testProject='synthetic-audited-register-project';
const testProjectName='Synthetic governed export project';
const testAllocation='synthetic-audited-register-allocation';
const permissionKeys=['employees.view','projects.view','allocations.view','timesheets.submit','reports.export'];
const getPath=kind=>'/api/reports/'+kind+'/export';
const rootScope={organizationId:f.organizationId,legalEntityId:f.legalEntityId};

await withCommercialDatabase(async ({pool,databaseUrl})=>{
  await migrateCommercialDatabase(pool);
  const {identities,today}=await seedNativeForecast(pool);
  for (const role of ['Admin','TeamLead']) {
    await pool.query(`
      insert into role_permissions(role_name,permission_key,enabled)
      select $1,key,true from unnest($2::text[]) key on conflict(role_name,permission_key) do update set enabled=true
    `,[role,permissionKeys]);
  }
  const {rows:[worker]}=await pool.query('select * from employees where id=$1',[f.ownerId]);
  const otherScope={...rootScope,legalEntityId:f.otherLegalEntityId};
  await pool.query(`
    insert into user_organization_scopes(user_id,organization_id,legal_entity_id,active)
    values($1,$2,$3,true) on conflict do nothing
  `,[identities.manager.id,rootScope.organizationId,otherScope.legalEntityId]);
  await pool.query(`
    insert into projects(id,project_code,name,client,manager_id,manager_name,project_type,billable,start_date,end_date,status,country,organization_id,legal_entity_id)
    values($1,'SYN-GOV-EXPORT',$2,'Synthetic export client',$3,'Synthetic export manager','Synthetic',true,
      $4::date-1,$4::date+60,'Active','US',$5,$6)
  `,[testProject,testProjectName,f.ownerId,today,f.organizationId,f.legalEntityId]);
  await pool.query(`
    insert into project_allocations(id,employee_id,project_id,role_on_project,percentage,start_date,end_date,billable,status,organization_id,legal_entity_id)
    values($1,$2,$3,'Synthetic export consultant',75,$4::date-1,$4::date+30,true,'Active',$5,$6)
  `,[testAllocation,f.ownerId,testProject,today,f.organizationId,f.legalEntityId]);

  await withCommercialApi({databaseUrl,identities,timeZone:'Pacific/Kiritimati'},async({request,tokenFor,baseUrl})=>{
    const me=await request('/api/auth/me');
    assert.equal(me.status,200);
    const fixture=await startFixtureServer({root,application:true,apiUrl:baseUrl});
    const checks=[
      {kind:'employee-master',path:'/employees',label:'Export',search:'Search by name, ID or designation...',term:worker.employee_id,
        id:f.ownerId,channel:'Employee Master',assertCsv:row=>{
          assert.deepEqual(row.slice(0,6),[worker.employee_id,worker.name,worker.email,worker.designation,worker.department,worker.country]);
          assert.equal(row[10],'75');
          assert.equal(row[12],'1');
        }},
      {kind:'project-registry',path:'/projects',label:'Export',search:'Search project code, name or client...',term:testProjectName,
        id:testProject,channel:'Project Master',assertCsv:row=>{
          assert.deepEqual(row.slice(0,4),['SYN-GOV-EXPORT',testProjectName,'Synthetic export client','Synthetic export manager']);
          assert.deepEqual(row.slice(6),['Active','Yes','1',worker.name+' (75%)']);
        }},
      {kind:'allocation-control',path:'/allocations',label:'Export Plan',search:'Find by resource or client...',term:testProjectName,
        id:testAllocation,channel:'Allocation Control',assertCsv:row=>{
          assert.deepEqual(row.slice(0,3),[worker.employee_id,worker.name,worker.department]);
          assert.deepEqual(row.slice(4,10),['SYN-GOV-EXPORT',testProjectName,'Synthetic export client','Synthetic export manager','Synthetic export consultant','75']);
          assert.deepEqual(row.slice(-2),['Yes','Active']);
        }},
    ];
    let browser;
    try {
      browser=await chromium.launch({headless:true,
        ...(process.env.WORKOS_CHROMIUM_PATH ? {executablePath:process.env.WORKOS_CHROMIUM_PATH} : {})});
      const context=await browser.newContext({acceptDownloads:true,viewport:{width:1450,height:1000}});
      await context.addInitScript(({user,scope,token})=>{
        sessionStorage.setItem('workos_session',JSON.stringify(user));
        sessionStorage.setItem('workos_organization_scope',JSON.stringify(scope));
        sessionStorage.setItem('workos_api_token',token);
      },{
        user:{id:identities.manager.employeeRecordId,userName:identities.manager.username,employeeId:identities.manager.employeeId,
          name:'Synthetic register operator',role:'Admin',permissionRole:'Admin',permissions:me.body.permissions},
        scope:rootScope,token:tokenFor(identities.manager),
      });
      const page=await context.newPage();
      page.setDefaultTimeout(15000);
      const responses=kind=>page.waitForResponse(r=>new URL(r.url()).pathname===getPath(kind)&&r.request().method()==='POST');
      await page.route('**/*',route=>new URL(route.request().url()).origin===fixture.url ? route.continue() : route.abort());
      const accepted=[];
      for (const item of checks) {
        await page.goto(fixture.url+item.path);
        await page.getByPlaceholder(item.search,{exact:true}).fill(item.term);
        const response=responses(item.kind),download=page.waitForEvent('download');
        void response.catch(() => {});
        void download.catch(() => {});
        const button=page.getByRole('button',{name:item.label,exact:true});
        await button.click();
        const reply=await response,result=await reply.json();
        assert.equal(reply.status(),200,item.kind + ' ' + JSON.stringify(result));
        const file=await download, bytes=await readFile(await file.path());
        assert.equal(file.suggestedFilename(),item.kind+'-export.csv');
        assert.equal(result.recordCount,1);
        assert.equal(bytes.toString(),result.csv);
        assert.equal(sha256(bytes),result.sha256);
        const [head,...rows]=parseCsv(result.csv);
        assert.equal(rows.length,1);
        assert.equal(head.length,rows[0].length);
        item.assertCsv(rows[0]);
        const command=reply.request().postDataJSON();
        assert.deepEqual(command.rowIds,[item.id]);
        assert.equal(command.filters.search,item.term);
        const {rows:[receipt]}=await pool.query(`
          select a.new_value,a.legal_entity_id,a.active_role,h.total_rows,h.channel
          from audit_logs a join import_export_logs h on h.id=a.import_batch_id
          where a.correlation_id=$1 and a.action=$2
        `,[reply.headers()['x-correlation-id'],'Export '+item.channel]);
        assert.equal(receipt.legal_entity_id,rootScope.legalEntityId);
        assert.equal(receipt.active_role,'Admin');
        assert.equal(receipt.total_rows,1);
        assert.equal(receipt.channel,item.channel);
        assert.equal(receipt.new_value.sha256,result.sha256);
        assert.equal(receipt.new_value.sourceDate,command.date);
        assert.deepEqual(receipt.new_value.filters,{...command.filters,rowIds:command.rowIds});
        assert.equal(receipt.new_value.reportToken,command.expectedDigest);
        accepted.push({item,command});
      }

      const count=async()=> (await pool.query("select count(*)::int n from import_export_logs where channel=any($1::text[])",
        [checks.map(item=>item.channel)])).rows[0].n;
      assert.equal(await count(),3);
      await page.getByPlaceholder(checks[2].search,{exact:true}).fill('Synthetic unmatched allocation');
      const emptyResponse=responses(checks[2].kind),emptyDownload=page.waitForEvent('download');
      void emptyResponse.catch(() => {});
      void emptyDownload.catch(() => {});
      await page.getByRole('button',{name:'Export Plan',exact:true}).click();
      const empty=await emptyResponse;
      assert.equal(empty.status(),200);
      assert.equal((await empty.json()).recordCount,0);
      assert.equal((await readFile(await (await emptyDownload).path())).length,0);
      assert.equal(await count(),4);

      for (const {item,command} of accepted) {
        assert.equal((await request(getPath(item.kind),{method:'POST',body:command,scope:otherScope})).status,409);
        assert.equal((await request(getPath(item.kind),{method:'POST',body:command,identity:identities.denied})).status,409);
        assert.equal((await request(getPath(item.kind),{method:'POST',body:command,authenticated:false})).status,401);
        const wrong = {...command,filters:{...command.filters,search:'Synthetic new unmatched filter'}};
        assert.equal((await request(getPath(item.kind),{method:'POST',body:wrong})).status,409);
      }
      await pool.query("update role_permissions set enabled=false where role_name='Admin' and permission_key='reports.export'");
      try {
        for (const {item,command} of accepted)
          assert.equal((await request(getPath(item.kind),{method:'POST',body:command})).status,403);
      } finally {
        await pool.query("update role_permissions set enabled=true where role_name='Admin' and permission_key='reports.export'");
      }

      const statusBefore=await pool.query('select percentage from project_allocations where id=$1',[testAllocation]);
      await pool.query('update project_allocations set percentage=65 where id=$1',[testAllocation]);
      try {
        for (const {item,command} of accepted) {
          const stale=await request(getPath(item.kind),{method:'POST',body:command});
          assert.equal(stale.status,409,JSON.stringify(stale.body));
          assert.equal(stale.body.csv,undefined);
        }
      } finally {
        await pool.query('update project_allocations set percentage=$2 where id=$1',[testAllocation,statusBefore.rows[0].percentage]);
      }
      await pool.query(`create function synthetic_refuse_register_export() returns trigger language plpgsql
        as $$begin raise exception 'Synthetic register audit refusal'; end$$;
        create trigger synthetic_refuse_register_export before insert on audit_logs for each row
        when (new.action in ('Export Employee Master','Export Project Master','Export Allocation Control'))
        execute function synthetic_refuse_register_export()`);
      try {
        for (const {item,command} of accepted) {
          const refused=await request(getPath(item.kind),{method:'POST',body:command});
          assert.equal(refused.status,503,JSON.stringify(refused.body));
          assert.equal(refused.body.csv,undefined);
        }
      } finally {
        await pool.query('drop trigger synthetic_refuse_register_export on audit_logs; drop function synthetic_refuse_register_export()');
      }
      assert.equal(await count(),4,'refused attempts leave history unchanged');

      // Quick Edit must submit profile edits without replaying hidden provider identifiers.
      await pool.query(`insert into role_permissions(role_name,permission_key,enabled)
        values ('Admin','employees.manage',true)
        on conflict(role_name,permission_key) do update set enabled=true`);
      await pool.query(`insert into employees(id,employee_id,name,email,designation,department,country,
        primary_country_director_id,status,organization_id,legal_entity_id)
        values ('synthetic-lead','TEST-LEAD','Synthetic Lead','lead@example.test','Manager','Delivery','US',
        'director-commercial','Active',$1,$2)`,[f.organizationId,f.legalEntityId]);
      await pool.query(`update employees set reporting_manager_id='synthetic-lead',
        entra_object_id='synthetic-before', teams_user_id='synthetic-before',
        standard_weekly_hours=40 where id=$1`,[f.ownerId]);
      await page.goto(fixture.url+'/employees');
      await page.getByPlaceholder(checks[0].search,{exact:true}).fill(worker.employee_id);
      await page.getByTitle('Quick Edit',{exact:true}).waitFor();
      const requests=[];
      const observe=req=>requests.push([req.method(),new URL(req.url()).pathname]);
      page.on('request',observe);
      const pending=Promise.withResolvers();
      await page.route('**/api/employees',async route=>{
        await pending.promise;
        await route.fulfill({status:503,json:{error:'synthetic lookup failure'}});
      });
      await page.getByTitle('Quick Edit',{exact:true}).click();
      const save = page.getByRole('button',{name:'Save Changes',exact:true});
      await save.waitFor();
      assert.equal(await page.locator('form option').filter({hasText:'Unassigned'}).count(),0,
        'Never label an existing manager unassigned during loading');
      const manager=page.getByRole('combobox',{name:/Reporting Manager/i});
      assert.equal(await manager.locator('option:checked').textContent(),'Loading…');
      assert.ok(await manager.isDisabled());
      assert.ok(await save.isDisabled());
      const updatedName = 'Synthetic updated profile';
      const nameInput = page.locator('form input[type=text]').first();
      assert.equal(await nameInput.inputValue(),worker.name);
      await nameInput.fill(updatedName);
      pending.resolve();
      await page.getByRole('alert').filter({hasText:/could not load/i}).waitFor();
      await page.unroute('**/api/employees');
      assert.ok(await manager.isDisabled());
      assert.match(await manager.locator('option:checked').innerText(),/unavailable/i);
      assert.ok(await save.isDisabled());
      await nameInput.evaluate(input=>input.form.requestSubmit());
      await page.getByRole('button',{name:'Retry loading options'}).click();
      await manager.and(page.locator(':focus')).waitFor();
      assert.equal(await manager.inputValue(),'synthetic-lead');
      assert.equal(await nameInput.inputValue(),updatedName);
      assert.ok(await save.isEnabled());
      page.off('request',observe);
      assert.ok(requests.filter(([,path])=>path==='/api/employees').length>=2);
      assert.deepEqual(requests.filter(([method,path])=>method==='POST' ||
        ['/api/timesheets','/api/allocations','/api/projects','/api/settings'].includes(path)),[]);
      const profilePath='/api/employees/profile';
      const edit = async button => {
        const response = page.waitForResponse(r=>new URL(r.url()).pathname===profilePath && r.request().method()==='POST');
        await button.click();
        return response;
      };
      const readName = async () => (await pool.query('select name from employees where id=$1',[f.ownerId])).rows[0].name;
      // A rollback can happen while an editor is open. Never retry the
      // conditional edit on the older, unconditional employee endpoint.
      const writes=[];
      const track = req => {
        if (req.method()==='POST' && new URL(req.url()).pathname.startsWith('/api/employees')) {
          writes.push(new URL(req.url()).pathname);
        }
      };
      page.on('request',track);
      await page.route('**'+profilePath,route=>route.fulfill({status:404,body:'Not found'}),{times:1});
      assert.equal((await edit(save)).status(),404);
      const unavailable = page.getByRole('alert').filter({hasText:/Profile editing is unavailable on this server/});
      await unavailable.and(page.locator(':focus')).waitFor();
      assert.equal(await nameInput.inputValue(),updatedName);
      assert.equal(await readName(),worker.name);
      assert.deepEqual(writes,[profilePath]);
      page.off('request',track);
      const review = page.getByRole('button',{name:'Review latest'});
      await pool.query("update employees set department='Synthetic Delivery' where id=$1",[f.ownerId]);
      const stale = await edit(save);
      assert.equal(stale.status(),409);
      assert.equal((await stale.json()).code,'EMPLOYEE_PROFILE_CHANGED');
      assert.equal(await readName(),worker.name);
      await review.click();
      await save.waitFor();
      assert.equal(await nameInput.inputValue(),updatedName);
      assert.equal(await readName(),worker.name,'Review must never submit the draft');
      await pool.query("update employees set entra_object_id=null, teams_user_id='synthetic-current' where id=$1",[f.ownerId]);
      const saved = await edit(save);
      const update = saved.request().postDataJSON();
      assert.match(update.expected_profile_revision,/^[a-f0-9]{64}$/);
      assert.notEqual(update.expected_profile_revision,stale.request().postDataJSON().expected_profile_revision);
      assert.equal(update.department,'Synthetic Delivery');
      assert.equal(update.reporting_manager_id,'synthetic-lead');
      assert.equal(Object.hasOwn(update,'entra_object_id'),false);
      assert.equal(Object.hasOwn(update,'teams_user_id'),false);
      assert.equal(saved.status(),200);
      const current = await pool.query('select name,entra_object_id,teams_user_id from employees where id=$1',[f.ownerId]);
      assert.deepEqual(current.rows,[{name:updatedName,entra_object_id:null,teams_user_id:'synthetic-current'}]);
      await save.waitFor({state:'hidden'});
      await page.reload();
      await page.getByPlaceholder(checks[0].search,{exact:true}).fill(worker.employee_id);
      await page.getByTitle('Quick Edit',{exact:true}).waitFor();
      await page.route('**/api/employees',async route=>{
        const response=await route.fetch();
        const rows=await response.json();
        await route.fulfill({response,json:rows.filter(item=>item.id!=='synthetic-lead')});
      });
      await page.getByTitle('Quick Edit',{exact:true}).click();
      await save.waitFor();
      await manager.locator('option:checked').filter({hasText:/current manager unavailable/i}).waitFor({state:'attached'});
      assert.equal(await manager.inputValue(),'synthetic-lead');
      assert.ok(await manager.locator('option:checked').isDisabled());
      await page.unroute('**/api/employees');
      await page.getByRole('button',{name:'Cancel',exact:true}).click();
      await page.getByTitle('Quick Edit',{exact:true}).click();
      await manager.locator('option:checked').filter({hasText:'Synthetic Lead'}).waitFor({state:'attached'});
      await nameInput.fill('Other draft');
      await pool.query("update employees set name='Current name' where id=$1",[f.ownerId]);
      assert.equal((await edit(save)).status(),409);
      await review.click();
      const discard = page.getByRole('button',{name:'Discard and reload'});
      await discard.waitFor();
      assert.equal(await nameInput.inputValue(),'Other draft');
      assert.equal(await readName(),'Current name');
      await discard.click();
      await save.waitFor();
      assert.equal(await nameInput.inputValue(),'Current name');
      assert.equal(await readName(),'Current name');

      const employeePath='/api/employees';
      const latest=async () => {
        const rows=await request(employeePath);
        assert.equal(rows.status,200);
        return rows.body.find(item=>item.id===f.ownerId).profile_revision;
      };
      const revision=await latest();
      const replace=(name,options={})=>request(profilePath,{method:'POST',
        body:{...update,name,expected_profile_revision:revision},...options});
      assert.equal((await replace('Other entity',{scope:otherScope})).status,409);
      assert.equal((await replace('No session',{authenticated:false})).status,401);
      assert.equal((await replace('No access',{identity:identities.denied})).status,403);
      assert.equal((await replace('Invalid',{body:{...update,expected_profile_revision:''}})).status,400);
      assert.equal((await replace('Missing',{body:{...update,expected_profile_revision:undefined}})).status,400);
      assert.equal((await replace('New',{body:{...update,employee_id:'SYN-NO-CREATE',expected_profile_revision:revision}})).status,409);
      assert.equal((await pool.query("select 1 from employees where employee_id='SYN-NO-CREATE'")).rowCount,0);
      assert.equal(await readName(),'Current name');
      const competing=await Promise.all([replace('First edit'),replace('Second edit')]);
      assert.deepEqual(competing.map(x=>x.status).sort(),[200,409]);
      assert.equal(competing.find(x=>x.status===409).body.code,'EMPLOYEE_PROFILE_CHANGED');
      assert.equal(await readName(),competing.find(x=>x.status===200).body.name);
      assert.notEqual(await latest(),revision);
    } finally {
      await browser?.close();
      await fixture.close();
    }
  });
});
console.log('Operational register exports passed in Chromium and PostgreSQL: real buttons, filters, exact CSV receipts, empty files, stale records, role and entity boundaries and atomic rollback.');
