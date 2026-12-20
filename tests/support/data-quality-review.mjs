import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

export async function verifyQualityPages(page, report) {
  const main = page.locator('#workspace-main');
  const size = main.getByRole('combobox', {name:'Rows per page'});
  const next = main.getByRole('button', {name:'Next page'});
  const visible = main.locator('tbody tr');
  await size.waitFor();
  assert.equal(await size.inputValue(), '25');
  const reads = [];
  const observe = request => {
    const url = new URL(request.url());
    if (url.pathname === '/api/reports/data-quality') reads.push(url.searchParams.get('page'));
  };
  page.on('request', observe);
  for (let start = 0; start < 200; start += 25) {
    if (start) await next.press('Enter');
    await main.getByText(`Rows ${start+1}–${start+25} of ${report.issueCount}`, {exact:true}).waitFor();
    if (start) assert.equal(await next.evaluate(el => document.activeElement === el), true);
    const owners = await visible.locator('[data-label="Owner"]').allTextContents();
    assert.deepEqual(owners, report.issues.slice(start,start+25).map(issue => issue.owner));
  }
  await size.selectOption('50');
  await main.getByText('Rows 151–200 of ' + report.issueCount).waitFor();
  await size.selectOption('100');
  await main.getByText('Rows 101–200 of ' + report.issueCount).waitFor();
  assert.deepEqual(reads, [], 'review the verified batch without additional requests');
  await size.selectOption('25');
  await main.getByRole('button', {name:'Last page'}).press('Enter');
  await main.getByText(`Page ${Math.ceil(report.issueCount/25)} of ${Math.ceil(report.issueCount/25)}`).waitFor();
  assert.equal(await visible.count(), report.issueCount % 25 || 25);
  assert.equal(await next.isDisabled(), true);
  assert.equal(await main.getByRole('button', {name:'Previous page'}).evaluate(el => document.activeElement === el), true);
  await main.getByRole('button', {name:'First page'}).press('Enter');
  await main.getByText('Rows 1–25 of ' + report.issueCount).waitFor();
  assert.deepEqual(reads, ['2','1']);
  page.off('request', observe);
  // Denial at a batch boundary cannot leave the old context visible or exportable.
  await page.route(url => url.pathname === '/api/reports/data-quality' && url.searchParams.get('page') === '2',
    route => route.fulfill({status:403,json:{error:'denied'}}), {times:1});
  await main.getByRole('button', {name:'Last page'}).click();
  await main.getByRole('alert').filter({hasText:'no longer have access'}).waitFor();
  assert.equal(await visible.count(), 0);
  assert.equal(await main.getByRole('button', {name:'Export CSV'}).count(), 0);
  await main.getByRole('button', {name:'Reload report'}).press('Enter');
  await main.getByText(`Page ${Math.ceil(report.issueCount/25)} of ${Math.ceil(report.issueCount/25)}`).waitFor();
  await main.getByRole('button', {name:'First page'}).click();
  await main.getByText('Rows 1–25 of ' + report.issueCount).waitFor();
  const scope = await page.evaluate(() => {
    const key = 'workos_organization_scope';
    const saved = sessionStorage.getItem(key);
    sessionStorage.setItem(key, JSON.stringify({...JSON.parse(saved), legalEntityId:'changed'}));
    return saved;
  });
  await next.click();
  await main.getByRole('alert').filter({hasText:'Workspace access changed'}).waitFor();
  assert.equal(await visible.count(), 0);
  assert.equal(await main.getByRole('button', {name:'Export CSV'}).count(), 0);
  await page.evaluate(value => sessionStorage.setItem('workos_organization_scope', value), scope);
  await main.getByRole('button', {name:'Reload report'}).click();
  await size.selectOption('200');
  await main.getByText('Rows 1–200 of ' + report.issueCount).waitFor();
}

export async function verifyQualityReview(page, report) {
  const main = page.locator('#workspace-main');
  const filter = main.getByRole('combobox', {name:'Issue type'});
  const refresh = main.getByRole('button', {name:'Refresh', exact:true});
  const retry = main.getByRole('button', {name:'Reload report'});
  const download = main.getByRole('button', {name:'Export CSV'});
  const endpoint = url => url.pathname === '/api/reports/data-quality' && url.searchParams.has('page');
  const flush = () => page.evaluate(() => new Promise(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await filter.waitFor();
  for (const width of [320,390,720,1024,1440]) {
    await page.setViewportSize({width, height:844});
    await flush();
    const overflow = await page.evaluate(() => {
      const fields = [...document.querySelector('#workspace-main').querySelectorAll('select, a, button, tbody td, summary')];
      return fields.filter(el => {
        const rect = el.getBoundingClientRect();
        if (!rect.width) return false;
        if (rect.left < -1 || rect.right > innerWidth + 1) return true;
        for (let parent = el.parentElement; parent; parent = parent.parentElement) {
          if (getComputedStyle(parent).overflowX === 'visible') continue;
          const bounds = parent.getBoundingClientRect();
          if (rect.right > bounds.right + 1 || rect.left < bounds.left - 1) return true;
        }
        return false;
      }).map(el => el.tagName);
    });
    assert.deepEqual(overflow, [], 'all exception cells and controls fit at ' + width);
  }
  await page.setViewportSize({width:390,height:844});

  await main.getByRole('button', {name:'Back to filters and pages'}).click();
  assert.equal(await filter.evaluate(el => document.activeElement === el), true);
  const common = Object.entries(report.byType).sort((a,b) => b[1] - a[1])[0];
  await main.getByRole('button', {name:common[0] + ' ' + common[1], exact:true}).click();
  await main.getByText(common[1] + ' of ' + common[1] + ' rows', {exact:true}).waitFor();
  assert.equal(await filter.inputValue(), common[0]);
  assert.equal(await filter.evaluate(el => document.activeElement === el), true);
  assert.equal(await main.locator('tbody tr').count(), common[1]);
  await page.clock.install();
  for (const timeout of [false,true]) {
    let held;
    await page.route(endpoint, route => { held = route; }, {times:1});
    await refresh.click();
    await main.getByText('Checking data quality…', {exact:true}).waitFor();
    await page.clock.fastForward(5000);
    const stop = main.getByRole('button',{name:'Stop waiting'});
    await stop.waitFor();
    assert.equal(await download.count(),0);
    assert.equal(await main.locator('tbody tr').count(),0);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true);
    if (timeout) {
      await page.clock.fastForward(55000);
      await main.getByRole('alert').filter({hasText:'took too long'}).waitFor();
    } else {
      await stop.press('Enter');
      await main.getByRole('status').filter({hasText:'Report check stopped'}).waitFor();
    }
    await retry.waitFor();
    assert.equal(await retry.evaluate(el=>document.activeElement===el),true);
    assert.equal(await download.count(),0);
    assert.equal(new URL(held.request().url()).searchParams.get('issueType'),common[0]);
    await retry.press('Enter');
    await filter.waitFor();
    await held.fulfill({status:403,json:{error:'late unavailable response'}});
    await flush();
    assert.equal(await filter.inputValue(),common[0]);
    assert.equal(await filter.evaluate(el=>document.activeElement===el),true);
    assert.equal(await main.getByRole('alert').count(),0);
    assert.equal(await main.locator('tbody tr').count(), common[1]);
  }
  const mismatched = {...report, issues:report.issues.slice(0, common[1])};
  mismatched.issues[0] = report.issues.find(row => row.issue_type !== common[0]);
  await page.route(endpoint, route => route.fulfill({json:mismatched}), {times:1});
  await refresh.click();
  await retry.waitFor();
  await retry.click();
  await main.getByText(common[1] + ' of ' + common[1] + ' rows', {exact:true}).waitFor();
  await filter.selectOption('');
  const all = main.getByText('Rows 1–200 of ' + report.issueCount, {exact:true});
  await all.waitFor();

  for (const [status, json] of [
    [200, {}],
    [200, {...report, issues:report.issues.slice(1)}],
    [200, {...report, issueCount:report.issueCount + 1}],
    [200, {...report, issues:[report.issues[1], ...report.issues.slice(1)]}],
    [503, {error:'private upstream diagnostic'}],
    [403, {error:'private upstream diagnostic'}],
  ]) {
    await page.route(endpoint, route => route.fulfill({status, json}), {times:1});
    await refresh.click();
    const error = main.getByRole('alert');
    await error.waitFor();
    assert.match(await error.innerText(), status === 403 ? /no longer have access/ : /could not verify/);
    assert.doesNotMatch(await main.innerText(), /private upstream|production data review|Open exceptions/i);
    assert.equal(await download.count(), 0);
    await retry.click();
    await all.waitFor();
  }

  const empty = {totalRecords:0, issueCount:0, byType:{}, score:100, generatedAt:report.generatedAt, issues:[]};
  await page.route(endpoint, route => route.fulfill({json:empty}), {times:1});
  await refresh.click();
  await main.getByText('Unavailable', {exact:true}).waitFor();
  assert.doesNotMatch(await main.innerText(), /100%|ready for production/i);
  await refresh.click();
  await all.waitFor();

  const file = {fileName:'data-quality-report-2026-01-02.csv', generatedAt:'2026-01-02T12:00:00Z',
    csv:'changed after generation', issueCount:1, sha256:'0'.repeat(64)};
  await page.route('**/api/reports/data-quality/export', route => route.fulfill({json:file}), {times:1});
  await download.click();
  await main.getByRole('alert').filter({hasText:'export could not be confirmed'}).waitFor();

  let sent = 0;
  const observe = request => {
    if (request.url().endsWith('/api/reports/data-quality/export')) sent++;
  };
  page.on('request', observe);
  const scope = await page.evaluate(() => {
    const current = sessionStorage.getItem('workos_organization_scope');
    sessionStorage.setItem('workos_organization_scope', JSON.stringify({...JSON.parse(current), legalEntityId:'changed'}));
    return current;
  });
  await download.click();
  await retry.waitFor();
  assert.equal(sent, 0);
  await page.evaluate(value => sessionStorage.setItem('workos_organization_scope', value), scope);
  page.off('request', observe);
  await retry.click();
  await all.waitFor();
  // A response that was valid when requested no longer belongs to the display.
  const validFile = {...file, sha256:createHash('sha256').update(file.csv).digest('hex')};
  await page.route('**/api/reports/data-quality/export', async route => {
    await page.evaluate(() => sessionStorage.removeItem('workos_organization_scope'));
    await route.fulfill({json:validFile});
  }, {times:1});
  await download.click();
  await retry.waitFor();
  await page.evaluate(value => sessionStorage.setItem('workos_organization_scope', value), scope);
  await retry.click();
  await all.waitFor();
  await page.setViewportSize({width:1280, height:900});
  console.log('Data Quality passed five widths, slow read cancellation, timeout, filter focus, invalid page and access recovery, empty scope, corrupted CSV and stale workspace checks.');
}
