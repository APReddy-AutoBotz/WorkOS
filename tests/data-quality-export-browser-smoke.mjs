import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import {withImportAuditJourney,journeyFixture} from './support/import-audit-journey.mjs';

await withImportAuditJourney(async ({pool,browserUrl,producerId,producer}) => {
  await pool.query(`insert into employees
    (id,employee_id,name,email,designation,department,country,primary_country_director_id,status,organization_id,legal_entity_id)
    select 'quality-'||n,'SYNTHETIC-'||n,'Synthetic shared name','quality-'||n||'@example.test',
      'Consultant','Delivery','US','director-journey','Active',$1,$2 from generate_series(1,70) n`,
    [journeyFixture.organizationId,journeyFixture.legalEntityId]);
  const browser = await chromium.launch({headless:true});
  try {
    const page = await browser.newPage({acceptDownloads:true});
    await page.addInitScript(({token,session,scope}) => {
      sessionStorage.setItem('workos_api_token',token);
      sessionStorage.setItem('workos_session',JSON.stringify(session));
      sessionStorage.setItem('workos_organization_scope',JSON.stringify(scope));
    },producer);
    const downloads = [];
    page.on('download',download => downloads.push(download));
    const reportPage = number => page.waitForResponse(response =>
      new URL(response.url()).pathname === '/api/reports/data-quality' &&
      new URL(response.url()).searchParams.get('page') === String(number));
    const firstResponse = reportPage(1);
    await page.goto(browserUrl+'/reports/data-quality');
    const first = await (await firstResponse).json();
    assert.equal(first.issues.length,200);
    assert.ok(first.issueCount > 200 && first.issueCount <= 400);
    const [next] = await Promise.all([reportPage(2),page.getByRole('button',{name:'Next page'}).click()]);
    const second = await next.json();
    assert.equal(second.score,first.score);
    assert.deepEqual(second.byType,first.byType);
    assert.equal(second.totalRecords,first.totalRecords);
    assert.equal(second.issueCount,first.issueCount);
    const headers = {Authorization:'Bearer '+producer.token,'X-Organization-Id':journeyFixture.organizationId,
      'X-Legal-Entity-Id':journeyFixture.legalEntityId};
    const reportUrl = browserUrl+'/api/reports/data-quality?page=';
    assert.equal((await fetch(reportUrl+'0',{headers})).status,400);
    const beyond = await fetch(reportUrl+'3',{headers});
    assert.equal(beyond.status,200);
    const empty = await beyond.json();
    assert.deepEqual(empty.issues,[]);
    assert.equal(empty.issueCount,first.issueCount);
    const dashboard = await fetch(browserUrl+'/api/reports/dashboard',{headers});
    assert.equal(dashboard.status,200);
    const {dataQuality} = await dashboard.json();
    assert.deepEqual(dataQuality.issues,[]);
    assert.equal(dataQuality.issueCount,first.issueCount);
    assert.deepEqual(dataQuality.byType,first.byType);
    const commandCenter = await fetch(browserUrl+'/api/reports/workforce-command-center',{headers});
    assert.equal(commandCenter.status,200);
    const overview = await commandCenter.json();
    assert.equal(overview.dataConfidenceScore,first.score);
    assert.deepEqual(overview.topRisks.filter(risk => risk.severity === 'Warning').map(risk => risk.riskType),
      first.issues.slice(0,4).map(issue => issue.issue_type));
    assert.equal((await fetch(reportUrl+'2',{headers:{...headers,'X-Legal-Entity-Id':journeyFixture.otherLegalEntityId}})).status,403);
    const keys = [...first.issues,...second.issues].map(row => JSON.stringify([row.entity_type,row.entity_id,row.issue_type]));
    assert.equal(keys.length,first.issueCount);
    assert.equal(new Set(keys).size,keys.length);
    await page.getByText('Page 2',{exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Next page'}).isDisabled(),true);
    const [previous] = await Promise.all([reportPage(1),page.getByRole('button',{name:'Previous page'}).click()]);
    assert.deepEqual((await previous.json()).issues,first.issues);
    const button = page.getByRole('button',{name:'Export CSV',exact:true});
    await button.waitFor();
    await pool.query('update employees set name=$1 where id=$2',['Synthetic refreshed export name',journeyFixture.managerId]);
    const [download] = await Promise.all([page.waitForEvent('download'),button.click()]);
    const bytes = await readFile(await download.path());
    assert.match(bytes.toString('utf8'),/Synthetic refreshed export name/);
    const receipts = await pool.query("select new_value from audit_logs where action='Export Data Quality' and user_id=$1",[producerId]);
    assert.equal(receipts.rowCount,1);
    assert.equal(receipts.rows[0].new_value.issueCount,first.issueCount);
    assert.equal(receipts.rows[0].new_value.sha256,createHash('sha256').update(bytes).digest('hex'));
    await pool.query("update role_permissions set enabled=false where role_name=$1 and permission_key='reports.export'",[producer.session.role]);
    await button.click();
    await page.getByText('The export could not be confirmed. Check your access and try again.',{exact:true}).waitFor();
    assert.equal(downloads.length,1);
  } finally {
    await browser.close();
  }
});
console.log('Data Quality exports current scoped rows, matches downloaded bytes to the audit, and withholds files after permission revocation.');
