import assert from 'node:assert/strict';
import {commercialFixture as f} from './commercial-drafting-test.mjs';

export async function verifyManagerRead({browser, url, identity, request, tokenFor}) {
  const {status, body: user} = await request('/api/auth/me', {identity});
  assert.equal(status, 200);
  assert.equal(user.activeRole, 'ProjectManager');
  assert.ok(user.permissions.includes('pm_workspace.view'));
  const page = await browser.newPage({viewport:{width:1280, height:840}});
  page.setDefaultTimeout(12000);
  const reads = ['/api/projects', '/api/employees', '/api/timesheets', '/api/allocations', '/api/settings'];
  const counts = Object.fromEntries(reads.map(path => [path, 0]));
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(({session, scope, token}) => {
    sessionStorage.setItem('workos_session', JSON.stringify(session));
    sessionStorage.setItem('workos_organization_scope', JSON.stringify(scope));
    sessionStorage.setItem('workos_api_token', token);
  }, {session:{id:user.employeeRecordId || user.id, name:user.name, employeeId:user.employeeId, role:user.activeRole,
    permissionRole:user.activeRole, permissions:user.permissions, availableRoles:user.roles, userName:user.username},
  scope:{organizationId:f.organizationId, legalEntityId:f.legalEntityId}, token:tokenFor(identity)});
  let failure;
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (reads.includes(path)) counts[path]++;
    if (path === '/api/projects' && failure) {
      return route.fulfill({status:failure, json:{error:'internal synthetic detail'}});
    }
    return route.continue();
  });
  try {
    const project = page.getByText('Synthetic legacy delivery', {exact:true});
    const main = page.getByRole('main', {name:'Workspace content'});
    await page.goto(url + '/pm-workspace');
    await project.first().waitFor();
    await page.getByRole('button', {name:'Collapse navigation'}).click();
    await page.getByRole('button', {name:'Expand navigation'}).click();
    assert.deepEqual(counts, Object.fromEntries(reads.map(path => [path, 1])), 'One request per source per visit');
    for (failure of [503, 403]) {
      await page.reload();
      await main.getByRole('alert').waitFor();
      await main.getByText(failure === 403 ? 'Workspace access restricted' : 'Workspace unavailable', {exact:true}).waitFor();
      assert.equal(await project.count(), 0);
      assert.equal(await main.getByText(/No managed projects|internal synthetic detail/).count(), 0);
    }
    failure = undefined;
    await main.getByRole('button', {name:'Try again'}).press('Enter');
    await project.first().waitFor();
    assert.equal(await main.getByRole('alert').count(), 0);
    assert.equal(counts['/api/projects'], 4);

    // Finish an authorized request only after the browser has selected
    // another legal entity. An old success cannot populate the new view.
    await page.route('**/api/projects', async route => {
      const response = await route.fetch();
      assert.equal(response.status(), 200);
      await main.getByRole('status').filter({hasText:'Loading PM Workspace'}).waitFor();
      await page.evaluate(entity => {
        const key = 'workos_organization_scope';
        const current = JSON.parse(sessionStorage.getItem(key));
        sessionStorage.setItem(key, JSON.stringify({...current, legalEntityId:entity}));
      }, f.otherLegalEntityId);
      await route.fulfill({response});
    }, {times:1});
    await page.reload();
    await main.getByText('Workspace access restricted', {exact:true}).waitFor();
    assert.equal(await project.count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}
