import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {parseCsv} from './csv-output-test.mjs';

const route = '/api/reports/worklog-audit/export';
const action = 'Export Worklog Audit';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

const csvRecords = csv => {
  const [columns,...rows] = parseCsv(csv);
  return rows.map(row => Object.fromEntries(columns.map((key,index) => [key,row[index]])));
};

export async function verifyWorklogAuditExport({pool,request,tokenFor,identities,browser,browserUrl,scope}) {
  const {organizationId,legalEntityId,otherLegalEntityId,clientId,ownerId} = scope;
  const owner = identities.manager;
  const local = {organizationId,legalEntityId};
  const other = {organizationId,legalEntityId:otherLegalEntityId};
  const report = (options={},body={}) => request(route,{method:'POST',body,...options});
  const selected = {role:'ProjectManager'};
  const permissions = ['employees.view','timesheets.submit','reports.export'];
  await pool.query(`insert into user_roles(user_id,role_id) select $1,id from roles
    where name='ProjectManager' on conflict do nothing`,[owner.id]);
  const managerWorker = 'synthetic-worklog-manager';
  const managerCode = 'SYN-WORKLOG-MANAGER';
  await pool.query(`insert into employees(id,employee_id,name,email,designation,department,country,
      primary_country_director_id,status,organization_id,legal_entity_id)
    select $1,$2,'Synthetic worklog manager','synthetic-worklog-manager@example.test',
      'Manager','Delivery','US',primary_country_director_id,'Active',organization_id,legal_entity_id
    from employees where id=$3`,[managerWorker,managerCode,ownerId]);
  await pool.query('update users set employee_record_id=$1,employee_id=$2 where id=$3',[managerWorker,managerCode,owner.id]);
  await pool.query(`insert into role_permissions(role_name,permission_key,enabled)
    select role,permission,true from unnest(array['ProjectManager','Employee']) role,unnest($1::text[]) permission
    on conflict(role_name,permission_key) do update set enabled=true`,[permissions]);
  const changePermission = (key,enabled) => pool.query(`update role_permissions set enabled=$1
    where role_name='ProjectManager' and permission_key=$2`,[enabled,key]);

  const projects = ['synthetic-worklog-audit-visible','synthetic-worklog-audit-other'];
  await pool.query(`insert into projects(id,project_code,name,client_id,client,manager_id,manager_name,
      start_date,end_date,status,organization_id,legal_entity_id)
    values ($1,'SYN-WORKLOG-VISIBLE','Synthetic visible worklog project',$3,'Synthetic client',$4,'Synthetic owner',
      '2001-01-01','2001-12-31','Completed',$5,$6),
      ($2,'SYN-WORKLOG-OTHER','Synthetic separate worklog project',$3,'Synthetic client',null,'Synthetic owner',
        '2001-01-01','2001-12-31','Completed',$5,$6)`,[...projects,clientId,managerWorker,organizationId,legalEntityId]);
  const sheet = randomUUID();
  const visible = randomUUID(), hidden = randomUUID(), internal = randomUUID();
  const outsideRemark = 'Synthetic separate worklog remark';
  const sheetReason = 'Synthetic whole-timesheet decision';
  await pool.query(`insert into timesheets(id,employee_id,week_ending,status,total_hours,billable_hours,
    rejection_reason,rejected_by,rejected_at,organization_id,legal_entity_id)
    values ($1,$2,'2001-03-09','Rejected',10.5,8.5,$3,$4,now(),$5,$6)`,
    [sheet,ownerId,sheetReason,ownerId,organizationId,legalEntityId]);
  await pool.query(`insert into timesheet_entries(id,timesheet_id,project_id,work_type,work_date,hours,remark,billable)
    values ($1,$4,$5,'Project Work','2001-03-06',1.25,'Synthetic visible worklog remark',true),
      ($2,$4,$6,'Project Work','2001-03-07',7.25,$7,true),
      ($3,$4,null,'Client Misc Task','2001-03-08',2,'Synthetic internal worklog remark',false)`,
    [visible,hidden,internal,sheet,...projects,outsideRemark]);
  const exportCount = async () => (await pool.query(`select
    (select count(*)::int from audit_logs where action=$1) audits,
    (select count(*)::int from import_export_logs where channel='Worklog Audit') histories`,[action])).rows[0];

  await changePermission('reports.export',false);
  assert.equal((await report(selected)).status,403);
  await changePermission('reports.export',true);
  await changePermission('timesheets.submit',false);
  assert.equal((await report(selected)).status,403);
  await changePermission('timesheets.submit',true);
  await changePermission('employees.view',false);
  assert.equal((await report(selected)).status,403);
  await changePermission('employees.view',true);
  assert.equal((await report(selected,{worker:ownerId})).status,400);
  assert.deepEqual(await exportCount(),{audits:0,histories:0});

  const partial = await report(selected);
  assert.equal(partial.status,200,JSON.stringify(partial.body));
  const partialRow = csvRecords(partial.body.csv).find(row => row.id===sheet);
  assert.equal(partialRow.coverage,'Visible entries only');
  assert.deepEqual([partialRow.totalHours,partialRow.billableHours],['1.25','1.25']);
  assert.deepEqual([partialRow.rejectionReason,partialRow.rejectedBy,partialRow.submissionId],['','','']);
  assert.deepEqual(JSON.parse(partialRow.entries).map(entry => [entry.id,entry.hoursExact]),
    [[visible,'1.25']]);
  for (const withheld of [outsideRemark,sheetReason,hidden,internal,'Synthetic separate worklog project']) {
    assert.equal(partial.body.csv.includes(withheld),false);
  }

  const personal = await report({identity:identities.reader});
  assert.equal(personal.status,200,JSON.stringify(personal.body));
  const own = csvRecords(personal.body.csv).find(row => row.id===sheet);
  assert.equal(own.coverage,'Complete timesheet');
  assert.deepEqual([own.totalHours,own.billableHours,own.rejectionReason],['10.5','8.5',sheetReason]);
  assert.deepEqual(JSON.parse(own.entries).map(entry => entry.id),[visible,hidden,internal]);
  assert.equal((await report({identity:identities.reader,scope:other})).status,403);
  const alternate = await report({scope:other});
  assert.equal(alternate.status,200);
  assert.equal(alternate.body.recordCount,0);
  assert.equal(alternate.body.csv,'');

  const context = await browser.newContext({acceptDownloads:true});
  try {
    await context.addInitScript(({token,user,scope:activeScope}) => {
      sessionStorage.setItem('workos_api_token',token);
      sessionStorage.setItem('workos_session',JSON.stringify(user));
      sessionStorage.setItem('workos_organization_scope',JSON.stringify(activeScope));
    },{token:tokenFor(owner),scope:local,user:{id:managerWorker,userName:owner.username,employeeId:managerCode,
      name:'Synthetic worklog exporter',role:'Admin',permissionRole:'Admin',
      permissions:[...permissions,'imports.manage']}});
    const page = await context.newPage();
    let produced = 0;
    page.on('download',()=>produced++);
    const readFileAndReceipt = async button => {
      const [response,download] = await Promise.all([
        page.waitForResponse(r=>new URL(r.url()).pathname===route),
        page.waitForEvent('download'), button.click(),
      ]);
      assert.equal(response.status(),200);
      const file=await response.json();
      const bytes=await readFile(await download.path());
      assert.deepEqual(bytes,Buffer.from(file.csv));
      assert.equal(file.sha256,digest(bytes));
      assert.equal(file.formatVersion,'workos.worklog-audit/1');
      const {rows:[receipt]}=await pool.query(`select a.new_value,a.user_id,a.active_role,a.legal_entity_id,h.total_rows
        from audit_logs a join import_export_logs h on h.id=a.import_batch_id
        where a.action=$1 and a.operation_id=$2`,[action,response.headers()['x-operation-id']]);
      assert.equal(receipt.user_id,owner.id);
      assert.equal(receipt.active_role,'Admin');
      assert.equal(receipt.legal_entity_id,legalEntityId);
      assert.equal(receipt.total_rows,file.recordCount);
      assert.equal(receipt.new_value.sha256,file.sha256);
      assert.equal(receipt.new_value.sourceDate,file.sourceDate);
      const mixed=csvRecords(file.csv).find(row=>row.id===sheet);
      assert.equal(mixed.coverage,'Complete timesheet');
      assert.deepEqual(JSON.parse(mixed.entries).map(entry=>entry.id),[visible,hidden,internal]);
      assert.equal(mixed.rejectionReason,sheetReason);
      assert.ok(csvRecords(file.csv).some(row=>row.submissionId && Number(row.submissionSequence)>0),
        'a complete governed submission retains its evidence reference');
      return file.csv;
    };
    await page.goto(browserUrl+'/reports/center',{waitUntil:'networkidle'});
    const button=page.getByRole('heading',{name:/Worklog Audit Export/i})
      .locator('xpath=ancestor::div[button][1]').getByRole('button',{name:'Download Worklog Audit Export CSV',exact:true});
    const first = await readFileAndReceipt(button);
    await page.goto(browserUrl+'/import-export',{waitUntil:'networkidle'});
    await page.getByRole('button',{name:'Data Exports',exact:true}).click();
    const importButton=page.getByTitle(/Download Worklog Audit Export/i);
    assert.equal(await readFileAndReceipt(importButton),first);
    const before=await exportCount();

    await pool.query(`create function reject_worklog_export_audit() returns trigger language plpgsql as $$
      begin raise exception 'Synthetic audit refusal'; end $$;
      create trigger reject_worklog_export_audit before insert on audit_logs for each row
      when (new.action='Export Worklog Audit') execute function reject_worklog_export_audit()`);
    try {
      const [failure]=await Promise.all([
        page.waitForResponse(r=>new URL(r.url()).pathname===route),importButton.click(),
      ]);
      assert.equal(failure.status(),503);
      assert.equal(Object.hasOwn(await failure.json(),'csv'),false);
      await page.getByRole('alert').filter({hasText:'Export could not be confirmed. Check your access and export history before retrying.'}).waitFor();
      assert.equal(produced,2);
      assert.deepEqual(await exportCount(),before);
    } finally {
      await pool.query('drop trigger reject_worklog_export_audit on audit_logs; drop function reject_worklog_export_audit()');
    }
  } finally { await context.close(); }
}
