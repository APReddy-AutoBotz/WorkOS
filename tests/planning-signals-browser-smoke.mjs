import assert from 'node:assert/strict';
import {chromium} from 'playwright';

const browser = await chromium.launch({headless:true,
  ...(process.env.WORKOS_CHROMIUM_PATH ? {executablePath:process.env.WORKOS_CHROMIUM_PATH} : {})});
try {
  const page = await browser.newPage();
  await page.goto((process.env.WORKOS_BROWSER_BASE_URL || 'http://127.0.0.1:4177') + '/tests/fixtures/planning-signals.html');
  const day = offset => new Date(Date.UTC(2028,1,28+offset)).toISOString().slice(0,10);
  const offsets = [46,45,44,42,40,30,20,10,5,2,1,0,-1,null];
  const rows = offsets.map((offset,index) => ({
    employeeId:String(index), employeeCode:'SYN-'+index, employeeName:'Synthetic resource '+index,
    department:'Planning', allocations:[], activeProjectCount:0, plannedUtilization:0,
    availabilityHours:index===0 ? null : index===1 ? 0 : 40, bench:true, underloaded:false, overloaded:false,
    rollOffDate:offset === null ? undefined : day(offset),
  }));
  await page.evaluate(report => window.showPlanningReport(report), {
    asOfDate:day(0),rows,summary:{people:14,averagePlanned:0,averageAvailabilityAdjustedCapacity:null,
      benchCount:14,overloadedCount:0,underloadedCount:0,rollOffSoonCount:11},
  });
  await page.getByText('Unavailable',{exact:true}).waitFor();
  const footprint = page.getByRole('region',{name:'Client planned hours'});
  assert.equal(await footprint.locator('time').getAttribute('datetime'),day(0));
  assert.equal(await footprint.locator('input[type=date]').count(),0);
  await footprint.getByText('Client deployment unavailable.').waitFor();
  await page.getByText('Annual hours unavailable',{exact:true}).waitFor();
  await page.getByText('0h available in 2028',{exact:true}).waitFor();
  await page.getByPlaceholder('Search resource').fill('unmatched search');
  await page.getByRole('button',{name:/Roll-offs in 45 days/}).click();
  const names = page.getByRole('link',{name:/^Synthetic resource /});
  const ordered = rows.slice(1,12).reverse().map(row => row.employeeName);
  await names.first().waitFor();
  assert.deepEqual(await names.allTextContents(),ordered.slice(0,10));
  await page.getByRole('button',{name:'Show more resources'}).click();
  assert.deepEqual(await names.allTextContents(),ordered);
  const highlights = page.getByRole('heading',{name:'Upcoming roll-offs'}).locator('../..').locator('..');
  assert.deepEqual(await highlights.locator('button p:first-child').allTextContents(),ordered.slice(0,8));
  await page.evaluate(() => {
    sessionStorage.setItem('workos_session',JSON.stringify({id:'planner',employeeId:'planner',role:'Admin',permissionRole:'Admin',
      permissions:['employees.view','reports.view_utilization','projects.view','allocations.view']}));
    sessionStorage.setItem('workos_organization_scope',JSON.stringify({organizationId:'org-a',legalEntityId:'entity-a'}));
    sessionStorage.setItem('workos_api_token','synthetic-planning-fixture');
  });
  const requests=[];
  await page.route('**/api/reports/dashboard/client-deployment?*',async route=>{
    requests.push(new URL(route.request().url()).search);
    await route.fulfill({json:{status:'available',hours:'2.50',topThreeShare:{displayPercent:'100'},
      clients:[{client:'Synthetic client',people:1,projects:1,hours:'2.50',billableHours:'1.25'}]}});
  });
  await page.reload();
  await page.evaluate(report=>window.showPlanningReport(report),{
    asOfDate:day(0),rows:[{...rows[0],plannedUtilization:null,activeProjectCount:null,rollOffDate:null,bench:false}],
    summary:{people:1,unavailableLoadCount:1,averagePlanned:null,averageAvailabilityAdjustedCapacity:null,
      benchCount:0,overloadedCount:0,underloadedCount:0,rollOffSoonCount:0},
  });
  await page.getByText('Load unavailable',{exact:true}).waitFor();
  await page.getByText('Planned percentage unavailable',{exact:true}).waitFor();
  await page.getByText('Project count unavailable',{exact:true}).waitFor();
  const clientRow=footprint.getByRole('row',{name:/Synthetic client/});
  await clientRow.waitFor();
  assert.deepEqual(await clientRow.locator('td').allTextContents(),['1','1','2.50','1.25']);
  assert.deepEqual(requests,['?date='+day(0)]);
  await page.evaluate(()=>window.dispatchEvent(new Event('workos:organization-scope-switch-requested')));
  await footprint.getByText('Client deployment unavailable.').waitFor();
  assert.equal(await clientRow.count(),0);
  console.log('Planning roll-off boundaries, report-relative ordering, highlights and complete drill-down passed.');
} finally {
  await browser.close();
}
