import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {parseCsv} from './csv-output-test.mjs';

const sources=['time_and_materials','milestone','fixed-fee','retainer','service-units','service-periods'];
export const portfolioReportGrants=['commercial.contracts.view','commercial.tm_billing.view','commercial.invoice_drafts.view',
  'commercial.invoice_export.view','employees.view','notifications.view','commercial.milestone_billing.view',
  'commercial.fixed_fee_reconciliation.view','commercial.retainer_reconciliation.view',
  'commercial.service_unit_reconciliation.view','commercial.service_period_reconciliation.view','reports.export'];

export async function verifyCrossModelReconciliation({pool, apiRequest, executive, createContext, fixtureUrl, today}) {
  const path='/api/v1/invoice-drafts/reconciliation/portfolio';
  const filters={start:'2000-01-01',end:today,source:'all'};
  const read=(source,options={})=>apiRequest(path+'?'+new URLSearchParams({...filters,source,forExport:'true'}),
    {identity:executive,...options});
  const grant=async permission=>(await pool.query(
    'insert into user_permission_grants(user_id,permission_key) values($1,$2) on conflict do nothing returning permission_key',
    [executive.id,permission])).rowCount>0;
  const added=[];
  let viewer;
  try {
    const lastGrant='commercial.service_period_reconciliation.view';
    for (const permission of portfolioReportGrants.filter(key=>key!==lastGrant)) if (await grant(permission)) added.push(permission);
    assert.equal((await read('all')).status,403);
    assert.equal(await grant(lastGrant),true);
    added.push(lastGrant);
    assert.equal((await read('all',{headers:{'x-legal-entity-id':'unassigned-cross-model-test'}})).status,403);
    const individual=[];
    for (const source of sources) {
      const result=await read(source);
      assert.equal(result.status,200,JSON.stringify(result.body));
      individual.push(result.body);
    }
    const result=await read('all');
    assert.equal(result.status,200,JSON.stringify(result.body));
    const combined=result.body;
    assert.equal(combined.source,'all');
    const expected=(field)=>individual.flatMap(report=>report[field].map(row=>({...row,billingSource:report.source})));
    assert.deepEqual(combined.controls,expected('controls'));
    assert.deepEqual(combined.totals,expected('totals'));
    assert.ok(new Set(combined.totals.map(row=>row.billingSource)).size>=4);
    assert.ok(combined.totals.some(row=>row.billingSource==='retainer'&&row.status==='Confirmed credits'));
    assert.equal(combined.exceptionCount,individual.reduce((count, report)=>count+report.exceptionCount,0));
    assert.equal(combined.exceptionCount,0);

    const command={...filters,expectedOwnerKey:combined.ownerKey,expectedReportToken:combined.reportToken,
      requestId:randomUUID(),reason:'Reconcile all visible billing sources'};
    const send=body=>apiRequest(path+'/exports',{identity:executive,method:'POST',body});
    assert.equal((await send({...command,expectedReportToken:individual[2].reportToken})).status,409);
    viewer=await createContext(executive,portfolioReportGrants);
    const {page}=viewer;
    await page.goto(fixtureUrl);
    const report=page.getByRole('region',{name:'Billing reconciliation'});
    await report.getByLabel('Eligible from').fill(filters.start);
    await report.getByLabel('Eligible through').fill(filters.end);
    await report.getByLabel('Portfolio sources').selectOption('all');
    const [loaded]=await Promise.all([
      page.waitForResponse(response=>new URL(response.url()).pathname===path&&response.request().method()==='GET'),
      report.getByRole('button',{name:'Load portfolio reconciliation'}).click(),
    ]);
    assert.equal(loaded.status(),200,await loaded.text());
    const {summary}=await loaded.json();
    assert.equal(summary.length,new Set(combined.totals.map(row=>row.billingSource+'/'+row.currency)).size);
    await report.getByText('Control totals and register states',{exact:true}).click();
    const table=report.getByRole('table',{name:'Portfolio billing control totals'});
    await table.getByRole('columnheader',{name:'Billing source'}).waitFor();
    await table.getByRole('cell',{name:'Retainer periods',exact:true}).first().waitFor();
    await report.getByLabel('Portfolio export reason').fill('Verify all billing sources in one audited CSV');
    const [exported,download]=await Promise.all([
      page.waitForResponse(response=>new URL(response.url()).pathname===path+'/exports'&&response.request().method()==='POST'),
      page.waitForEvent('download'),
      report.getByRole('button',{name:'Download audited portfolio CSV'}).click(),
    ]);
    assert.equal(exported.status(),201,await exported.text());
    const receipt=await exported.json();
    const bytes=await readFile(await download.path());
    assert.deepEqual(bytes,Buffer.from(receipt.csv));
    assert.equal(createHash('sha256').update(bytes).digest('hex'),receipt.sha256);
    assert.ok(receipt.csv.endsWith('\r\n'));
    const [columns,...records]=parseCsv(receipt.csv.slice(0,-2).replaceAll('\r\n','\n'));
    const model=columns.indexOf('billing_source'), total=columns.indexOf('boundary_or_status');
    assert.ok(model>=0 && total>=0);
    assert.ok(records.some(row=>row[model]==='retainer'&&row[total]==='Confirmed credits'));
    assert.ok(records.some(row=>row[model]==='service-periods'&&row[total]==='Confirmed line'));
    assert.ok(records.every(row=>row.length===columns.length));
    const {rows:[audit]}=await pool.query(
      "select user_id,new_value from audit_logs where entity_id=$1 and action='Export Portfolio Billing Reconciliation'",[receipt.requestId]);
    assert.equal(audit.user_id,executive.id);
    assert.equal(audit.new_value.source,'all');
    assert.equal(audit.new_value.artifactSha256,receipt.sha256);
    await pool.query('delete from user_permission_grants where user_id=$1 and permission_key=$2',[executive.id,lastGrant]);
    assert.equal((await read('all')).status,403);
    assert.equal((await send(command)).status,403);
    assert.equal((await pool.query('select id from audit_logs where entity_id=$1',[command.requestId])).rowCount,0);
    console.log('Cross-model reconciliation preserved source and currency boundaries and required all grants for the audited browser export.');
  } finally {
    try { await viewer?.context.close(); }
    finally {
      await pool.query('delete from user_permission_grants where user_id=$1 and permission_key=any($2::text[])',
        [executive.id,added]);
    }
  }
}
