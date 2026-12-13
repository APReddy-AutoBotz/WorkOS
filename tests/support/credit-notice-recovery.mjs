import assert from 'node:assert/strict';

export async function verifyCreditNoticeRecovery({ actor, engagement, batch, failure, invoiceRequest }) {
  const { p, errors, external } = actor;
  const ui = p.getByRole('region', { name: 'Invoice notification recovery' });
  const source = ui.getByLabel('Invoice recovery batch', { exact: true });
  const reason = ui.getByLabel('Invoice recovery reason');
  const attempt = ui.getByRole('button', { name: 'Attempt invoice notice recovery' });
  const receipt = ui.getByRole('region', { name: 'Verified notice recovery receipt' });
  const prefix = '/api/v1/invoice-csv/';
  const writes = [];
  p.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith(prefix + 'notice-recoveries')) writes.push(r.postDataJSON());
  });
  const chooseCredit = async () => {
    await ui.getByLabel('Invoice recovery engagement').selectOption(engagement);
    await ui.getByRole('button', { name: 'Find credit recovery batches' }).click();
    await source.selectOption(batch);
    assert.match(await source.locator('option:checked').textContent(), /Credit .*Exported/);
  };
  const loadTarget = async () => {
    await ui.getByRole('button', { name: 'Load invoice recovery targets' }).click();
    await ui.getByLabel('Invoice recovery target').selectOption(failure);
    await ui.getByRole('region', { name: 'Selected notice' }).getByText(failure).waitFor();
  };
  const checkWidth = async () => assert(await ui.evaluate(el =>
    el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth + 1));
  await p.setViewportSize({ width: 375, height: 800 });
  await chooseCredit();
  await loadTarget();
  await reason.fill('Do not carry this reason to the invoice');
  await checkWidth();
  await ui.getByRole('button', { name: 'Load invoice recovery batches' }).click();
  await source.locator('option:checked').filter({ hasText: 'Choose batch' }).waitFor({ state: 'attached' });
  assert.equal(await reason.inputValue(), '');
  assert.equal(await attempt.isDisabled(), true);
  assert.equal(await source.locator('option[value="' + batch + '"]').count(), 0);
  await chooseCredit();
  await loadTarget();
  await reason.fill('Recover the original credit export notice');
  const committed = p.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith(prefix + 'notice-recoveries'));
  await attempt.press('Enter');
  const response = await committed;
  assert.equal(response.status(), 201, await response.text());
  const { recovery } = await response.json();
  assert.equal(recovery.batchId, batch);
  assert.equal(recovery.producerFailureId, failure);
  await receipt.getByText(recovery.requestId).waitFor();
  await checkWidth();

  await p.reload();
  await chooseCredit();
  await ui.getByText('Check a previous recovery', { exact: true }).press('Enter');
  const key = ui.getByLabel('Recovery request ID');
  const check = ui.getByRole('button', { name: 'Check recovery receipt' });
  await key.fill('invalid');
  assert.equal(await check.isDisabled(), true);
  await key.fill(invoiceRequest);
  await check.click();
  await ui.getByRole('status').filter({hasText: 'Receipt unavailable'}).waitFor();
  assert.equal(await receipt.count(), 0, 'A receipt for the invoice cannot verify its credit');
  await key.fill(recovery.requestId);
  await check.press('Enter');
  await receipt.getByText(failure).waitFor();
  await receipt.getByText(recovery.requestId).waitFor();
  await checkWidth();
  await ui.getByRole('button', { name: 'Load invoice recovery targets' }).click();
  await ui.getByText('No incomplete notices found for this batch.').waitFor();
  assert.equal(await receipt.count(), 0);
  assert.deepEqual(writes.map(x => x.requestId), [recovery.requestId]);
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
}
