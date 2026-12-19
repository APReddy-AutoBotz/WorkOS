import assert from 'node:assert/strict';
import {commercialFixture as f} from './commercial-drafting-test.mjs';

export async function seedWorkspaceSession(page, user, token) {
  await page.addInitScript(({session, scope, token}) => {
    sessionStorage.setItem('workos_session', JSON.stringify(session));
    sessionStorage.setItem('workos_organization_scope', JSON.stringify(scope));
    sessionStorage.setItem('workos_api_token', token);
  }, {
    session: {
      id: user.employeeRecordId || user.employeeId || user.id, userName: user.username,
      employeeId: user.employeeId, name: user.name || user.username, role: user.activeRole,
      availableRoles: user.roles, permissions: user.permissions, permissionRole: user.permissionRole || user.activeRole,
    },
    scope: {organizationId: f.organizationId, legalEntityId: f.legalEntityId},
    token,
  });
}

export async function verifyWorkspaceShell({browser, url, identities, request, tokenFor}) {
  for (const identity of [identities.manager, identities.reader]) {
    const {status, body: user} = await request('/api/auth/me', {identity});
    assert.equal(status, 200);
    const admin = user.activeRole === 'Admin';
    assert.equal(user.activeRole, identity === identities.manager ? 'Admin' : 'Employee');
    const page = await browser.newPage({viewport: {width: 390, height: 844}, reducedMotion: 'reduce'});
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await seedWorkspaceSession(page, user, tokenFor(identity));
    // Resolve the first configuration request while the operator is using navigation.
    let release;
    const held = new Promise(resolve => { release = resolve; });
    const terminology = '**/api/organization-setup/terminology?*';
    await page.route(terminology, async route => {
      const response = await route.fetch();
      assert.equal(response.status(), 200);
      const json = await response.json();
      await held;
      await route.fulfill({response, json: {...json, terms: {...json.terms, worklog: 'activity record',
        employee:'practitioner', teamLead:'review lead', regionalOwner:'area owner', project:'delivery'}}});
    });
    await page.goto(url + '/timesheets');
    const header = page.getByRole('banner').first();
    const opener = page.getByRole('button', {name: 'Open navigation'});
    const drawer = page.getByRole('dialog', {name: 'Workspace navigation'});
    const main = page.getByRole('main', {name: 'Workspace content'});
    const nav = page.getByRole('navigation', {name: 'Primary'});
    const account = header.getByRole('button', {name: /Account menu/});
    await opener.waitFor();
    if (admin) await header.getByLabel('Organization context').waitFor();
    for (const width of [320, 390, 768]) {
      await page.setViewportSize({width, height: 844});
      assert.equal(await main.evaluate(el => el.clientWidth), width);
      assert(await header.evaluate(el => el.scrollWidth <= el.clientWidth));
      assert.equal(await nav.count(), 0);
      await opener.press('Enter');
      await drawer.waitFor();
      release();
      const work = nav.getByRole('link', {name: 'My Activity Record', exact: true});
      await work.waitFor();
      const close = drawer.getByRole('button', {name: 'Close navigation'});
      await drawer.getByText(user.name || user.username, {exact:true}).waitFor();
      await drawer.getByRole('button', {name:'Sign out', exact:true}).waitFor();
      assert(await close.evaluate(el => document.activeElement === el));
      assert.equal(await work.getAttribute('aria-current'), 'page');
      assert(await work.evaluate(el => {
        const rail = getComputedStyle(el, '::before');
        return rail.content !== 'none' && parseFloat(rail.width) >= 3 &&
          rail.backgroundColor !== 'rgba(0, 0, 0, 0)' && el.scrollWidth <= el.clientWidth;
      }), 'active navigation marker and translated label fit together');
      assert.equal(await nav.getByRole('link', {name: 'Activity Record Approval', exact: true}).count(), admin ? 1 : 0);
      assert.equal(await nav.getByRole('link', {name: 'Approvals Inbox', exact: true}).count(), admin ? 1 : 0);
      await page.keyboard.press('Escape');
      await drawer.waitFor({state: 'hidden'});
      assert(await opener.evaluate(el => document.activeElement === el));
    }
    await account.click();
    await header.getByText('Signed in as', {exact: true}).waitFor();
    if (!admin) {
      const roles = header.getByRole('group', {name:'Active role'});
      const selected = roles.getByRole('button', {name:'Practitioner', exact:true});
      const lead = roles.getByRole('button', {name:'Review Lead', exact:true});
      await selected.waitFor();
      assert.equal(await selected.getAttribute('aria-pressed'), 'true');
      await roles.getByRole('button', {name:'Area Owner', exact:true}).waitFor();
      await roles.getByRole('button', {name:'Delivery Manager', exact:true}).waitFor();
      for (const width of [320, 768, 1280]) {
        await page.setViewportSize({width,height:844});
        const box = await roles.boundingBox();
        assert.ok(box && box.x >= 0 && box.x + box.width <= width, 'Role controls stay in the viewport');
        assert.ok(await roles.evaluate(el => el.scrollWidth <= el.clientWidth));
      }
      let finish;
      const response = new Promise(resolve => { finish = resolve; });
      const calls = [];
      await page.route('**/api/auth/switch-role', async route => {
        calls.push(route.request().postDataJSON());
        await response;
        await route.fulfill({status:403, json:{error:'synthetic internal diagnostic'}});
      });
      try {
        await lead.press('Enter');
        await roles.getByRole('status').waitFor();
        await roles.getByRole('button', {name:'Delivery Manager', exact:true}).press('Enter');
      } finally {
        finish();
      }
      await header.getByRole('alert').filter({hasText:/confirm your active role/i}).waitFor();
      assert.deepEqual(calls, [{role:'TeamLead'}]);
      assert.equal(await header.getByText(/synthetic internal diagnostic/).count(), 0);
      assert.ok(await account.evaluate(el => document.activeElement === el));
      await account.press('Enter');
      await roles.waitFor();
      assert.equal(await roles.getByRole('button', {pressed:true}).count(), 0);
      assert.ok(await roles.getByRole('button').evaluateAll(items => items.every(item => item.getAttribute('aria-disabled') === 'true')));
      assert.equal(await page.evaluate(() => JSON.parse(sessionStorage.getItem('workos_session')).role), 'Employee');
      await page.setViewportSize({width:768,height:844});
    }
    await page.keyboard.press('Escape');
    assert.equal(await header.getByText('Signed in as', {exact: true}).count(), 0);
    await opener.click();
    await nav.getByRole('link', {name: 'Action Center', exact: true}).click();
    await page.waitForURL('**/action-center');
    await drawer.waitFor({state: 'hidden'});
    await opener.click();
    await nav.getByRole('link', {name: 'Action Center', exact: true}).click();
    await drawer.waitFor({state: 'hidden'});
    await opener.click();
    await drawer.waitFor();
    await page.setViewportSize({width: 1440, height: 900});
    await drawer.waitFor({state: 'hidden'});
    const names = await nav.getByRole('link').evaluateAll(items => items.map(item => item.getAttribute('aria-label')));
    assert(names.length > 0 && names.every(Boolean));
    const sidebar = page.getByRole('complementary', {name:'Workspace', exact:true});
    const signOut = sidebar.getByRole('button', {name:'Sign out', exact:true});
    await signOut.waitFor();
    assert.equal(await sidebar.getByText(user.name || user.username, {exact:true}).count(), 0);
    await account.getByText(user.name || user.username, {exact:true}).waitFor();
    await page.getByRole('button', {name: 'Collapse navigation'}).click();
    assert(await signOut.isVisible());
    assert(await account.isVisible());
    assert.deepEqual(await nav.getByRole('link').evaluateAll(items => items.map(item => item.title)), names);
    await page.getByRole('button', {name: 'Expand navigation'}).click();
    if (!admin) {
      await page.route(terminology, async route => {
        const response = await route.fetch();
        const json = await response.json();
        await route.fulfill({response,json:{...json,terms:{...json.terms,
          employee:'review lead',teamLead:'Review Lead',worklog:'daily record'}}});
      });
      await page.goto(url + '/timesheets');
      await nav.getByRole('link', {name:'My Daily Record', exact:true}).waitFor();
      await account.click();
      const roles = header.getByRole('group', {name:'Active role'});
      await roles.getByRole('button', {name:'Employee', pressed:true}).waitFor();
      await roles.getByRole('button', {name:'Team lead', pressed:false}).waitFor();
    }
    await page.unrouteAll({behavior: 'wait'});
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log('Responsive navigation, focus, scope selection, profile dismissal and role filtering passed.');
}
