import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import {withImportAuditJourney,journeyFixture} from './support/import-audit-journey.mjs';

await withImportAuditJourney(async ({pool,browserUrl,producerId,producer}) => {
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
    await page.goto(browserUrl+'/reports/data-quality');
    const button = page.getByRole('button',{name:'Export CSV',exact:true});
    await button.waitFor();
    await pool.query('update employees set name=$1 where id=$2',['Synthetic refreshed export name',journeyFixture.managerId]);
    const [download] = await Promise.all([page.waitForEvent('download'),button.click()]);
    const bytes = await readFile(await download.path());
    assert.match(bytes.toString('utf8'),/Synthetic refreshed export name/);
    const receipts = await pool.query("select new_value from audit_logs where action='Export Data Quality' and user_id=$1",[producerId]);
    assert.equal(receipts.rowCount,1);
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
