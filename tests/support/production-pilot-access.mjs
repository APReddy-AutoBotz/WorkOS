import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

const workspace = '/api/v1/commercial-drafting/workspace';
const batches = '/api/v1/invoice-drafts/batches';
const contract = 'commercial.contracts.view';
const billing = 'commercial.tm_billing.view';
const invoice = 'commercial.invoice_drafts.view';

// The production-mode fixture has a direct ProjectManager assignment. Keep
// that session throughout. Only add test grants that were absent at entry.
export async function verifyPilotAccess({page, origin, pool, ownerId, request, releases}) {
  const active = new Set();
  const expectAccess = async (contracts, invoices) => {
    const identity = await request('/api/auth/me');
    assert.equal(identity.status(),200);
    const actor = await identity.json();
    assert.equal(actor.activeRole,'ProjectManager');
    for (const key of [contract,billing,invoice]) assert.equal(actor.permissions.includes(key),active.has(key),key);
    assert.equal(actor.permissions.includes('releases.manage'),false);
    assert.equal((await request(releases)).status(),403);
    assert.equal((await request(workspace)).status(),contracts);
    assert.equal((await request(batches)).status(),invoices);
  };
  const grant = async key => {
    const result = await pool.query('insert into user_permission_grants(user_id,permission_key) values($1,$2)',[ownerId,key]);
    active.add(key);
    assert.equal(result.rowCount,1);
  };
  const revoke = async keys => {
    const result = await pool.query('delete from user_permission_grants where user_id=$1 and permission_key=any($2::text[])',
      [ownerId,keys]);
    assert.equal(result.rowCount,keys.length);
    for (const key of keys) active.delete(key);
  };
  const refresh = async () => {
    await page.goto(origin+'/auth/entra/complete');
    await page.waitForURL(origin+'/pm-workspace');
    await page.getByRole('heading',{name:'PM Workspace',level:1,exact:true}).waitFor();
    await page.getByTestId('organization-scope-selected').waitFor({state:'attached'});
    await page.goto(origin+'/commercial-drafting');
  };
  const desk = page.getByRole('region',{name:'Invoice-ready draft batches'});
  const readOnly = page.getByText(/^Read-only commercial access\. Creating a draft/);
  const restricted = async () => {
    await desk.getByText('Scoped invoice draft and billing access are required.',{exact:true}).waitFor();
    assert.equal(await desk.locator('button, input, select, table, fieldset').count(),0);
    const sections = page.getByRole('navigation',{name:'Commercial workspace sections'});
    assert.equal(await sections.getByRole('button',{name:'Invoice drafts',exact:true}).count(),0);
  };
  await expectAccess(403,403);
  try {
    await grant(contract);
    await grant(invoice);
    await expectAccess(200,403);
    await refresh();
    await readOnly.waitFor();
    await restricted();
    await grant(billing);
    await expectAccess(200,200);
    await refresh();
    await readOnly.waitFor();
    const [loaded] = await Promise.all([
      page.waitForResponse(r => r.request().method() === 'GET' && new URL(r.url()).pathname === batches),
      desk.getByRole('button',{name:'Load drafts and available items'}).click(),
    ]);
    assert.equal(loaded.status(),200);
    const data = await loaded.json();
    assert.equal(data.activeRole,'ProjectManager');
    assert.equal(data.actorUserId,ownerId);
    assert.equal(data.organizationId,'org-default');
    assert.equal(data.legalEntityId,'legal-default');
    await desk.getByLabel('Invoice draft',{exact:true}).waitFor();
    assert.equal(await desk.getByRole('button',{name:'Create invoice Draft'}).count(),0);
    assert.equal(await page.getByRole('button',{name:'New contract / SOW'}).count(),0);
    for (const path of [workspace,batches]) {
      for (const headers of [{'x-organization-id':'foreign'}, {'x-legal-entity-id':'foreign'}]) {
        const response = await request(path,{headers});
        assert.equal(response.status(),403);
        assert.equal((await response.json()).error.code,'ORG_SCOPE_DENIED');
      }
    }
    const attempt = await request(batches,{method:'POST',data:{
      requestId:randomUUID(),expectedOwnerKey:data.ownerKey,reason:'Synthetic read-only role check',
      definition:{clientId:'test',contractId:'test',engagementId:'test',currency:'USD',
        periodStart:'2026-01-01',periodEnd:'2026-01-31',periodBasis:'WORK_DATE',ownerUserId:ownerId,ownerRole:'ProjectManager'},
    }});
    assert.equal(attempt.status(),403);
    // Exercise the server before refreshing browser permissions.
    await revoke([invoice]);
    await expectAccess(200,403);
    await refresh();
    await readOnly.waitFor();
    await restricted();
  } finally {
    if (active.size) await revoke([...active]);
  }
  await expectAccess(403,403);
  await refresh();
  await page.waitForURL('**/no-access');
  await page.getByRole('heading',{name:'Access denied',exact:true}).waitFor();
  assert.equal(await desk.count(),0);
  assert.equal(await readOnly.count(),0);
}
