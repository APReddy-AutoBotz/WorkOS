import assert from 'node:assert/strict';

export async function verifyMarginPages(page, portfolio, coverage, setAccess, visible) {
  const button = name => portfolio.getByRole('button', {name, exact:true});
  const previous = button('Previous engagements');
  const next = button('Next engagements');
  const table = portfolio.getByRole('table', {name:/Latest retained margins/});
  async function rows(number) {
    const heading = portfolio.getByRole('heading', {name:new RegExp('Page ' + number + ' ·')});
    await heading.waitFor();
    await coverage.waitFor();
    assert.equal(await portfolio.getByText('Portfolio totals unavailable.', {exact:false}).count(), 1);
    const names = await table.locator('tbody tr td:first-child').allTextContents();
    assert.equal(names.length, Math.min(50, visible - (number - 1) * 50));
    return names;
  }
  const middle = await rows(2);
  await button('Back to page controls').press('Enter');
  assert.ok(await portfolio.getByRole('heading', {name:/Page 2 ·/}).evaluate(node => node === document.activeElement));
  await next.press('Enter');
  const last = await rows(3);
  assert.ok(last.includes('Synthetic portfolio 200'));
  assert.equal(await next.count(), 0);
  const size = page.viewportSize();
  await page.setViewportSize({width:375, height:840});
  await setAccess(false);
  await page.keyboard.press('Tab');
  assert.ok(await previous.evaluate(node => node === document.activeElement));
  await page.keyboard.press('Enter');
  const retry = button('Retry previous engagements');
  await retry.waitFor();
  await page.waitForFunction(node => node === document.activeElement, await retry.elementHandle());
  assert.equal(await portfolio.locator('table, dl').count(), 0);
  assert.equal(await coverage.count(), 0);
  await setAccess(true);
  await page.keyboard.press('Enter');
  await page.setViewportSize(size);
  assert.deepEqual(await rows(2), middle);
  await previous.press('Enter');
  const first = await rows(1);
  assert.equal(new Set([...first, ...middle, ...last]).size, visible);
  assert.equal(await previous.count(), 0);
  try {
    for (const width of [320, 375]) {
      await page.setViewportSize({width, height:840});
      const compact = portfolio.locator('dl[aria-label="retained margins"]');
      await compact.getByText(/Base revision 1 .* Rate revision 1/).waitFor();
      assert.equal(await table.count(), 0);
      assert.deepEqual(await compact.locator('dt').evaluateAll(nodes => nodes.map(node => node.firstChild.textContent)), first);
      assert.ok(await portfolio.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth));
      const wide = portfolio.getByRole('checkbox', {name:'Use wide retained margins table'});
      await wide.press('Space');
      assert.deepEqual(await rows(1), first);
      await wide.press('Space');
    }
  } finally {
    await page.setViewportSize(size);
  }
  await next.press('Enter');
  assert.deepEqual(await rows(2), middle);
  await portfolio.getByLabel('Show organization-base currency').uncheck();
  assert.equal(await portfolio.locator('table, dl').count(), 0);
  assert.equal(await previous.count(), 0);
  await portfolio.getByLabel('Show organization-base currency').check();
  console.log('Margin portfolio passed forward, refused return, retry, previous and filter reset for', visible, 'visible engagements.');
}
