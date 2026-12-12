import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {parseCsv} from './csv-output-test.mjs';

const reports = [
  {resource:'employee-directory', directory:'/api/employees', title:'Resource Master Export',
    channel:'Employee Master', file:'employees.csv', roster:'scoped employee directory',
    permissions:['employees.view','projects.view','timesheets.submit']},
  {resource:'project-master', directory:'/api/projects', title:'Project Master Export',
    channel:'Project Master', file:'projects.csv', roster:'scoped project directory', permissions:['projects.view']},
  {resource:'allocation-matrix', directory:'/api/allocations', title:'Allocation Matrix',
    channel:'Allocation Matrix', file:'allocations.csv', roster:'scoped assignments',
    permissions:['projects.view','timesheets.submit']},
];
const reportPath = report => '/api/reports/'+report.resource+'/export';
const csvRows = csv => {
  const [keys,...rows] = parseCsv(csv);
  return rows.map(row => Object.fromEntries(keys.map((key,index) => [key,row[index]])));
};

async function seedCatalog(pool,fixture,producerId) {
  const {organizationId,legalEntityId,otherLegalEntityId,managerId,managerEmployeeId,clientId} = fixture;
  const worker='synthetic-catalog-worker', alternateWorker='synthetic-catalog-alternate-worker';
  const visible='synthetic-catalog-visible', hidden='synthetic-catalog-hidden', alternate='synthetic-catalog-alternate';
  await pool.query(`insert into employees(id,employee_id,name,email,designation,department,country,
      primary_country_director_id,status,joining_date,organization_id,legal_entity_id)
    values($1,'SYN-CATALOG-WORKER','=Synthetic Catalogue Worker','synthetic-catalog-worker@example.test','Consultant','Delivery',
      'US','director-journey','Active',date '2020-02-29',$3,$4),
      ($2,'SYN-CATALOG-OTHER','Synthetic catalogue alternate worker','synthetic-catalog-other@example.test','Consultant','Delivery',
        'US','director-journey','Active',date '2020-02-29',$3,$5)`,[worker,alternateWorker,organizationId,legalEntityId,otherLegalEntityId]);
  await pool.query(`insert into clients(id,name,status,organization_id,legal_entity_id)
    values('synthetic-catalog-alternate-client','Synthetic catalogue alternate client','Active',$1,$2)`,[organizationId,otherLegalEntityId]);
  await pool.query(`insert into projects(id,project_code,name,client_id,client,manager_id,manager_name,
      start_date,end_date,status,organization_id,legal_entity_id)
    values($1,'SYN-CATALOG-VISIBLE','Synthetic catalogue visible project',$4,'Synthetic catalogue client',$5,'Synthetic catalogue manager',
      '2000-01-01','2099-12-31','Active',$6,$7),
      ($2,'SYN-CATALOG-HIDDEN','Synthetic catalogue hidden project',$4,'Synthetic catalogue client',null,'',
       '2000-01-01','2099-12-31','Active',$6,$7),
      ($3,'SYN-CATALOG-OTHER','Synthetic catalogue alternate project','synthetic-catalog-alternate-client',
       'Synthetic catalogue alternate client',null,'','2000-01-01','2099-12-31','Active',$6,$8)`,
    [visible,hidden,alternate,clientId,managerId,organizationId,legalEntityId,otherLegalEntityId]);
  const visibleAssignment='synthetic-catalog-visible-assignment', hiddenAssignment='synthetic-catalog-hidden-assignment';
  const fixedAssignment='synthetic-catalog-fixed-assignment', alternateAssignment='synthetic-catalog-alternate-assignment';
  await pool.query(`insert into project_allocations(id,employee_id,project_id,percentage,fixed_hours,start_date,end_date,status,organization_id,legal_entity_id)
    values($1,$5,$7,10.5,null,'2000-01-01','2099-12-31','Active',$10,$11),
      ($2,$5,$8,49.5,null,'2000-01-01','2099-12-31','Active',$10,$11),
      ($3,$5,$7,0,12.125,'2001-03-01','2001-03-31','Completed',$10,$11),
      ($4,$6,$9,25,null,'2000-01-01','2099-12-31','Active',$10,$12)`,
    [visibleAssignment,hiddenAssignment,fixedAssignment,alternateAssignment,worker,alternateWorker,visible,hidden,alternate,
      organizationId,legalEntityId,otherLegalEntityId]);
  const {rows:[approved]}=await pool.query(`insert into timesheets
    (employee_id,week_ending,status,total_hours,billable_hours,organization_id,legal_entity_id)
    values($1,'2001-03-11','Approved',20,20,$2,$3) returning id`,[worker,organizationId,legalEntityId]);
  await pool.query(`insert into timesheet_entries(timesheet_id,project_id,work_type,work_date,hours,billable)
    values($1,$2,'Project Work','2001-03-07',4,true),($1,$3,'Project Work','2001-03-08',16,true)`,[approved.id,visible,hidden]);
  await pool.query('update users set employee_record_id=$1,employee_id=$2 where id=$3',[managerId,managerEmployeeId,producerId]);
  await pool.query(`insert into user_roles(user_id,role_id) select $1,id from roles where name='ProjectManager'
    on conflict do nothing`,[producerId]);
  await pool.query(`insert into role_permissions(role_name,permission_key,enabled)
    select role,permission,true from unnest(array['Admin','ProjectManager']) role,
      unnest(array['employees.view','projects.view','timesheets.submit','reports.export']) permission
    on conflict(role_name,permission_key) do update set enabled=true`);
  return {worker, alternateWorker, visible, hidden, alternate, visibleAssignment, hiddenAssignment, fixedAssignment, alternateAssignment};
}

export async function verifyCatalogDirectoryExports({pool,page,browserUrl,producerId,producer,reviewer,fixture}) {
  const {organizationId,legalEntityId,otherLegalEntityId} = fixture;
  const data=await seedCatalog(pool,fixture,producerId);
  const headers=(token,entity=legalEntityId)=>({Authorization:'Bearer '+token,'Content-Type':'application/json',
    'X-Organization-Id':organizationId,'X-Legal-Entity-Id':entity});
  const send=(report,token=producer.token,entity=legalEntityId,body={})=>fetch(browserUrl+reportPath(report),{
    method:'POST',headers:headers(token,entity),body:JSON.stringify(body),
  });
  const changePermission=(permission,enabled)=>pool.query(`update role_permissions set enabled=$1
    where role_name='Admin' and permission_key=$2`,[enabled,permission]);
  const countHistory=async ()=>(await pool.query(`select
    (select count(*)::int from import_export_logs where operation='Export' and channel=any($1::text[])) history,
    (select count(*)::int from audit_logs where action=any($2::text[])) audits`,
    [reports.map(report=>report.channel),reports.map(report=>'Export '+report.channel)])).rows[0];

  const initialHistory=await countHistory();
  for (const report of reports) {
    for (const permission of ['reports.export',...report.permissions]) {
      await changePermission(permission,false);
      try { assert.equal((await send(report)).status,403,report.resource+' requires '+permission); }
      finally { await changePermission(permission,true); }
    }
    assert.equal((await send(report,producer.token,legalEntityId,{rowIds:[data.alternate]})).status,400);
    assert.equal((await send(report,producer.token,otherLegalEntityId)).status,403);
  }
  assert.deepEqual(await countHistory(),initialHistory);

  const switched=await fetch(browserUrl+'/api/auth/switch-role',{
    method:'POST',headers:headers(producer.token),body:JSON.stringify({role:'ProjectManager'}),
  });
  assert.equal(switched.status,200,await switched.clone().text());
  const {token:managerToken}=await switched.json();
  const visibleIds=async (report,token,entity)=>{
    const listed=await fetch(browserUrl+report.directory,{headers:headers(token,entity)});
    assert.equal(listed.status,200);
    return (await listed.json()).map(row=>row.id);
  };
  const managerRows=[];
  for (const report of reports) {
    const response=await send(report,managerToken);
    assert.equal(response.status,200,await response.clone().text());
    const rows=csvRows((await response.json()).csv);
    assert.deepEqual(rows.map(row=>row.id),await visibleIds(report,managerToken));
    managerRows.push(rows);
    const alternate=await send(report,reviewer.token,otherLegalEntityId);
    assert.equal(alternate.status,200,await alternate.clone().text());
    assert.deepEqual(csvRows((await alternate.json()).csv).map(row=>row.id),
      [[data.alternateWorker],[data.alternate],[data.alternateAssignment]][reports.indexOf(report)]);
  }
  const worker=managerRows[0].find(row=>row.id===data.worker);
  assert.deepEqual([worker.plannedUtilization,worker.actualUtilization,worker.activeProjectCount],['','','']);
  const fixtureIds = rows => rows.map(row=>row.id).filter(id=>id.startsWith('synthetic-catalog-'));
  assert.deepEqual(fixtureIds(managerRows[1]),[data.visible]);
  assert.deepEqual(fixtureIds(managerRows[2]),[data.fixedAssignment,data.visibleAssignment]);
  assert.equal(managerRows[2].find(row=>row.id===data.fixedAssignment).fixedHours,'12.125');

  const readDownload=async (report,button)=>{
    const [response,file]=await Promise.all([
      page.waitForResponse(r=>new URL(r.url()).pathname===reportPath(report)),page.waitForEvent('download'),button.click(),
    ]).catch(error=>{ throw new Error(report.title+' failed at '+new URL(page.url()).pathname,{cause:error}); });
    assert.equal(response.status(),200,await response.text());
    const result=await response.json();
    const bytes=await readFile(await file.path());
    assert.equal(result.formatVersion,'workos.'+report.resource+'/1');
    assert.equal(file.suggestedFilename(),report.file);
    assert.equal(file.suggestedFilename(),result.fileName);
    assert.deepEqual(bytes,Buffer.from(result.csv));
    assert.equal(result.sha256,createHash('sha256').update(bytes).digest('hex'));
    const rows=csvRows(result.csv);
    assert.equal(result.recordCount,rows.length);
    assert.deepEqual(rows.map(row=>row.id),await visibleIds(report,producer.token));
    const {rows:[receipt]}=await pool.query(`select a.user_id,a.active_role,a.organization_id,a.legal_entity_id,a.new_value,h.total_rows,h.file_name
      from audit_logs a join import_export_logs h on h.id=a.import_batch_id
      where a.action=$1 and a.operation_id=$2`,['Export '+report.channel,response.headers()['x-operation-id']]);
    assert.deepEqual([receipt.user_id,receipt.active_role,receipt.organization_id,receipt.legal_entity_id],
      [producerId,'Admin',organizationId,legalEntityId]);
    assert.equal(receipt.total_rows,rows.length);
    assert.equal(receipt.file_name,result.fileName);
    assert.equal(receipt.new_value.sha256,result.sha256);
    assert.equal(receipt.new_value.sourceDate,result.sourceDate);
    assert.equal(receipt.new_value.generatedAt,result.generatedAt);
    assert.deepEqual(receipt.new_value.filters,{roster:report.roster});
    return result.csv;
  };

  await page.goto(browserUrl+'/reports/center',{waitUntil:'networkidle'});
  const downloads=[];
  for (const report of reports) {
    const button=page.getByRole('heading',{name:report.title,exact:true})
      .locator('xpath=ancestor::div[button][1]').getByRole('button',{name:'Download '+report.title+' CSV',exact:true});
    downloads.push(await readDownload(report,button));
  }
  const employee=csvRows(downloads[0]).find(row=>row.id===data.worker);
  assert.deepEqual([employee.name,employee.joiningDate,employee.plannedUtilization,employee.actualUtilization,employee.activeProjectCount],
    ["'=Synthetic Catalogue Worker",'2020-02-29','60','50','2']);
  assert.equal(csvRows(downloads[1]).find(row=>row.id===data.visible).startDate,'2000-01-01');
  assert.equal(csvRows(downloads[2]).find(row=>row.id===data.fixedAssignment).fixedHours,'12.125');

  await page.goto(browserUrl+'/import-export',{waitUntil:'networkidle'});
  await page.getByRole('button',{name:'Data Exports',exact:true}).click();
  const menuButton=report=>page.getByTitle('Download '+report.title,{exact:true});
  for (const [index,report] of reports.entries()) {
    assert.equal(await readDownload(report,menuButton(report)),downloads[index]);
  }

  const before=await countHistory();
  let unintended=0;
  const onDownload=()=>unintended++;
  page.on('download',onDownload);
  await pool.query(`create function reject_catalog_export_audit() returns trigger language plpgsql as $$
    begin raise exception 'Synthetic catalogue audit refusal'; end $$;
    create trigger reject_catalog_export_audit before insert on audit_logs for each row
    when (new.action in ('Export Employee Master','Export Project Master','Export Allocation Matrix'))
    execute function reject_catalog_export_audit()`);
  try {
    for (const report of reports) {
      const [failure]=await Promise.all([
        page.waitForResponse(r=>new URL(r.url()).pathname===reportPath(report)),menuButton(report).click(),
      ]);
      assert.equal(failure.status(),503);
      assert.equal(Object.hasOwn(await failure.json(),'csv'),false);
      await page.getByRole('alert').filter({hasText:'Export could not be confirmed. Check your access and export history before retrying.'}).waitFor();
    }
    assert.deepEqual(await countHistory(),before);
    assert.equal(unintended,0);
  } finally {
    page.off('download',onDownload);
    await pool.query('drop trigger reject_catalog_export_audit on audit_logs; drop function reject_catalog_export_audit()');
  }
}
