import {setTimeout as delay} from 'node:timers/promises';
import {collectAssignmentLeaveBreaches,dispatchAssignmentLeaveOverdue} from '../server/modules/approvals/assignment-leave-escalation.mjs';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { startFixtureServer } from './support/compiled-fixture-server.mjs';
import { chromium } from 'playwright';
import { commercialFixture as f, withCommercialDatabase, migrateCommercialDatabase, withCommercialApi } from './support/commercial-drafting-test.mjs';
import { seedAssignmentApproval, assignmentApprovalDefinition, decideAssignment, ASSIGNMENT_APPROVAL_BASE as base } from './support/assignment-approval-test.mjs';
import { actualCapacityDefinition } from './support/actual-work-test.mjs';
import { workPermissions } from './support/work-assignment-test.mjs';
import { nativeCheckpoint } from '../shared/native-forecast.mjs';
const root = fileURLToPath(new URL('../', import.meta.url)), role = 'Synthetic approved creation role';
await withCommercialDatabase(async ({ pool, databaseUrl }) => {
  await migrateCommercialDatabase(pool);
  const fx = await seedAssignmentApproval(pool), { identities: ids, today } = fx, ends = nativeCheckpoint(today, 3);
  await pool.query("insert into role_definitions(id,name,department,description)values('synthetic-creation-role',$1,'Delivery','Synthetic explicit role')", [role]);
  await withCommercialApi({ databaseUrl, identities: ids, timeZone: 'Pacific/Kiritimati' }, async ({ request, tokenFor, baseUrl: apiUrl }) => {
    for (const [path, body, status] of [
      ['/api/settings', { expectedWeeklyHours: 56, utilizationThresholdHigh: 100, utilizationThresholdLow: 80, benchThreshold: 20 }, 200],
      ['/api/v1/worker-capacity/workers/' + f.ownerId + '/profiles', { expectedLatestId: null, effectiveFrom: today, definition: actualCapacityDefinition, reason: 'Synthetic explicit prospective creation capacity' }, 201],
    ]) { const r = await request(path, { method: 'POST', body }); assert.equal(r.status, status, JSON.stringify(r.body)); }
    const fixtureServer = await startFixtureServer({ root, fixtures: ['assignment-creation'], apiUrl }); let browser;
    try {
      const origin = fixtureServer.url, url = origin + '/tests/fixtures/assignment-creation.html'; browser = await chromium.launch({ headless: true });
      const errors = [], external = [], admin = [...workPermissions, 'reports.view_utilization', 'employees.manage', 'permissions.manage', 'notifications.manage', 'notifications.view'];
      const make = async (identity, permissions = admin) => { const c = await browser.newContext({ viewport: { width: 1800, height: 1300 }, timezoneId: 'Pacific/Kiritimati' }); await c.addInitScript(({ session, scope, token }) => { sessionStorage.setItem('workos_session', JSON.stringify(session)); sessionStorage.setItem('workos_organization_scope', JSON.stringify(scope)); sessionStorage.setItem('workos_api_token', token); }, { session: { id: identity.employeeRecordId ?? identity.id, employeeId: identity.employeeId ?? identity.id, userName: identity.username, name: 'Synthetic creation actor', role: identity.role, permissionRole: identity.role, permissions }, scope: { organizationId: f.organizationId, legalEntityId: f.legalEntityId }, token: tokenFor(identity) }); const p = await c.newPage(); p.setDefaultTimeout(20000); p.on('pageerror', e => errors.push(e.stack ?? e.message)); p.on('request', r => { if (/^https?:/.test(r.url()) && new URL(r.url()).origin !== origin) external.push(r.url()); }); await p.goto(url); return p; };
      const a = await make(ids.manager), b = await make(ids.second), r = await make(ids.requester), planner = await make(ids.manager), w = await make(ids.reader, ['employees.view', 'projects.view', 'timesheets.submit', 'employee_workspace.view', 'notifications.view']);
      const region = (p, name) => p.getByRole('region', { name, exact: true }), nav = (p, name) => p.getByRole('button', { name, exact: true }).click(), reply = (p, path, method = 'GET') => p.waitForResponse(r => new URL(r.url()).pathname === path && r.request().method() === method), result = async (promise, status = 200) => { const response = await promise; assert.equal(response.status(), status, await response.text()); return response.json(); };
      await nav(a, 'Creation approvals');
      for (const [scope,button] of [['Material assignment proposals','Show overdue material assignment proposals'],
        ['Governed assignment creation approvals','Show overdue assignment creation requests']]) {
        const queue=region(a,scope);
        await queue.getByRole('button',{name:button,exact:true}).click();
        await queue.getByText('No overdue stages in your current scope.',{exact:true}).waitFor();
      }
      const config = region(a, 'Material assignment approval policy'); await config.getByRole('button', { name: 'Load material assignment configuration', exact: true }).click();
      await config.getByLabel('Material policy workers', { exact: true }).selectOption(f.ownerId); await config.getByLabel('Material policy effective date', { exact: true }).fill(today); await config.getByLabel('Fields requiring material approval', { exact: true }).selectOption('quantityExact'); await config.getByLabel('Require creation approval', { exact: true }).selectOption('enabled');
      await config.getByLabel('Assignment stage 1 account', { exact: true }).selectOption(ids.manager.id); await config.getByLabel('Assignment stage 1 role', { exact: true }).selectOption('Admin'); await config.getByRole('button', { name: 'Add assignment approval stage', exact: true }).click(); await config.getByLabel('Assignment stage 2 account', { exact: true }).selectOption(ids.second.id); await config.getByLabel('Assignment stage 2 role', { exact: true }).selectOption('Admin'); await config.getByLabel('Assignment template locale', { exact: true }).fill('en-GB');
      await config.getByLabel('Time allowed per stage (minutes, optional)',{exact:true}).fill('2');
      await config.getByLabel('Remind approvers before the deadline (minutes, optional)',{exact:true}).fill('1');
      await config.getByLabel('Escalation recipient (optional)',{exact:true}).selectOption(ids.manager.id);
      await config.getByLabel('Overdue notification title',{exact:true}).fill('Stage {{stageNumber}} requires attention');
      await config.getByLabel('Overdue notification body',{exact:true}).fill('Check {{sourceRef}} for {{workerCode}}.');
      for (const t of assignmentApprovalDefinition(ids).templates) { await config.getByLabel('Assignment ' + t.key + ' title', { exact: true }).fill(t.subject); await config.getByLabel('Assignment ' + t.key + ' body', { exact: true }).fill(t.body); }
      await config.getByLabel('Assignment informational completion', { exact: true }).selectOption('enabled'); await config.getByLabel('Material policy reason', { exact: true }).fill('Synthetic explicit creation approval adoption'); let pending = reply(a, base + '/policies', 'POST'); await config.getByRole('button', { name: 'Record material assignment policy', exact: true }).click(); const adopted = await result(pending, 201); assert.equal(adopted.policy.definition.creationRequired, true);

      await nav(planner, 'Creation forecast'); await nav(planner, 'Use native percentage forecast'); const forecast = region(planner, 'Native percentage forecast'); await forecast.getByRole('button', { name: 'Load forecast workers', exact: true }).click(); await forecast.getByLabel('Forecast worker', { exact: true }).selectOption(f.ownerId); await forecast.getByLabel('Forecast as-of date', { exact: true }).fill(today); await forecast.getByLabel('Native forecast horizon', { exact: true }).selectOption('3');
      const calculate = async () => { const pending = reply(planner, '/api/v1/native-forecast/workers/' + f.ownerId + '/period'); await forecast.getByRole('button', { name: 'Calculate native forecast', exact: true }).click(); return result(pending); }, initial = await calculate(); assert.deepEqual(initial.result.points.map(p => p.declaredPercentageExact), ['0', '0', '0', '0']);
      const demand = region(r, 'Resource demand planning'); await demand.getByRole('button', { name: 'Load demand workspace', exact: true }).click(); await demand.getByRole('button', { name: 'New demand', exact: true }).click(); await demand.getByLabel('Demand project', { exact: true }).selectOption(f.projectId); await demand.getByLabel('Demand title', { exact: true }).fill('Synthetic governed staffing demand'); await demand.getByLabel('Exact assignment role', { exact: true }).fill(role); await demand.getByLabel('Demand starts', { exact: true }).fill(today); await demand.getByLabel('Demand ends', { exact: true }).fill(ends); await demand.getByLabel('Declared quantity', { exact: true }).fill('20'); await demand.getByLabel('Declared quantity unit', { exact: true }).selectOption('percentage'); await demand.getByLabel('Recorded planning status', { exact: true }).selectOption('Open'); await demand.getByLabel('Demand change reason', { exact: true }).fill('Synthetic explicit staffing need');
      const demandReply = r.waitForResponse(p => new URL(p.url()).pathname.startsWith('/api/v1/resource-demand/demands/') && new URL(p.url()).pathname.endsWith('/versions') && p.request().method() === 'POST'); await demand.getByRole('button', { name: 'Record demand version', exact: true }).click(); const demandBody = await result(demandReply, 201), demandId = demandBody.id;
      await demand.getByRole('button', { name: 'Find demand capability candidates', exact: true }).click(); await demand.getByRole('button', { name: 'Focus assignment for SYNTHETIC-COMMERCIAL-LOCAL', exact: true }).click(); await r.getByRole('button', { name: 'New Allocation', exact: true }).click(); await r.getByRole('heading', { name: 'Create New Allocation', exact: true }).waitFor(); const form = r.locator('form').filter({ has: r.getByRole('button', { name: 'Confirm Allocation', exact: true }) });
      await form.locator('select').nth(0).selectOption(f.ownerId); await form.locator('select').nth(1).selectOption(f.projectId); await form.locator('select').nth(2).selectOption({ label: role }); await form.locator('select').nth(3).selectOption('true'); await form.locator('select').nth(4).selectOption('Active'); const range = form.locator('input[type=range]'); await range.focus(); await range.press('Home'); for (let i = 0; i < 4; i++) await range.press('ArrowRight'); await form.locator('input[type=date]').nth(0).fill(today); await form.locator('input[type=date]').nth(1).fill(ends);
      await nav(r, 'Request configured creation approval'); const creation = region(r, 'Configured assignment creation request'); await creation.getByRole('button', { name: 'Load creation approval policy', exact: true }).click(); await creation.getByLabel('Creation request reason', { exact: true }).fill('Synthetic governed staffing creation'); pending = reply(r, base + '/creations', 'POST'); await creation.getByRole('button', { name: 'Submit configured creation request', exact: true }).click(); const created = await result(pending, 201), instance = created.instance; assert.equal(instance.proposed.quantityExact, '20'); await creation.getByRole('article', { name: 'Recorded assignment creation request', exact: true }).waitFor();
      await r.getByRole('button', { name: 'Close allocation form', exact: true }).click();
      const absent = async () => { assert.equal((await pool.query('select count(*)::int n from project_allocations where id=$1', [instance.assignmentId])).rows[0].n, 0); assert.equal((await pool.query('select count(*)::int n from assignment_versions where assignment_id=$1', [instance.assignmentId])).rows[0].n, 0); assert.equal((await calculate()).result.sourceToken, initial.result.sourceToken); };
      await absent();
      await delay(Math.max(0,Date.parse(instance.stageDeadline.dueAt)-Date.now()+50));
      await collectAssignmentLeaveBreaches(pool);
      await dispatchAssignmentLeaveOverdue(pool);
      await nav(a,'Creation notifications');
      const lateInbox=region(a,'Canonical work approval notifications');
      await lateInbox.getByRole('button',{name:'Load my governed notifications',exact:true}).click();
      const lateNotice=lateInbox.getByRole('article').filter({hasText:'approval.overdue_or_escalated'});
      await lateNotice.getByRole('heading',{name:'Stage 1 requires attention',exact:true}).waitFor();
      await lateNotice.getByText('Check assignment/'+instance.assignmentId+' for '+instance.worker.code+'.',{exact:true}).waitFor();
      await lateNotice.getByRole('button',{name:/Mark governed notification read/}).click();
      await lateNotice.getByText(/In-app Required · Read /).waitFor();
      const decide = async page => { await nav(page, 'Creation approvals'); const q = region(page, 'Governed assignment creation approvals'); await q.getByLabel('Creation approval reference', { exact: true }).fill(instance.id); const loaded = reply(page, base + '/creation-instances/' + instance.id); await q.getByRole('button', { name: 'Load current creation approval', exact: true }).click(); const inspected = await result(loaded); await q.getByRole('region',{name:'Overdue delivery history'}).getByText(/Delivered · Attempts 1/).waitFor(); await q.getByText(inspected.instance.stageDeadline.dueAt,{exact:true}).first().waitFor(); await q.getByLabel('Creation decision reason', { exact: true }).fill('Synthetic named creation stage'); const pending = reply(page, base + '/instances/' + instance.id + '/decisions', 'POST'); await q.getByRole('button', { name: 'Approve assignment creation stage', exact: true }).click(); const out = await result(pending, 201); await q.getByRole('article', { name: 'Assignment creation decision receipt', exact: true }).waitFor(); return out; };
      assert.equal((await decide(a)).receipt.outcome.status, 'Pending'); await absent(); assert.equal((await decide(b)).receipt.outcome.status, 'Approved');
      const versions = (await pool.query('select * from assignment_versions where assignment_id=$1', [instance.assignmentId])).rows; assert.equal(versions.length, 1); assert.equal(versions[0].sequence, 1); assert.equal(versions[0].change_kind, 'Created');
      const native = await calculate(); assert.deepEqual(native.result.points.map(p => p.declaredPercentageExact), ['20', '20', '20', '20']); assert.notEqual(native.result.sourceToken, initial.result.sourceToken); assert.equal(native.result.assignments[0].versionId, versions[0].id);
      await nav(r, 'Creation staffing'); const link = region(r, 'Resource demand planning'); await link.getByRole('button', { name: 'Load demand workspace', exact: true }).click(); await link.getByRole('list', { name: 'Scoped demand records', exact: true }).getByRole('button').filter({ hasText: 'Synthetic governed staffing demand' }).click(); await link.getByRole('button', { name: 'Refresh assignment references', exact: true }).click(); await link.getByRole('button', { name: 'Add assignment reference ' + instance.assignmentId, exact: true }).click(); await link.getByLabel('Demand change reason', { exact: true }).fill('Synthetic explicit effective assignment reference'); const linkedReply = reply(r, '/api/v1/resource-demand/demands/' + demandId + '/versions', 'POST'); await link.getByRole('button', { name: 'Record demand version', exact: true }).click(); const linked = await result(linkedReply, 201); assert.equal(linked.current.definition.status, 'Open', 'Documentary reference is not invented quantitative fulfilment'); assert.equal(linked.current.links[0].assignmentId, instance.assignmentId);
      await nav(w, 'Creation own period'); const own = region(w, 'My authoritative period'); await own.getByLabel('My period starts', { exact: true }).fill(today); await own.getByLabel('My period ends', { exact: true }).fill(ends); pending = reply(w, '/api/v1/my-work-planning'); await own.getByRole('button', { name: 'Load my period', exact: true }).click(); const mine = await result(pending); assert.equal(mine.assignments.find(a => a.id === instance.assignmentId).versionId, versions[0].id);
      await nav(w, 'Creation notifications'); const inbox = region(w, 'Canonical work approval notifications'); await inbox.getByRole('button', { name: 'Load my governed notifications', exact: true }).click(); const notice = inbox.getByRole('article').filter({ hasText: 'approval.completed' }); await notice.waitFor(); await notice.getByText(/Creation request for reserved assignment/).waitFor(); await notice.getByRole('button', { name: /Mark governed notification read/ }).click(); await notice.getByText(/In-app Enabled · Read /).waitFor(); await inbox.getByRole('button', { name: 'Load my governed notifications', exact: true }).click(); await inbox.getByText(/In-app Enabled · Read /).waitFor();
      // The server may accept a sent old-owner request, but its late response
      // must never restore the cleared request UI or create an effective source.
      await r.getByRole('button', { name: 'New Allocation', exact: true }).click();
      const lateForm = r.locator('form').filter({ has: r.getByRole('button', { name: 'Confirm Allocation', exact: true }) });
      await lateForm.locator('select').nth(0).selectOption(f.ownerId); await lateForm.locator('select').nth(1).selectOption(f.projectId); await lateForm.locator('select').nth(2).selectOption({ label: role }); await lateForm.locator('select').nth(3).selectOption('true'); await lateForm.locator('select').nth(4).selectOption('Active'); await lateForm.locator('input[type=date]').nth(0).fill(today); await lateForm.locator('input[type=date]').nth(1).fill(ends);
      await nav(r, 'Request configured creation approval'); const latePanel = region(r, 'Configured assignment creation request'); await latePanel.getByRole('button', { name: 'Load creation approval policy', exact: true }).click(); await latePanel.getByLabel('Creation request reason', { exact: true }).fill('Synthetic late accepted creation request');
      const blocker = await pool.connect(); let open = false, lateInstance;
      try {
        await blocker.query('begin'); open = true; await blocker.query('select pg_advisory_xact_lock(hashtextextended($1,0))', ['commercial-lifecycle:' + f.organizationId + ':' + f.legalEntityId]);
        const sent = r.waitForRequest(p => new URL(p.url()).pathname === base + '/creations' && p.method() === 'POST'), received = reply(r, base + '/creations', 'POST');
        await latePanel.getByRole('button', { name: 'Submit configured creation request', exact: true }).click(); await sent; await r.evaluate(() => window.dispatchEvent(new Event('workos:organization-scope-switch-requested')));
        await latePanel.getByText('Account, active role or scope changed. Reload explicitly.', { exact: true }).waitFor(); await blocker.query('commit'); open = false;
        const accepted = await result(received, 201); lateInstance=accepted.instance; assert.equal(await latePanel.getByRole('article', { name: 'Recorded assignment creation request', exact: true }).count(), 0); assert.equal(await latePanel.getByLabel('Creation request reason', { exact: true }).count(), 0);
        assert.equal((await pool.query('select count(*)::int n from assignment_approval_instances where id=$1', [accepted.instance.id])).rows[0].n, 1); assert.equal((await pool.query('select count(*)::int n from project_allocations where id=$1', [accepted.instance.assignmentId])).rows[0].n, 0);
      } finally { if (open) await blocker.query('rollback'); blocker.release(); }
      const earlier=await decideAssignment(request,ids.manager,lateInstance);
      assert.equal(earlier.status,201,JSON.stringify(earlier.body));
      assert.equal(earlier.body.receipt.outcome.status,'Pending');
      const setReviewerScope=active=>pool.query(
        'update user_organization_scopes set active=$4 where user_id=$1 and organization_id=$2 and legal_entity_id=$3',
        [ids.second.id,f.organizationId,f.legalEntityId,active]);
      assert.equal((await setReviewerScope(false)).rowCount,1);
      try {
        await r.goto(url);
        await nav(r,'Creation approvals');
        const pendingCreation=region(r,'Governed assignment creation approvals');
        await pendingCreation.getByLabel('Creation approval reference',{exact:true}).fill(lateInstance.id);
        const selection=reply(r,base+'/creation-instances/'+lateInstance.id);
        await pendingCreation.getByRole('button',{name:'Load current creation approval',exact:true}).click();
        const {instance:unavailable}=await result(selection);
        assert.equal(unavailable.canWithdraw,true);
        assert.equal(unavailable.reviewerUnavailable,true);
        await pendingCreation.getByText('The named reviewer for the current stage no longer has decision authority.',{exact:true}).waitFor();
        await pendingCreation.getByLabel('Withdrawal reason',{exact:true}).fill('Synthetic withdraw unused creation');
        const withdrawn=reply(r,base+'/instances/'+lateInstance.id+'/withdrawals','POST');
        await pendingCreation.getByRole('button',{name:'Withdraw assignment proposal',exact:true}).click();
        const {instance:closed}=await result(withdrawn,201);
        assert.equal(closed.state.status,'Cancelled');
        assert.deepEqual(closed.transitions,[earlier.body.receipt]);
        await pendingCreation.getByRole('region',{name:'Assignment withdrawal receipt'}).getByText('Synthetic withdraw unused creation',{exact:true}).waitFor();
      } finally {
        await setReviewerScope(true);
      }
      assert.equal((await pool.query('select count(*)::int n from project_allocations where id=$1',[lateInstance.assignmentId])).rows[0].n,0);
      assert.deepEqual(errors, []); assert.deepEqual(external, []);
      console.log('Connected creation React/API/PostgreSQL receipt:', JSON.stringify({ today, demandId, instanceId: instance.id, assignmentId: instance.assignmentId, v1: versions[0].id, pendingNativePercent: '0', approvedNativePercent: '20', demandStatus: 'Open', canonicalWorkerRead: true }));
    } finally { await browser?.close(); await fixtureServer.close(); }
  });
});
console.log('Real explicit creation configuration, demand/candidate/Allocation Control request, no pending/intermediate allocation or V1/load, named stages, atomic effective assignment/history, explicit demand reference, own/native projections and canonical worker inbox/read passed. No defaults, conversion, reservation, external delivery or UAT claim.');
