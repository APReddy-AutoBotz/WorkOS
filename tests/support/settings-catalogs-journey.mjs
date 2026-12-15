import assert from 'node:assert/strict';
import {rejectLegacyAudit} from './legacy-audit-test.mjs';

// A reviewed removal belongs to one visible row version, even when an
// intervening writer restores the same label before confirmation.
export async function exerciseRemovalVersions({pool, request, identities}) {
  const path = '/api/v1/catalogs/industries';
  const id = 'synthetic-catalog-review';
  const name = 'Synthetic review industry';
  const save = value => request('/api/catalogs/industries', {method: 'POST', body: {id, name: value}});
  const read = async () => {
    const result = await request(path);
    assert.equal(result.status, 200);
    return result.body.find(row => row.id === id);
  };
  const remove = (body, identity) => request(path + '/' + id, {method: 'DELETE', body, identity});
  const before = await save(name);
  assert.equal(before.status, 200);
  const legacy = (await request('/api/catalogs/industries')).body.find(row => row.id === id);
  assert.equal('removalVersion' in legacy || 'review_revision' in legacy, false);
  const first = await read();
  assert.match(first.removalVersion, /^[a-f0-9]{64}$/);
  assert.equal('review_revision' in first, false);
  const review = {name, expectedVersion: first.removalVersion};
  for (const resource of [path, '/api/v1/role-definitions', '/api/v1/country-directors']) {
    assert.equal((await request(resource, {identity: identities.denied})).status, 403);
    assert.equal((await request(resource + '/' + id, {
      method: 'DELETE', body: review, identity: identities.denied,
    })).status, 403);
  }
  for (const invalid of [undefined, {}, {name}, {...review, expectedVersion: 'bad'}, {...review, active: true}]) {
    const rejected = await remove(invalid);
    assert.equal(rejected.status, 400);
    assert.equal(rejected.body.error.code, 'CATALOG_REVIEW_REQUIRED');
  }
  assert.equal((await remove({...review, name: 'Unreviewed name'})).status, 409);
  assert.equal((await save('Synthetic reassignment')).status, 200);
  assert.equal((await save(name)).status, 200);
  const current = await read();
  assert.notEqual(first.removalVersion, current.removalVersion);
  const stale = await remove(review);
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error.code, 'CATALOG_REVIEW_STALE');
  assert.deepEqual(await read(), current);
  const submit = () => remove({name, expectedVersion: current.removalVersion});
  await rejectLegacyAudit(pool, id, async () => {
    const result = await submit();
    return {status: result.status, headers: result.response.headers, text: async () => JSON.stringify(result.body)};
  });
  assert.deepEqual(await read(), current, 'audit failure must roll back the removal');
  const results = await Promise.all([submit(), submit()]);
  assert.deepEqual(results.map(row => row.status).sort(), [200, 409]);
  assert.equal(results.find(row => row.status === 409).body.error.code, 'CATALOG_REVIEW_STALE');
  assert.equal(await read(), undefined);
  const audit = await pool.query(`select user_id,active_role,organization_id,legal_entity_id,old_value,new_value
    from audit_logs where entity_id=$1 and action='Deactivate Catalog Item'`, [id]);
  assert.equal(audit.rowCount, 1);
  const row = audit.rows[0];
  assert.equal(row.user_id, identities.manager.id);
  assert.equal(row.active_role, identities.manager.role);
  assert.equal(row.organization_id, null);
  assert.equal(row.legal_entity_id, null);
  assert.equal(row.old_value.active, true);
  assert.equal(row.new_value.active, false);
  assert.equal('review_revision' in row.old_value, false);
}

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
    await page.route('**/api/v1/catalogs/departments', route => route.fulfill({status:503, json:{error:'Unavailable'}}), {times:1});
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
    const staleRemoval = async (title, name, sql, values) => {
      await button(title + ' ' + name).click();
      const changed = await pool.query(sql, values);
      assert.equal(changed.rowCount, 1);
      const response = page.waitForResponse(r => r.request().method() === 'DELETE');
      await confirm(title).click();
      const refused = await response;
      assert.equal(refused.status(), 409, 'An old dialog cannot remove a changed ' + name);
      assert.equal((await refused.json()).error.code, 'CATALOG_REVIEW_STALE');
      const conflict = section.getByRole('alert');
      await conflict.getByText(/record changed after you opened the dialog/).waitFor();
      const labels = conflict.getByRole('definition');
      assert.equal(await labels.count(), 2);
      assert.ok((await labels.first().innerText()).includes(name));
      assert.ok((await labels.last().innerText()).includes(values[0]));
      assert.ok(await conflict.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth));
      assert.equal(await rules.inputValue(), '119');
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
    await staleRemoval('Retire job role', 'Service analyst',
      'update role_definitions set department=$1 where name=$2', ['Support', 'Service analyst']);
    await current.getByText('Support', {exact:true}).first().waitFor();
    await remove('job role', 'Service analyst');
    await pick('Departments');
    await remove('department', department);
    assert.equal((await pool.query('select active from catalog_items where name=$1',[department])).rows[0].active, false);

    await pick('Countries');
    await add('country', 'Example country');
    await staleRemoval('Retire country', 'Example country',
      "update catalog_items set name=$1 where catalog_type='countries' and name=$2", ['Revised country', 'Example country']);
    await remove('country', 'Revised country');
    await pick('Industries');
    let lost = false;
    const catalogRoute = kind => url => url.origin === origin &&
      ['/api/catalogs/' + kind, '/api/v1/catalogs/' + kind].includes(url.pathname);
    await page.route(catalogRoute('industries'), async route => {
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
    await staleRemoval('Delete area coordinator', 'Synthetic owner',
      'update country_directors set region=$1 where name=$2', ['Updated region', 'Synthetic owner']);
    await current.getByText('Updated region', {exact:true}).waitFor();
    await remove('area coordinator', 'Synthetic owner', 'Delete');
    assert.equal(await rules.inputValue(), '119');
    assert.equal(writes.length, 14);
    await button('Add area coordinator').click();
    await nameField.fill('Unsubmitted entry');
    await page.evaluate(() => window.dispatchEvent(new Event('workos:organization-scope-switch-requested')));
    await section.getByText(/Catalogs paused/).waitFor();
    assert.equal(await dialog.count(), 0);
    assert.equal(await section.getByRole('listitem').count(), 0);
    assert.equal(writes.length, 14);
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
    const departments = catalogRoute('departments');
    await page.route(departments, async route => {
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
    await page.unroute(departments);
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
    assert.equal(writes.length, 16);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}
