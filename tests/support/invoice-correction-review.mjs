import assert from 'node:assert/strict';

// Exercise the same confirmation boundary in the historical and current invoice journeys.
export async function confirmCorrection(page, {title, action, reasonLabel, reason, evidence, narrow = false, panel = page, dismiss = 'Cancel'}) {
  const open = panel.getByRole('button', {name: title, exact: true});
  const dialog = page.getByRole('dialog', {name: title, exact: true});
  const cancel = dialog.getByRole('button', {name: dismiss, exact: true});
  // Routing uses the retained request reason. Only new requests have an editable reason.
  const reasonField = reasonLabel ? panel.getByLabel(reasonLabel, {exact: true}) : null;
  const viewport = page.viewportSize();
  const writes = [];
  const capture = request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname.includes('/invoice-csv/batches/')) {
      writes.push(request.url());
    }
  };
  page.on('request', capture);
  try {
    if (reasonField) {
      await reasonField.fill('  x ');
      assert.equal(await open.isDisabled(), true);
      await reasonField.fill(reason);
    }
    if (narrow) await page.setViewportSize({width: 390, height: 740});
    await open.click();
    await dialog.waitFor();
    assert.ok(await cancel.evaluate(node => node === document.activeElement), 'The safe action receives initial focus');
    for (const value of [reason, ...evidence]) await dialog.getByText(value, {exact: true}).waitFor();
    assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth), 'Review fits the dialog');
    await page.keyboard.press('Escape');
    await dialog.waitFor({state: 'hidden'});
    assert.ok(await open.evaluate(node => node === document.activeElement), 'Escape restores trigger focus');
    if (reasonField) assert.equal(await reasonField.inputValue(), reason);
    await open.press('Enter');
    await cancel.click();
    if (reasonField) assert.equal(await reasonField.inputValue(), reason);
    if (narrow && viewport) await page.setViewportSize(viewport);
    await open.click();
    await dialog.waitFor();
    assert.deepEqual(writes, [], 'Opening and cancelling must not write to the invoice');
    await dialog.getByRole('button', {name: action, exact: true}).click();
    await dialog.waitFor({state: 'hidden'});
  } finally {
    page.off('request', capture);
  }
}
