import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { startFixtureServer } from './support/compiled-fixture-server.mjs';
import { chromium } from 'playwright';
import {
  commercialFixture as f,
  withCommercialDatabase,
  migrateCommercialDatabase,
  withCommercialApi,
} from './support/commercial-drafting-test.mjs';
import { seedCapacity } from './support/worker-capacity-test.mjs';
import { workPermissions } from './support/work-assignment-test.mjs';
import { shiftCapacityDate as shift } from '../shared/worker-capacity.mjs';
const root = fileURLToPath(new URL('../', import.meta.url)),
  base = '/api/v1/rate-candidates';
await withCommercialDatabase(async ({ pool, databaseUrl }) => {
  await migrateCommercialDatabase(pool);
  const fx = await seedCapacity(pool),
    ids = fx.identities,
    keys = [
      'commercial.rate_candidates.view',
      'commercial.rate_candidates.manage',
      'commercial.cost_candidates.view',
      'commercial.cost_candidates.manage',
    ];
  for (const k of keys)
    await pool.query(
      "insert into role_permissions(role_name,permission_key,enabled)values('Admin',$1,true)on conflict(role_name,permission_key)do update set enabled=true",
      [k],
    );
  for (const k of [
    'commercial.contracts.view',
    'commercial.rate_candidates.view',
    'commercial.rate_approvals.decide',
    'notifications.view',
    'approvals.view',
    'employees.view',
  ])
    await pool.query(
      "insert into role_permissions(role_name,permission_key,enabled)values('TeamLead',$1,true)on conflict(role_name,permission_key)do update set enabled=true",
      [k],
    );
  await pool.query(
    "insert into role_permissions(role_name,permission_key,enabled)values('Admin','commercial.cost_approvals.decide',true),('Employee','notifications.view',true),('Employee','employees.view',true)on conflict(role_name,permission_key)do update set enabled=true",
  );
  for (const k of [
    'commercial.contracts.view',
    'commercial.rate_candidates.view',
    'commercial.rate_approvals.decide',
    'approvals.view',
  ])
    await pool.query(
      "insert into role_permissions(role_name,permission_key,enabled)values('Employee',$1,true)on conflict(role_name,permission_key)do update set enabled=true",
      [k],
    );
  await pool.query(
    "insert into user_roles(user_id,role_id)select $1,id from roles where name='Admin' on conflict do nothing",
    [ids.denied.id],
  );
  await withCommercialApi(
    {
      databaseUrl,
      identities: ids,
      timeZone: 'Pacific/Kiritimati',
      onServerError: (s) => process.stderr.write(s),
    },
    async ({ tokenFor, baseUrl: apiUrl, request }) => {
      const ok = (r, status = 201) => {
          assert.equal(r.status, status, JSON.stringify(r.body));
          return r.body;
        },
        last = shift(fx.today, 90);
      const approvalRoot = '/api/v1/commercial-candidate-approvals';
      const overdueRequests = (candidateId, identity) => request(
        approvalRoot + '/requests?' + new URLSearchParams({candidateId, overdueOnly:'true'}), {identity});
      const stageDueAt = async (approvalId, sequence) => (await pool.query(`select created_at+interval '5 minutes' as due_at
        from commercial_candidate_approval_events where instance_id=$1 and transition_sequence=$2
          and event_key='approval.action_required'`, [approvalId, sequence])).rows[0].due_at.toISOString();
      const elapseStage = async (approvalId) => {
        const c = await pool.connect();
        try {
          await c.query('begin');
          await c.query('alter table commercial_candidate_approval_events disable trigger immutable_commercial_candidate_approval_events');
          await c.query(`update commercial_candidate_approval_events set created_at=statement_timestamp()-interval '6 minutes'
            where instance_id=$1 and transition_sequence=0 and event_key='approval.action_required'`, [approvalId]);
          await c.query('alter table commercial_candidate_approval_events enable trigger immutable_commercial_candidate_approval_events');
          await c.query('commit');
        } catch (error) {
          await c.query('rollback');
          throw error;
        } finally {
          c.release();
        }
      };
      const contract = ok(
        await request('/contracts', {
          method: 'POST',
          body: {
            number: 'SYN-UI-RATE',
            clientId: f.clientId,
            name: 'Synthetic UI contract',
            model: 'time_and_materials',
            startsOn: fx.today,
            endsOn: last,
            effectiveFrom: fx.today,
            currency: 'USD',
            value: '1000.0000',
            billingTerms: 'Synthetic terms',
            documents: [],
            reason: 'Synthetic UI contract',
          },
        }),
      );
      const engagement = ok(
        await request('/engagements', {
          method: 'POST',
          body: {
            code: 'SYN-UI-ENG',
            name: 'Synthetic UI engagement',
            model: 'time_and_materials',
            ownerId: f.ownerId,
            startsOn: fx.today,
            endsOn: last,
            currency: 'USD',
            budget: '1000.0000',
            clientId: f.clientId,
            contractId: contract.id,
            contractVersionId: contract.versions[0].id,
            attributionId: null,
            reason: 'Synthetic UI engagement',
          },
        }),
      );
      const fixture = await startFixtureServer({
        root: fileURLToPath(new URL('../', import.meta.url)),
        fixtures: ['commercial-approval-inbox', 'rate-candidates'],
        apiUrl,
      });
      let browser;
      try {
        const origin = fixture.url;
        browser = await chromium.launch({ headless: true });
        const ctx = await browser.newContext({
          viewport: { width: 1800, height: 1400 },
          timezoneId: 'Pacific/Kiritimati',
        });
        await ctx.addInitScript(
          ({ user, scope, token }) => {
            sessionStorage.setItem('workos_session', JSON.stringify(user));
            sessionStorage.setItem('workos_organization_scope', JSON.stringify(scope));
            sessionStorage.setItem('workos_api_token', token);
          },
          {
            user: {
              id: ids.manager.id,
              employeeId: ids.manager.id,
              userName: ids.manager.username,
              name: 'Synthetic rate actor',
              role: 'Admin',
              permissionRole: 'Admin',
              permissions: [
                ...workPermissions,
                'commercial.contracts.view',
                'commercial.contracts.manage',
                'employees.manage',
                ...keys,
              ],
            },
            scope: { organizationId: f.organizationId, legalEntityId: f.legalEntityId },
            token: tokenFor(ids.manager),
          },
        );
        const p = await ctx.newPage(),
          writes = [],
          errors = [],
          external = [];
        p.setDefaultTimeout(25000);
        p.on('pageerror', (e) => errors.push(e.stack ?? e.message));
        p.on('request', (q) => {
          if (/^https?:/.test(q.url()) && new URL(q.url()).origin !== origin) external.push(q.url());
          if (q.method() === 'POST' && new URL(q.url()).pathname === base + '/candidates')
            writes.push(q.postDataJSON());
        });
        const reply = (path, method = 'GET') =>
            p.waitForResponse((r) => new URL(r.url()).pathname === path && r.request().method() === method),
          body = async (w, status = 200) => {
            const r = await w;
            assert.equal(r.status(), status, await r.text());
            return r.json();
          };
        await p.goto(origin + '/tests/fixtures/rate-candidates.html');
        const billing = p.getByRole('region', { name: 'Billing rate candidates', exact: true });
        await billing.getByLabel('Candidate source', { exact: true }).selectOption('contract:' + contract.id);
        let w = reply(base + '/candidates');
        await billing.getByRole('button', { name: 'Load candidates', exact: true }).click();
        await body(w);
        const fill = async (area, value) => {
          await area.getByLabel('Effective from UTC', { exact: true }).fill(fx.today);
          await area.getByLabel('Effective to UTC', { exact: true }).fill(last);
          await area.getByLabel('Currency', { exact: true }).fill('USD');
          await area.getByLabel('Unit code', { exact: true }).fill('HOUR');
          await area.getByLabel('Exact rate amount', { exact: true }).fill(value);
          await area.getByLabel('Explicit priority', { exact: true }).fill('10');
          await area.getByLabel('Candidate reason', { exact: true }).fill('Synthetic unapproved candidate');
          await area.getByLabel('Confirm this unapproved candidate', { exact: true }).check();
        };
        await fill(billing, '12345678901234.1234');
        await p.route(
          '**/api/v1/rate-candidates/candidates',
          async (route) => {
            const accepted = await route.fetch();
            assert.equal(accepted.status(), 201, await accepted.text());
            await route.abort('failed');
          },
          { times: 1 },
        );
        await billing.getByRole('button', { name: 'Record candidate', exact: true }).click();
        await billing.getByText(/may still be in flight/).waitFor();
        const original = writes.at(-1);
        w = reply(base + '/receipts/' + original.requestId);
        await billing.getByRole('button', { name: 'Read original candidate receipt', exact: true }).click();
        const receipt = await body(w);
        assert.equal(receipt.candidate.amount, '12345678901234.1234');
        assert.equal(writes.length, 1);
        w = reply(base + '/candidates');
        await billing.getByRole('button', { name: 'Load candidates', exact: true }).click();
        await body(w);
        await billing.getByRole('button', { name: 'Change owner for version 1', exact: true }).click();
        const owner = billing.getByRole('region', { name: 'Candidate change owner', exact: true });
        w = reply(base + '/owners/' + receipt.candidate.id);
        await owner.getByRole('button', { name: 'Inspect change owner', exact: true }).click();
        await body(w);
        await owner.getByText('No owner has been assigned.').waitFor();
        await owner.getByLabel('Existing owner account ID', { exact: true }).fill(ids.manager.id);
        await owner.getByLabel('Existing owner role', { exact: true }).fill('Admin');
        await owner.getByLabel('Owner change reason', { exact: true }).fill('Synthetic owner assignment');
        w = reply(base + '/owners', 'POST');
        await owner.getByRole('button', { name: 'Record change owner', exact: true }).click();
        const assigned = await body(w, 201);
        assert.equal(assigned.owner.ownerUserId, ids.manager.id);
        w = reply(base + '/owners/' + receipt.candidate.id);
        await owner.getByRole('button', { name: 'Inspect change owner', exact: true }).click();
        const ownerView = await body(w);
        assert.equal(ownerView.current.eligible, true);
        await owner.getByText(/Currently eligible/).waitFor();
        await owner.getByRole('button', { name: 'Close owner editor', exact: true }).click();
        await billing.getByRole('button', { name: 'Review approval for version 1', exact: true }).click();
        const review = billing.getByRole('region', { name: 'Commercial candidate approval', exact: true });
        let waitPolicy = reply('/api/v1/commercial-candidate-approvals/policies');
        await review.getByRole('button', { name: 'Load approval and owner', exact: true }).click();
        await body(waitPolicy);
        await review.getByLabel('Policy effective date UTC', { exact: true }).fill(fx.today);
        await review.getByLabel('Minutes allowed per stage (optional)').fill('1.5');
        assert(await review.getByRole('button', {name:'Record approval policy', exact:true}).isDisabled());
        await review.getByLabel('Minutes allowed per stage (optional)').fill('5');
        await review.getByLabel('Template locale', { exact: true }).fill('en-US');
        await review.getByLabel('Completion in-app preference', { exact: true }).selectOption('no');
        await review.getByLabel('Approver account 1', { exact: true }).fill(ids.denied.id);
        await review.getByLabel('Approver role 1', { exact: true }).fill('TeamLead');
        await review.getByRole('button', { name: 'Add approval stage', exact: true }).click();
        await review.getByLabel('Approver account 2', { exact: true }).fill(ids.reader.id);
        await review.getByLabel('Approver role 2', { exact: true }).fill('Employee');
        for (const key of [
          'approval.action_required',
          'approval.rejected_or_correction_required',
          'approval.completed',
        ]) {
          await review.getByLabel('Subject ' + key, { exact: true }).fill('Review {{stageNumber}}');
          await review.getByLabel('Body ' + key, { exact: true }).fill('Source {{sourceRef}}');
        }
        await review.getByLabel('Policy reason', { exact: true }).fill('Synthetic approval policy');
        waitPolicy = reply('/api/v1/commercial-candidate-approvals/policies', 'POST');
        await review.getByRole('button', { name: 'Record approval policy', exact: true }).click();
        const configured = await body(waitPolicy, 201);
        assert.equal(configured.policy.definition.stageDueMinutes, 5);
        assert.deepEqual((await pool.query(`select user_id,active_role,old_value,new_value from audit_logs
          where action='Configure Candidate Approval' and entity_id=$1`, [configured.policy.id])).rows, [{
          user_id:ids.manager.id, active_role:'Admin', old_value:null,
          new_value:{approvalEventId:configured.policy.id,instanceId:configured.policy.id,stageDueMinutes:5},
        }]);
        const schedulePolicies = async (saved) => {
          let latest = saved.policy.id;
          const {stageDueMinutes: originalDuration,...untimed} = saved.policy.definition;
          for (let day = 1; day <= 11; day++) {
            const previous = latest;
            latest = ok(
              await request('/api/v1/commercial-candidate-approvals/policies', {
                method: 'POST',
                identity: ids.manager,
                body: {
                  expectedOwnerKey: saved.ownerKey,
                  requestId: crypto.randomUUID(),
                  expectedLatestId: latest,
                  effectiveFrom: shift(fx.today, day),
                  definition: day === 11 ? untimed : {...untimed, stageDueMinutes:7},
                  reason: 'Synthetic scheduled candidate policy',
                },
              }),
            ).policy.id;
            if (day === 1 || day === 11) {
              const audit = (await pool.query('select old_value,new_value from audit_logs where entity_id=$1', [latest])).rows;
              assert.deepEqual(audit, [{
                old_value:{approvalEventId:previous,stageDueMinutes:day===1 ? originalDuration : 7},
                new_value:{approvalEventId:latest,instanceId:latest,stageDueMinutes:day===1 ? 7 : null},
              }]);
            }
          }
        };
        const assertEffective = (page, id) => {
          assert.equal(page.effectivePolicy.id, id);
          assert.ok(page.truncated && !page.policies.some((p) => p.id === id));
        };
        await schedulePolicies(configured);
        await review
          .getByText('Operation recorded. Reload the current source before another action.')
          .waitFor();
        waitPolicy = reply('/api/v1/commercial-candidate-approvals/policies');
        await review.getByRole('button', { name: 'Load approval and owner', exact: true }).click();
        assertEffective(await body(waitPolicy), configured.policy.id);
        await review.getByLabel('Approval policy', { exact: true }).selectOption(configured.policy.id);
        await review
          .getByLabel('Approval request reason', { exact: true })
          .fill('Synthetic approval request');
        let sentRequest, submitted, acceptedResolve;
        const approvalAccepted = new Promise((resolve) => {
          acceptedResolve = resolve;
        });
        await p.route(
          '**/api/v1/commercial-candidate-approvals/requests',
          async (route) => {
            sentRequest = route.request().postDataJSON();
            const result = await route.fetch();
            assert.equal(result.status(), 201, await result.text());
            submitted = await result.json();
            acceptedResolve();
            await route.abort('failed');
          },
          { times: 1 },
        );
        await review.getByRole('button', { name: 'Request candidate approval', exact: true }).click();
        await approvalAccepted;
        await review.getByText(/may still be in flight/).waitFor();
        assert(sentRequest && submitted);
        assert.equal(submitted.approval.state.status, 'Pending');
        assert.deepEqual(submitted.approval.stageTiming, {dueAt:await stageDueAt(submitted.approval.id, 0),overdue:false});
        assert.deepEqual(ok(await overdueRequests(configured.policy.candidateId, ids.denied), 200).approvals, []);
        await elapseStage(submitted.approval.id);
        let waitRequest = reply(
          '/api/v1/commercial-candidate-approvals/receipts/request/' + sentRequest.requestId,
        );
        await review.getByRole('button', { name: 'Read original approval receipt', exact: true }).click();
        const recovered = await body(waitRequest);
        assert.equal(recovered.approval.id, submitted.approval.id);
        assert.deepEqual(recovered.approval.stageTiming, {dueAt:await stageDueAt(submitted.approval.id, 0),overdue:true});
        await review.getByText('The original request was confirmed by read-only receipt. Reload.').waitFor();
        await review.getByRole('button', { name: 'Close commercial approval', exact: true }).click();
        const rc = await browser.newContext({
          viewport: { width: 1800, height: 1400 },
          timezoneId: 'Pacific/Kiritimati',
        });
        await rc.addInitScript(
          ({ user, scope, token }) => {
            sessionStorage.setItem('workos_session', JSON.stringify(user));
            sessionStorage.setItem('workos_organization_scope', JSON.stringify(scope));
            sessionStorage.setItem('workos_api_token', token);
          },
          {
            user: {
              id: ids.denied.id,
              employeeId: ids.denied.id,
              userName: ids.denied.username,
              name: 'Synthetic approver',
              role: 'TeamLead',
              permissionRole: 'TeamLead',
              permissions: [
                ...workPermissions,
                'commercial.contracts.view',
                'commercial.rate_candidates.view',
                'commercial.rate_approvals.decide',
                'notifications.view',
                'approvals.view',
                'employees.view',
              ],
            },
            scope: { organizationId: f.organizationId, legalEntityId: f.legalEntityId },
            token: tokenFor(ids.denied),
          },
        );
        const rp = await rc.newPage();
        rp.setDefaultTimeout(25000);
        await rp.goto(origin + '/tests/fixtures/rate-candidates.html');
        const rb = rp.getByRole('region', { name: 'Billing rate candidates', exact: true });
        await rb.getByLabel('Candidate source', { exact: true }).selectOption('contract:' + contract.id);
        let rw = rp.waitForResponse((r) => new URL(r.url()).pathname === base + '/candidates');
        await rb.getByRole('button', { name: 'Load candidates', exact: true }).click();
        assert.equal((await rw).status(), 200);
        await rb.getByRole('button', { name: 'Review approval for version 1', exact: true }).click();
        const rview = rb.getByRole('region', { name: 'Commercial candidate approval', exact: true });
        rw = rp.waitForResponse(
          (r) =>
            new URL(r.url()).pathname === '/api/v1/commercial-candidate-approvals/requests' &&
            r.request().method() === 'GET',
        );
        await rview.getByRole('button', { name: 'Load overdue approvals', exact: true }).click();
        const overdue = await rw;
        assert.equal(overdue.status(), 200);
        assert.equal(new URL(overdue.url()).searchParams.get('overdueOnly'), 'true');
        assert.deepEqual((await overdue.json()).approvals.map((x) => x.id), [submitted.approval.id]);
        await rview.getByLabel('Approval request', { exact: true }).selectOption(submitted.approval.id);
        await rview.getByText(/Stage due.*UTC.*Overdue/).waitFor();
        assert.equal(await rview.locator('time').getAttribute('datetime'), recovered.approval.stageTiming.dueAt);
        await rview.getByLabel('Commercial decision', { exact: true }).selectOption('Approved');
        await rview
          .getByLabel('Commercial decision reason', { exact: true })
          .fill('Synthetic stage decision');
        rw = rp.waitForResponse(
          (r) =>
            new URL(r.url()).pathname ===
              '/api/v1/commercial-candidate-approvals/instances/' + submitted.approval.id + '/decisions' &&
            r.request().method() === 'POST',
        );
        await rview.getByRole('button', { name: 'Record commercial decision', exact: true }).click();
        const decided = await rw;
        assert.equal(decided.status(), 201, await decided.text());
        const advanced = (await decided.json()).approval;
        assert.deepEqual(advanced.state, {
          status: 'Pending',
          sequence: 1,
          currentStage: 1,
        });
        assert.deepEqual(advanced.stageTiming, {dueAt:await stageDueAt(advanced.id, 1),overdue:false});
        assert.deepEqual(ok(await overdueRequests(configured.policy.candidateId, ids.denied), 200).approvals, []);
        await rc.close();
        const fc = await browser.newContext({
          viewport: { width: 1800, height: 1400 },
          timezoneId: 'Pacific/Kiritimati',
        });
        await fc.addInitScript(
          ({ user, scope, token }) => {
            sessionStorage.setItem('workos_session', JSON.stringify(user));
            sessionStorage.setItem('workos_organization_scope', JSON.stringify(scope));
            sessionStorage.setItem('workos_api_token', token);
          },
          {
            user: {
              id: ids.reader.employeeRecordId,
              employeeId: ids.reader.employeeId,
              userName: ids.reader.username,
              name: 'Synthetic final approver',
              role: 'Employee',
              permissionRole: 'Employee',
              permissions: [
                ...workPermissions,
                'commercial.contracts.view',
                'commercial.rate_candidates.view',
                'commercial.rate_approvals.decide',
                'notifications.view',
                'approvals.view',
                'employees.view',
              ],
            },
            scope: { organizationId: f.organizationId, legalEntityId: f.legalEntityId },
            token: tokenFor(ids.reader),
          },
        );
        const fp = await fc.newPage();
        fp.setDefaultTimeout(25000);
        await fp.goto(origin + '/tests/fixtures/rate-candidates.html');
        const fb = fp.getByRole('region', { name: 'Billing rate candidates', exact: true });
        await fb.getByLabel('Candidate source', { exact: true }).selectOption('contract:' + contract.id);
        let fw = fp.waitForResponse((r) => new URL(r.url()).pathname === base + '/candidates');
        await fb.getByRole('button', { name: 'Load candidates', exact: true }).click();
        const finalLoaded = await fw;
        assert.equal(finalLoaded.status(), 200);
        const finalLoadedBody = await finalLoaded.json();
        assert.equal(finalLoadedBody.candidates.length, 1);
        await fb.getByRole('button', { name: 'Review approval for version 1', exact: true }).click();
        const fview = fb.getByRole('region', { name: 'Commercial candidate approval', exact: true });
        fw = fp.waitForResponse(
          (r) =>
            new URL(r.url()).pathname === '/api/v1/commercial-candidate-approvals/requests' &&
            r.request().method() === 'GET',
        );
        await fview.getByRole('button', { name: 'Load approval and owner', exact: true }).click();
        assert.equal((await fw).status(), 200);
        await fview.getByLabel('Approval request', { exact: true }).selectOption(submitted.approval.id);
        await fview.getByLabel('Commercial decision', { exact: true }).selectOption('Approved');
        await fview
          .getByLabel('Commercial decision reason', { exact: true })
          .fill('Synthetic final decision');
        fw = fp.waitForResponse(
          (r) =>
            new URL(r.url()).pathname ===
              '/api/v1/commercial-candidate-approvals/instances/' + submitted.approval.id + '/decisions' &&
            r.request().method() === 'POST',
        );
        await fview.getByRole('button', { name: 'Record commercial decision', exact: true }).click();
        const finalDecision = await fw;
        assert.equal(finalDecision.status(), 201, await finalDecision.text());
        const finished = (await finalDecision.json()).approval;
        assert.equal(finished.state.status, 'Approved');
        assert.equal(finished.stageTiming, undefined);
        await fc.close();
        await billing.getByLabel('Engagement for preview', { exact: true }).selectOption(engagement.id);
        await billing.getByLabel('Preview as-of UTC', { exact: true }).fill(fx.today);
        w = reply(base + '/preview');
        await billing.getByRole('button', { name: 'Preview resolution', exact: true }).click();
        assert.equal((await body(w)).result, 'candidate');
        await billing.getByText(/Preview: candidate.*12345678901234.1234/).waitFor();
        await p.getByRole('link', { name: 'Directory', exact: true }).click();
        await p.getByLabel('Directory search', { exact: true }).fill('SYNTHETIC-COMMERCIAL-LOCAL');
        w = reply('/api/v1/workforce-directory');
        await p.getByRole('button', { name: 'Load scoped directory', exact: true }).click();
        await body(w);
        w = reply('/api/v1/workforce-directory');
        await p
          .getByRole('button', { name: 'Open reporting context SYNTHETIC-COMMERCIAL-LOCAL', exact: true })
          .click();
        await body(w);
        await p.getByRole('button', { name: 'Inspect selected worker cost candidates', exact: true }).click();
        const cost = p.getByRole('region', { name: 'Worker cost candidates', exact: true });
        w = reply(base + '/candidates');
        await cost.getByRole('button', { name: 'Load candidates', exact: true }).click();
        await body(w);
        await fill(cost, '73.0123');
        w = reply(base + '/candidates', 'POST');
        await cost.getByRole('button', { name: 'Record candidate', exact: true }).click();
        const costReceipt = await body(w, 201);
        assert.equal(costReceipt.candidate.amount, '73.0123');
        w = reply(base + '/candidates');
        await cost.getByRole('button', { name: 'Load candidates', exact: true }).click();
        await body(w);
        await cost.getByRole('button', { name: 'Change owner for version 1', exact: true }).click();
        const costOwner = cost.getByRole('region', { name: 'Candidate change owner', exact: true });
        w = reply(base + '/owners/' + costReceipt.candidate.id);
        await costOwner.getByRole('button', { name: 'Inspect change owner', exact: true }).click();
        await body(w);
        await costOwner.getByLabel('Existing owner account ID', { exact: true }).fill(ids.manager.id);
        await costOwner.getByLabel('Existing owner role', { exact: true }).fill('Admin');
        await costOwner
          .getByLabel('Owner change reason', { exact: true })
          .fill('Synthetic confidential owner');
        w = reply(base + '/owners', 'POST');
        await costOwner.getByRole('button', { name: 'Record change owner', exact: true }).click();
        const costAssigned = await body(w, 201);
        assert.equal(costAssigned.owner.candidateId, costReceipt.candidate.id);
        await costOwner.getByRole('button', { name: 'Close owner editor', exact: true }).click();
        await cost.getByRole('button', { name: 'Review approval for version 1', exact: true }).click();
        const ca = cost.getByRole('region', { name: 'Commercial candidate approval', exact: true });
        let cp = reply('/api/v1/commercial-candidate-approvals/policies');
        await ca.getByRole('button', { name: 'Load approval and owner', exact: true }).click();
        await body(cp);
        await ca.getByLabel('Policy effective date UTC', { exact: true }).fill(fx.today);
        await ca.getByLabel('Minutes allowed per stage (optional)').fill('5');
        await ca.getByLabel('Template locale', { exact: true }).fill('en-US');
        await ca.getByLabel('Completion in-app preference', { exact: true }).selectOption('no');
        await ca.getByLabel('Approver account 1', { exact: true }).fill(ids.denied.id);
        await ca.getByLabel('Approver role 1', { exact: true }).fill('Admin');
        for (const key of [
          'approval.action_required',
          'approval.rejected_or_correction_required',
          'approval.completed',
        ]) {
          await ca.getByLabel('Subject ' + key, { exact: true }).fill('Review {{stageNumber}}');
          await ca.getByLabel('Body ' + key, { exact: true }).fill('Source {{sourceRef}}');
        }
        await ca.getByLabel('Policy reason', { exact: true }).fill('Synthetic cost policy');
        cp = reply('/api/v1/commercial-candidate-approvals/policies', 'POST');
        await ca.getByRole('button', { name: 'Record approval policy', exact: true }).click();
        const costPolicy = await body(cp, 201);
        await schedulePolicies(costPolicy);
        const readPolicy = (candidateId, identity) =>
          request(
            '/api/v1/commercial-candidate-approvals/policies?' +
              new URLSearchParams({ candidateId, includeEffective: 'true' }),
            { identity },
          );
        assert.equal((await readPolicy(configured.policy.candidateId, ids.denied)).status, 200);
        assert.equal((await readPolicy(costPolicy.policy.candidateId, ids.denied)).status, 403);
        await ca.getByText('Operation recorded. Reload the current source before another action.').waitFor();
        cp = reply('/api/v1/commercial-candidate-approvals/policies');
        await ca.getByRole('button', { name: 'Load approval and owner', exact: true }).click();
        assertEffective(await body(cp), costPolicy.policy.id);
        await ca.getByLabel('Approval policy', { exact: true }).selectOption(costPolicy.policy.id);
        await ca.getByLabel('Approval request reason', { exact: true }).fill('Synthetic cost request');
        cp = reply('/api/v1/commercial-candidate-approvals/requests', 'POST');
        await ca.getByRole('button', { name: 'Request candidate approval', exact: true }).click();
        const costRequest = await body(cp, 201);
        await elapseStage(costRequest.approval.id);
        assert.equal((await overdueRequests(costPolicy.policy.candidateId, ids.denied)).status, 403);
        await ca.getByRole('button', { name: 'Close commercial approval', exact: true }).click();
        const crc = await browser.newContext({
          viewport: { width: 1800, height: 1400 },
          timezoneId: 'Pacific/Kiritimati',
        });
        const costIdentity = { ...ids.denied, role: 'Admin' };
        await crc.addInitScript(
          ({ user, scope, token }) => {
            sessionStorage.setItem('workos_session', JSON.stringify(user));
            sessionStorage.setItem('workos_organization_scope', JSON.stringify(scope));
            sessionStorage.setItem('workos_api_token', token);
          },
          {
            user: {
              id: costIdentity.id,
              employeeId: costIdentity.id,
              userName: costIdentity.username,
              name: 'Synthetic cost reviewer',
              role: 'Admin',
              permissionRole: 'Admin',
              permissions: [
                ...workPermissions,
                'commercial.contracts.view',
                ...keys,
                'commercial.cost_approvals.decide',
                'notifications.view',
                'approvals.view',
                'employees.view',
              ],
            },
            scope: { organizationId: f.organizationId, legalEntityId: f.legalEntityId },
            token: tokenFor(costIdentity),
          },
        );
        const crp = await crc.newPage();
        crp.setDefaultTimeout(25000);
        await crp.goto(origin + '/tests/fixtures/rate-candidates.html');
        await crp.getByRole('link', { name: 'Directory', exact: true }).click();
        await crp.getByLabel('Directory search', { exact: true }).fill('SYNTHETIC-COMMERCIAL-LOCAL');
        let crw = crp.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/workforce-directory');
        await crp.getByRole('button', { name: 'Load scoped directory', exact: true }).click();
        assert.equal((await crw).status(), 200);
        crw = crp.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/workforce-directory');
        await crp
          .getByRole('button', { name: 'Open reporting context SYNTHETIC-COMMERCIAL-LOCAL', exact: true })
          .click();
        assert.equal((await crw).status(), 200);
        await crp
          .getByRole('button', { name: 'Inspect selected worker cost candidates', exact: true })
          .click();
        const crCost = crp.getByRole('region', { name: 'Worker cost candidates', exact: true });
        crw = crp.waitForResponse((r) => new URL(r.url()).pathname === base + '/candidates');
        await crCost.getByRole('button', { name: 'Load candidates', exact: true }).click();
        assert.equal((await crw).status(), 200);
        await crCost.getByRole('button', { name: 'Review approval for version 1', exact: true }).click();
        const crApproval = crCost.getByRole('region', { name: 'Commercial candidate approval', exact: true });
        crw = crp.waitForResponse(
          (r) =>
            new URL(r.url()).pathname === '/api/v1/commercial-candidate-approvals/requests' &&
            r.request().method() === 'GET',
        );
        await crApproval.getByRole('button', { name: 'Load overdue approvals', exact: true }).click();
        const costOverdue = await crw;
        assert.equal(costOverdue.status(), 200);
        assert.deepEqual((await costOverdue.json()).approvals.map((x) => x.id), [costRequest.approval.id]);
        await crApproval
          .getByLabel('Approval request', { exact: true })
          .selectOption(costRequest.approval.id);
        await crApproval.getByText(/Stage due.*UTC.*Overdue/).waitFor();
        await crApproval.getByLabel('Commercial decision', { exact: true }).selectOption('Rejected');
        await crApproval
          .getByLabel('Commercial decision reason', { exact: true })
          .fill('Synthetic private cost review');
        crw = crp.waitForResponse(
          (r) =>
            new URL(r.url()).pathname ===
              '/api/v1/commercial-candidate-approvals/instances/' + costRequest.approval.id + '/decisions' &&
            r.request().method() === 'POST',
        );
        await crApproval.getByRole('button', { name: 'Record commercial decision', exact: true }).click();
        const costDecided = await crw;
        assert.equal(costDecided.status(), 201, await costDecided.text());
        const rejected = (await costDecided.json()).approval;
        assert.equal(rejected.state.status, 'Rejected');
        assert.equal(rejected.stageTiming, undefined);
        assert.deepEqual(ok(await overdueRequests(costPolicy.policy.candidateId, costIdentity), 200).approvals, []);
        await crc.close();
        const wc = await browser.newContext({ viewport: { width: 1400, height: 1000 }, timezoneId: 'UTC' });
        await wc.addInitScript(
          ({ user, scope, token }) => {
            sessionStorage.setItem('workos_session', JSON.stringify(user));
            sessionStorage.setItem('workos_organization_scope', JSON.stringify(scope));
            sessionStorage.setItem('workos_api_token', token);
          },
          {
            user: {
              id: ids.reader.employeeRecordId,
              employeeId: ids.reader.employeeId,
              userName: ids.reader.username,
              name: 'Synthetic affected worker',
              role: 'Employee',
              permissionRole: 'Employee',
              permissions: ['employees.view', 'notifications.view'],
            },
            scope: { organizationId: f.organizationId, legalEntityId: f.legalEntityId },
            token: tokenFor(ids.reader),
          },
        );
        const wp = await wc.newPage();
        wp.setDefaultTimeout(25000);
        await wp.goto(origin + '/tests/fixtures/commercial-approval-inbox.html');
        const inbox = wp.getByRole('region', { name: 'Canonical work approval notifications', exact: true });
        let ww = wp.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/work-approvals/inbox');
        await inbox.getByRole('button', { name: 'Load my governed notifications', exact: true }).click();
        const wr = await ww;
        assert.equal(wr.status(), 200, await wr.text());
        const bodyInbox = await wr.json(),
          workerNotice = bodyInbox.notifications.find(
            (n) => n.kind === 'commercial-candidate-approval' && n.instanceId === costRequest.approval.id,
          );
        assert(workerNotice);
        assert.deepEqual(workerNotice.reasons, ['affected_worker']);
        assert(!JSON.stringify(workerNotice).includes('73.0123'));
        assert(!JSON.stringify(workerNotice).includes('Synthetic private cost review'));
        const article = inbox.getByRole('article', {
          name: 'Governed notification ' + workerNotice.id,
          exact: true,
        });
        await article.waitFor();
        assert(!((await article.textContent()) ?? '').includes('73.0123'));
        ww = wp.waitForResponse(
          (r) => new URL(r.url()).pathname === '/api/v1/work-approvals/inbox/' + workerNotice.id + '/read',
        );
        await article
          .getByRole('button', { name: 'Mark governed notification read ' + workerNotice.id, exact: true })
          .click();
        assert.equal((await ww).status(), 200);
        await wc.close();
        await cost.getByLabel('Preview as-of UTC', { exact: true }).fill(fx.today);
        w = reply(base + '/preview');
        await cost.getByRole('button', { name: 'Preview resolution', exact: true }).click();
        assert.equal((await body(w)).candidate.amount, '73.0123');
        await cost.getByText(/Preview: candidate.*73.0123/).waitFor();
        const prior = (
          await pool.query('select amount::text,request_id from commercial_rate_candidates where id=$1', [
            costReceipt.candidate.id,
          ])
        ).rows[0];
        w = reply(base + '/candidates');
        await cost.getByRole('button', { name: 'Load candidates', exact: true }).click();
        await body(w);
        await fill(cost, '74.0000');
        await cost.getByLabel('Effective from UTC', { exact: true }).fill(shift(fx.today, 1));
        await cost.getByLabel('Confirm this unapproved candidate', { exact: true }).check();
        let release, accepted;
        const held = new Promise((r) => {
            release = r;
          }),
          received = new Promise((r) => {
            accepted = r;
          });
        await p.route(
          '**/api/v1/rate-candidates/candidates',
          async (route) => {
            const response = await route.fetch();
            assert.equal(response.status(), 201, await response.text());
            accepted();
            await held;
            await route.fulfill({ response });
          },
          { times: 1 },
        );
        await cost.getByRole('button', { name: 'Record candidate', exact: true }).click();
        await received;
        await p.evaluate(() => window.dispatchEvent(new Event('workos:organization-scope-switch-requested')));
        release();
        await p
          .getByText(
            'Account, role or scope changed. Directory and unsent handoffs cleared. Reload explicitly.',
            { exact: true },
          )
          .waitFor();
        assert.equal(await cost.count(), 0);
        assert.deepEqual(
          (
            await pool.query('select amount::text,request_id from commercial_rate_candidates where id=$1', [
              costReceipt.candidate.id,
            ])
          ).rows[0],
          prior,
        );
        assert.deepEqual(errors, []);
        assert.deepEqual(external, []);
        await ctx.close();
        console.log(
          'Commercial approval React/API/PostgreSQL receipt:',
          JSON.stringify({
            commercialBindingChoice: true,
            workerScopeHandoff: true,
            decimalExact: true,
            previewOnly: true,
            lostAckReadOnly: true,
            scopeChangeClears: true,
            acceptedLateOwnerSuppressed: true,
            priorEvidenceRetained: true,
            noExternalRequests: true,
          }),
        );
      } finally {
        await browser?.close();
        await fixture.close();
      }
    },
  );
});
