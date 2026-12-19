import assert from 'node:assert/strict';
import {verifyProductionReviewAccess} from './production-review-access.mjs';
import {verifyPilotAccess} from './production-pilot-access.mjs';

// Use the session actually selected in Chromium, never the original Admin
// callback cookie, for every post-switch request.
export async function verifyProductionRoleBoundaries({page, origin, localOrigin, pool, ownerId, releases}) {
  const context = page.context();
  const request = async (path, options = {}) => {
    const cookies = (await context.cookies(origin)).filter(cookie => cookie.name === 'workos_session');
    assert.equal(cookies.length, 1);
    const [cookie] = cookies;
    assert.ok(cookie.secure && cookie.httpOnly);
    return context.request.fetch(localOrigin + path, {...options, headers:{
      cookie:cookie.name + '=' + cookie.value, origin, ...options.headers,
    }});
  };
  const checkScope = async () => {
    const read = await request(releases+'/effective');
    assert.equal(read.status(),200);
    for (const headers of [{'x-organization-id':'other-org'}, {'x-legal-entity-id':'other-entity'}]) {
      const denied = await request(releases+'/effective',{headers});
      assert.equal(denied.status(),403);
      assert.equal((await denied.json()).error.code,'ORG_SCOPE_DENIED');
    }
  };
  const switches = [];
  const selectRole = async (from,to) => {
    await page.getByRole('button',{name:/^Account menu for /}).click();
    const [response] = await Promise.all([
      page.waitForResponse(r => r.request().method()==='POST' && new URL(r.url()).pathname==='/api/auth/switch-role'),
      page.getByRole('group',{name:'Active role'}).locator('button[value="'+to+'"]').click(),
    ]);
    assert.equal(response.status(),200);
    const operation = await response.headerValue('x-operation-id');
    assert.ok(operation);
    const {rows} = await pool.query(`select user_id,active_role,old_value,new_value,organization_id,legal_entity_id
      from audit_logs where operation_id=$1 and action='Switch Role'`,[operation]);
    assert.deepEqual(rows,[{user_id:ownerId,active_role:from,old_value:{activeRole:from},new_value:{activeRole:to},
      organization_id:'org-default',legal_entity_id:'legal-default'}]);
    switches.push({from,to,operation});
  };

  await checkScope();
  const management = await request(releases);
  assert.equal(management.status(),200);
  const snapshot = await management.json();
  await selectRole('Admin','Employee');
  await page.waitForURL('**/ess');
  await page.getByRole('link',{name:'Open Timesheet',exact:true}).waitFor();
  await page.getByRole('navigation',{name:'Breadcrumb'}).getByText('SYNTHETIC-LOGIN-EMP',{exact:true}).waitFor();
  assert.equal((await request('/api/auth/switch-role',{method:'POST',data:{role:'TeamLead'}})).status(),403);
  await checkScope();
  assert.equal((await request(releases)).status(),403);
  const denied = await request(releases+'/entra',{method:'PUT',data:{
    enabled:false,expectedRevision:snapshot.decisions.find(row=>row.module==='entra').revision,
    evidence:'Synthetic employee request must fail',
  }});
  assert.equal(denied.status(),403);
  await page.goto(origin+'/admin/module-releases');
  await page.waitForURL('**/no-access');
  await page.getByRole('heading',{name:'Access denied',exact:true}).waitFor();
  assert.equal(await page.getByLabel('Release evidence').count(),0);
  await selectRole('Employee','Admin');
  await page.waitForURL(origin+'/');
  await page.goto(origin+'/admin/module-releases');
  await page.getByLabel('Release evidence').waitFor();
  await verifyProductionReviewAccess({page, origin, pool, ownerId, request});
  const restored = await request(releases);
  assert.equal(restored.status(),200);
  assert.deepEqual(await restored.json(),snapshot);
  await verifyOperationalRoles({page, origin, pool, ownerId, releases, request, checkScope, selectRole});
  const final = await request(releases);
  assert.equal(final.status(),200);
  assert.deepEqual(await final.json(),snapshot);
  return switches;
}

// The same synthetic identity keeps its mapped Admin role. Add direct grants
// only after the earlier unassigned-role check, then refresh from the server.
async function verifyOperationalRoles({page, origin, pool, ownerId, releases, request, checkScope, selectRole}) {
  const cases = [
    {role:'HR', home:'/', title:'Operations Dashboard', path:'/api/reports/dashboard', permission:'employees.manage'},
    {role:'CountryDirector', home:'/', title:'Operations Dashboard', path:'/api/reports/dashboard', permission:'dashboard.view'},
    {role:'TeamLead', home:'/timesheets/approval', title:/ approvals$/i, method:'POST', path:'/api/v1/timesheets/approval-desk', permission:'timesheets.approve'},
    {role:'ProjectManager', home:'/pm-workspace', title:'PM Workspace', path:'/api/projects', permission:'pm_workspace.view'},
  ];
  const grants = await pool.query(`insert into user_roles(user_id,role_id)
    select $1,id from roles where name=any($2::text[]) returning role_id`,[ownerId,cases.map(row => row.role)]);
  try {
    assert.equal(grants.rowCount,cases.length);
    await page.goto(origin + '/auth/entra/complete');
    await page.waitForURL(origin + '/');
    // Start away from the dashboard so its initial Admin read cannot satisfy the HR check.
    await page.getByTestId('organization-scope-selected').waitFor({state:'attached'});
    await page.goto(origin + '/admin/module-releases');
    await page.getByLabel('Release evidence').waitFor();
    let current = 'Admin';
    for (const {role, home, title, path, permission, method = 'GET'} of cases) {
      const [loaded] = await Promise.all([
        page.waitForResponse(r => r.request().method() === method && new URL(r.url()).pathname === path),
        selectRole(current,role),
      ]);
      assert.equal(loaded.status(),200,role + ' workspace data');
      await page.waitForURL(origin + home);
      await page.getByRole('heading',{name:title,level:1,exact:true}).waitFor();
      const me = await request('/api/auth/me');
      assert.equal(me.status(),200);
      const actor = await me.json();
      assert.equal(actor.activeRole,role);
      assert.ok(actor.permissions.includes(permission),role + ' capability');
      assert.ok(!actor.permissions.includes('releases.manage'));
      await checkScope();
      assert.equal((await request(releases)).status(),403);
      await page.goto(origin + '/admin/module-releases');
      await page.waitForURL('**/no-access');
      await page.getByRole('heading',{name:'Access denied',exact:true}).waitFor();
      assert.equal(await page.getByLabel('Release evidence').count(),0);
      current = role;
    }
    await verifyPilotAccess({page, origin, pool, ownerId, request, releases});
    await selectRole(current,'Admin');
    await page.waitForURL(origin + '/');
    await page.goto(origin + '/admin/module-releases');
    await page.getByLabel('Release evidence').waitFor();
  } finally {
    const removed = await pool.query('delete from user_roles where user_id=$1 and role_id=any($2)',
      [ownerId,grants.rows.map(row => row.role_id)]);
    assert.equal(removed.rowCount,grants.rowCount);
  }
}
