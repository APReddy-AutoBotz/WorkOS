import assert from 'node:assert/strict';

export async function verifyLostClosure({ admin, controls, periodReview, periodWrites, closePeriod, reasonField }) {
  const periodRoute = '**/api/v1/organization-setup/financial-periods/synthetic-category-current/transitions';
  await admin.route(periodRoute, async route => {
    const committed = await route.fetch();
    assert.equal(committed.status(), 200);
    assert.equal((await committed.json()).period.status, 'Closed');
    await route.abort('connectionreset');
  }, { times: 1 });
  await periodReview.getByRole('button',{name:'Confirm permanent closure'}).click();
  await controls.getByRole('status').filter({hasText:/verify|confirmed/i}).waitFor();
  const verifyPeriod = controls.getByRole('button',{name:'Check current period'});
  assert.equal(await verifyPeriod.count(), 1, 'Keep an interrupted closure available for read-only verification');
  const outcome = controls.getByRole('region',{name:'Financial period verification'});
  const inspectUrl = '**/api/v1/organization-setup/financial-periods?date=*';
  const expectedRevision = periodWrites.at(-1).expectedRevision;
  await outcome.getByText('Approval Closed · revision ' + expectedRevision).waitFor();
  await outcome.getByText('Unverified').waitFor();
  const guarded = () => admin.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable:true })));
  assert.equal(await guarded(), true, 'an unconfirmed closure remains protected after a cancelled scope switch');
  await admin.getByRole('link',{name:'Edit organization profile'}).click();
  const departure = admin.getByRole('dialog',{name:'Leave financial period controls?'});
  await departure.getByText(/period change still needs verification/).waitFor();
  assert.ok(await departure.evaluate(el => el.scrollWidth <= el.clientWidth && el.offsetWidth <= innerWidth));
  await departure.getByRole('button',{name:'Keep editing'}).click();
  assert.equal(periodWrites.length, 3);
  assert.equal(await closePeriod.count(), 0);
  await admin.route(inspectUrl, route => route.abort('failed'), { times: 1 });
  await verifyPeriod.press('Enter');
  await controls.getByText(/Unable to verify this period/).waitFor();
  const checkReading = async (patch, text) => {
    await admin.route(inspectUrl, async route => {
      const response = await route.fetch();
      const json = await response.json();
      const item = json.periods.find(p => p.id === 'synthetic-category-current');
      assert.equal(item.status, 'Closed');
      assert.equal(item.revision, expectedRevision + 1);
      patch(json, item);
      await route.fulfill({response, json});
    }, { times: 1 });
    await verifyPeriod.click();
    await controls.getByRole('status').filter({hasText:text}).waitFor();
    assert.equal(await reasonField.count(), 0);
    assert.equal(periodWrites.length, 3);
  };
  await checkReading((_, item) => { item.status='Approval Closed'; item.revision--; }, /revision is unchanged/);
  await checkReading((_, item) => { item.revision++; }, /period changed since inspection/);
  await checkReading(json => { json.ownerKey='0'.repeat(64); }, /Unable to verify this period/);
  await outcome.getByText('Unverified').waitFor();
  await checkReading((_, item) => { item.code='another-period'; }, /Unable to verify this period/);
  await outcome.getByText('Unverified').waitFor();
  await verifyPeriod.press('Enter');
  await controls.getByText(/status and revision match the requested change/).waitFor();
  assert.equal(await outcome.getByText('Closed · revision ' + (expectedRevision + 1),{exact:true}).count(), 2);
  assert.ok(await outcome.evaluate(el=>el.scrollWidth<=el.clientWidth + 1 && el.getBoundingClientRect().right<=innerWidth + 1));
  await outcome.getByRole('button',{name:'Return to inspection'}).click();
  assert.equal(await guarded(), false, 'dismissing the check releases protection');
  await controls.getByRole('button', {name:'Inspect reporting periods'}).click();
  await controls.getByLabel('Reporting period',{exact:true}).selectOption('synthetic-category-current');
  await controls.getByText('Closed · revision ' + (expectedRevision + 1),{exact:false}).waitFor();
  assert.equal(await closePeriod.count(),0);
  console.log('Financial closure verified at 375 px after interrupted POST and GET, mismatched records and one permanent transition.');
}

export async function verifyConcurrentClosure({ admin, controls, periodReview, today, errors }) {
  const other = await admin.context().newPage();
  other.on('pageerror', e => errors.push(e.stack ?? e.message));
  try {
    await other.goto(admin.url());
    const panel = other.getByRole('region', { name: 'Financial period controls' });
    await panel.getByLabel('Reporting date').fill(today);
    await panel.getByRole('button', {name:'Inspect reporting periods'}).click();
    await panel.getByLabel('Reporting period', {exact:true}).selectOption('synthetic-category-current');
    await panel.getByLabel('Financial transition reason').fill('Independent closure in another tab');
    await panel.getByRole('button',{name:'Permanently close period'}).click();
    await other.getByRole('dialog').getByRole('button',{name:'Confirm permanent closure'}).click();
    await panel.getByText(/is now Closed/).waitFor();

    const refused = admin.waitForResponse(r => r.url().endsWith('/synthetic-category-current/transitions'));
    await periodReview.getByRole('button',{name:'Confirm permanent closure'}).click();
    assert.equal((await refused).status(),409);
    const outcome = controls.getByRole('region',{name:'Financial period verification'});
    await outcome.getByText(/The server refused this change/).waitFor();
    const check = outcome.getByRole('button',{name:'Check current period'});
    await check.click();
    await controls.getByText(/cannot identify the writer/).waitFor();
    await outcome.getByText(/The server refused this change/).waitFor();
    assert.equal(await controls.getByText(/is now Closed/).count(), 0);
    assert.equal(await controls.getByRole('button',{name:'Permanently close period'}).count(), 0);

    await admin.route('**/api/v1/organization-setup/financial-periods?date=*', async route => {
      const response = await route.fetch();
      await admin.evaluate(() => window.dispatchEvent(new Event('workos:organization-scope-switch-requested')));
      await outcome.waitFor({state:'detached'});
      await route.fulfill({response});
    }, {times:1});
    const finished = admin.waitForResponse(r => r.url().includes('/financial-periods?date='));
    await check.click();
    await (await finished).finished();
    assert.equal(await controls.getByLabel('Reporting date').inputValue(), '');
    assert.equal(await outcome.count(), 0);
    assert.equal(await controls.getByText(/cannot identify the writer/).count(), 0);
    console.log('Financial period stale closure preserved refusal and discarded a delayed response after scope change.');
  } finally {
    await other.close();
  }
}
