import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from 'node:https';
import {createProxyServer} from 'httpxy';
import {chromium} from 'playwright';
import {verifyProductionRoleBoundaries} from './production-role-boundaries.mjs';

const modules = [
  {key:'teams', label:'Teams', heading:'Teams Mapping', path:'/integrations/teams', api:'/api/integrations/teams-user-links'},
  {key:'planning', label:'Planning workspace', heading:'Planning Workspace', path:'/planning', api:'/api/reports/resource-planning'},
  {key:'notifications', label:'Notification center', heading:'Notifications', path:'/notifications', api:'/api/notification-delivery-attempts'},
  {key:'leave', label:'Leave', heading:'Leave Administration', path:'/leave/admin', api:'/api/leave/types'},
  {key:'entra', label:'Entra administration', heading:'Identity Mapping', path:'/integrations/identity', api:'/api/integrations/entra-role-mappings'},
];

export async function verifyProductionModuleReleases({serviceOrigin, origin, tls, issuedSession, ownerId, pool}) {
  // An existing staging release must neither activate planning in production
  // nor become the predecessor of a production decision.
  const staging = (await pool.query(`insert into module_release_decisions
    (organization_id, environment, module, revision, enabled, evidence, owner_id)
    values ('org-default','staging','planning',1,true,'Synthetic staging release',$1)
    returning *`, [ownerId])).rows;
  // Terminate HTTPS on loopback as a buyer deployment does at its ingress.
  // The running application serves every asset and API response.
  const proxy = createProxyServer({target:serviceOrigin, changeOrigin:true});
  const ingress = createServer(tls, (req, res) => {
    proxy.web(req, res).catch(() => res.destroy());
  });
  ingress.listen(0, '127.0.0.1');
  await once(ingress, 'listening');
  const ingressPort = ingress.address().port;
  const localOrigin = 'https://127.0.0.1:' + ingressPort;
  const hostname = new URL(origin).hostname;
  let browser, employeeGrant;
  try {
    // The ID provider still grants Admin. Add a second, direct role to this
    // isolated account before the completion page refreshes its role list.
    employeeGrant = await pool.query(`insert into user_roles(user_id,role_id)
      select $1,id from roles where name='Employee' returning role_id`,[ownerId]);
    assert.equal(employeeGrant.rowCount,1);
    // Keep the production-configured origin in Chromium while resolving it to this replay's TLS ingress.
    browser = await chromium.launch({args:['--no-proxy-server',
      '--host-resolver-rules=MAP ' + hostname + ' 127.0.0.1:' + ingressPort]});
    const context = await browser.newContext({ignoreHTTPSErrors:true});
    // Carry the actual callback receipt into the browser. The normal completion
    // page loads the signed-in account and selects its sole authorized scope.
    const cookieName = 'workos_session';
    assert.ok(issuedSession.startsWith(cookieName + '='));
    await context.addCookies([{name:cookieName, value:issuedSession.slice(cookieName.length + 1),
      url:origin, httpOnly:true, secure:true, sameSite:'Lax'}]);
    const read = path => context.request.get(localOrigin + path, {headers:{cookie:issuedSession}});
    const signedIn = await read('/api/auth/me');
    assert.equal(signedIn.status(), 200, 'Callback cookie must identify the administrator in the browser context');
    await context.route('**/*', route => new URL(route.request().url()).origin === origin
      ? route.continue() : route.abort());
    const page = await context.newPage();
    await page.goto(origin + '/auth/entra/complete');
    const selectedScope = page.getByTestId('organization-scope-selected');
    await selectedScope.waitFor({state:'attached'});
    assert.equal(await selectedScope.getAttribute('data-organization-id'), 'org-default');
    assert.equal(await selectedScope.getAttribute('data-legal-entity-id'), 'legal-default');
    const releases = '/api/v1/organization-setup/module-releases';
    const inspected = await read(releases);
    assert.equal(inspected.status(), 200);
    const {environment, decisions} = await inspected.json();
    assert.equal(environment, 'production');
    const receipts = [];

    for (const {key, label, heading, path, api} of modules) {
      let previous = decisions.find(row => row.module === key) ?? null;
      const initial = previous?.enabled ?? false;
      // The identity check has already restored Entra administration.
      assert.equal(initial, key === 'entra', key + ' starting state');
      for (const enabled of [!initial, initial]) {
        await page.goto(origin + '/admin/module-releases');
        await page.getByLabel('Module', {exact:true}).selectOption(key);
        const evidence = `Synthetic production rehearsal: ${enabled ? 'enable' : 'disable'} ${label}`;
        await page.getByLabel('Release evidence').fill(evidence);
        const write = page.waitForResponse(response => response.request().method() === 'PUT'
          && new URL(response.url()).pathname === releases + '/' + key);
        await page.getByRole('button', {name:(enabled ? 'Enable ' : 'Disable ') + label, exact:true}).click();
        const response = await write;
        assert.equal(response.status(), 201, key + ' release decision');
        const decision = await response.json();
        assert.deepEqual([decision.module, decision.enabled, decision.revision, decision.owner_id, decision.evidence],
          [key, enabled, (previous?.revision ?? 0) + 1, ownerId, evidence]);
        assert.ok(Number.isFinite(Date.parse(decision.activated_at)));
        await page.getByRole('status').filter({hasText:'Release decision saved.'}).waitFor();
        await page.getByText(evidence, {exact:false}).waitFor();

        const access = await read(api);
        assert.equal(access.status(), enabled ? 200 : 403, key + ' API access');
        if (enabled) {
          await page.locator(`a[href="${path}"]`).filter({hasText:/^Open /}).click();
          await page.getByRole('heading', {name:heading, level:1, exact:true}).waitFor();
        } else {
          assert.equal((await access.json()).code, 'MODULE_DISABLED');
          await page.goto(origin + path);
          await page.waitForURL('**/governance/brd-traceability');
        }
        const operation = await response.headerValue('x-operation-id');
        const {rows} = await pool.query(`select user_id, active_role, organization_id, legal_entity_id, reason,
          old_value, new_value from audit_logs where operation_id=$1 and entity_id=$2
          and entity_type='Module release' and action='Change module release'`, [operation, decision.id]);
        assert.equal(rows.length, 1, key + ' scoped audit');
        const [audit] = rows;
        assert.deepEqual([audit.user_id, audit.active_role, audit.organization_id, audit.legal_entity_id, audit.reason],
          [ownerId, 'Admin', 'org-default', null, evidence]);
        assert.deepEqual(audit.old_value, previous);
        assert.deepEqual(audit.new_value, {...decision, environment});
        previous = decision;
        receipts.push({module:key, enabled, revision:decision.revision});
      }
    }
    const restored = await read(releases + '/effective');
    assert.equal(restored.status(), 200);
    assert.deepEqual(await restored.json(), {teams:false, planning:false, notifications:false, leave:false, entra:true});
    assert.deepEqual((await pool.query(`select * from module_release_decisions
      where organization_id='org-default' and environment='staging'`)).rows, staging);
    const switches = await verifyProductionRoleBoundaries({page, origin, localOrigin, pool, ownerId, releases});
    return {decisions:receipts, switches};
  } finally {
    await browser?.close();
    ingress.closeAllConnections();
    await new Promise(resolve => ingress.close(resolve));
    if (employeeGrant?.rowCount === 1) {
      await pool.query('delete from user_roles where user_id=$1 and role_id=$2',[ownerId,employeeGrant.rows[0].role_id]);
    }
  }
}
