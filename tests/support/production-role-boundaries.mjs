import assert from 'node:assert/strict';
import {verifyProductionReviewAccess} from './production-review-access.mjs';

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
  const selectRole = async (from,to) => {
    await page.getByRole('button',{name:/^Account menu for /}).click();
    const [response] = await Promise.all([
      page.waitForResponse(r => r.request().method()==='POST' && new URL(r.url()).pathname==='/api/auth/switch-role'),
      page.getByRole('button',{name:to,exact:true}).click(),
    ]);
    assert.equal(response.status(),200);
    const operation = await response.headerValue('x-operation-id');
    assert.ok(operation);
    const {rows} = await pool.query(`select user_id,active_role,old_value,new_value,organization_id,legal_entity_id
      from audit_logs where operation_id=$1 and action='Switch Role'`,[operation]);
    assert.deepEqual(rows,[{user_id:ownerId,active_role:from,old_value:{activeRole:from},new_value:{activeRole:to},
      organization_id:'org-default',legal_entity_id:'legal-default'}]);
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
}
