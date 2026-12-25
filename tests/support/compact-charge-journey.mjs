import assert from 'node:assert/strict';

export async function verifyCompactCharges(page, panel, fixedFee) {
  const originalSize = page.viewportSize();
  const balances = panel.getByRole('region', {name: 'Register balance table'});
  const controls = panel.getByRole('region', {name: 'Engagement control table'});
  const readRows = table => table.locator('tbody tr').evaluateAll(rows =>
    rows.map(row => Array.from(row.cells, cell => cell.textContent)));
  const expectedBalances = await readRows(balances);
  const expectedControls = await readRows(controls);
  assert.ok(expectedBalances.length && expectedControls.length);
  const wideBalances = panel.getByRole('checkbox', {name: 'Use wide balance table'});
  const wideControls = panel.getByRole('checkbox', {name: 'Use wide engagement control table'});
  const compactBalances = panel.locator('dl[aria-label="Register balances"]');
  const compactControls = panel.locator('dl[aria-label$="reconciliation controls"]');
  try {
    for (const width of [320, 375]) {
      await page.setViewportSize({width, height: 850});
      assert.ok(await compactBalances.isVisible() && await compactControls.isVisible());
      assert.equal(await panel.getByRole('table').count(), 0);
      assert.ok(await panel.evaluate(el => [el, ...el.querySelectorAll('dt, dd, dd *')].every(node =>
        node.scrollWidth <= node.clientWidth && node.getBoundingClientRect().right <= innerWidth)));
      const visible = block => block.locator(':scope > div').evaluateAll(nodes =>
        nodes.map(node => node.innerText.split(/\n+/)));
      assert.deepEqual(await visible(compactBalances), expectedBalances.map(
        ([currency, state, count, credits, gross, adjustments, net]) => [
          state, (fixedFee ? 'Installments ' : 'Charges ') + count, 'Credits ' + credits,
          'Net amount', currency + ' ' + net, 'Gross ' + gross, 'Credit amount ' + adjustments,
        ]));
      assert.deepEqual(await visible(compactControls), expectedControls.map(
        ([currency, name, expected, observed, net, exceptions]) => [
          name, 'Exceptions ' + exceptions, currency + ' ' + net,
          'Observed records ' + observed, 'Expected records ' + expected,
        ]));
      await wideBalances.press('Space');
      assert.ok(await balances.isVisible() && await compactControls.isVisible());
      assert.deepEqual(await readRows(balances), expectedBalances);
      await wideBalances.press('Space');
      await wideControls.press('Space');
      assert.ok(await compactBalances.isVisible() && await controls.isVisible());
      assert.deepEqual(await readRows(controls), expectedControls);
      await wideControls.press('Space');
    }
  } finally {
    await page.setViewportSize(originalSize);
  }
  assert.ok(await balances.isVisible() && await controls.isVisible());
  assert.equal(await panel.getByRole('checkbox').count(), 0);
}
