import assert from 'node:assert/strict';

export async function exerciseCatalogs({context, origin, pool}) {
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [], writes = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname.startsWith('/api/') && request.method() !== 'GET') writes.push([request.method(), url.pathname]);
  });
  try {
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      return /^https?:$/.test(url.protocol) && url.origin !== origin ? route.abort() : route.continue();
    });
    await page.route('**/api/catalogs/departments', route => route.fulfill({status:503, json:{error:'Unavailable'}}), {times:1});
    await page.goto(origin + '/tests/fixtures/settings-outcomes.html');
    const rules = page.getByLabel('Over-allocation Trigger (%)', {exact:true});
    await page.getByRole('alert').filter({hasText:/could not be loaded/i}).first().waitFor();
    assert.equal(await rules.count(), 1, 'A catalog failure cannot take business rules offline');
    const section = page.getByRole('region', {name:'Catalogs', exact:true});
    const button = name => section.getByRole('button', {name, exact:true});
    const current = section.getByRole('list', {name:'Active catalog records'});
    const search = section.getByRole('searchbox', {name:'Search catalog'});
    const dialog = page.getByRole('dialog');
    const nameField = dialog.getByRole('textbox', {name:'Name', exact:true});
    const confirm = name => dialog.getByRole('button', {name, exact:true});
    const pick = async name => {
      await button(name).click();
      await search.waitFor();
      assert.equal(await button(name).getAttribute('aria-pressed'), 'true');
    };
    const add = async (kind, name, field, value) => {
      const title = 'Add ' + kind;
      await button(title).click();
      await nameField.fill(name);
      if (field) await dialog.getByLabel(field, {exact:true}).fill(value);
      await confirm(title).evaluate(el => { el.click(); el.click(); });
      await section.getByText('Added “' + name + '” to the catalog.', {exact:true}).waitFor();
      await current.getByText(name, {exact:true}).waitFor();
    };
    const remove = async (kind, name, action = 'Retire') => {
      const title = action + ' ' + kind;
      await button(title + ' ' + name).click();
      await confirm(title).click();
      await section.getByText('Removed “' + name + '” from the active list.', {exact:true}).waitFor();
      assert.equal(await current.getByText(name, {exact:true}).count(), 0);
    };
    await rules.fill('119');
    await button('Reload catalog').click();
    await search.waitFor();
    assert.equal(await rules.inputValue(), '119');
    await button('Add department').press('Enter');
    assert(await nameField.evaluate(el => el === document.activeElement));
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'detached'});
    assert(await button('Add department').evaluate(el => el === document.activeElement));
    assert.equal(writes.length, 0);

    const department = 'Customer operations';
    await add('department', department);
    assert.deepEqual(writes, [['POST','/api/catalogs/departments']]);
    await button('Add department').click();
    await nameField.fill('   CUSTOMER OPERATIONS  ');
    assert(await confirm('Add department').isDisabled());
    await page.keyboard.press('Escape');

    await pick('Job roles');
    await add('job role', 'Service analyst', 'Department', department);
    await search.fill('OPERATIONS');
    await current.getByText('Service analyst', {exact:true}).waitFor();
    await search.fill('unmatched search');
    await section.getByText('No matching records.').waitFor();
    await pick('Departments');
    const activeRow = current.getByRole('listitem').filter({hasText:department});
    await activeRow.getByText('1 job role', {exact:true}).waitFor();
    for (const width of [1280, 768, 375, 320]) {
      await page.setViewportSize({width, height:860});
      await section.scrollIntoViewIfNeeded();
      assert(await section.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth),
        'Catalog must fit at ' + width);
    }
    await button('Retire department ' + department).press('Enter');
    assert(await confirm('Cancel').evaluate(el => el === document.activeElement));
    await confirm('Retire department').click();
    await section.getByText(/The server declined this removal/).waitFor();
    await activeRow.waitFor();
    assert.equal((await pool.query('select active from catalog_items where name=$1',[department])).rows[0].active, true);
    await pick('Job roles');
    await remove('job role', 'Service analyst');
    await pick('Departments');
    await remove('department', department);
    assert.equal((await pool.query('select active from catalog_items where name=$1',[department])).rows[0].active, false);

    await pick('Countries');
    await add('country', 'Example country');
    await remove('country', 'Example country');
    await pick('Industries');
    let lost = false;
    await page.route('**/api/catalogs/industries', async route => {
      if (route.request().method() === 'POST') {
        const response = await route.fetch();
        assert.equal(response.status(), 200);
        lost = true;
        return route.abort('failed');
      }
      if (lost) {
        lost = false;
        return route.fulfill({status:503, json:{error:'Synthetic refresh outage'}});
      }
      return route.continue();
    });
    const industry = 'Wholesale logistics';
    await button('Add industry').click();
    await nameField.fill(industry);
    await confirm('Add industry').click();
    await section.getByText(/could not be loaded after your change/).waitFor();
    assert.equal(await button('Add industry').count(), 0);
    await button('Reload catalog').click();
    await section.getByText(/The change could not be confirmed.*contains the record/).waitFor();
    await current.getByText(industry, {exact:true}).waitFor();
    assert.equal(writes.filter(([verb,path]) => verb === 'POST' && path.endsWith('/industries')).length, 1);
    await remove('industry', industry);

    await pick('area coordinators');
    await add('area coordinator', 'Synthetic owner', 'Region', 'Example region');
    await remove('area coordinator', 'Synthetic owner', 'Delete');
    assert.equal(await rules.inputValue(), '119');
    assert.equal(writes.length, 11);
    await button('Add area coordinator').click();
    await nameField.fill('Unsubmitted entry');
    await page.evaluate(() => window.dispatchEvent(new Event('workos:organization-scope-switch-requested')));
    await section.getByText(/Catalogs paused/).waitFor();
    assert.equal(await dialog.count(), 0);
    assert.equal(await section.getByRole('listitem').count(), 0);
    assert.equal(writes.length, 11);
    // HTTP success for a different ID is not an acknowledgement.
    await page.reload();
    await search.waitFor();
    await page.route('**/api/catalogs/departments', async route => {
      const data = route.request().postDataJSON();
      await route.fulfill({status:200, json:{...data, catalog_type:'departments', id:'other-record'}});
    }, {times:1});
    await button('Add department').click();
    await nameField.fill('Unconfirmed department');
    await confirm('Add department').click();
    await section.getByText(/The change could not be confirmed.*does not contain the record/).waitFor();
    assert.equal(await current.getByText('Unconfirmed department').count(), 0);

    // Hold the receipt after the real server commits. A scope switch must
    // close the modal and suppress both the stale success and the refresh.
    let release;
    const hold = new Promise(resolve => { release = resolve; });
    let recorded;
    const committed = new Promise(resolve => { recorded = resolve; });
    let refreshes = 0;
    await page.route('**/api/catalogs/departments', async route => {
      if (route.request().method() === 'GET') {
        refreshes++;
        return route.continue();
      }
      const response = await route.fetch();
      recorded(response.status());
      await hold;
      await route.fulfill({response});
    });
    await button('Add department').click();
    await nameField.fill('Previous session');
    await confirm('Add department').click();
    try {
      assert.equal(await Promise.race([committed, new Promise(resolve => setTimeout(resolve, 10000).unref())]), 200);
      await page.evaluate(() => window.dispatchEvent(new Event('workos:organization-scope-switch-requested')));
      await section.getByText(/Catalogs paused/).waitFor();
    } finally {
      release();
    }
    await page.waitForLoadState('networkidle');
    assert.equal(await page.getByText(/Previous session/).count(), 0);
    assert.equal(refreshes, 0);
    await page.unroute('**/api/catalogs/departments');
    // The read-only view may search but never offers a change.
    await page.reload();
    await search.waitFor();
    await page.evaluate(() => {
      const user = JSON.parse(sessionStorage.getItem('workos_session'));
      user.permissions = user.permissions.filter(key => key !== 'settings.manage');
      sessionStorage.setItem('workos_session', JSON.stringify(user));
    });
    let setupReads = 0;
    await page.route('**/api/organization-setup/readiness', route => {
      setupReads++;
      return route.continue();
    });
    await page.getByRole('button', {name:'Hide settings'}).click();
    await page.getByRole('button', {name:'Show settings'}).click();
    await search.waitFor();
    await section.getByText('Read only', {exact:true}).waitFor();
    await page.getByText(/You need settings management access to view setup checks/).waitFor();
    assert.equal(setupReads, 0, 'A read-only session must not request protected setup checks');
    assert.equal(await section.getByRole('button', {name:/^(Add|Retire|Delete) /}).count(), 0);
    assert.equal(writes.length, 13);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}
