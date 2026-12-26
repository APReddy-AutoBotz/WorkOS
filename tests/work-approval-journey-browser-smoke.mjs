import {collectOverdueWorkStages,collectWorkStageReminders} from '../server/modules/approvals/overdue-work.mjs';
import assert from 'node:assert/strict';
import {assertTimedApprovalAudits} from './support/timed-approval-audit-test.mjs';
import { fileURLToPath } from 'node:url';
import {startFixtureServer} from './support/compiled-fixture-server.mjs';
import { chromium } from 'playwright';
import { commercialFixture as f, withCommercialDatabase, migrateCommercialDatabase, withCommercialApi } from './support/commercial-drafting-test.mjs';
import { WORK_APPROVAL_BASE as api, workApprovalWorkers as workers, seedWorkApproval, prepareStagedWork, stagedDefinition, submitStagedWork, readApprovalOwner } from './support/work-approval-test.mjs';
import { workPermissions } from './support/work-assignment-test.mjs';
import { shiftCapacityDate } from '../shared/worker-capacity.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
await withCommercialDatabase(async ({ pool, databaseUrl }) => {
    await migrateCommercialDatabase(pool);
    await pool.query(`insert into role_permissions(role_name,permission_key,enabled) values('Admin','commercial.contracts.view',true),('Admin','timesheets.reopen_approved',true)
        on conflict(role_name,permission_key) do update set enabled=true`);
    const { identities, today } = await seedWorkApproval(pool), weekday = new Date(today + 'T00:00:00Z').getUTCDay(), monday = shiftCapacityDate(today, weekday === 6 ? 2 : weekday === 0 ? 1 : 1 - weekday), pastMonday = shiftCapacityDate(monday, -7);
    await withCommercialApi({ runBackgroundWorkers:process.argv.includes('--observe-deadline'), databaseUrl, identities }, async ({ baseUrl: apiUrl, request, tokenFor }) => {
        await prepareStagedWork(request, identities, today);
        assert.equal((await request('/api/v1/work-capture-modes/settings', { method: 'POST', body: { expectedLatestId: null, enabledModes: ['daily', 'weekly'] } })).status, 201);
        assert.equal((await request('/api/allocations', { method: 'POST', body: { employee_id: workers.first, project_id: f.projectId, percentage: 20, start_date: shiftCapacityDate(pastMonday,-7), end_date: shiftCapacityDate(today, 7), billable: false, status: 'Active' } })).status, 200);
        const fixtureServer = await startFixtureServer({root, fixtures: ['work-approval'], apiUrl});
        let browser;
        try {

            const origin = fixtureServer.url;
            browser = await chromium.launch({ headless: true });
            const errors = [], external = [], adminPermissions = [...workPermissions, 'permissions.manage', 'notifications.manage', 'notifications.view','commercial.contracts.view','timesheets.reopen_approved'], employeePermissions = ['employees.view', 'projects.view', 'timesheets.submit', 'employee_workspace.view', 'notifications.view'];
            const contextFor = async (identity, permissions) => { const c = await browser.newContext({ viewport: { width: 1600, height: 1200 }, timezoneId: 'Pacific/Kiritimati' }); await c.addInitScript(({ session, scope, token }) => { sessionStorage.setItem('workos_session', JSON.stringify(session)); sessionStorage.setItem('workos_organization_scope', JSON.stringify(scope)); sessionStorage.setItem('workos_api_token', token); }, { session: { id: identity.employeeRecordId ?? identity.id, employeeId: identity.employeeId ?? identity.id, userName: identity.username, name: 'Synthetic staged operator', role: identity.role, permissionRole: identity.role, permissions }, scope: { organizationId: f.organizationId, legalEntityId: f.legalEntityId }, token: tokenFor(identity) }); return c; };
            const ac = await contextFor(identities.manager, adminPermissions), bc = await contextFor(identities.second, adminPermissions), wc = await contextFor(identities.first, employeePermissions), a = await ac.newPage(), b = await bc.newPage(), w = await wc.newPage(), stale = await ac.newPage(), url = origin + '/tests/fixtures/work-approval.html';
            for (const p of [a, b, w, stale]) {
                p.setDefaultTimeout(20000);
                p.on('pageerror', e => errors.push(e.stack ?? e.message));
                p.on('request', r => { if (/^https?:/.test(r.url()) && new URL(r.url()).origin !== origin)
                    external.push(r.url()); });
            }
            await a.goto(url);
            const config = a.getByRole('region', { name: 'Staged work approval policy', exact: true });
            const workInbox = a.getByRole('region', { name: 'Governed work approval inbox', exact: true });
            const list = workInbox.getByRole('button', { name: 'Load governed work approvals', exact: true });
            const emptyList = workInbox.getByText('No governed work approvals in this scope.', { exact: true });
            const emptyPolicy = config.getByText('No saved work approval policies in this scope.', { exact: true });
            const reload = config.getByRole('button', { name: 'Load approval policy configuration', exact: true });
            const policyRoute = url => url.pathname === api + '/policies';
            const listRoute = url => url.pathname === api + '/instances';
            const writes = [];
            a.on('request', r => {
                if (r.method() !== 'GET' && new URL(r.url()).pathname.startsWith(api + '/')) writes.push(r.method());
            });
            await list.waitFor();
            assert.equal(await emptyList.count(), 0);
            assert.equal(await emptyPolicy.count(), 0);
            let hold;
            const pending = new Promise(resolve => { hold = resolve; });
            await a.route(listRoute, route => hold(route), { times: 1 });
            await list.click();
            const held = await pending;
            await workInbox.getByText('Loading retained work approval…').waitFor();
            assert.equal(await emptyList.count(), 0);
            assert(await list.isDisabled());
            await held.continue();
            await emptyList.waitFor();
            await reload.click();
            await emptyPolicy.waitFor();
            await a.setViewportSize({ width: 320, height: 850 });
            for (const region of [config, workInbox]) {
                assert(await region.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
            }
            await a.setViewportSize({ width: 1600, height: 1200 });
            assert.deepEqual(writes, []);
            const participants = config.getByRole('region', {name:'Policy workers', exact:true});
            const searchWorkers = participants.getByRole('searchbox', {name:'Search by name or worker code'});
            await participants.getByRole('checkbox').first().waitFor();
            assert.equal(await config.getByLabel('Template locale', { exact: true }).inputValue(), '');
            assert.equal(await config.getByLabel('Informational completion in-app', { exact: true }).inputValue(), '');
            assert.equal(await config.getByRole('button', { name: 'Record prospective work approval policy', exact: true }).isDisabled(), true);
            const definition = stagedDefinition(identities);
            const workerBox = id => participants.locator('input[type=checkbox][value="' + id + '"]');
            for (const id of definition.workerIds) await workerBox(id).check();
            await config.getByLabel('Policy effective date', { exact: true }).fill(today);
            await config.getByLabel('Stage 1 account', { exact: true }).selectOption(identities.manager.id);
            await config.getByLabel('Stage 1 role', { exact: true }).selectOption('Admin');
            await config.getByRole('button', { name: 'Add approval stage', exact: true }).click();
            await config.getByLabel('Stage 2 account', { exact: true }).selectOption(identities.second.id);
            await config.getByLabel('Stage 2 role', { exact: true }).selectOption('Admin');
            const observeDeadline=process.argv.includes('--observe-deadline'), minutes=observeDeadline?2:90;
            await config.getByLabel('Time allowed per approval stage (minutes, optional)').fill(String(minutes));
            await config.getByLabel('Remind approver before deadline (minutes, optional)').fill('1');
            await config.getByLabel('Escalation recipient (optional)').selectOption(identities.second.id);
            await config.getByLabel('Overdue title').fill('Late approval {{stageNumber}}');
            await config.getByLabel('Overdue body').fill('Review {{sourceRef}}');
            await config.getByLabel('Template locale', { exact: true }).fill('en-GB');
            for (const [t, label] of definition.templates.map((t, i) => [t, ['Action request', 'Correction', 'Completion'][i]])) {
                await config.getByLabel(label + ' title', { exact: true }).fill(t.subject);
                await config.getByLabel(label + ' body', { exact: true }).fill(t.body);
            }
            await config.getByLabel('Informational completion in-app', { exact: true }).selectOption('enabled');
            await config.getByLabel('Policy adoption reason', { exact: true }).fill('Synthetic browser explicit staged policy');
            const review = config.getByRole('region', { name: 'Routing review' });
            const record = config.getByRole('button', { name: 'Record prospective work approval policy', exact: true });
            const selectedNames = await participants.locator('input:checked').evaluateAll(items => items.map(el => el.labels[0].textContent));
            assert.equal(selectedNames.length, definition.workerIds.length);
            assert.match(await review.innerText(), /First routing version/);
            assert((await review.getByRole('status').innerText()).includes(today));
            const added = review.getByText('Added · ' + selectedNames.length, { exact: true });
            await added.focus();
            await added.press('Enter');
            for (const name of selectedNames) await review.getByText(name, { exact: true }).waitFor();
            const order = await review.locator('ol li').allTextContents();
            assert.deepEqual(order, [identities.manager, identities.second].map((u,i) => (i+1) + u.username + ' · Admin'));
            assert.match(await review.innerText(), new RegExp(minutes + ' minutes per stage'));
            for (const width of [320, 768, 1440]) {
                await a.setViewportSize({ width, height: 900 });
                assert(await review.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
            }
            await a.setViewportSize({ width: 1600, height: 1200 });
            assert.deepEqual(writes, []);
            const adoption = a.waitForResponse(r => new URL(r.url()).pathname === api + '/policies' && r.request().method() === 'POST');
            await config.getByRole('button', { name: 'Record prospective work approval policy', exact: true }).click();
            const adopted=await adoption;
            assert.equal(adopted.status(),201,await adopted.text());
            assert.equal((await adopted.json()).policy.definition.escalationUserId,identities.second.id);
            await config.getByRole('article', { name: 'Work approval policy 1', exact: true }).waitFor();
            assert.equal(await config.getByLabel('Policy effective date', { exact: true }).inputValue(), '');
            assert.equal(await config.getByRole('alert').count(), 0);
            assert.equal(await emptyPolicy.count(), 0);
            await a.route(policyRoute, route => route.fulfill({ status: 403, json: {} }), { times: 1 });
            await reload.click();
            await config.getByText('Current access could not be confirmed. Reload explicitly.').waitFor();
            assert.equal(await config.getByRole('article').count(), 0);
            assert.equal(await participants.count(), 0);
            assert.equal(await review.count(), 0);
            assert.equal(await emptyPolicy.count(), 0);
            await reload.click();
            await config.getByText('1 policy version loaded').waitFor();
            assert.deepEqual(writes, ['POST']);
            // Named Employee enters past work in daily capture, submits the same header from weekly capture.
            await w.goto(url);
            await w.getByRole('button', { name: 'Enter submitted work', exact: true }).click();
            const ready = () => w.waitForFunction(() => { const e = document.querySelector('select[aria-label="Capture mode"]'); return e && !e.disabled; });
            await ready();
            await w.getByRole('button', { name: 'Previous week', exact: true }).click();
            await ready();
            await w.getByLabel('Capture mode', { exact: true }).selectOption('daily');
            await w.getByLabel('Work date', { exact: true }).selectOption('2');
            const row = w.locator('tbody tr').first();
            await row.locator('select').nth(1).selectOption(f.projectId);
            await row.getByPlaceholder('0.0', { exact: true }).fill('1.25');
            await w.getByRole('button', { name: 'Edit Monday remark', exact: true }).click();
            await w.getByPlaceholder('Describe your work for this day in detail...', { exact: true }).fill('Synthetic staged daily work for inspection');
            await w.getByRole('button', { name: 'Save Daily Remark', exact: true }).click();
            await w.getByLabel('Capture mode', { exact: true }).selectOption('weekly');
            // A reviewer may lose access between policy adoption and submission.
            // The employee must be able to save the same week without changing its work.
            const employeeButton = name => w.getByRole('button', { name, exact: true });
            const writeWeek = () => w.waitForResponse(r => new URL(r.url()).pathname === '/api/timesheets' && r.request().method() === 'POST');
            const reviewerScope = active => pool.query('update user_organization_scopes set active=$1 where user_id=$2 and organization_id=$3 and legal_entity_id=$4',
                [active, identities.second.id, f.organizationId, f.legalEntityId]);
            const reviewerInbox = enabled => pool.query("update role_permissions set enabled=$1 where role_name='Admin' and permission_key='notifications.view'", [enabled]);
            const refusedSubmission = async code => {
                const message = w.getByRole('alert').filter({hasText:'This week could not be sent for approval.'});
                assert.equal(await message.count(), 0);
                const refused = writeWeek();
                await employeeButton('Submit for Approval').click();
                const failure = await refused;
                assert.equal(failure.status(), 409);
                assert.equal((await failure.json()).code, code);
                await message.waitFor();
                assert.match(await message.innerText(), /Save Draft.*approval route/);
                assert.doesNotMatch(await message.innerText(), /reload/i);
                assert.ok(await employeeButton('Save Draft').isEnabled());
                await message.getByRole('button').click();
            };
            assert.equal((await reviewerScope(false)).rowCount, 1);
            try {
                await employeeButton('Compact editor').click();
                await w.setViewportSize({width:375,height:812});
                await employeeButton('Review week').click();
                await refusedSubmission('WORK_APPROVAL_RELATIONSHIP_UNAVAILABLE');
                await w.getByText('Week total · 1.25h', {exact:true}).waitFor();
                assert.equal((await pool.query('select 1 from timesheets where employee_id=$1', [workers.first])).rowCount, 0);
            } finally {
                await reviewerScope(true);
            }
            await w.setViewportSize({width:1600,height:1200});
            await employeeButton('Detailed editor').click();
            assert.equal((await reviewerInbox(false)).rowCount, 1);
            try {
                await refusedSubmission('WORK_APPROVAL_ACTOR_UNAVAILABLE');
                const draft = writeWeek();
                await employeeButton('Save Draft').click();
                const saved = await draft;
                assert.equal(saved.status(), 200, await saved.text());
                await w.getByText('Draft timesheet saved.', {exact:true}).waitFor();
                const sheet = (await saved.json()).id;
                assert.deepEqual((await pool.query(`select t.status,e.hours::float8 hours,e.remark from timesheets t
                    join timesheet_entries e on t.id=e.timesheet_id where t.id=$1`, [sheet])).rows,
                    [{status:'Draft',hours:1.25,remark:'Synthetic staged daily work for inspection'}]);
                for (const table of ['work_submission_evidence','work_approval_instances']) {
                    assert.equal((await pool.query('select 1 from '+table+' where timesheet_id=$1', [sheet])).rowCount, 0);
                }
            } finally {
                await reviewerInbox(true);
            }
            // The error code alone cannot establish rollback after a service failure.
            await w.route('**/api/timesheets', route => route.fulfill({
                status:503, json:{code:'WORK_APPROVAL_ACTOR_UNAVAILABLE',error:'Submission outcome unknown.'},
            }), {times:1});
            await employeeButton('Submit for Approval').click();
            await w.getByText(/Submission outcome unknown.*Reload work/).waitFor();
            assert.ok(await employeeButton('Save Draft').isDisabled());
            await employeeButton('Reload work').click();
            await ready();
            const submitted = writeWeek();
            await employeeButton('Submit for Approval').click();
            const reply = await submitted;
            assert.equal(reply.status(), 200, await reply.text());
            const timesheetId = (await reply.json()).id, instance = (await pool.query('select * from work_approval_instances where timesheet_id=$1', [timesheetId])).rows[0];
            const reportedDeadline = async () => {
                const report = await request('/api/reports/approval-sla', {identity: identities.manager});
                assert.equal(report.status, 200);
                return Date.parse(report.body.rows.find(row => row.entity_id === timesheetId).due_at);
            };
            assert.equal(await reportedDeadline(), instance.created_at.getTime() + minutes * 60_000);
            const observed=()=>pool.query('select stage,due_at from work_approval_overdue_stages where instance_id=$1 order by stage',[instance.id]);
            assert.equal((await observed()).rowCount,0);
            await assert.rejects(pool.query('insert into work_approval_overdue_stages(instance_id,stage,due_at) select instance_id,stage,due_at from work_approval_timed_stages where instance_id=$1',[instance.id]),{code:'WGA05'});
            const reminderRows=()=>pool.query('select * from work_approval_reminder_inbox where instance_id=$1',[instance.id]);
            await collectWorkStageReminders(pool);
            assert.equal((await reminderRows()).rowCount,0);
            if (observeDeadline) {
                const deadline=await reportedDeadline();
                const approverScope=[identities.manager.id,f.organizationId,f.legalEntityId];
                const setScope='update user_organization_scopes set active=$4 where user_id=$1 and organization_id=$2 and legal_entity_id=$3';
                await pool.query(setScope,[...approverScope,false]);
                await w.waitForTimeout(Math.max(0,deadline-60_000-Date.now())+10);
                await collectWorkStageReminders(pool);
                assert.equal((await reminderRows()).rowCount,0);
                await pool.query(setScope,[...approverScope,true]);
                await Promise.all([collectWorkStageReminders(pool), collectWorkStageReminders(pool)]);
                const receipts=(await reminderRows()).rows;
                assert.equal(receipts.length,1);
                assert.equal(receipts[0].user_id,identities.manager.id);
                const page=await request(api+'/inbox',{identity:identities.manager});
                const reminder=page.body.notifications.find(n=>n.id===receipts[0].id);
                assert.equal(reminder.reminder,true);
                assert.equal(reminder.eventKey,'approval.action_required');
                assert.equal(page.body.notifications.filter(n=>n.eventId===reminder.eventId).length,2);
                const read=await request(api+'/inbox/'+reminder.id+'/read',{method:'POST',identity:identities.manager,body:{expectedOwnerKey:page.body.ownerKey}});
                assert.equal(read.status,200);
                assert.ok(read.body.notification.readAt);
                const detail=await request(api+'/instances/'+instance.id,{identity:identities.manager});
                assert.deepEqual(detail.body.instance.stageReminders,[{stage:0,deliveredAt:reminder.createdAt,readAt:read.body.notification.readAt}]);
                const other=await request(api+'/inbox',{identity:identities.second});
                assert(!other.body.notifications.some(n=>n.id===reminder.id));
                const reminderPage=await ac.newPage();
                await reminderPage.goto(url);
                await reminderPage.getByRole('button',{name:'My notifications',exact:true}).click();
                await reminderPage.getByRole('button',{name:'Load my governed notifications'}).click();
                const reminderCard=reminderPage.locator('[data-notice-id="'+reminder.id+'"]');
                await reminderCard.getByText('Review reminder',{exact:true}).waitFor();
                await reminderCard.getByText('Reminder - '+reminder.title.replaceAll('timesheet/'+reminder.timesheetId,'timesheet'),{exact:true}).waitFor();
                assert.equal(await reminderCard.getByRole('button',{name:'Mark as read'}).count(),0);
                await reminderPage.close();
                const scopeParams=[identities.second.id,f.organizationId,f.legalEntityId];
                const toggle='update user_organization_scopes set active=$4 where user_id=$1 and organization_id=$2 and legal_entity_id=$3';
                await pool.query(toggle,[...scopeParams,false]);
                // Exercise the production worker on a real elapsed deadline only in the clock rehearsal.
                const decisionClient=await pool.connect();
                try {
                    await decisionClient.query('begin');
                    await decisionClient.query('select id from work_approval_instances where id=$1 for update',[instance.id]);
                    await w.waitForTimeout(Math.max(0,deadline-Date.now())+10);
                    await collectOverdueWorkStages(pool);
                    assert.equal((await observed()).rowCount,0);
                } finally {
                    await decisionClient.query('rollback');
                    decisionClient.release();
                }
                await Promise.all([collectOverdueWorkStages(pool),collectOverdueWorkStages(pool)]);
                assert.deepEqual((await observed()).rows,[{stage:0,due_at:new Date(deadline)}]);
                const failedUntil=Date.now()+45_000;
                const attempts=()=>pool.query('select failure from work_approval_overdue_attempts where instance_id=$1 and stage=0 order by attempt',[instance.id]);
                while (!(await attempts()).rowCount && Date.now()<failedUntil) await w.waitForTimeout(1000);
                assert.deepEqual((await attempts()).rows,[{failure:'RECIPIENT_UNAVAILABLE'}]);
                assert.equal((await pool.query('select id from work_approval_overdue_inbox where instance_id=$1',[instance.id])).rowCount,0);
                await pool.query(toggle,[...scopeParams,true]);
                const waitUntil=Date.now()+100_000;
                const deliveries=()=>pool.query('select id,user_id,reasons from work_approval_overdue_inbox where instance_id=$1',[instance.id]);
                while ((await deliveries()).rowCount===0 && Date.now()<waitUntil) await w.waitForTimeout(1000);
                const delivered=(await deliveries()).rows;
                assert.equal(delivered.length,2);
                assert.deepEqual((await attempts()).rows,[{failure:'RECIPIENT_UNAVAILABLE'},{failure:null}]);
                await assertTimedApprovalAudits(pool,f,instance.id,'Work',[
                    ['Reminder',1,1,'REMINDER_WINDOW'],['Overdue',1,0,'RECIPIENT_UNAVAILABLE'],['Overdue',2,2,'STAGE_OVERDUE'],
                ]);
                const noticePage=await ac.newPage();
                await noticePage.goto(url);
                await noticePage.getByRole('button',{name:'My notifications',exact:true}).click();
                const inbox=noticePage.getByRole('region',{name:'Canonical work approval notifications'});
                await inbox.getByRole('button',{name:'Load my governed notifications'}).click();
                await inbox.getByText('Late approval 1',{exact:true}).waitFor();
                await noticePage.close();
                for (const [recipient,reason] of [[identities.manager,'current_stage_approver'],[identities.second,'escalation_target']]) {
                    const row=delivered.find(r=>r.user_id===recipient.id);
                    assert.deepEqual(row.reasons,[reason]);
                    const page=await request(api+'/inbox',{identity:recipient});
                    const own=page.body.notifications.find(n=>n.id===row.id);
                    assert.equal(own.eventKey,'approval.overdue_or_escalated');
                    assert.equal(own.policyClass,'CONTROL_MANDATORY');
                    assert.equal(own.title,'Late approval 1');
                    const ack=await request(api+'/inbox/'+row.id+'/read',{method:'POST',identity:recipient,body:{expectedOwnerKey:page.body.ownerKey}});
                    assert.equal(ack.status,200,JSON.stringify(ack.body));
                    assert(ack.body.notification.readAt);
                }
                const workerInbox=await request(api+'/inbox',{identity:identities.first});
                assert(!workerInbox.body.notifications.some(n=>n.eventKey==='approval.overdue_or_escalated'));

            }
            assert(instance);
            assert.equal(instance.requester_user_id, identities.first.id);
            await list.click();
            const source = workInbox.getByRole('article', { name: 'Approval source ' + instance.id });
            await source.waitFor();
            await workInbox.getByText('1 work approval loaded').waitFor();
            await a.route(listRoute, route => route.fulfill({ status: 503, json: {} }), { times: 1 });
            await list.click();
            await workInbox.getByText('Current source, policy or stage could not be confirmed. Reload explicitly.').waitFor();
            assert.equal(await source.count(), 0);
            assert.equal(await emptyList.count(), 0);
            await list.click();
            await source.waitFor();
            const panel = p => p.getByRole('region', { name: 'Governed work approval inbox', exact: true }), load = async (p) => { const q = panel(p); await q.getByLabel('Approval instance reference', { exact: true }).fill(instance.id); await q.getByRole('button', { name: 'Load current work approval', exact: true }).click(); await q.getByRole('article', { name: 'Current governed work approval', exact: true }).waitFor(); return q; }, decide = async (p, reason, decision = 'Approve') => { const q = panel(p); await q.getByLabel('Work approval decision reason', { exact: true }).fill(reason); const r = p.waitForResponse(r => new URL(r.url()).pathname === api + '/instances/' + instance.id + '/decisions' && r.request().method() === 'POST'); await q.getByRole('button', { name: decision + ' current work stage', exact: true }).click(); return r; };
            const ap = await load(a);
            assert.equal(await emptyList.count(), 0);
            assert.equal(await source.count(), 0);
            const retained = ap.getByRole('region', { name: 'Retained work for this approval', exact: true });
            const retainedNote = retained.getByText('Synthetic staged daily work for inspection', { exact: true });
            await retainedNote.waitFor();
            const originalViewport = a.viewportSize();
            const entries = retained.getByRole('table', { name: 'Exact retained entries for inspection before deciding' });
            const entry = entries.getByRole('row').filter({ has: a.getByText('Synthetic staged daily work for inspection', { exact: true }) });
            const cells = entry.getByRole('cell');
            const contents = await cells.allTextContents();
            assert.equal(contents.length, 4);
            for (const width of [320, 375, 768, 1440]) {
                await a.setViewportSize({width, height: 900});
                assert.deepEqual(await cells.allTextContents(), contents);
                assert.equal(await entries.getByRole('columnheader').count(), 4);
                const layout = await entry.evaluate(row => {
                    const [date, work, hours, notes] = [...row.cells].map(cell => cell.getBoundingClientRect());
                    const range = document.createRange();
                    range.selectNodeContents(row.cells[0]);
                    return {
                        lines: range.getClientRects().length,
                        stacked: notes.top >= work.bottom && hours.top >= work.bottom,
                        aligned: date.top === work.top && work.top === hours.top && hours.top === notes.top,
                        fits: row.closest('section').scrollWidth <= row.closest('section').clientWidth,
                    };
                });
                assert.equal(layout.lines, 1, 'Read the complete date at ' + width);
                assert.ok(layout.fits, 'Keep the retained work in the panel at ' + width);
                if (width <= 375) assert.ok(layout.stacked);
                if (width === 1440) assert.ok(layout.aligned);
            }
            await a.setViewportSize(originalViewport);
            await stale.goto(url);
            await load(stale);
            assert.equal((await decide(a, 'Synthetic stage one approval')).status(), 201);
            const transition = (await pool.query('select created_at from work_approval_transitions where instance_id=$1 and sequence=1', [instance.id])).rows[0];
            assert.equal(await reportedDeadline(), transition.created_at.getTime() + minutes * 60_000);
            await ap.getByRole('article', { name: 'Recorded work stage receipt', exact: true }).waitFor();
            assert.equal((await pool.query('select status from timesheets where id=$1', [timesheetId])).rows[0].status, 'Submitted');
            assert.equal((await decide(stale, 'Synthetic stale first-stage attempt')).status(), 409);
            await panel(stale).getByText('Write not confirmed. Read current history before another attempt.', { exact: true }).waitFor();
            // A different request already won the stage. Its receipt must not confirm this attempt.
            const stalePanel = panel(stale);
            const checkStale = stalePanel.getByRole('button', {name:'Check decision history'});
            await checkStale.waitFor();
            assert.ok(await checkStale.evaluate(el => el === document.activeElement));
            await checkStale.press('Enter');
            const missing = stalePanel.getByText(/No matching decision in the latest history/);
            await missing.waitFor();
            assert.ok(await missing.evaluate(el => el === document.activeElement));
            assert.equal(await stalePanel.getByRole('button',{name:'Approve current work stage'}).count(),0);
            assert.equal(await stalePanel.getByText(/Decision recorded · Stage/).count(),0);
            await stalePanel.getByLabel('Approval instance reference',{exact:true}).fill('');
            assert.equal(await missing.count(),0);
            await b.goto(url);
            await load(b);
            const finalDecision = await decide(b, 'Synthetic final work approval');
            assert.equal(finalDecision.status(), 201);
            const {receipt} = await finalDecision.json();
            const {rows:sourceAudit} = await pool.query(`select operation_id, user_id,
                old_value->>'status' as previous, new_value->>'status' as saved from audit_logs
                where entity_type='Timesheet' and entity_id=$1 and action='Approve Timesheet'`, [timesheetId]);
            assert.deepEqual(sourceAudit, [{operation_id:receipt.operationId, user_id:identities.second.id,
                previous:'Submitted', saved:'Approved'}]);
            await panel(b).getByRole('article', { name: 'Recorded work stage receipt', exact: true }).waitFor();
            assert.equal((await pool.query('select status from timesheets where id=$1', [timesheetId])).rows[0].status, 'Approved');
            await load(a);
            assert.equal(await ap.getByRole('button', { name: 'Approve current work stage', exact: true }).count(), 0);
            assert.equal(await ap.getByRole('region', { name: 'Immutable work stage history', exact: true }).getByRole('article').count(), 2);
            const correctionEvidence = ap.getByRole('region',{name:'Approved-work correction evidence',exact:true});
            await correctionEvidence.getByRole('button',{name:'Inspect correction evidence',exact:true}).click();
            await correctionEvidence.getByText('Reporting periods open · Reopen policy unconfigured',{exact:true}).waitFor();
            await correctionEvidence.getByText('Exact retained references · None found in the inspected ledgers',{exact:true}).waitFor();
            await w.getByRole('button', { name: 'My notifications', exact: true }).click();
            const inbox = w.getByRole('region', { name: 'Canonical work approval notifications', exact: true });
            await inbox.getByRole('button', { name: 'Load my governed notifications', exact: true }).click();
            const note = inbox.getByRole('article').filter({ hasText: 'approval.completed' });
            await note.waitFor();
            await note.getByText('Review completed',{exact:true}).waitFor();
            await note.getByText('Unread',{exact:true}).waitFor();
            const summary=note.getByText('Notice details',{exact:true});
            const mark=note.getByRole('button',{name:'Mark as read',exact:true});
            const noticeId=await note.getAttribute('data-notice-id');
            assert.ok(noticeId);
            const visible=await note.innerText();
            assert.ok(!visible.includes(instance.id) && !visible.includes(noticeId) && !visible.includes('approval.completed'));
            const oldViewport=w.viewportSize();
            await w.setViewportSize({width:320,height:900});
            await summary.press('Enter');
            await note.getByText('Approval instance '+instance.id,{exact:true}).waitFor();
            await note.getByText('Notification '+noticeId,{exact:true}).waitFor();
            await note.getByText('Recipient reasons: affected_worker, requester · In-app Enabled · Unread', { exact: true }).waitFor();
            assert.ok(await note.evaluate(el=>el.scrollWidth<=el.clientWidth && el.getBoundingClientRect().right<=innerWidth));
            await mark.press('Enter');
            await note.getByText(/In-app Enabled · Read /).waitFor();
            await mark.waitFor({state:'detached'});
            await w.setViewportSize(oldViewport);
            await w.route('**/api/v1/work-approvals/inbox',r=>r.abort('failed'),{times:1});
            await inbox.getByRole('button', { name: 'Load my governed notifications', exact: true }).click();
            await inbox.getByText(/could not be confirmed/).waitFor();
            assert.equal(await inbox.getByRole('article').count(),0);
            assert.equal(await inbox.getByText(/No governed notifications/).count(),0);
            await inbox.getByRole('button', { name: 'Load my governed notifications', exact: true }).click();
            await note.getByText(/^Read /).waitFor();
            assert.equal(await mark.count(),0);
            await summary.press('Enter');
            await note.getByText(/In-app Enabled · Read /).waitFor();
            const reopenPolicy=a.getByRole('region',{name:'Approved timesheet reopen policy',exact:true});
            await reopenPolicy.getByRole('button',{name:'Load timesheet reopen policy',exact:true}).click();
            await reopenPolicy.getByText('No policy adopted',{exact:true}).waitFor();
            await reopenPolicy.getByLabel('Approved timesheet reopening',{exact:true}).selectOption('enabled');
            await reopenPolicy.getByLabel('Reopen policy reason',{exact:true}).fill('Synthetic scoped reopen policy');
            await reopenPolicy.getByRole('button',{name:'Save timesheet reopen policy',exact:true}).click();
            await reopenPolicy.getByText('Version 1 · Enabled',{exact:true}).waitFor();
            const {instance:reopenable}=await submitStagedWork(request,identities.correction,today);
            const reopenPath=api+'/instances/'+reopenable.id;
            for(const identity of [identities.manager,identities.second]){
                const {body:{instance:stage}}=await request(reopenPath);
                const decided=await request(reopenPath+'/decisions',{method:'POST',identity,body:{
                    expectedOwnerKey:await readApprovalOwner(request,identity),expectedSourceToken:stage.sourceToken,
                    expectedSequence:stage.state.sequence,requestId:crypto.randomUUID(),decision:'Approved',reason:'Synthetic reopen approval'}});
                assert.equal(decided.status,201,JSON.stringify(decided.body));
            }
            await ap.getByLabel('Approval instance reference',{exact:true}).fill(reopenable.id);
            await ap.getByRole('button',{name:'Load current work approval',exact:true}).click();
            await correctionEvidence.getByRole('button',{name:'Inspect correction evidence',exact:true}).click();
            await correctionEvidence.getByText('This timesheet can be returned to an editable draft.',{exact:true}).waitFor();
            await correctionEvidence.getByLabel('Timesheet reopen reason',{exact:true}).fill('Synthetic reopen receipt recovery');
            let reopenStatus;
            await a.route('**'+reopenPath+'/reopenings',async route=>{
                const committed=await route.fetch();
                reopenStatus=committed.status();
                await route.abort();
            },{times:1});
            await correctionEvidence.getByRole('button',{name:'Reopen approved timesheet',exact:true}).click();
            await ap.getByText('Write not confirmed. Read current history before another attempt.',{exact:true}).waitFor();
            assert.equal(reopenStatus,201);
            await ap.getByRole('button',{name:'Read timesheet reopen receipt',exact:true}).click();
            await ap.getByRole('article',{name:'Recorded timesheet reopen receipt',exact:true}).getByText('Synthetic reopen receipt recovery',{exact:true}).waitFor();
            assert.equal((await pool.query('select status from timesheets where id=$1',[reopenable.timesheetId])).rows[0].status,'Draft');

            const {instance:stalled}=await submitStagedWork(request,identities.optional,today);
            const stalledPath=api+'/instances/'+stalled.id;
            const stageOne=await request(stalledPath+'/decisions',{method:'POST',body:{
                expectedOwnerKey:await readApprovalOwner(request,identities.manager),expectedSourceToken:stalled.sourceToken,
                expectedSequence:0,requestId:crypto.randomUUID(),decision:'Approved',reason:'Synthetic approval before reassignment'}});
            assert.equal(stageOne.status,201,JSON.stringify(stageOne.body));
            const setPreviousScope=active=>pool.query('update user_organization_scopes set active=$4 where user_id=$1 and organization_id=$2 and legal_entity_id=$3',
                [identities.second.id,f.organizationId,f.legalEntityId,active]);
            await setPreviousScope(false);
            try {
                await ap.getByLabel('Approval instance reference',{exact:true}).fill(stalled.id);
                await ap.getByRole('button',{name:'Load current work approval',exact:true}).click();
                const reassign=ap.getByRole('region',{name:'Pending stage reviewer reassignment',exact:true});
                const inspectReviewer=reassign.getByRole('button',{name:'Inspect pending stage reviewer',exact:true});
                const unavailable=reassign.getByText('The current reviewer lost decision authority.',{exact:true});
                const replacement=reassign.getByLabel('Replacement reviewer',{exact:true});
                const explanation=reassign.getByLabel('Reassignment reason',{exact:true});
                const transfer=reassign.getByRole('button',{name:'Reassign pending stage',exact:true});
                const transferReason='Synthetic pending reviewer transfer\nThe reporting line changed during review.';
                const checkReason = async (control, value) => {
                    await control.fill(value);
                    assert.equal(await control.inputValue(),value);
                    assert.ok(await control.evaluate(el=>el.tagName==='TEXTAREA' && el.maxLength===1000 &&
                        el.scrollWidth<=el.clientWidth+1 && el.clientHeight>=3*parseFloat(getComputedStyle(el).lineHeight)));
                };
                const prepareTransfer=async()=>{
                    await inspectReviewer.click();
                    await unavailable.waitFor();
                    assert.equal(await replacement.inputValue(),'');
                    assert.equal(await explanation.inputValue(),'');
                    await replacement.selectOption(identities.requester.id);
                    await checkReason(explanation,transferReason);
                };
                await prepareTransfer();
                await setPreviousScope(true);
                const conflict=a.waitForResponse(r=>new URL(r.url()).pathname===stalledPath+'/reassignments' && r.request().method()==='POST');
                await transfer.click();
                assert.equal((await conflict).status(),409);
                await reassign.getByRole('status').filter({hasText:/Inspect the pending reviewer again/}).waitFor();
                for(const staleControl of [unavailable,replacement,explanation,transfer])assert.equal(await staleControl.count(),0);
                await inspectReviewer.press('Enter');
                await reassign.getByText('The named reviewer has current authority.',{exact:true}).waitFor();
                assert.equal(await reassign.getByRole('status').count(),0);
                assert.equal(await transfer.count(),0);
                await setPreviousScope(false);
                await prepareTransfer();
                await transfer.click();
                const transfers=ap.getByRole('region',{name:'Work stage reassignment history',exact:true});
                const retainedReason=transfers.getByText(/Synthetic pending reviewer transfer/);
                await retainedReason.waitFor();
                assert.equal(await retainedReason.textContent(),transferReason);
                const replacementContext=await contextFor(identities.requester,adminPermissions);
                try {
                    const page=await replacementContext.newPage();
                    page.setDefaultTimeout(20000);
                    page.on('pageerror',e=>errors.push(e.stack??e.message));
                    await page.goto(url);
                    await page.getByText('Active delegation rows',{exact:true}).waitFor();
                    const inbox=panel(page);
                    await inbox.getByLabel('Approval instance reference',{exact:true}).fill(stalled.id);
                    await inbox.getByRole('button',{name:'Load current work approval',exact:true}).click();
                    await page.setViewportSize({width:375,height:812});
                    const decisionReason='Synthetic replacement completes stage\nConfirmed the hours and reviewer transfer.';
                    const decisionField=inbox.getByLabel('Work approval decision reason',{exact:true});
                    await checkReason(decisionField,decisionReason);
                    const record=inbox.getByRole('region',{name:'Work stage reassignment history',exact:true});
                    const audit=record.getByText('Reviewer and audit details',{exact:true});
                    const prior=record.getByText(identities.second.id,{exact:true});
                    assert.equal(await prior.isVisible(),false);
                    await audit.press('Enter');
                    await prior.waitFor();
                    await record.getByText(identities.requester.id,{exact:true}).waitFor();
                    assert.ok(await record.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && document.documentElement.scrollWidth<=innerWidth));
                    await audit.press('Enter');
                    assert.equal(await prior.isVisible(),false);
                    assert.equal(await decisionField.inputValue(),decisionReason);
                    let saved, posts = 0;
                    await page.route(url => url.pathname === stalledPath+'/decisions', async route => {
                        posts++;
                        const response = await route.fetch();
                        saved = {status:response.status(), body:await response.json()};
                        await route.fulfill({status:503,json:{}});
                    });
                    const approve = inbox.getByRole('button',{name:'Approve current work stage',exact:true});
                    await approve.click();
                    const recovery = inbox.getByRole('button',{name:'Check decision history'});
                    await recovery.waitFor();
                    assert.equal(saved.status,201);
                    assert.equal(await approve.count(),0);
                    const focused = el => el === document.activeElement && el.getBoundingClientRect().top > 60 &&
                        el.getBoundingClientRect().bottom < innerHeight && document.documentElement.scrollWidth <= innerWidth;
                    assert.ok(await recovery.evaluate(focused));
                    await page.route(url => url.pathname === stalledPath,
                        route => route.fulfill({status:503,json:{}}), {times:1});
                    await recovery.press('Enter');
                    await inbox.getByText(/Current source, policy or stage could not be confirmed/).waitFor();
                    assert.equal(await approve.count(),0);
                    assert.ok(await recovery.evaluate(focused));
                    await recovery.press('Enter');
                    const result = inbox.getByText('Decision recorded · Stage 2 · Approved. No further action is needed for this decision.');
                    await result.waitFor();
                    assert.ok(await result.evaluate(focused));
                    assert.equal(saved.body.receipt.decision,'Approved');
                    assert.equal(saved.body.receipt.reason,decisionReason);
                    assert.equal(posts,1);
                    assert.equal(await recovery.count(),0);
                    assert.equal(await approve.count(),0);
                    const history = inbox.getByRole('region',{name:'Immutable work stage history'});
                    assert.equal(await history.getByRole('article').count(),2);
                    await history.getByText(/Synthetic replacement completes stage/).waitFor();
                } finally {await replacementContext.close();}
            } finally {await setPreviousScope(true);}
            assert.equal((await pool.query('select status from timesheets where id=$1',[stalled.timesheetId])).rows[0].status,'Approved');

            // My Timesheet recovers a committed withdrawal even when its acknowledgement is lost.
            const recoveryWeek=shiftCapacityDate(pastMonday,-3);
            const submittedForRecovery=await submitStagedWork(request,identities.first,recoveryWeek,{
                entries:[{work_type:'Project Work',project_id:f.projectId,work_date:recoveryWeek,hours:'1.25',
                    billable:false,remark:'Synthetic submitted work preserved after withdrawal'}],
            });
            const pendingRecovery=submittedForRecovery.instance;
            const withdrawalPath=api+'/instances/'+pendingRecovery.id+'/withdrawals';
            await w.goto(url+'?savedWeek='+recoveryWeek);
            const recovery=w.getByRole('region',{name:'Timesheet approval recovery',exact:true});
            await recovery.getByRole('button',{name:'Check timesheet approval',exact:true}).click();
            const reason='Synthetic withdrawal after the assigned reviewer left';
            await recovery.getByLabel('Reason for timesheet withdrawal',{exact:true}).fill(reason);
            let commitStatus;
            await w.route('**'+withdrawalPath,async route=>{
                const committed=await route.fetch();
                commitStatus=committed.status();
                await route.abort();
            },{times:1});
            await recovery.getByRole('button',{name:'Withdraw timesheet approval',exact:true}).click();
            await recovery.getByText('Write not confirmed. Read current history before another attempt.',{exact:true}).waitFor();
            assert.equal(commitStatus,201);
            await recovery.getByRole('button',{name:'Check timesheet approval',exact:true}).click();
            const withdrawalReceipt=recovery.getByRole('region',{name:'Timesheet withdrawal receipt',exact:true});
            await withdrawalReceipt.getByText(reason,{exact:true}).waitFor();
            await recovery.getByRole('button',{name:'Reload timesheet to edit',exact:true}).click();
            await w.getByRole('heading',{name:'Returned for correction',exact:true}).waitFor();
            await w.getByRole('button',{name:'Load retained history',exact:true}).click();
            const history=w.getByRole('region',{name:'Retained work history',exact:true});
            await history.getByText(/Cancelled .*Governed requester withdrawal/).waitFor();
            await history.getByText('Synthetic submitted work preserved after withdrawal',{exact:false}).waitFor();
            const resubmission=w.waitForResponse(r=>new URL(r.url()).pathname==='/api/timesheets'&&r.request().method()==='POST');
            await w.getByRole('button',{name:'Submit for Approval',exact:true}).click();
            const resubmitted=await resubmission;
            assert.equal(resubmitted.status(),200,await resubmitted.text());
            const replacements=await pool.query(`select id,submission_sequence from work_approval_instances
                where timesheet_id=$1 order by submission_sequence`,[pendingRecovery.timesheetId]);
            assert.equal(replacements.rowCount,2);
            assert.equal(replacements.rows[0].id,pendingRecovery.id);
            assert.equal(replacements.rows[1].submission_sequence,2);
            assert.notEqual(replacements.rows[1].id,pendingRecovery.id);
            // A late accepted old-owner policy request may not repopulate cleared account data.
            await config.getByRole('button', { name: 'Use policy 1 as draft', exact: true }).click();
            const initialWrites = [...writes];
            const dateField = config.getByLabel('Policy effective date', { exact: true });
            await config.getByLabel('Policy adoption reason', { exact: true }).fill('Review a proposed change');
            await dateField.fill(today);
            assert.match(await config.getByRole('alert').innerText(), /Choose a date after/);
            assert(await record.isDisabled());
            await dateField.fill(shiftCapacityDate(today, 1));
            assert(await record.isEnabled());
            await searchWorkers.fill('No match for this search');
            await searchWorkers.press('Enter');
            await participants.getByText('No matches in this view.').waitFor();
            assert.deepEqual(writes, initialWrites);
            await searchWorkers.fill('');
            for (const id of definition.workerIds.slice(1)) await workerBox(id).uncheck();
            assert.match(await review.innerText(), /Compared with version 1/);
            await review.getByText('Retained · 1', { exact: true }).waitFor();
            await review.getByText('Removed · ' + (selectedNames.length - 1), { exact: true }).waitFor();
            await workerBox(definition.workerIds[0]).uncheck();
            assert.match(await review.innerText(), /No new submissions will enter staged review/);
            assert(await record.isDisabled());
            await config.getByLabel('Confirm no future workers match this version').check();
            assert(await record.isEnabled());
            for (const id of definition.workerIds) await workerBox(id).check();
            assert.equal(await review.getByText(/Removed ·/).count(), 0);
            assert.deepEqual(writes, initialWrites);
            await config.getByLabel('Policy adoption reason', { exact: true }).fill('Synthetic late old-owner prospective version');
            const blocker = await pool.connect();
            let open = false;
            try {
                await blocker.query('begin');
                open = true;
                await blocker.query('select pg_advisory_xact_lock(hashtextextended($1,0))', ['work-approval-scope:' + f.organizationId + ':' + f.legalEntityId]);
                const sent = a.waitForRequest(r => new URL(r.url()).pathname === api + '/policies' && r.method() === 'POST'), late = a.waitForResponse(r => new URL(r.url()).pathname === api + '/policies' && r.request().method() === 'POST');
                await config.getByRole('button', { name: 'Record prospective work approval policy', exact: true }).click();
                await sent;
                assert.equal(await config.getByLabel('Policy adoption reason', { exact: true }).isDisabled(), true);
                await a.evaluate(() => window.dispatchEvent(new Event('workos:organization-scope-switch-requested')));
                await config.getByText('Account, active role or scope changed. Reload explicitly.', { exact: true }).waitFor();
                await blocker.query('commit');
                open = false;
                assert.equal((await late).status(), 201);
                assert.equal(await config.getByRole('article').count(), 0);
                assert.equal(await config.getByRole('group').count(), 0);
                assert.equal(await review.count(), 0);
                assert.equal(await config.getByLabel('Policy adoption reason', { exact: true }).count(), 0);
                assert.equal(await emptyPolicy.count(), 0);
                await reload.click();
                await config.getByText('2 policy versions loaded').waitFor();
                assert.equal(await config.getByLabel('Policy adoption reason', { exact: true }).inputValue(), '');
            }
            finally {
                if (open)
                    await blocker.query('rollback');
                blocker.release();
            }
            assert.equal((await pool.query('select count(*)::int n from work_approval_transitions where instance_id=$1', [instance.id])).rows[0].n, 2);
            // Simulate a second directory page and role choices without changing a saved policy or account.
            const beforePaging = [...writes];
            const directory = Array.from({length: 201}, (_, i) => ({
                id: 'picker-' + String(i).padStart(3, '0'), name: 'Sample worker ' + i,
                code: 'QA-' + String(i).padStart(3, '0'), status: 'Active',
            }));
            await a.route(policyRoute, async route => {
                const response = await route.fetch();
                const body = await response.json();
                body.policies[0].definition.workerIds = directory.slice(1).map(w => w.id);
                await route.fulfill({response, json: body});
            }, {times: 1});
            await a.route(u => u.pathname === api + '/choices', async route => {
                const response = await route.fetch();
                const body = await response.json();
                const cursor = new URL(route.request().url()).searchParams.get('afterWorker');
                assert.ok(cursor === null || cursor === directory[199].id);
                body.workers = cursor ? directory.slice(200) : directory.slice(0, 200);
                body.nextWorker = cursor ? null : directory[199].id;
                body.users.find(u => u.id === identities.manager.id).roles = ['Admin','ProjectManager','TeamLead'];
                await route.fulfill({response, json: body});
            }, {times: 2});
            await reload.click();
            await participants.getByText('0 of 200 selected').waitFor();
            await searchWorkers.fill('qa-123');
            await config.getByRole('button', {name:'Use policy 2 as draft'}).click();
            assert.equal(await searchWorkers.inputValue(), '');
            await participants.getByText('200 of 200 selected').waitFor();
            await participants.getByText(/outside the loaded list/).waitFor();
            const firstWorker = participants.getByRole('checkbox', {name:/QA-000$/});
            assert.ok(await firstWorker.isDisabled());
            await participants.getByRole('checkbox', {name:/QA-001$/}).uncheck();
            await firstWorker.check();
            await searchWorkers.fill('qa-200');
            assert.equal(await participants.getByRole('checkbox').count(), 0);
            await participants.getByRole('button', {name:'More policy workers'}).click();
            const lastWorker = participants.getByRole('checkbox', {name:/QA-200$/});
            await lastWorker.waitFor();
            assert.ok(await lastWorker.isChecked());
            assert.equal(await participants.getByText(/outside the loaded list/).count(), 0);
            await review.getByText('Retained · 199', {exact:true}).waitFor();
            await review.getByText('Removed · 1', {exact:true}).waitFor();
            await review.getByText('Added · 1', {exact:true}).waitFor();
            await searchWorkers.fill('Sample worker 1');
            await participants.getByRole('button',{name:'Selected only'}).click();
            assert.equal(await participants.getByRole('checkbox',{name:/QA-001$/}).count(), 0);
            await searchWorkers.fill('');
            assert.equal(await participants.getByRole('checkbox').count(), 200);
            const stageRole = config.getByLabel('Stage 1 role', {exact:true});
            await stageRole.selectOption('ProjectManager');
            await review.getByText(/A week of internal work/).waitFor();
            await stageRole.selectOption('TeamLead');
            await review.getByText(/report directly/).waitFor();
            assert.equal(await review.getByText(/A week of internal work/).count(), 0);
            await stageRole.selectOption('Admin');
            assert.equal(await review.getByLabel('Reviewer requirements').count(), 0);
            assert.deepEqual(writes,beforePaging);
            assert.deepEqual(errors, []);
            assert.deepEqual(external, []);
            await ac.close();
            await bc.close();
            await wc.close();
        }
        finally {
            await browser?.close();
            await fixtureServer.close();
        }
    });
});
console.log('Staged approval real React/API/PostgreSQL explicit policy, named Employee daily-to-weekly submit, retained work inspection, ordered two-actor decisions, stale rejection, terminal work/history, own canonical read/reload and late accepted old-owner suppression passed; no external delivery or UAT claim.');
