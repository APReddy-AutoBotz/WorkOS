import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {parseCsv} from './csv-output-test.mjs';

export async function verifyClientMasterExport({pool,page,browserUrl,producerId,producer,reviewer,fixture}) {
  const {organizationId,legalEntityId,otherLegalEntityId,clientId}=fixture;
  const otherClient='synthetic-client-for-other-entity-export';
  const formulaLabel='=SYNTHETIC_CLIENT_FORMULA';
  await pool.query('update clients set name=$1 where id=$2',[formulaLabel,clientId]);
  await pool.query(`insert into clients(id,name,status,organization_id,legal_entity_id)
    values ($1,'Synthetic client in alternate entity','Active',$2,$3)`,[otherClient,organizationId,otherLegalEntityId]);

  const grant=async (permission,enabled) => pool.query(`insert into role_permissions(role_name,permission_key,enabled)
    values ($1,$2,$3) on conflict(role_name,permission_key) do update set enabled=excluded.enabled`,
  [producer.session.role,permission,enabled]);
  const headers={Authorization:'Bearer '+producer.token,'X-Organization-Id':organizationId,'X-Legal-Entity-Id':legalEntityId,
    'Content-Type':'application/json'};
  const route='/api/reports/client-master/export';
  const send=(body={}, overrides={}) => fetch(browserUrl+route,{method:'POST',
    headers:{...headers,...overrides},body:JSON.stringify(body)});
  const audit=async () => (await pool.query(`select user_id,active_role,organization_id,legal_entity_id,operation_id,
      import_batch_id,new_value from audit_logs where user_id=$1 and action='Export Client Master'`,[producerId])).rows;
  const history=async () => (await pool.query("select id,total_rows from import_export_logs where channel='Client Master' and legal_entity_id=$1",[legalEntityId])).rows;

  await grant('reports.export',false);
  await grant('clients.view',true);
  assert.equal((await send()).status,403);
  await grant('reports.export',true);
  await grant('clients.view',false);
  assert.equal((await send()).status,403);
  await grant('clients.view',true);
  assert.equal((await send({rows:[otherClient]})).status,400);
  assert.equal((await send({}, {'X-Legal-Entity-Id':otherLegalEntityId})).status,403);
  assert.deepEqual(await audit(),[]);
  assert.deepEqual(await history(),[]);

  const list=await fetch(browserUrl+'/api/clients',{headers});
  assert.equal(list.status,200);
  const visible=(await list.json()).map(row=>row.id);
  assert.ok(visible.includes(clientId));
  assert.ok(!visible.includes(otherClient));
  const downloads=[];
  await page.goto(browserUrl+'/reports/center',{waitUntil:'networkidle'});
  const reportsButton=page.getByRole('heading',{name:'Client Master Export',exact:true})
    .locator('xpath=ancestor::div[button][1]').getByRole('button',{name:'Download Client Master Export CSV',exact:true});
  const checkDownload=async button => {
    const [response,file]=await Promise.all([
      page.waitForResponse(response=>new URL(response.url()).pathname===route),
      page.waitForEvent('download'),
      button.click(),
    ]).catch(async error => {
      const status=await page.getByRole('status').allTextContents();
      throw new Error('Client Master download did not complete at '+new URL(page.url()).pathname+
        (status.length ? ': '+status.join(' | ') : ''),{cause:error});
    });
    assert.equal(response.status(),200);
    const result=await response.json();
    const bytes=await readFile(await file.path());
    assert.equal(file.suggestedFilename(),result.fileName);
    assert.deepEqual(bytes,Buffer.from(result.csv));
    const [columns,...rows]=parseCsv(result.csv);
    assert.deepEqual(columns,['id','name','industry','accountOwnerId','countryDirectorIds','status','createdAt','updatedAt']);
    assert.deepEqual(rows.map(row=>row[0]),visible);
    assert.equal(rows.find(row=>row[0]===clientId)[1],"'"+formulaLabel);
    assert.equal(result.recordCount,rows.length);
    const receipt=(await audit()).find(row=>row.operation_id===response.headers()['x-operation-id']);
    assert.equal(receipt.new_value.sha256,createHash('sha256').update(bytes).digest('hex'));
    assert.equal(receipt.new_value.generatedAt,result.generatedAt);
    assert.equal(receipt.new_value.sourceDate,result.sourceDate);
    assert.deepEqual(receipt.new_value.filters,{roster:'scoped client directory'});
    assert.deepEqual([receipt.user_id,receipt.active_role,receipt.organization_id,receipt.legal_entity_id],
      [producerId,producer.session.role,organizationId,legalEntityId]);
    assert.ok((await history()).some(row=>row.id===receipt.import_batch_id && row.total_rows===result.recordCount));
    downloads.push(file);
    return result.csv;
  };
  const reportsCsv=await checkDownload(reportsButton);
  await page.goto(browserUrl+'/import-export',{waitUntil:'networkidle'});
  await page.getByRole('button',{name:'Data Exports',exact:true}).click();
  const importExportButton=page.getByTitle('Download Client Master Export',{exact:true});
  assert.equal(await checkDownload(importExportButton),reportsCsv);
  assert.equal((await audit()).length,2);
  assert.equal((await history()).length,2);

  const alternate=await send({}, {Authorization:'Bearer '+reviewer.token,'X-Legal-Entity-Id':otherLegalEntityId});
  assert.equal(alternate.status,200);
  const [, ...alternateRows]=parseCsv((await alternate.json()).csv);
  assert.deepEqual(alternateRows.map(row=>row[0]),[otherClient]);

  await pool.query(`create function reject_client_master_export_audit() returns trigger language plpgsql as $$
    begin raise exception 'Synthetic audit refusal'; end $$;
    create trigger reject_client_master_export_audit before insert on audit_logs for each row
    when (new.action='Export Client Master') execute function reject_client_master_export_audit()`);
  page.on('download',file=>downloads.push(file));
  try {
    const failed=page.waitForResponse(response=>new URL(response.url()).pathname===route);
    await importExportButton.click();
    const response=await failed;
    assert.equal(response.status(),503);
    assert.equal(Object.hasOwn(await response.json(),'csv'),false);
    await page.getByRole('alert').filter({hasText:'Export could not be confirmed. Check your access and export history before retrying.'}).waitFor();
    assert.equal(downloads.length,2);
    assert.equal((await audit()).length,2);
    assert.equal((await history()).length,2);
  } finally {
    await pool.query('drop trigger reject_client_master_export_audit on audit_logs; drop function reject_client_master_export_audit()');
  }
}
