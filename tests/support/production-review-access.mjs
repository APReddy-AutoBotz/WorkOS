import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

const workspace = '/api/v1/commercial-drafting/workspace';
const batches = '/api/v1/invoice-drafts/batches';
const permissions = ['commercial.contracts.view', 'commercial.tm_billing.view', 'commercial.invoice_drafts.view'];

// Synthetic production-mode database only. Test the same browser session before,
// during and after temporary user grants. The active role remains Admin.
export async function verifyProductionReviewAccess({page, origin, pool, ownerId, request}) {
  const get = path => page.waitForResponse(response =>
    response.request().method() === 'GET' && new URL(response.url()).pathname === path);
  const [audit] = await Promise.all([get('/api/audit-logs'), page.goto(origin+'/audit-trail')]);
  assert.equal(audit.status(),200);
  await page.getByRole('heading',{name:'Audit Trail',exact:true}).waitFor();
  const {rows} = await pool.query(`select id, operation_id from audit_logs
    where action='Switch Role' and user_id=$1 and organization_id='org-default' and legal_entity_id='legal-default'`,[ownerId]);
  assert.ok(rows.length >= 2);
  const history = await audit.json();
  for (const row of rows) {
    assert.ok(row.operation_id && history.some(event => event.id === row.id && event.operation_id === row.operation_id));
  }

  const denied = async () => {
    for (const path of [workspace,batches]) assert.equal((await request(path)).status(),403,path);
  };
  await denied();
  let assignment;
  const grants = await pool.query(`insert into user_permission_grants(user_id, permission_key)
    select $1,unnest($2::text[]) returning permission_key`,[ownerId,permissions]);
  try {
    assert.equal(grants.rowCount,permissions.length);
    const actor = await (await request('/api/auth/me')).json();
    assert.equal(actor.activeRole,'Admin');
    for (const permission of [...permissions,'employees.view','notifications.view']) {
      assert.ok(actor.permissions.includes(permission),permission);
    }
    // Commercial checks also require a direct assignment to the active role.
    // The verified provider group and permission list alone must not suffice.
    await denied();
    assignment = await pool.query(`insert into user_roles(user_id,role_id)
      select $1,id from roles where name='Admin' returning role_id`,[ownerId]);
    assert.equal(assignment.rowCount,1);
    assert.equal((await request(workspace)).status(),200);
    assert.equal((await request(batches)).status(),200);
    await page.goto(origin+'/auth/entra/complete');
    await page.waitForURL(origin+'/');
    await page.getByTestId('organization-scope-selected').waitFor({state:'attached'});
    const [contracts] = await Promise.all([get(workspace),page.goto(origin+'/commercial-drafting')]);
    assert.equal(contracts.status(),200);
    await page.getByText(/^Read-only commercial access\. Creating a draft/).waitFor();
    assert.equal(await page.getByRole('button',{name:'New contract / SOW'}).count(),0);
    const desk = page.getByRole('region',{name:'Invoice-ready draft batches'});
    const [invoiceRead] = await Promise.all([get(batches),
      desk.getByRole('button',{name:'Load drafts and available items'}).click()]);
    assert.equal(invoiceRead.status(),200);
    await desk.getByLabel('Invoice draft',{exact:true}).waitFor();
    assert.equal(await desk.getByRole('button',{name:'Create invoice Draft'}).count(),0);
    for (const path of [workspace,batches]) {
      for (const headers of [{'x-organization-id':'other-org'}, {'x-legal-entity-id':'other-entity'}]) {
        const response = await request(path,{headers});
        assert.equal(response.status(),403,path);
        assert.equal((await response.json()).error.code,'ORG_SCOPE_DENIED');
      }
    }
    const reason = 'Synthetic read-only check';
    const contract = await request('/api/v1/commercial-drafting/contracts',{method:'POST',data:{
      number:'CHECK-01', clientId:'test', name:'Synthetic contract', model:'time_and_materials',
      startsOn:'2026-01-01', endsOn:'2026-12-31', effectiveFrom:'2026-01-01', currency:'USD',
      value:'1.00', billingTerms:'Monthly', documents:[], reason,
    }});
    assert.equal(contract.status(),403,'contract creation');
    const invoice = await request(batches,{method:'POST',data:{
      requestId:randomUUID(), reason, expectedOwnerKey:(await invoiceRead.json()).ownerKey,
      definition:{clientId:'test', contractId:'test', engagementId:'test', currency:'USD',
        periodStart:'2026-01-01',periodEnd:'2026-01-31',periodBasis:'WORK_DATE',ownerUserId:ownerId,ownerRole:'Admin'},
    }});
    assert.equal(invoice.status(),403,'invoice preparation');
  } finally {
    try {
      const removed = await pool.query(`delete from user_permission_grants where user_id=$1
        and permission_key=any($2::text[])`,[ownerId,permissions]);
      assert.equal(removed.rowCount,grants.rowCount);
      await denied();
    } finally {
      if (assignment?.rowCount) {
        const cleared = await pool.query('delete from user_roles where user_id=$1 and role_id=$2',
          [ownerId,assignment.rows[0].role_id]);
        assert.equal(cleared.rowCount,1);
      }
    }
  }
  await page.goto(origin+'/auth/entra/complete');
  await page.waitForURL(origin+'/');
  await page.getByTestId('organization-scope-selected').waitFor({state:'attached'});
  await page.goto(origin+'/commercial-drafting');
  await page.waitForURL('**/no-access');
  await page.getByRole('heading',{name:'Access denied',exact:true}).waitFor();
  await page.goto(origin+'/admin/module-releases');
  await page.getByLabel('Release evidence').waitFor();
}
