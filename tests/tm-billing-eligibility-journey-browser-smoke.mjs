import { fileURLToPath } from 'node:url';
import { startFixtureServer } from './support/compiled-fixture-server.mjs';
import { chromium } from 'playwright';
import { workPermissions } from './support/work-assignment-test.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  commercialFixture as f,
  withCommercialDatabase,
  migrateCommercialDatabase,
  withCommercialApi,
} from './support/commercial-drafting-test.mjs';
import {
  seedWorkApproval,
  adoptStagedPolicy,
  submitStagedWork,
  readApprovalOwner,
  WORK_APPROVAL_BASE as work,
} from './support/work-approval-test.mjs';
import { actualCatalog } from './support/actual-work-test.mjs';
import {
  grantAmendmentPermissions,
  createAmendmentHierarchy,
} from './support/commercial-amendments-test.mjs';
import { shiftCapacityDate as shift } from '../shared/worker-capacity.mjs';
const base = '/api/v1/governed-tm-valuations',
  candidates = '/api/v1/rate-candidates',
  approvals = '/api/v1/commercial-candidate-approvals',
  adoptions = '/api/v1/approved-rate-sources',
  ok = (v, n = 200) => {
    assert.equal(v.status, n, JSON.stringify(v.body));
    return v.body;
  };
await withCommercialDatabase(async ({ pool, databaseUrl }) => {
  await migrateCommercialDatabase(pool);
  const fx = await seedWorkApproval(pool),
    ids = fx.identities;
  await grantAmendmentPermissions(pool);
  for (const k of [
    'commercial.rate_candidates.view',
    'commercial.rate_candidates.manage',
    'commercial.cost_candidates.view',
    'commercial.cost_candidates.manage',
    'commercial.rate_approvals.decide',
    'commercial.cost_approvals.decide',
    'commercial.tm_valuation.view',
    'commercial.tm_valuation.create',
    'commercial.tm_billing.view',
    'commercial.tm_billing.manage',
    'commercial.tm_billing.decide',
    'commercial.invoice_drafts.view',
    'commercial.invoice_export.view',
  ])
    await pool.query(
      "insert into role_permissions(role_name,permission_key,enabled)values('Admin',$1,true)on conflict(role_name,permission_key)do update set enabled=true",
      [k],
    );
  await withCommercialApi(
    { databaseUrl, identities: ids, onServerError: (s) => process.stderr.write(s) },
    async ({ request, tokenFor, baseUrl: apiUrl }) => {
      const end = shift(fx.today, 30),
        roots = await createAmendmentHierarchy(request, 'SYN-TM-VAL', {
          contract: {
            model: 'time_and_materials',
            startsOn: fx.today,
            endsOn: end,
            effectiveFrom: fx.today,
            currency: 'USD',
          },
          engagement: { startsOn: fx.today, endsOn: end, currency: 'USD' },
          project: { startsOn: fx.today, endsOn: end },
        });
      ok(
        await request('/api/v1/work-categories/catalogs', {
          method: 'POST',
          body: {
            expectedLatestId: null,
            effectiveFrom: fx.today,
            definition: actualCatalog,
            reason: 'Synthetic category',
          },
        }),
        201,
      );
      await adoptStagedPolicy(request, ids, fx.today);
      ok(
        await request('/api/allocations', {
          method: 'POST',
          body: {
            employee_id: f.ownerId,
            project_id: roots.project.id,
            percentage: 20,
            start_date: fx.today,
            end_date: fx.today,
            billable: true,
            status: 'Active',
          },
        }),
      );
      const keys = [
          'approval.action_required',
          'approval.rejected_or_correction_required',
          'approval.completed',
        ],
        makeRate = async (kind, amount, priority = 1, adoptNow = true, currency = 'USD') => {
          const bindingType = kind === 'billing' ? 'contract' : 'worker',
            bindingId = kind === 'billing' ? roots.contract.id : f.ownerId,
            candidate = ok(
              await request(candidates + '/candidates', {
                method: 'POST',
                body: {
                  requestId: randomUUID(),
                  streamId: randomUUID(),
                  expectedLatestId: null,
                  kind,
                  bindingType,
                  bindingId,
                  effectiveFrom: fx.today,
                  effectiveTo: end,
                  currency,
                  unit: 'HOUR',
                  amount,
                  priority,
                  reason: 'Synthetic governed source',
                },
              }),
              201,
            ).candidate,
            owner = ok(
              await request(candidates + '/owners', {
                method: 'POST',
                body: {
                  requestId: randomUUID(),
                  candidateId: candidate.id,
                  expectedOwnerEventId: null,
                  ownerUserId: ids.manager.id,
                  ownerRole: 'Admin',
                  reason: 'Synthetic rate owner',
                },
              }),
              201,
            ),
            definition = {
              entityType: 'CommercialCandidate',
              kind,
              candidateId: candidate.id,
              stages: [{ userId: ids.second.id, role: 'Admin' }],
              locale: 'en-US',
              templates: keys.map((key) => ({
                key,
                subject: 'Review {{stageNumber}}',
                body: 'Source {{sourceRef}}',
              })),
              completionInApp: false,
            },
            policy = ok(
              await request(approvals + '/policies', {
                method: 'POST',
                body: {
                  expectedOwnerKey: owner.ownerKey,
                  requestId: randomUUID(),
                  expectedLatestId: null,
                  effectiveFrom: fx.today,
                  definition,
                  reason: 'Synthetic rate policy',
                },
              }),
              201,
            ).policy,
            approval = ok(
              await request(approvals + '/requests', {
                method: 'POST',
                body: {
                  expectedOwnerKey: owner.ownerKey,
                  requestId: randomUUID(),
                  candidateId: candidate.id,
                  expectedOwnerEventId: owner.owner.id,
                  expectedPolicyId: policy.id,
                  reason: 'Synthetic review',
                },
              }),
              201,
            ).approval,
            actor = ok(await request(approvals + '/instances/' + approval.id, { identity: ids.second }));
          ok(
            await request(approvals + '/instances/' + approval.id + '/decisions', {
              method: 'POST',
              identity: ids.second,
              body: {
                expectedOwnerKey: actor.ownerKey,
                requestId: randomUUID(),
                expectedCandidateId: candidate.id,
                expectedOwnerEventId: owner.owner.id,
                expectedPolicyId: policy.id,
                expectedSequence: 0,
                decision: 'Approved',
                reason: 'Synthetic source review',
              },
            }),
            201,
          );
          const inspected = ok(await request(adoptions + '/candidates/' + candidate.id)),
            r = inspected.reviews[0];
          const adoptionCommand = {
            expectedOwnerKey: inspected.ownerKey,
            requestId: randomUUID(),
            candidateId: candidate.id,
            expectedOwnerEventId: r.ownerEventId,
            approvalId: r.approvalId,
            expectedPolicyId: r.policyId,
            expectedFinalTransitionId: r.finalTransitionId,
            reason: 'Synthetic source adoption',
          };
          return adoptNow
            ? ok(await request(adoptions + '/adoptions', { method: 'POST', body: adoptionCommand }), 201)
                .adoption
            : adoptionCommand;
        };
      const billing = await makeRate('billing', '100.1234'),
        cost = await makeRate('cost', '40.0020'),
        policies = ok(await request(base + '/policies?engagementId=' + roots.engagement.id)),
        definition = {
          version: 'governed-tm/2',
          currency: 'USD',
          precision: 2,
          rounding: 'HALF_UP',
          aggregation: 'PER_ENTRY',
          capTreatment: 'PER_ENTRY_VALUE',
          capAmount: '80.00',
          exclusions: 'NONE',
          unit: 'HOUR',
          approvalTreatment: 'NONE',
        },
        policyCmd = {
          expectedOwnerKey: policies.ownerKey,
          requestId: randomUUID(),
          engagementId: roots.engagement.id,
          expectedLatestId: null,
          effectiveFrom: fx.today,
          definition,
          reason: 'Synthetic selected T&M policy',
        },
        policy = ok(await request(base + '/policies', { method: 'POST', body: policyCmd }), 201).policy;
      assert.equal(ok(await request(base + '/policies', { method: 'POST', body: policyCmd })).replayed, true);
      assert.equal(
        (
          await request(base + '/policies', {
            method: 'POST',
            body: { ...policyCmd, reason: 'Synthetic changed reason' },
          })
        ).status,
        409,
      );
      assert.equal(
        (
          await request(base + '/policies', {
            method: 'POST',
            body: { ...policyCmd, requestId: randomUUID() },
          })
        ).status,
        409,
      );
      const invalidPolicy = { ...definition };
      delete invalidPolicy.approvalTreatment;
      assert.equal(
        (
          await request(base + '/policies', {
            method: 'POST',
            body: {
              ...policyCmd,
              requestId: randomUUID(),
              expectedLatestId: policy.id,
              definition: invalidPolicy,
            },
          })
        ).status,
        400,
      );
      assert.equal(
        (
          await request(base + '/policies', {
            method: 'POST',
            body: {
              ...policyCmd,
              requestId: randomUUID(),
              expectedLatestId: policy.id,
              definition: { ...definition, approvalTreatment: 'REQUIRED' },
            },
          })
        ).status,
        400,
      );
      const submitted = await submitStagedWork(request, ids.reader, fx.today, {
          entries: [
            {
              project_id: roots.project.id,
              work_type: 'Project Work',
              category_code: 'BILL',
              work_date: fx.today,
              hours: '1.25',
              billable: true,
              remark: 'Synthetic approved work',
            },
          ],
        }),
        evidence = (
          await pool.query('select * from work_submission_evidence where id=$1', [
            submitted.instance.submissionId,
          ])
        ).rows[0],
        entry = evidence.entries[0];
      const decideWork = async (identity) => {
        const current = ok(await request(work + '/instances/' + submitted.instance.id)).instance;
        return ok(
          await request(work + '/instances/' + submitted.instance.id + '/decisions', {
            method: 'POST',
            identity,
            body: {
              expectedOwnerKey: await readApprovalOwner(request, identity),
              expectedSourceToken: current.sourceToken,
              expectedSequence: current.state.sequence,
              requestId: randomUUID(),
              decision: 'Approved',
              reason: 'Synthetic approved work stage',
            },
          }),
          201,
        ).receipt;
      };
      await decideWork(ids.manager);
      await decideWork(ids.second);
      const calc = ok(
        await request(base + '/valuations', {
          method: 'POST',
          body: {
            expectedOwnerKey: policies.ownerKey,
            requestId: randomUUID(),
            engagementId: roots.engagement.id,
            policyId: policy.id,
            submissionId: evidence.id,
            entryId: entry.entryId,
            billingAdoptionId: billing.id,
            costAdoptionId: cost.id,
            reason: 'Synthetic calculation',
          },
        }),
        201,
      ).valuation;
      assert.equal(calc.result.capAmount,'80.00');
      assert.equal(calc.result.billableValue,'80.00');
      assert.equal(calc.result.costValue,'50.00');
      assert.equal(calc.result.marginValue,'30.00');
      const b = '/api/v1/tm-billing-eligibility';
      const fixture = await startFixtureServer({
        root: fileURLToPath(new URL('../', import.meta.url)),
        fixtures: ['rate-candidates'],
        apiUrl,
      });
      let browser;
      const contexts = [];
      try {
        const origin = fixture.url;
        browser = await chromium.launch({ headless: true });
        const open = async (identity, showManagement = true) => {
          const ctx = await browser.newContext({
            viewport: { width: 1800, height: 1400 },
            timezoneId: 'UTC',
          });
          contexts.push(ctx);
          await ctx.addInitScript(
            ({ user, scope, token }) => {
              sessionStorage.setItem('workos_session', JSON.stringify(user));
              sessionStorage.setItem('workos_organization_scope', JSON.stringify(scope));
              sessionStorage.setItem('workos_api_token', token);
            },
            {
              user: {
                id: identity.id,
                employeeId: identity.id,
                userName: identity.username,
                name: 'Synthetic billing actor',
                role: 'Admin',
                permissionRole: 'Admin',
                permissions: [
                  ...workPermissions,
                  'notifications.view',
                  'commercial.contracts.view',
                  'commercial.contracts.manage',
                  'commercial.tm_billing.view',
                  ...(showManagement ? ['commercial.tm_billing.manage'] : []),
                  'commercial.tm_billing.decide',
                  'commercial.invoice_drafts.view',
                  'commercial.invoice_export.view',
                ],
              },
              scope: { organizationId: f.organizationId, legalEntityId: f.legalEntityId },
              token: tokenFor(identity),
            },
          );
          const p = await ctx.newPage(),
            errors = [],
            external = [];
          p.setDefaultTimeout(25000);
          p.on('pageerror', (e) => errors.push(e.stack ?? e.message));
          p.on('request', (q) => {
            if (/^https?:/.test(q.url()) && new URL(q.url()).origin !== origin) external.push(q.url());
          });
          await p.goto(origin + '/tests/fixtures/rate-candidates.html');
          const ui = p.getByRole('region', { name: 'T&M billing eligibility', exact: true });
          await ui.getByLabel('Billing engagement', { exact: true }).selectOption(roots.engagement.id);
          return { p, ui, errors, external };
        };
        const wait = (p, path, method = 'GET') =>
            p.waitForResponse((r) => new URL(r.url()).pathname === path && r.request().method() === method),
          body = async (w, status = 200) => {
            const response = await w;
            assert.equal(response.status(), status, await response.text());
            return response.json();
          };
        const requester = await open(ids.requester),
          ui = requester.ui,
          p = requester.p;
        const views = ui.getByRole('group', { name: 'Billing views' });
        const reviewAction = views.getByRole('button', { name: 'Load billing evidence and reviews', exact: true });
        const registerAction = views.getByRole('button', { name: 'Load approved-unbilled register', exact: true });
        for (const width of [320, 375, 768, 1440]) {
          await p.setViewportSize({ width, height: 860 });
          const selector = ui.getByLabel('Billing engagement');
          await selector.focus();
          await selector.scrollIntoViewIfNeeded();
          const display = await selector.evaluate((el) => {
            const visible = el.nextElementSibling;
            const box = visible.getBoundingClientRect();
            return {
              current: visible.textContent === el.selectedOptions[0].textContent,
              fits: visible.scrollWidth <= visible.clientWidth + 1 && box.right <= innerWidth + 1,
              native: document.elementFromPoint(box.left + 10, box.bottom - 5) === el,
            };
          });
          assert.deepEqual(display, { current: true, fits: true, native: true });
          for (const [action, scope] of [[reviewAction, 'Selected engagement'], [registerAction, 'All accessible engagements']]) {
            await p.keyboard.press('Tab');
            assert.equal(await action.evaluate((el) => el === document.activeElement), true);
            assert.equal(await action.evaluate((el) => document.getElementById(el.getAttribute('aria-describedby')).textContent), scope);
            const box = await action.boundingBox();
            assert.ok(box.height >= 44 && box.x >= 0 && box.x + box.width <= width + 1);
            assert.equal(await action.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true);
          }
          const a = await reviewAction.boundingBox(), b = await registerAction.boundingBox();
          assert.ok(width < 640 ? b.y >= a.y + a.height + 8 : b.x >= a.x + a.width + 8);
        }
        await p.setViewportSize({ width: 1800, height: 1400 });
        let pw = wait(p, b + '/policies'),
          sw = wait(p, b + '/sources'),
          iw = wait(p, b + '/instances');
        await ui.getByRole('button', { name: 'Load billing evidence and reviews', exact: true }).click();
        assert.equal((await body(pw)).effectivePolicy, null);
        const { sources } = await body(sw);
        assert.equal(sources.length, 1);
        await body(iw);
        assert.equal(
          await ui.getByRole('button', { name: 'Request billing review', exact: true }).isDisabled(),
          true,
        );
        await ui.getByLabel('Billing policy effective from', { exact: true }).fill(fx.today);
        await ui.getByLabel('Billing policy locale', { exact: true }).fill('en-US');
        await ui.getByLabel('Billing completion in-app', { exact: true }).selectOption('yes');
        await ui.getByLabel('Billing stage 1 user ID', { exact: true }).fill(ids.manager.id);
        await ui.getByLabel('Billing stage 1 role', { exact: true }).fill('Admin');
        await ui.getByRole('button', { name: 'Add billing stage', exact: true }).click();
        await ui.getByLabel('Billing stage 2 user ID', { exact: true }).fill(ids.second.id);
        await ui.getByLabel('Billing stage 2 role', { exact: true }).fill('Admin');
        for (const k of keys) {
          await ui.getByLabel(k + ' billing subject', { exact: true }).fill('Review {{sourceRef}}');
          await ui.getByLabel(k + ' billing body', { exact: true }).fill('Stage {{stageNumber}}');
        }
        await ui
          .getByLabel('Billing policy reason', { exact: true })
          .fill('Synthetic explicit billing policy');
        pw = wait(p, b + '/policies', 'POST');
        await ui.getByRole('button', { name: 'Record billing review policy', exact: true }).click();
        const pOut = await body(pw, 201);
        await ui
          .getByText('Operation recorded. Reload the current evidence before another action.')
          .waitFor();
        let latest = pOut.policy.id;
        for (let day = 1; day <= 21; day++) {
          latest = ok(
            await request(b + '/policies', {
              method: 'POST',
              identity: ids.requester,
              body: {
                expectedOwnerKey: pOut.ownerKey,
                requestId: randomUUID(),
                engagementId: roots.engagement.id,
                expectedLatestId: latest,
                effectiveFrom: shift(fx.today, day),
                definition: pOut.policy.definition,
                reason: 'Synthetic future billing review policy',
              },
            }),
            201,
          ).policy.id;
        }
        const loadPolicySelection = async () => {
          const responses = ['/policies', '/sources', '/instances'].map((path) => wait(p, b + path));
          await ui.getByRole('button', { name: 'Load billing evidence and reviews', exact: true }).click();
          const [selection] = await Promise.all(responses.map((response) => body(response)));
          assert.equal(selection.effectivePolicy.id, pOut.policy.id);
          assert.ok(selection.truncated && !selection.policies.some((x) => x.id === pOut.policy.id));
          return selection.policies[0].id;
        };
        assert.equal(await loadPolicySelection(), latest);
        await ui.getByText('Billing review policy history',{exact:true}).click();
        const historyWait=wait(p,b+'/policies');
        await ui.getByRole('button',{name:'Load older billing policies'}).click();
        const history=await body(historyWait);
        assert.deepEqual(history.policies.map(x=>x.sequence),[2,1]);
        assert.equal(history.truncated,false);
        assert.equal(history.policies[1].id,pOut.policy.id);
        await ui.getByText('Version 1 · effective '+fx.today+' UTC',{exact:false}).waitFor();
        assert.equal(await ui.getByRole('button',{name:'Load older billing policies'}).count(),0);
        const olderPath=b+'/policies?engagementId='+encodeURIComponent(roots.engagement.id)+'&beforeSequence=';
        assert.equal((await request(olderPath+'0')).status,400);
        assert.equal((await request(olderPath+'3',{identity:ids.reader})).status,403);
        await ui.getByLabel('Billing policy effective from', { exact: true }).fill(shift(fx.today, 22));
        pw = wait(p, b + '/policies', 'POST');
        await ui.getByRole('button', { name: 'Record billing review policy', exact: true }).click();
        const scheduled = (await body(pw, 201)).policy;
        assert.equal(scheduled.previousId, latest);
        await ui
          .getByText('Operation recorded. Reload the current evidence before another action.')
          .waitFor();
        assert.equal(await loadPolicySelection(), scheduled.id);
        const scopedQuery =
          '?engagementId=' + encodeURIComponent(roots.engagement.id) + '&includeEffective=true';
        assert.equal((await request(b + '/policies' + scopedQuery, { identity: ids.reader })).status, 403);
        const available = ui.getByLabel('Billing review policy', { exact: true });
        assert.deepEqual(
          await available.locator('option').evaluateAll((nodes) => nodes.map((node) => node.value)),
          ['', pOut.policy.id],
        );
        const inspectEvidence = async (container, source) => {
          const evidence = container.getByRole('region', { name: 'Retained billing snapshot', exact: true });
          await evidence.getByText('Work date ' + source.workDate + ' · Billable amount ' + source.currency + ' ' + source.amount).waitFor();
          await evidence.getByText('Snapshot evidence', { exact: true }).click();
          for (const value of [source.snapshotId, source.entryId, source.submissionId, source.decisionId,
            source.policyId, source.billingAdoptionId, source.bindingId, source.references[0].contractVersionId]) {
            await evidence.getByText(value, { exact: true }).waitFor();
          }
          for (const ref of source.references) {
            await evidence.getByText(ref.entityType + ' ' + ref.entityId + ' · lifecycle event ' + ref.lifecycleEventId).waitFor();
          }
        };
        await ui.getByLabel('Billing snapshot', { exact: true }).selectOption(calc.id);
        await inspectEvidence(ui, sources[0]);
        await available.selectOption(pOut.policy.id);
        await ui.getByLabel('Billing change owner user ID').fill(ids.manager.id);
        await ui.getByLabel('Billing change owner role').fill('Admin');
        await ui.getByLabel('Billing request reason').fill('Synthetic abandoned selection');
        await ui.getByLabel('Billing snapshot', { exact: true }).selectOption('');
        assert.equal(await ui.getByRole('region', { name: 'Retained billing snapshot' }).count(), 0);
        await ui.getByLabel('Billing snapshot', { exact: true }).selectOption(calc.id);
        for (const label of ['Billing review policy','Billing change owner user ID','Billing change owner role','Billing request reason']) {
          assert.equal(await ui.getByLabel(label, { exact: true }).inputValue(), '');
        }
        assert.equal(await ui.getByRole('button', { name: 'Request billing review' }).isDisabled(), true);
        await ui.getByLabel('Billing review policy', { exact: true }).selectOption(pOut.policy.id);
        await ui.getByLabel('Billing change owner user ID', { exact: true }).fill(ids.manager.id);
        await ui.getByLabel('Billing change owner role', { exact: true }).fill('Admin');
        await ui.getByLabel('Billing request reason', { exact: true }).fill('Synthetic billing request');
        let accepted, notify;
        const acceptedOnce = new Promise((resolve) => {
          notify = resolve;
        });
        await p.route(
          '**/api/v1/tm-billing-eligibility/requests',
          async (route) => {
            const response = await route.fetch();
            assert.equal(response.status(), 201, await response.text());
            accepted = await response.json();
            notify();
            await route.abort('failed');
          },
          { times: 1 },
        );
        const empty = wait(p, b + '/register');
        await ui.getByRole('button', { name: 'Load approved-unbilled register' }).click();
        assert.deepEqual((await body(empty)).items, []);
        await ui.getByText('No visible available items.').waitFor();
        await ui.getByRole('button', { name: 'Request billing review', exact: true }).click();
        await acceptedOnce;
        let review = accepted.approval;
        await ui.getByText(/may still be in flight/).waitFor();
        assert.equal(await ui.getByRole('region', { name: 'Approved-unbilled register' }).count(), 0);
        // A refusal on a separate read must not unlock a duplicate write or lose its receipt.
        const reportPath = '/api/v1/invoice-drafts/reconciliation';
        const otherReport = p.getByRole('region', { name: 'Billing reconciliation', exact: true });
        await otherReport.getByLabel('Reconciliation engagement').selectOption(roots.engagement.id);
        await p.route((url) => url.pathname === reportPath,
          (route) => route.fulfill({ status: 403, json: {} }), { times: 1 });
        const failedReport = wait(p, reportPath);
        await otherReport.getByRole('button', { name: 'Load billing reconciliation' }).click();
        await body(failedReport, 403);
        await otherReport.getByText(/Reports cleared/).waitFor();
        assert.equal(await ui.getByRole('button', { name: 'Request billing review', exact: true }).isDisabled(), true);
        const receipt = wait(p, b + '/receipts/request/' + review.requestId);
        await ui.getByRole('button', { name: 'Read original billing receipt', exact: true }).click();
        assert.equal((await body(receipt)).approval.id, review.id);
        await ui.getByText('The original request was confirmed by a read-only receipt. Reload.').waitFor();
        assert.equal((await pool.query('select count(*)::int n from approved_unbilled_items')).rows[0].n, 0);
        // Restoring the owner's access does not repair the original review.
        for (const active of [false, true]) {
          const change = await pool.query(
            'update user_organization_scopes set active=$1 where user_id=$2 and organization_id=$3 and legal_entity_id=$4',
            [active, ids.manager.id, f.organizationId, f.legalEntityId],
          );
          assert.equal(change.rowCount, 1);
        }
        const original = review.id;
        const inspectOriginal = async () => {
          await loadPolicySelection();
          await ui.getByLabel('Billing review', { exact: true }).selectOption(original);
          const read = wait(p, b + '/instances/' + original);
          await ui.getByRole('button', { name: 'Inspect retained billing evidence' }).click();
          const result = await body(read);
          assert.equal(result.approval.current, false);
          return result.approval.state.status;
        };
        const inspected = ui.getByRole('region', { name: 'Inspected billing review' });
        assert.equal(await inspectOriginal(), 'Pending');
        await inspected.getByText('This review can no longer be approved').waitFor();
        await inspected.getByText(/Cancel this review with a reason/).waitFor();
        assert.equal(await inspected.getByRole('button', { name: 'Record billing decision' }).count(), 0);
        await inspected.getByText('Review and owner details').click();
        await inspected.getByText(original, { exact: true }).waitFor();
        await inspected.getByText(ids.manager.id, { exact: true }).waitFor();
        // The same stale review in a reviewer-only interface must not suggest self-service cancellation.
        const reviewer = await open(ids.second, false);
        await reviewer.p.setViewportSize({ width: 390, height: 844 });
        await reviewer.ui.getByRole('button', { name: 'Load billing evidence and reviews' }).click();
        const picker = reviewer.ui.getByLabel('Billing review', { exact: true });
        await picker.selectOption(original);
        assert.match(await picker.locator('option:checked').innerText(), /Needs attention/);
        await reviewer.ui.getByRole('button', { name: 'Inspect retained billing evidence' }).click();
        const limited = reviewer.ui.getByRole('region', { name: 'Inspected billing review' });
        await limited.getByText(/Ask a billing manager/).waitFor();
        assert.equal(await limited.getByRole('button', { name: /Cancel billing review|Record billing decision/ }).count(), 0);
        assert.equal(await limited.getByText(/Cancel this review with a reason/).count(), 0);
        assert(await limited.evaluate((region) => region.scrollWidth <= region.clientWidth + 1));
        await inspected.getByLabel('Billing cancellation reason').fill('Owner access changed during review');
        const stopped = wait(p, b + '/instances/' + original + '/cancellations', 'POST');
        await inspected.getByRole('button', { name: 'Cancel billing review' }).click();
        assert.equal((await body(stopped, 201)).approval.state.status, 'Cancelled');
        await ui.getByText(/Operation recorded/).waitFor();
        assert.equal(await inspectOriginal(), 'Cancelled');
        await inspected.getByText('Cancelled', { exact: true }).waitFor();
        assert.equal(await inspected.getByText(/can no longer be approved/).count(), 0);
        assert.equal(await inspected.getByRole('button', { name: 'Cancel billing review' }).count(), 0);
        assert.equal((await pool.query('select count(*)::int n from approved_unbilled_items')).rows[0].n, 0);
        await ui.getByLabel('Billing snapshot', { exact: true }).selectOption(calc.id);
        await ui.getByLabel('Billing review policy', { exact: true }).selectOption(pOut.policy.id);
        await ui.getByLabel('Billing change owner user ID').fill(ids.manager.id);
        await ui.getByLabel('Billing change owner role').fill('Admin');
        await ui.getByLabel('Billing request reason').fill('Fresh review after verifying the owner');
        const renewed = wait(p, b + '/requests', 'POST');
        await ui.getByRole('button', { name: 'Request billing review', exact: true }).click();
        review = (await body(renewed, 201)).approval;
        assert.notEqual(review.id, original);
        assert.equal(review.state.sequence, 0);
        await ui.getByText(/Operation recorded/).waitFor();
        const decideUI = async (identity, blocked = false) => {
          const actor = await open(identity),
            u = actor.ui,
            page = actor.p;
          let a = wait(page, b + '/policies'),
            s = wait(page, b + '/sources'),
            r = wait(page, b + '/instances');
          await u.getByRole('button', { name: 'Load billing evidence and reviews', exact: true }).click();
          await body(a);
          await body(s);
          await body(r);
          await u.getByLabel('Billing review', { exact: true }).selectOption(review.id);
          const observed = wait(page, b + '/instances/' + review.id);
          await u.getByRole('button', { name: 'Inspect retained billing evidence', exact: true }).click();
          const source = await body(observed);
          await u.getByRole('region', { name: 'Inspected billing review' }).getByText('Pending', { exact: true }).waitFor();
          assert.equal(await u.getByText(/can no longer be approved/).count(), 0);
          assert(!JSON.stringify(source).includes('costValue'));
          await inspectEvidence(u.getByRole('region', { name: 'Inspected billing review' }), source.source);
          await u.getByLabel('Billing decision', { exact: true }).selectOption('Approved');
          await u.getByLabel('Billing decision reason', { exact: true }).fill('Synthetic stage decision');
          const d = wait(page, b + '/instances/' + review.id + '/decisions', 'POST');
          await u.getByRole('button', { name: 'Record billing decision', exact: true }).click();
          if (blocked) {
            assert.equal((await body(d, 409)).error.code, 'BILLING_ELIGIBILITY_PERIOD_CLOSED');
            await u.getByText('The eligibility date is outside an open financial period. Review the reporting calendar before approving.').waitFor();
            return;
          }
          const out = await body(d, 201);
          await u
            .getByText('Operation recorded. Reload the current evidence before another action.')
            .waitFor();
          return { actor, out };
        };
        await pool.query(
          "insert into reporting_periods(id,organization_id,legal_entity_id,code,name,starts_on,ends_on,status,frequency) values('synthetic-finance-month',$1,$2,'FIN','Synthetic finance month',$3,$3,'Financially Locked','Monthly')",
          [f.organizationId, f.legalEntityId, fx.today],
        );
        await loadPolicySelection();
        await ui.getByLabel('Billing review', { exact: true }).selectOption(review.id);
        const inspect = ui.getByRole('button', { name: 'Inspect retained billing evidence', exact: true });
        await inspect.click();
        const cancellationReason = ui.getByLabel('Billing cancellation reason', { exact: true });
        await cancellationReason.fill('Synthetic cancelled draft');
        await inspect.click();
        await ui.getByText(/Completed decisions: 0/).waitFor();
        assert.equal(await cancellationReason.inputValue(), '');
        await cancellationReason.fill('Synthetic stage zero cancellation');
        const first = await decideUI(ids.manager);
        const cancellation = wait(p, b + '/instances/' + review.id + '/cancellations', 'POST');
        await ui.getByRole('button', { name: 'Cancel billing review', exact: true }).click();
        assert.equal((await body(cancellation, 409)).error.code, 'TM_BILLING_STAGE_CHANGED');
        await ui.getByText(/Reload and inspect the current stage before cancelling/).waitFor();
        assert.equal(first.out.approval.state.status, 'Pending');
        assert.equal((await pool.query('select count(*)::int n from approved_unbilled_items')).rows[0].n, 0);
        await decideUI(ids.second, true);
        assert.equal((await pool.query('select count(*)::int n from billing_eligibility_events')).rows[0].n, 0);
        await pool.query("delete from reporting_periods where id='synthetic-finance-month'");
        const last = await decideUI(ids.second);
        assert.equal(last.out.approval.state.status, 'Approved');
        const reg = wait(last.actor.p, b + '/register');
        await last.actor.ui
          .getByRole('button', { name: 'Load approved-unbilled register', exact: true })
          .click();
        const rr = await body(reg);
        assert.equal(rr.items.length, 1);
        await last.actor.ui
          .getByRole('region', { name: 'Approved-unbilled register', exact: true })
          .getByText(/USD 80.0000/)
          .waitFor();
        const { p: page, ui: billing } = last.actor;
        const register = billing.getByRole('region', { name: 'Approved-unbilled register', exact: true });
        const refresh = billing.getByRole('button', { name: 'Load approved-unbilled register', exact: true });
        const registerPath = b + '/register';
        const calls = [];
        page.on('request', (req) => {
          const path = new URL(req.url()).pathname;
          if (path.startsWith(b + '/')) calls.push([req.method(), path]);
        });
        const reload = async (status = 200) => {
          const response = wait(page, registerPath);
          await refresh.press('Enter');
          return body(response, status);
        };
        const recovered = async () => {
          assert.equal((await reload()).items[0].id, rr.items[0].id);
          await register.getByText(/USD 80.0000/).waitFor();
          assert.equal(await billing.getByText(/could not load|access changed/i).count(), 0);
        };
        const unavailable = async () => {
          await billing.getByText(/could not load the approved-unbilled register/i).waitFor();
          assert.equal(await register.count(), 0);
          assert.equal(await billing.getByText(/no visible available items|original receipt/i).count(), 0);
        };
        await page.route('**' + registerPath, (route) => route.fulfill({ status: 503, json: {} }), { times: 1 });
        await reload(503);
        await billing.getByRole('status').first().waitFor();
        assert.equal(await register.count(), 0, 'A failed refresh must remove the old Finance result');
        await unavailable();
        await recovered();

        // Exercise a later page failure with the original, server-validated first item.
        await page.route('**' + registerPath, (route) =>
          route.fulfill({ json: { ...rr, nextAfter: rr.items[0].id } }), { times: 1 });
        await reload();
        const next = billing.getByRole('button', { name: 'More approved-unbilled items' });
        await page.route('**' + registerPath + '?after=*', (route) => route.abort('failed'), { times: 1 });
        await next.click();
        await unavailable();
        assert.equal(await next.count(), 0);
        await recovered();

        const report = page.getByRole('region', { name: 'Billing reconciliation', exact: true });
        const choose = report.getByLabel('Reconciliation engagement');
        await choose.selectOption(roots.engagement.id);
        const reportWait = wait(page, reportPath);
        await report.getByRole('button', { name: 'Load billing reconciliation' }).click();
        assert.equal((await body(reportWait)).items.length, 1);
        const result = report.getByText(/Control exceptions: 0/);
        await result.waitFor();
        const setRead = async (enabled, permission = 'commercial.tm_billing.view') => {
          const changed = await pool.query(
            "update role_permissions set enabled=$1 where role_name='Admin' and permission_key=$2",
            [enabled, permission],
          );
          assert.equal(changed.rowCount, 1);
        };
        await setRead(false);
        try {
          await reload(403);
          await billing.getByText(/Billing access changed/).waitFor();
          assert.equal(await register.count(), 0);
          assert.equal(await billing.getByText(/USD 80.0000/).count(), 0);
          await report.getByText(/Reports cleared/).waitFor();
          assert.equal(await result.count(), 0);
          assert.equal(await choose.inputValue(), '');
        } finally {
          await setRead(true);
        }
        await recovered();
        assert.deepEqual(calls, Array.from({ length: 7 }, () => ['GET', registerPath]));
        // A report authorized before withdrawal may arrive after the register has been refused.
        await choose.selectOption(roots.engagement.id);
        const holdRead = async (path) => {
          const captured = Promise.withResolvers();
          const release = Promise.withResolvers();
          await page.route((url) => url.pathname === path, async (route) => {
            try {
              const response = await route.fetch();
              captured.resolve(response.status());
              await release.promise;
              await route.fulfill({ response });
            } catch (error) {
              captured.reject(error);
              await route.abort();
            }
          }, { times: 1 });
          return { captured, release };
        };
        const { captured, release } = await holdRead(reportPath);
        const delayed = wait(page, reportPath);
        await report.getByRole('button', { name: 'Load billing reconciliation' }).click();
        try {
          assert.equal(await Promise.race([captured.promise, delayed]), 200);
          await setRead(false);
          await reload(403);
          await billing.getByText(/Billing access changed/).waitFor();
          assert.equal(await choose.inputValue(), '');
        } finally {
          release.resolve();
          await setRead(true);
        }
        assert.equal((await body(delayed)).items.length, 1);
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        assert.equal(await result.count(), 0);
        assert.equal(await report.getByText(/Reports cleared/).count(), 1);
        await recovered();
        assert.deepEqual(calls, Array.from({ length: 9 }, () => ['GET', registerPath]));
        // A report can be the first request to detect a shared or report-only permission loss.
        const denyReport = async (permission) => {
          await choose.selectOption(roots.engagement.id);
          await setRead(false, permission);
          try {
            const refused = wait(page, reportPath);
            await report.getByRole('button', { name: 'Load billing reconciliation' }).click();
            await body(refused, 403);
            await report.getByText(/Reports cleared/).waitFor();
            await billing.getByText(/Register cleared/).waitFor();
            assert.equal(await register.count(), 0, 'A refused reconciliation must remove the old register');
            if (permission === 'commercial.invoice_export.view') await recovered();
          } finally {
            await setRead(true, permission);
          }
        };
        await denyReport('commercial.tm_billing.view');
        await recovered();
        await denyReport('commercial.invoice_export.view');
        const held = await holdRead(registerPath);
        const lateRegister = reload();
        try {
          assert.equal(await Promise.race([held.captured.promise, lateRegister]), 200);
          await denyReport('commercial.tm_billing.view');
        } finally {
          held.release.resolve();
        }
        assert.equal((await lateRegister).items[0].id, rr.items[0].id);
        // Wait for the named control to be enabled without starting a second request.
        await refresh.click({ trial: true });
        assert.equal(await register.count(), 0);
        assert.equal(await billing.getByText(/Register cleared/).count(), 1);
        await recovered();
        assert.deepEqual(calls, Array.from({ length: 13 }, () => ['GET', registerPath]));
        await last.actor.p.evaluate(() =>
          window.dispatchEvent(new Event('workos:organization-scope-switch-requested')),
        );
        await last.actor.p
          .getByRole('alert')
          .getByText(/Scope or access changed. Content and draft cleared/)
          .waitFor();
        assert.equal(
          await last.actor.p.getByRole('region', { name: 'Approved-unbilled register', exact: true }).count(),
          0,
        );
        for (const x of [requester, reviewer, first.actor, last.actor]) {
          assert.deepEqual(x.errors, []);
          assert.deepEqual(x.external, []);
        }
        console.log('real React/API/PostgreSQL staged billing review and register passed.');
      } finally {
        for (const c of contexts) await c.close();
        await browser?.close();
        await fixture.close();
      }
    },
  );
});
