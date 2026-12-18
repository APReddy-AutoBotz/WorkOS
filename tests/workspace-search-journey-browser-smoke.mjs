import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {verifyManagerRead} from './support/project-manager-read.mjs';
import {chromium} from 'playwright';
import {startFixtureServer} from './support/compiled-fixture-server.mjs';
import {commercialFixture as f, migrateCommercialDatabase, withCommercialApi, withCommercialDatabase} from './support/commercial-drafting-test.mjs';
import {seedDirectory} from './support/workforce-directory-test.mjs';
import {seedWorkspaceSession, verifyWorkspaceShell} from './support/workspace-shell.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const path = '/api/v1/workspace-search';
const legacyLists = new Set(['/api/employees', '/api/projects', '/api/allocations', '/api/clients', '/api/country-directors']);
const urlFor = query => `${path}?${new URLSearchParams({q: query})}`;
const results = async pending => {
  const result = await pending;
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.response.headers.get('cache-control'), 'no-store');
  for (const row of result.body.results) assert.deepEqual(Object.keys(row).sort(), ['id', 'kind', 'subtitle', 'title']);
  return result.body.results.map(row => row.id);
};

// Exercise both sides of the permission registry with new sessions. Only the
// disposable fixture roles change here. No production grants are implied.
async function checkPageShortcuts({browser, fixture, pool, identities, request, tokenFor}) {
  const shortcuts = new Map([
    ['employees.view', ['Directory']],
    ['clients.view', ['Client Portfolio']],
    ['reports.view_utilization', ['Planned Utilization', 'Actual Utilization', 'Forecast Utilization']],
    ['imports.manage', ['Import / Export']],
    ['settings.manage', ['Admin Settings']],
  ]);
  for (const [role, identity, allowed] of [['Admin', identities.manager, false], ['Employee', identities.reader, true]]) {
    await pool.query(`insert into role_permissions(role_name,permission_key,enabled)
      select $1,permission,$2 from unnest($3::text[]) permission
      on conflict (role_name,permission_key) do update set enabled=excluded.enabled`,
    [role, allowed, [...shortcuts.keys()]]);
    const {status, body: user} = await request('/api/auth/me', {identity});
    assert.equal(status, 200);
    assert.equal(user.activeRole, role);
    for (const key of shortcuts.keys()) assert.equal(user.permissions.includes(key), allowed, key);
    const page = await browser.newPage({viewport:{width:390, height:844}});
    try {
      await seedWorkspaceSession(page, user, tokenFor(identity));
      page.setDefaultTimeout(12000);
      await page.goto(fixture.url + '/tests/fixtures/workspace-search.html');
      const input = page.getByRole('textbox', {name:'Search workspace', exact:true});
      await input.click();
      for (const titles of shortcuts.values()) {
        for (const title of titles) {
          await input.fill(title);
          const matches = page.getByRole('button').getByText(title === 'Directory' ? / Directory$/ : title, {exact:true});
          assert.equal(await matches.count(), allowed ? 1 : 0, role + ' shortcut ' + title);
        }
      }
      if (allowed) {
        await input.press('Enter');
        await page.waitForURL(fixture.url + '/admin');
      }
    } finally {
      await page.close();
    }
  }
}

await withCommercialDatabase(async ({pool, databaseUrl}) => {
  await migrateCommercialDatabase(pool);
  const {identities, children, root: manager, other} = await seedDirectory(pool);
  await pool.query(`insert into role_permissions(role_name,permission_key,enabled)
    select role,permission,true from unnest($1::text[]) role cross join unnest($2::text[]) permission
    on conflict (role_name,permission_key) do update set enabled=excluded.enabled`,
  [['Admin', 'Employee', 'TeamLead', 'CountryDirector', 'ProjectManager'], ['projects.view', 'timesheets.submit']]);
  await pool.query(`insert into role_permissions(role_name,permission_key,enabled)
    values ('Admin','clients.view',true), ('CountryDirector','clients.view',true), ('Employee','clients.view',false)
    on conflict (role_name,permission_key) do update set enabled=excluded.enabled`);
  await pool.query(`insert into client_country_director_map(client_id,country_director_id)
    values ($1,'director-commercial') on conflict do nothing`, [f.clientId]);
  await pool.query(`insert into user_organization_scopes (user_id,organization_id,legal_entity_id,active)
    values ($1,$2,$3,true) on conflict do nothing`, [identities.manager.id, f.organizationId, f.otherLegalEntityId]);

  await withCommercialApi({databaseUrl, identities, onServerError: error => process.stderr.write(error)}, async ({request, tokenFor, baseUrl}) => {
    const search = (query, options) => results(request(urlFor(query), options));
    assert.equal((await request(urlFor('synthetic'), {authenticated:false})).status, 401);
    assert.equal((await request(urlFor('synthetic'), {scope:{organizationId:f.otherOrganizationId, legalEntityId:f.foreignLegalEntityId}})).status, 403);
    for (const invalid of [path, urlFor('   '), urlFor('z'.repeat(121)), `${urlFor('Synthetic')}&q=other`]) {
      assert.equal((await request(invalid)).status, 400);
    }
    assert.deepEqual(await search('Synthetic visible child'), children.slice(1, 9), 'Results must stop at eight in stable order');
    assert.deepEqual(await search('100%_', {identity:identities.denied}), [children[0]], 'Wildcard characters must be literal');
    assert.deepEqual(await search('recorded lead', {identity:identities.denied}), [manager]);
    assert.deepEqual(await search('recorded grandchild', {identity:identities.denied}), []);
    assert.deepEqual(await search('unrelated private worker', {identity:identities.reader}), []);
    assert.deepEqual(await search('other legal worker'), []);
    assert.deepEqual(await search('other legal worker', {scope:{organizationId:f.organizationId, legalEntityId:f.otherLegalEntityId}}), [other]);
    assert.deepEqual(await search('legacy delivery', {identity:identities.reader}), [f.projectId]);
    assert.deepEqual(await search('legacy delivery', {identity:identities.director}), [f.projectId]);
    assert.deepEqual(await search('100%_', {identity:identities.pm}), [children[0]]);
    assert.deepEqual(await search('Synthetic commercial local client', {identity:identities.reader}), [f.projectId]);
    await pool.query(`update role_permissions set enabled=true where role_name='Employee' and permission_key='clients.view'`);
    assert.deepEqual(await search('Synthetic commercial local client', {identity:identities.reader}), [f.projectId, f.clientId]);
    assert.deepEqual(await search('Synthetic commercial local client', {identity:identities.director}), [f.projectId, f.clientId]);
    assert.deepEqual(await search('Synthetic commercial director'), ['director-commercial']);
    await pool.query(`update role_permissions set enabled=false where role_name='TeamLead' and permission_key='employees.view'`);
    assert.deepEqual(await search('100%_', {identity:identities.denied}), [], 'Revocation must be effective during the existing session');
    await pool.query(`update role_permissions set enabled=true where role_name='TeamLead' and permission_key='employees.view'`);

    const fixture = await startFixtureServer({root, fixtures:['workspace-search'], apiUrl:baseUrl, application:true});
    let browser;
    try {
      browser = await chromium.launch({headless:true});
      const context = await browser.newContext({viewport:{width:1200,height:850}});
      await context.addInitScript(({session, scope, token}) => {
        if (sessionStorage.getItem('workos_session')) return;
        sessionStorage.setItem('workos_session', JSON.stringify(session));
        sessionStorage.setItem('workos_organization_scope', JSON.stringify(scope));
        sessionStorage.setItem('workos_api_token', token);
      }, {session:{id:identities.manager.id, name:'Synthetic search operator', role:'Admin', permissionRole:'Admin', availableRoles:['Admin'],
        permissions:['employees.view', 'projects.view', 'clients.view']}, scope:{organizationId:f.organizationId, legalEntityId:f.legalEntityId},
      token:tokenFor(identities.manager)});
      const page = await context.newPage();
      const requests = [];
      page.on('request', request => requests.push(new URL(request.url()).pathname));
      page.setDefaultTimeout(12000);
      await page.goto(`${fixture.url}/tests/fixtures/workspace-search.html`);
      const input = page.getByRole('textbox', {name: 'Search workspace', exact: true});
      const selector = page.getByLabel('Organization context');
      await selector.waitFor();
      await input.click();
      assert.equal(requests.filter(request => request === path).length, 0, 'Empty or unfocused search must not request records');
      assert.deepEqual(requests.filter(request => legacyLists.has(request)), [], 'Header must not load full lists');

      let answer = page.waitForResponse(response => new URL(response.url()).pathname === path);
      await input.fill('Synthetic visible child');
      assert.equal((await (await answer).json()).results.length, 8);
      await page.getByRole('button', {name:/Synthetic visible child 01/}).waitFor();
      assert.equal(await page.getByRole('button', {name:/Synthetic visible child/}).count(), 8);

      const holdSearch = async () => {
        let release;
        let intercepted;
        const oldResponse = new Promise(resolve => { release = resolve; });
        const started = new Promise(resolve => { intercepted = resolve; });
        await page.route(`**${path}?*`, async route => {
          if (new URL(route.request().url()).searchParams.get('q') !== '100%_') return route.continue();
          const response = await route.fetch();
          assert.equal(response.status(), 200);
          intercepted();
          await oldResponse;
          await route.fulfill({response}).catch(() => {});
        });
        await input.fill('100%_');
        await started;
        return async () => {
          release();
          await page.unrouteAll({behavior:'wait'});
        };
      };
      const finishQuery = await holdSearch();
      await input.fill('Synthetic recorded lead');
      await page.getByRole('button', {name:/Synthetic recorded lead/}).waitFor();
      await finishQuery();
      assert.equal(await page.getByRole('button', {name:/Synthetic 雪 100%_ specialist/}).count(), 0);

      const finishScope = await holdSearch();
      const navigation = page.waitForNavigation();
      await selector.selectOption(`${f.organizationId}:${f.otherLegalEntityId}`);
      await navigation;
      await finishScope();
      await input.fill('other legal worker');
      await page.getByRole('button', {name:/Synthetic other legal worker/}).waitFor();
      assert.equal(await page.getByRole('button', {name:/Synthetic 雪 100%_ specialist/}).count(), 0);
      await input.press('Enter');
      await page.waitForURL(`**/employees/${other}`);
      assert.deepEqual(requests.filter(request => legacyLists.has(request)), []);
      await verifyManagerRead({browser, url:fixture.url, identity:identities.pm, request, tokenFor});
      await verifyWorkspaceShell({browser, url: fixture.url, identities, request, tokenFor});
      await checkPageShortcuts({browser, fixture, pool, identities, request, tokenFor});
    } finally {
      await browser?.close();
      await fixture.close();
    }
  });
});
console.log('Workspace header search: eight-result bound, literal matching, revoked permissions, legal and relationship scopes, zero bulk startup reads and stale scope response suppression passed.');
