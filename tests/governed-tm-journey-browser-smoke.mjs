import {verifyLostClosure,verifyConcurrentClosure} from './support/financial-period-outcomes.mjs';
import {adoptHourlyRate} from './support/adopt-hourly-rate.mjs';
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
  adoptTmHierarchyAmendment,
} from './support/commercial-amendments-test.mjs';
import { shiftCapacityDate as shift } from '../shared/worker-capacity.mjs';
import {assertTmPublicationAudit,tmPolicyAuditSnapshot,withMissingTmPublicationPredecessor} from './support/tm-publication-audit-test.mjs';
const base = '/api/v1/governed-tm-valuations',
  ok = (v, n = 200) => {
    assert.equal(v.status, n, JSON.stringify(v.body));
    return v.body;
  };
for (const pricingCase of ['standard', 'capped', 'excluded']) await withCommercialDatabase(async ({ pool, databaseUrl }) => {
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
    'settings.manage',
    'periods.financial_reopen',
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
            startsOn: shift(fx.today,-1),
            endsOn: end,
            effectiveFrom: shift(fx.today,-1),
            currency: 'USD',
          },
          engagement: { startsOn: fx.today, endsOn: end, currency: 'USD' },
          project: { startsOn: fx.today, endsOn: end },
        });
      const amendment = pricingCase === 'standard'
        ? await adoptTmHierarchyAmendment(pool, request, ids.manager, roots, fx.today, end) : null;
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
      const makeRate=(kind,amount,priority)=>adoptHourlyRate({request,ids,contractId:roots.contract.id,workerId:f.ownerId,
        today:fx.today,end,currency:'USD'},kind,amount,priority);
      const billing = await makeRate('billing', '100.1234'),
        cost = await makeRate('cost', '40.0020');
      const fixture = await startFixtureServer({
        root: fileURLToPath(new URL('../', import.meta.url)),
        fixtures: ['rate-candidates', 'settings-outcomes'],
        apiUrl,
      });
      let browser;
      try {
        const origin = fixture.url;
        browser = await chromium.launch({ headless: true });
        const ctx = await browser.newContext({ viewport: { width: 1800, height: 1400 }, timezoneId: 'UTC' });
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
              name: 'Synthetic valuation actor',
              role: 'Admin',
              permissionRole: 'Admin',
              permissions: [
                ...workPermissions,
                'commercial.contracts.view',
                'commercial.contracts.manage',
                'commercial.rate_candidates.view',
                'commercial.rate_candidates.manage',
                'commercial.cost_candidates.view',
                'commercial.cost_candidates.manage',
                'commercial.rate_approvals.decide',
                'commercial.cost_approvals.decide',
                'commercial.tm_valuation.view',
                'commercial.tm_valuation.create',
                'settings.manage',
                'periods.financial_reopen',
              ],
            },
            scope: { organizationId: f.organizationId, legalEntityId: f.legalEntityId },
            token: tokenFor(ids.manager),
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
        const reply = (path, method = 'GET') =>
            p.waitForResponse((r) => new URL(r.url()).pathname === path && r.request().method() === method),
          body = async (w, status = 200) => {
            const r = await w;
            assert.equal(r.status(), status, await r.text());
            return r.json();
          };
        await p.goto(origin + '/tests/fixtures/rate-candidates.html');
        const tm = p.getByRole('region', { name: 'Governed T&M valuation', exact: true });
        await tm.getByLabel('T&M engagement', { exact: true }).selectOption(roots.engagement.id);
        let pw = reply(base + '/policies'),
          sw = reply(base + '/sources');
        await tm.getByRole('button', { name: 'Load T&M policy and approved work', exact: true }).click();
        await body(pw);
        assert.equal((await body(sw)).sources.length, 0);
        await tm.getByLabel('T&M policy effective date UTC', { exact: true }).fill(fx.today);
        await tm.getByLabel('T&M policy currency', { exact: true }).fill('USD');
        await tm.getByLabel('T&M currency precision', { exact: true }).selectOption('2');
        await tm.getByLabel('T&M rounding mode', { exact: true }).selectOption('HALF_UP');
        await tm.getByLabel('T&M aggregation', { exact: true }).selectOption('PER_ENTRY');
        await tm.getByLabel('T&M cap treatment', { exact: true }).selectOption('PER_ENTRY_VALUE');
        await tm.getByLabel('Maximum billable value per entry').fill(pricingCase === 'capped' ? '80' : '99999');
        await tm.getByLabel('T&M exclusions', { exact: true }).selectOption(pricingCase === 'excluded' ? 'ALL_BILLING' : 'NONE');
        await tm.getByLabel('T&M policy approval treatment', { exact: true }).selectOption('NONE');
        await tm.getByLabel('T&M work unit', { exact: true }).selectOption('HOUR');
        await tm.getByLabel('T&M policy reason', { exact: true }).fill('Synthetic explicit T&M policy');
        if (pricingCase === 'standard') {
          await p.route('**' + base + '/policies', route => route.fulfill({
            status: 503, json: {error:{code:'POLICY_VALIDATION_UNAVAILABLE', message:'Private diagnostic'}},
          }), {times:1});
          await tm.getByRole('button', {name:'Record explicit T&M policy', exact:true}).click();
          await tm.getByRole('status').filter({hasText:'Ask an administrator to check the setup'}).waitFor();
          assert.equal(await tm.getByText('Private diagnostic').count(), 0);
          assert.equal(await tm.getByText('Read original T&M receipt').count(), 0);
          assert.equal(await tm.getByText('Record explicit T&M policy').count(), 0);
          await tm.getByRole('button', {name:'Load T&M policy and approved work', exact:true}).click();
          assert.equal(await tm.getByLabel('T&M policy reason', {exact:true}).inputValue(), 'Synthetic explicit T&M policy');
        }
        pw = reply(base + '/policies', 'POST');
        await tm.getByRole('button', { name: 'Record explicit T&M policy', exact: true }).click();
        const policy = (await body(pw, 201)).policy;
        await assertTmPublicationAudit(pool,{scope:f,actor:ids.manager,id:policy.id,kind:'policy',
          headers:new Headers((await pw).headers()),before:null,
          after:{...tmPolicyAuditSnapshot(policy),capChanged:policy.definition.capAmount!==undefined}});
        await tm.getByText(/Policy .* recorded/).waitFor();
        // Put today's policy beyond the default history page using ordinary, prospective writes.
        let latest = policy.id;
        const policyOwnerKey = await readApprovalOwner(request, ids.manager);
        for (let day = 1; day <= 20; day++) {
          latest = ok(
            await request(base + '/policies', {
              method: 'POST',
              identity: ids.manager,
              body: {
                expectedOwnerKey: policyOwnerKey,
                expectedLatestId: latest,
                requestId: randomUUID(),
                engagementId: roots.engagement.id,
                effectiveFrom: shift(fx.today, day),
                definition: { ...policy.definition, rounding: 'DOWN', precision: 0 },
                reason: 'Synthetic future valuation policy',
              },
            }),
            201,
          ).policy.id;
        }
        // Use one real database row per page to exercise a same-date boundary.
        await p.route('**/api/v1/governed-tm-valuations/sources?*', async (route) => {
          const url = new URL(route.request().url());
          url.searchParams.set('limit', '1');
          await route.continue({ url: url.href });
        });
        const loadHistory = async () => {
          let next = reply(base + '/sources');
          await tm.getByRole('button', { name: 'Load more approved work' }).click();
          const last = await body(next);
          assert.equal(last.sources.length, 1);
          assert.equal(last.truncated, false);
          next = reply(base + '/policies');
          await tm.getByRole('button', { name: 'Load older T&M policies' }).click();
          assert.deepEqual(
            (await body(next)).policies.map((x) => x.id),
            [policy.id],
          );
          assert.equal(await tm.getByRole('button', { name: 'Load more approved work' }).count(), 0);
          return last.sources[0];
        };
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
              {
                project_id: roots.project.id,
                work_type: 'Project Work',
                category_code: 'BILL',
                work_date: fx.today,
                hours: '2.5',
                billable: true,
                remark: 'Synthetic second approved work',
              },
            ],
          }),
          evidence = (
            await pool.query('select * from work_submission_evidence where id=$1', [
              submitted.instance.submissionId,
            ])
          ).rows[0],
          entry = evidence.entries.find((x) => x.hours === '1.25'),
          second = evidence.entries.find((x) => x.hours === '2.5');
        assert(entry && second);
        const decide = async (identity) => {
          const v = ok(await request(work + '/instances/' + submitted.instance.id)).instance;
          return ok(
            await request(work + '/instances/' + submitted.instance.id + '/decisions', {
              method: 'POST',
              identity,
              body: {
                expectedOwnerKey: await readApprovalOwner(request, identity),
                expectedSourceToken: v.sourceToken,
                expectedSequence: v.state.sequence,
                requestId: randomUUID(),
                decision: 'Approved',
                reason: 'Synthetic approved work stage',
              },
            }),
            201,
          ).receipt;
        };
        assert.equal((await decide(ids.manager)).outcome.status, 'Pending');
        assert.equal((await decide(ids.second)).outcome.status, 'Approved');
        pw = reply(base + '/policies');
        sw = reply(base + '/sources');
        await tm.getByRole('button', { name: 'Load T&M policy and approved work', exact: true }).click();
        await body(pw);
        const first = await body(sw);
        assert.equal(first.truncated, true);
        const lookup = reply(base + '/effective-policy');
        await tm.getByLabel('T&M approved work', { exact: true }).selectOption(first.sources[0].entryId);
        assert.equal((await body(lookup)).policy.id, policy.id);
        const selector = tm.getByLabel('Retained T&M policy', { exact: true });
        await selector.locator('option[value="'+policy.id+'"]').waitFor({state:'attached'});
        assert.equal(await selector.inputValue(),'');
        assert.equal(await selector.locator('option').count(),2);
        const lookupPath = base+'/effective-policy?engagementId='+encodeURIComponent(roots.engagement.id)+'&workDate=';
        assert.equal(ok(await request(lookupPath+shift(fx.today,-1))).policy,null);
        assert.equal(ok(await request(lookupPath+shift(fx.today,20))).policy.id,latest);
        assert.equal((await request(lookupPath+fx.today,{identity:ids.reader})).status,403);
        const last = await loadHistory();
        assert.deepEqual([first.sources[0].entryId, last.entryId], [entry.entryId, second.entryId].sort());
        const query = '?engagementId=' + encodeURIComponent(roots.engagement.id);
        assert.equal((await request(base + '/sources' + query + '&afterDate=' + fx.today)).status, 400);
        assert.equal((await request(base + '/policies' + query + '&beforeSequence=0')).status, 400);
        const continuation = new URLSearchParams({
          engagementId: roots.engagement.id,
          afterDate: first.sources[0].workDate,
          afterEntryId: first.sources[0].entryId,
        });
        assert.equal(
          (await request(base + '/sources?' + continuation, { identity: ids.reader })).status,
          403,
        );
        assert.equal(
          (await request(base + '/policies' + query + '&beforeSequence=2', { identity: ids.reader })).status,
          403,
        );
        await tm.getByLabel('T&M approved work', { exact: true }).selectOption(entry.entryId);
        await tm.getByLabel('Retained T&M policy', { exact: true }).selectOption(policy.id);
        const rateWait = (kind) =>
            p.waitForResponse(
              (r) =>
                new URL(r.url()).pathname === '/api/v1/approved-rate-sources/resolve' &&
                new URL(r.url()).searchParams.get('kind') === kind,
            ),
          bw = rateWait('billing'),
          cw = rateWait('cost');
        await tm
          .getByRole('button', { name: 'Inspect adopted billing and cost sources', exact: true })
          .click();
        assert.equal((await body(bw)).source.adoptionId, billing.id);
        assert.equal((await body(cw)).source.adoptionId, cost.id);
        await tm.getByText(/100.1234\/HOUR; cost adoption .*40.0020\/HOUR/).waitFor();
        await tm.getByLabel('T&M calculation reason', { exact: true }).fill('Synthetic explicit calculation');
        const inspectRates = tm.getByRole('button', { name: 'Inspect adopted billing and cost sources', exact: true });
        await p.route('**/api/v1/approved-rate-sources/resolve?**kind=cost**', (route) =>
          route.fulfill({ status: 503, contentType: 'application/json', body: '{}' }), { times: 1 });
        await inspectRates.click();
        await tm.getByText(/The operation could not be confirmed/).waitFor();
        assert.equal(await tm.getByRole('button', { name: 'Retain T&M snapshot', exact: true }).count(), 0);
        await inspectRates.click();
        await tm.getByText(/Both exact adopted source versions are ready/).waitFor();
        const admin = await ctx.newPage();
        admin.on('pageerror', e => errors.push(e.stack ?? e.message));
        const periodWrites = [];
        admin.on('request', req => {
          if (req.method() === 'POST' && new URL(req.url()).pathname.endsWith('/financial-periods/synthetic-category-current/transitions'))
            periodWrites.push(req.postDataJSON());
        });
        await admin.goto(origin + '/tests/fixtures/settings-outcomes.html');
        const controls = admin.getByRole('region', { name: 'Financial period controls' });
        await controls.getByLabel('Reporting date').fill(fx.today);
        await controls.getByRole('button', { name: 'Inspect reporting periods' }).click();
        await controls
          .getByLabel('Reporting period', { exact: true })
          .selectOption('synthetic-category-current');
        const lockPeriod = controls.getByRole('button', { name: 'Financially lock period' });
        const reasonField = controls.getByLabel('Financial transition reason');
        const guarded = () => admin.evaluate(() => !window.dispatchEvent(new Event('beforeunload', {cancelable:true})));
        const profile = admin.getByRole('link', { name:'Edit organization profile' });
        const periodDeparture = admin.getByRole('dialog', { name:'Leave financial period controls?' });
        assert.equal(await guarded(), false, 'inspection alone is read only');
        await reasonField.fill(' x ');
        assert.equal(await guarded(), true, 'even an incomplete reason belongs to the current administrator');
        await profile.click();
        await periodDeparture.getByText(/unsaved financial transition reason/).waitFor();
        await admin.keyboard.press('Escape');
        assert.equal(await reasonField.inputValue(), ' x ');
        const cancelReload = admin.waitForEvent('dialog').then(async dialog => {
          assert.equal(dialog.type(), 'beforeunload');
          await dialog.dismiss();
        });
        await Promise.all([cancelReload, admin.evaluate(() => location.reload())]);
        assert.equal(await reasonField.inputValue(), ' x ');
        assert.equal(periodWrites.length, 0);
        const threshold = admin.getByLabel('Over-allocation Trigger (%)', { exact:true });
        const saved = await threshold.inputValue();
        await threshold.fill(saved === '116' ? '117' : '116');
        await profile.click();
        const both = admin.getByRole('dialog', {name:'Leave Administration?'});
        await both.getByText(/deployment rules/).waitFor();
        await both.getByText(/unsaved financial transition reason/).waitFor();
        await both.getByRole('button', {name:'Keep editing'}).click();
        await threshold.fill(saved);
        await reasonField.clear();
        assert.equal(await guarded(), false);
        await reasonField.fill('Discard this synthetic reason');
        await profile.click();
        await periodDeparture.getByRole('button', {name:'Discard edits and leave'}).click();
        await admin.waitForURL('**/admin/organization-profile');
        await admin.goBack();
        await admin.waitForURL('**/tests/fixtures/settings-outcomes.html');
        await controls.getByLabel('Reporting date').fill(fx.today);
        await controls.getByRole('button', { name:'Inspect reporting periods' }).click();
        await controls.getByLabel('Reporting period', { exact:true }).selectOption('synthetic-category-current');
        assert.equal(await reasonField.inputValue(), '');
        assert.equal(await guarded(), false);
        assert.equal(periodWrites.length, 0);
        await reasonField.fill(' x ');
        assert.equal(await lockPeriod.isDisabled(), true);
        await reasonField.fill('Synthetic financial close');
        await lockPeriod.click();
        const periodReview = admin.getByRole('dialog');
        await periodReview.getByText('Synthetic financial close').waitFor();
        await periodReview.getByText(f.organizationId+' / '+f.legalEntityId).waitFor();
        await periodReview.getByText(/→ Financially Locked/).waitFor();
        assert.ok(await periodReview.getByRole('button',{name:'Cancel'}).evaluate(el=>el===document.activeElement));
        await admin.keyboard.press('Escape');
        await periodReview.waitFor({state:'hidden'});
        assert.equal(await reasonField.inputValue(), 'Synthetic financial close');
        assert.equal(periodWrites.length, 0);
        await lockPeriod.click();
        let releaseLock;
        const heldLock = new Promise(resolve => { releaseLock = resolve; });
        await admin.route('**/financial-periods/synthetic-category-current/transitions', async route => {
          await heldLock;
          await route.continue();
        }, {times:1});
        await periodReview.getByRole('button',{name:'Confirm lock'}).click();
        try {
          await controls.getByText('Checking the reporting period…').waitFor();
          assert.equal(await guarded(), true);
          await profile.click();
          await periodDeparture.getByText(/period change is in progress/).waitFor();
          await periodDeparture.getByRole('button', {name:'Leave Administration'}).waitFor();
          await periodDeparture.getByRole('button', {name:'Keep editing'}).click();
          assert.equal(periodWrites.length, 1);
        } finally {
          releaseLock();
        }
        await controls.getByText(/is now Financially Locked/).waitFor();
        assert.equal(await guarded(), false, 'a verified transition releases the warning');
        assert.deepEqual(periodWrites.map(x=>x.action), ['lock']);

        const lockResponse = reply(base + '/valuations', 'POST');
        await tm.getByRole('button', { name: 'Retain T&M snapshot', exact: true }).click();
        assert.equal((await body(lockResponse, 409)).error.code, 'TM_FINANCIAL_PERIOD_CLOSED');
        await tm.getByText(/work date is outside an open financial period/).waitFor();
        assert.equal(
          (
            await pool.query('select count(*)::int n from commercial_tm_valuations where entry_id=$1', [
              entry.entryId,
            ])
          ).rows[0].n,
          0,
        );
        const checks = controls.getByRole('note', {name:'Valuation checks'});
        const inspect = controls.getByRole('button', {name:'Inspect reporting periods'});
        const choose = controls.getByLabel('Reporting period', {exact:true});
        const preview = async (periods, expected) => {
          await admin.route('**/financial-periods?date=*', async route => {
            const response = await route.fetch();
            const result = await response.json();
            const week = result.periods.find(p => p.id === 'synthetic-category-current');
            await route.fulfill({response, json:{...result, periods:periods(week)}});
          }, {times:1});
          await inspect.click();
          await checks.getByText(expected, {exact:true}).waitFor();
        };
        const fiscal = week => ({...week, id:'fiscal', frequency:'Fiscal', code:'FY-SYN'});
        await preview(week => [fiscal(week)], 'No weekly period');
        await choose.selectOption('fiscal');
        await reasonField.fill('Review missing coverage');
        await controls.getByRole('button', {name:'Reopen for financial valuation'}).click();
        await periodReview.getByText(/still be blocked.*No weekly period/).waitFor();
        await admin.keyboard.press('Escape');
        await preview(week => [week, fiscal(week), {...week, id:'month', frequency:'Monthly',
          code:'M-SYN', status:'Approval Closed'}], 'Fiscal FY-SYN (Financially Locked)');
        await choose.selectOption('synthetic-category-current');
        await reasonField.fill('Review overlapping periods');
        await controls.getByRole('button', {name:'Reopen for financial valuation'}).click();
        const impact = periodReview.locator('#period-impact');
        assert.ok((await impact.innerText()).includes('still be blocked on '+fx.today+'. Fiscal FY-SYN (Financially Locked)'));
        assert.doesNotMatch(await impact.innerText(), /M-SYN|Weekly|No weekly period/);
        await admin.keyboard.press('Escape');
        assert.deepEqual(periodWrites.map(x=>x.action), ['lock']);
        await inspect.click();
        await choose.selectOption('synthetic-category-current');
        assert.doesNotMatch(await checks.innerText(), /FY-SYN/);
        await controls.getByLabel('Financial transition reason').fill('Synthetic correction window');
        await controls.getByRole('button', { name: 'Reopen for financial valuation' }).click();
        await periodReview.getByText('Financially Locked → Approval Closed').waitFor();
        await impact.getByText(/checks weekly coverage/).waitFor();
        await periodReview.getByRole('button',{name:'Confirm reopening'}).click();
        await controls.getByText(/is now Approval Closed/).waitFor();
        await checks.getByText('No period blocks valuation on '+fx.today, {exact:true}).waitFor();


        pw = reply(base + '/policies');
        sw = reply(base + '/sources');
        await tm.getByRole('button', { name: 'Load T&M policy and approved work', exact: true }).click();
        await body(pw);
        await body(sw);
        await loadHistory();
        await tm.getByLabel('T&M approved work', { exact: true }).selectOption(entry.entryId);
        await tm.getByLabel('Retained T&M policy', { exact: true }).selectOption(policy.id);
        const newBilling = rateWait('billing'),
          newCost = rateWait('cost');
        await tm
          .getByRole('button', { name: 'Inspect adopted billing and cost sources', exact: true })
          .click();
        await body(newBilling);
        await body(newCost);
        await tm
          .getByLabel('T&M calculation reason', { exact: true })
          .fill('Synthetic valuation after approval closure');
        let sent, accepted, ready;
        const submittedOnce = new Promise((resolve) => {
          ready = resolve;
        });
        await p.route(
          '**/api/v1/governed-tm-valuations/valuations',
          async (route) => {
            sent = route.request().postDataJSON();
            const response = await route.fetch();
            assert.equal(response.status(), 201, await response.text());
            accepted = await response.json();
            ready();
            await route.abort('failed');
          },
          { times: 1 },
        );
        await tm.getByRole('button', { name: 'Retain T&M snapshot', exact: true }).click();
        await submittedOnce;
        await tm.getByText(/may still be in flight/).waitFor();
        let vw = reply(base + '/receipts/valuation/' + sent.requestId);
        await tm.getByRole('button', { name: 'Read original T&M receipt', exact: true }).click();
        assert.equal((await body(vw)).valuation.id, accepted.valuation.id);
        const result = tm.getByRole('region', { name: 'Retained T&M snapshot', exact: true });
        if (pricingCase === 'excluded') {
          await result.getByText(/Non-chargeable phase/).waitFor();
          await result.getByText(/billable 0.00, cost 50.00, margin -50.00/).waitFor();
          assert.equal(accepted.valuation.result.unroundedBillableExact, '125.15425');
          const eligibility = await pool.query(
            'select tm_billing_source_valid($1,$2,$3,$4) as eligible',
            [f.organizationId, f.legalEntityId, roots.engagement.id, accepted.valuation.id],
          );
          assert.equal(eligibility.rows[0].eligible, false);
          const closure=ok(await request(`/lifecycle/Project/${roots.project.id}/readiness`));
          assert.deepEqual(closure.evidence.tmBilling.beforeRegistration,{
            withoutValuation:1,valuedWithoutRegistration:1,valuedTotals:[{currency:'USD',count:1,amount:'0'}],
          });
        }
        if (pricingCase !== 'standard') {
          await tm.getByLabel('Work date from').fill(fx.today);
          await tm.getByLabel('Work date through').fill(fx.today);
          await tm.getByRole('button', {name:'Load period margin'}).click();
          await tm.getByRole('button', {name:'Retain this period'}).click();
          await tm.getByRole('button', {name:'Reconcile period pricing'}).click();
          const table = tm.getByRole('table', {name:'Pricing adjustments for retained version 1'});
          await table.waitFor();
          assert.deepEqual(await table.getByRole('row', {name:/USD/}).getByRole('cell').allTextContents(),
            pricingCase === 'capped' ? ['125.15','45.15','0','80.00'] : ['125.15','0','125.15','0.00']);
          await reasonField.fill('Synthetic end of pricing review');
          await controls.getByRole('button',{name:'Permanently close period'}).click();
          if (pricingCase === 'capped') {
            await verifyConcurrentClosure({admin,controls,periodReview,today:fx.today,errors});
          } else {
            await periodReview.getByRole('button',{name:'Confirm permanent closure'}).click();
            await controls.getByText(/is now Closed/).waitFor();
          }
          assert.deepEqual(periodWrites.map(x=>x.action), ['lock','reopen','close']);
          assert.deepEqual(errors, []);
          return;
        }
        await result.getByText(/billable 125.15, cost 50.00, margin 75.15/).waitFor();
        const refs = accepted.valuation.sourceEvidence.references;
        for (const ref of refs) {
          assert.equal(ref.amendmentId, amendment.events[ref.entityType].id);
          assert.equal(ref.contractVersionId, amendment.version.id);
        }
        const match = async (references, date) => (await pool.query(
          'select commercial_tm_terms_match(b,e,$3::jsonb,$4::date) ok from commercial_project_bindings b join commercial_engagements e on e.id=b.engagement_id where b.id=$1 and e.id=$2',
          [roots.project.bindingId,roots.engagement.id,JSON.stringify(references),date])).rows[0].ok;
        assert.equal(await match(refs,fx.today),true);
        assert.equal(await match(refs,shift(fx.today,-1)),false);
        assert.equal(await match(refs.map(r=>r.entityType==='Project'?{...r,amendmentId:null,contractVersionId:roots.pin}:r),fx.today),false);
        assert.equal(await match(refs.map(r=>r.entityType==='Project'?{...r,amendmentId:amendment.events.Contract.id}:r),fx.today),false);
        const verifyCalculation = async () => {
          const audit = result.getByRole('region', { name: 'Calculation evidence' });
          await audit
            .getByText(
              'Policy version 1, effective ' +
                fx.today +
                ' UTC. Amounts rounded per entry using half up at 2 decimal places.',
            )
            .waitFor();
          const table = audit.getByRole('table', { name: 'Amounts in USD for 1.25 approved hours' });
          assert.deepEqual(
            await table
              .getByRole('row', { name: /Billable value/ })
              .getByRole('cell')
              .allTextContents(),
            ['100.1234', '125.15425', '125.15'],
          );
          assert.deepEqual(
            await table.getByRole('row', { name: /Cost/ }).getByRole('cell').allTextContents(),
            ['40.0020', '50.0025', '50.00'],
          );
          await audit.getByText('USD gross margin · 125.15 − 50.00 = 75.15.').waitFor();
          assert.equal(await audit.locator('time').getAttribute('datetime'), accepted.valuation.createdAt);
        };
        await verifyCalculation();
        assert.equal(
          (
            await pool.query('select count(*)::int n from commercial_tm_valuations where entry_id=$1', [
              entry.entryId,
            ])
          ).rows[0].n,
          1,
        );
        pw = reply(base + '/policies');
        sw = reply(base + '/sources');
        await tm.getByRole('button', { name: 'Load T&M policy and approved work', exact: true }).click();
        await body(pw);
        await body(sw);
        await loadHistory();
        await tm.getByLabel('T&M approved work', { exact: true }).selectOption(entry.entryId);
        const newerRate = await makeRate('billing', '200.0000', 2);
        vw = reply(base + '/valuations/' + accepted.valuation.id);
        await tm.getByRole('button', { name: 'Inspect retained T&M snapshot', exact: true }).click();
        const historical = await body(vw);
        assert.equal(historical.valuation.id, accepted.valuation.id);
        assert.equal(historical.billingRate.adoptionId, billing.id);
        assert.equal(historical.costRate.adoptionId, cost.id);
        const history = result.getByRole('region', { name: 'Historical rate selection' });
        for (const rate of [historical.billingRate, historical.costRate]) {
          await history
            .getByText('Effective ' + fx.today + ' through ' + end + ' · candidate ' + rate.candidateId)
            .waitFor();
          await history
            .getByText(
              'USD ' +
                rate.amount +
                ' per HOUR · ' +
                rate.bindingType +
                ' ' +
                rate.bindingId +
                ' · priority 1',
            )
            .waitFor();
        }
        const denied = await request(
          base + '/valuations/' + accepted.valuation.id + '?includeRateEvidence=true',
          { identity: ids.reader },
        );
        assert.equal(denied.status, 403);
        assert.ok(!JSON.stringify(denied.body).includes(cost.id));
        await result.getByText(/billable 125.15, cost 50.00, margin 75.15/).waitFor();
        await verifyCalculation();
        const basePath=base+'/valuations/'+accepted.valuation.id+'/base-currency';
        const exchange=result.getByRole('region',{name:'Organization base currency'});
        let exchangeReply=reply(basePath);
        await exchange.getByRole('button',{name:'Inspect base currency'}).click();
        assert.deepEqual((await body(exchangeReply)).offer,{baseCurrency:'USD',rate:null});
        await exchange.getByText('The original valuation is already in the organization base currency.').waitFor();
        const {rows:[fxProfile]}=await pool.query("update organization_profile_versions set base_currency='GBP' "
          +"where organization_id=$1 and $2::date between effective_from and coalesce(effective_to,'infinity') returning id",
        [f.organizationId,fx.today]);
        try {
          const configured=ok(await request('/api/organization-setup/exchange-rates',{method:'PUT',body:{
            fromCurrency:'USD',rateOn:fx.today,expectedId:null,requestId:randomUUID(),rate:'0.5',
            sourceReference:'Synthetic FX source',reason:'Configure a browser-test rate',
          }}),201).rate;
          exchangeReply=reply(basePath);
          await exchange.getByRole('button',{name:'Inspect base currency'}).click();
          assert.equal((await body(exchangeReply)).offer.rate.id,configured.id);
          await exchange.getByText(/1 USD = 0.5 GBP/).waitFor();
          await exchange.getByLabel('Base-currency decimal places',{exact:true}).selectOption('2');
          await exchange.getByLabel('Base-currency rounding',{exact:true}).selectOption('HALF_EVEN');
          await exchange.getByLabel('Reason for retaining this conversion').fill('Retain the reporting amount');
          exchangeReply=reply(basePath,'POST');
          await exchange.getByRole('button',{name:'Retain base-currency valuation',exact:true}).click();
          const savedFx=(await body(exchangeReply,201)).baseValuation;
          assert.equal(savedFx.valuationId,accepted.valuation.id);
          assert.equal(savedFx.rateId,configured.id);
          await exchange.getByText('Revision 1 in GBP',{exact:true}).waitFor();
          await exchange.getByText('Billable 62.58 · Cost 25.00 · Margin 37.58',{exact:true}).waitFor();
          await result.getByText(/billable 125.15, cost 50.00, margin 75.15/).waitFor();
        } finally {
          await pool.query("update organization_profile_versions set base_currency='USD' where id=$1",[fxProfile.id]);
        }
        const periodPath = (start, end) =>
          base + '/period-summary?' + new URLSearchParams({ engagementId: roots.engagement.id, start, end });
        const range = periodPath(fx.today, fx.today);
        await tm.getByLabel('Work date from').fill(fx.today);
        await tm.getByLabel('Work date through').fill(fx.today);
        const report = reply(base + '/period-summary');
        await tm.getByRole('button', { name: 'Load period margin' }).click();
        assert.deepEqual((await body(report)).totals, [
          {
            currency: 'USD',
            entryCount: '1',
            hours: '1.25',
            billable: '125.15',
            cost: '50.00',
            margin: '75.15',
            marginPercent: '60.05',
          },
        ]);
        await tm.getByRole('table',{name:'Retained valuations by work date'}).getByRole('cell', { name: '60.05%' }).waitFor();
        const versionPath = range.replace('/period-summary', '/period-versions');
        const periodAuditSnapshot=(period,count)=>({periodId:period.id,engagementId:roots.engagement.id,
          sequence:period.sequence,startsOn:fx.today,endsOn:fx.today,calculationVersion:'tm-period-margin/1',
          membershipKey:period.membershipKey,valuationCount:count});
        const snapshotCommand = async (key) => ({
          engagementId: roots.engagement.id,
          start: fx.today,
          end: fx.today,
          membershipKey: key,
          expectedOwnerKey: await readApprovalOwner(request, ids.manager),
        });
        const firstWrite = reply(base + '/period-versions', 'POST');
        await tm.getByRole('button', { name: 'Retain this period' }).click();
        const frozen = await body(firstWrite, 201);
        assert.equal(frozen.sequence, 1);
        await assertTmPublicationAudit(pool,{scope:f,actor:ids.manager,id:frozen.id,kind:'period',
          headers:new Headers((await firstWrite).headers()),before:null,after:periodAuditSnapshot(frozen,1)});
        await tm.getByRole('heading', { name: /Retained version 1/ }).waitFor();
        const basePeriodPath=base+'/period-versions/'+frozen.id+'/base-currency';
        const periodFx=tm.getByRole('region',{name:'Organization base currency period',exact:true});
        await pool.query("update organization_profile_versions set base_currency='GBP' where id=$1",[fxProfile.id]);
        try {
          let fxReply=reply(basePeriodPath);
          await periodFx.getByRole('button',{name:'Inspect base-currency period'}).click();
          const translated=await body(fxReply);
          assert.equal(translated.preview.coverage.missingConversions,0);
          const values=periodFx.getByRole('table',{name:'Inspected base-currency totals'});
          await values.waitFor();
          assert.deepEqual(await values.getByRole('row',{name:/GBP/}).getByRole('cell').allTextContents(),
            ['1','1.25','62.58','25.00','37.58','60.05%']);
          fxReply=reply(basePeriodPath,'POST');
          await periodFx.getByRole('button',{name:'Retain base-currency period',exact:true}).click();
          const fxPeriod=(await body(fxReply,201)).retained;
          assert.equal(fxPeriod.evidenceKey,translated.preview.evidenceKey);
          await periodFx.getByRole('table',{name:'Retained base-currency report 1'}).waitFor();
          await periodFx.getByRole('button',{name:'Show retained conversion sources'}).click();
          const listed=periodFx.getByRole('list',{name:'Retained conversion sources'});
          await listed.getByText('Source valuation '+accepted.valuation.id,{exact:true}).waitFor();
          await listed.getByText(/Conversion .*Exchange-rate version/).waitFor();
        } finally {
          await pool.query("update organization_profile_versions set base_currency='USD' where id=$1",[fxProfile.id]);
        }
        const firstCommand = await snapshotCommand(frozen.membershipKey);
        assert.equal(
          ok(await request(base + '/period-versions', { method: 'POST', body: firstCommand })).id,
          frozen.id,
        );
        await tm.getByLabel('Retained period version').fill('1');
        const opening = reply(base + '/period-versions');
        await tm.getByRole('button', { name: 'Open retained period' }).click();
        assert.equal((await body(opening)).id, frozen.id);
        await tm.getByRole('table',{name:'Retained valuations by work date'}).getByRole('cell', { name: '60.05%' }).waitFor();
        const budgetResponse = reply(base + '/period-versions/' + frozen.id + '/project-budgets');
        await tm.getByRole('button', {name:'Compare project budgets and actuals'}).click();
        const budgetRows = (await body(budgetResponse)).projects;
        assert.equal(budgetRows.length,1);
        assert.equal(budgetRows[0].budgetSourceId, amendment.events.Project.id);
        const budgetTable = tm.getByRole('table', {name:'Project allocations and valued work in retained version 1'});
        await budgetTable.waitFor();
        assert.deepEqual(await budgetTable.getByRole('cell').allTextContents(),
          ['Amendment 1','USD','4500.0002','1.25','125.15','50.00']);
        const memberPath = (period, offset = 0, limit = 25) =>
          base +
          '/period-versions/' +
          period.id +
          '/members?' +
          new URLSearchParams({
            engagementId: roots.engagement.id,
            start: fx.today,
            end: fx.today,
            sequence: String(period.sequence),
            offset: String(offset),
            limit: String(limit),
          });
        const pageReply = reply(base + '/period-versions/' + frozen.id + '/members');
        await tm.getByRole('button', { name: 'Show contributing entries' }).click();
        assert.equal((await body(pageReply)).members[0].valuationId, accepted.valuation.id);
        const membersTable = tm.getByRole('table', { name: 'Entries in retained period version 1' });
        await membersTable.getByRole('cell', { name: '125.15', exact: true }).waitFor();
        await tm.getByRole('button', {name:'Reconcile period pricing'}).click();
        const results = tm.getByRole('region', { name: 'Period margin results' });
        await results.getByRole('table', {name:'Pricing adjustments for retained version 1'}).waitFor();
        const priorViewport = p.viewportSize();
        for (const width of [320, 375, 1440]) {
          await p.setViewportSize({ width, height: 850 });
          await p.evaluate(() => document.fonts.ready);
          const layout = await results.evaluate(region => {
            const tables = [...region.querySelectorAll('table')];
            const fields = tables.flatMap(table => [...table.querySelectorAll('td')]);
            const fits = node => node.scrollWidth <= node.clientWidth + 1;
            return {
              fits: [region, ...tables, ...fields].every(fits),
              visibleLabels: fields.every(cell => {
                const label = cell.querySelector('[data-label]');
                const header = cell.closest('table').querySelectorAll('thead th')[cell.cellIndex];
                return label && label.offsetWidth > 0 && label.dataset.label === header.textContent;
              }),
              count: tables.length,
            };
          });
          assert.ok(layout.fits, 'Period evidence fits at ' + width);
          assert.ok(layout.count >= 4);
          assert.equal(layout.visibleLabels, width < 400);
          assert.equal(await budgetTable.getByRole('cell', {name: '4500.0002', exact: true}).count(), 1);
          assert.equal(await membersTable.getByRole('cell', {name: '125.15', exact: true}).count(), 1);
        }
        await p.setViewportSize(priorViewport);
        const detailReply = reply(base + '/valuations/' + accepted.valuation.id);
        await membersTable.getByRole('button', { name: 'Inspect valuation ' + entry.entryId }).click();
        assert.equal((await body(detailReply)).billingRate.adoptionId, billing.id);
        await tm.getByLabel('Work date through').fill(end);
        assert.equal(await tm.getByRole('region', { name: 'Period margin results' }).count(), 0);
        assert.deepEqual(ok(await request(periodPath(end, end))).totals, []);
        assert.equal((await request(periodPath(end, fx.today))).status, 400);
        assert.equal((await request(range, { identity: ids.reader })).status, 403);
        await tm.getByLabel('T&M approved work', { exact: true }).selectOption(second.entryId);
        await tm.getByLabel('Retained T&M policy', { exact: true }).selectOption(policy.id);
        const bw2 = rateWait('billing'),
          cw2 = rateWait('cost');
        await tm
          .getByRole('button', { name: 'Inspect adopted billing and cost sources', exact: true })
          .click();
        assert.equal((await body(bw2)).source.adoptionId, newerRate.id);
        await body(cw2);
        await tm
          .getByLabel('T&M calculation reason', { exact: true })
          .fill('Synthetic accepted-late calculation');
        let release, late;
        const held = new Promise((r) => {
            release = r;
          }),
          received = new Promise((r) => {
            late = r;
          });
        await p.route(
          '**/api/v1/governed-tm-valuations/valuations',
          async (route) => {
            const response = await route.fetch();
            assert.equal(response.status(), 201, await response.text());
            late();
            await held;
            await route.fulfill({ response });
          },
          { times: 1 },
        );
        await tm.getByRole('button', { name: 'Retain T&M snapshot', exact: true }).click();
        await received;
        assert.equal(await tm.getByLabel('T&M engagement', { exact: true }).isDisabled(), true);
        await p.evaluate(() => window.dispatchEvent(new Event('workos:organization-scope-switch-requested')));
        release();
        await p
          .getByRole('alert')
          .getByText(/Scope or access changed. Content and draft cleared/)
          .waitFor();
        assert.equal(await tm.count(), 0);
        assert.equal(await p.getByRole('region', { name: 'Retained T&M snapshot', exact: true }).count(), 0);
        assert.equal(
          (
            await pool.query('select count(*)::int n from commercial_tm_valuations where entry_id=$1', [
              second.entryId,
            ])
          ).rows[0].n,
          1,
        );
        const retained = await pool.query(
          "select entry_id, billing_adoption_id, result->>'billableValue' as amount from commercial_tm_valuations where entry_id=any($1::uuid[])",
          [[entry.entryId, second.entryId]],
        );
        assert.equal(retained.rows.length, 2);
        for (const [entryId, adoptionId, amount] of [
          [entry.entryId, billing.id, '125.15'],
          [second.entryId, newerRate.id, '500.00'],
        ]) {
          assert.deepEqual(
            retained.rows.find((row) => row.entry_id === entryId),
            { entry_id: entryId, billing_adoption_id: adoptionId, amount },
          );
        }
        assert.deepEqual(ok(await request(range)).totals, [
          {
            currency: 'USD',
            entryCount: '2',
            hours: '3.75',
            billable: '625.15',
            cost: '150.01',
            margin: '475.14',
            marginPercent: '76.00',
          },
        ]);
        const original = ok(await request(versionPath + '&sequence=1'));
        assert.deepEqual(original.totals, frozen.totals);
        assert.equal(
          (
            await request(base + '/period-versions', {
              method: 'POST',
              body: { ...firstCommand, membershipKey: 'f'.repeat(64) },
            })
          ).status,
          409,
        );
        const updated = ok(await request(range + '&includeMembershipKey=true'));
        const nextCommand = await snapshotCommand(updated.membershipKey);
        const incomplete=await withMissingTmPublicationPredecessor(pool,()=>
          request(base+'/period-versions',{method:'POST',body:nextCommand}));
        assert.equal(ok(incomplete,409).error.code,'TM_CONFLICT');
        assert.equal(ok(await request(versionPath)).sequence,1);
        const writes = await Promise.all(
          [1, 2].map(() => request(base + '/period-versions', { method: 'POST', body: nextCommand })),
        );
        assert.deepEqual(writes.map((x) => x.status).sort(), [200, 201]);
        assert.equal(writes[0].body.id, writes[1].body.id);
        const latestPeriod = ok(await request(versionPath));
        assert.equal(latestPeriod.sequence, 2);
        await assertTmPublicationAudit(pool,{scope:f,actor:ids.manager,id:latestPeriod.id,kind:'period',
          headers:writes.find(write=>write.status===201).response.headers,before:periodAuditSnapshot(frozen,1),
          after:periodAuditSnapshot(latestPeriod,2)});
        const nextBudgetPath = base + '/period-versions/' + latestPeriod.id + '/project-budgets?' +
          new URLSearchParams({engagementId:roots.engagement.id,start:fx.today,end:fx.today,sequence:'2'});
        assert.deepEqual(ok(await request(nextBudgetPath)).projects, [{...budgetRows[0], entryCount:'2',
          hours:'3.75', billable:latestPeriod.totals[0].billable, cost:latestPeriod.totals[0].cost}]);
        assert.deepEqual(
          ok(await request(memberPath(frozen))).members.map((x) => x.entryId),
          [entry.entryId],
        );
        const firstPage = ok(await request(memberPath(latestPeriod, 0, 1))),
          nextPage = ok(await request(memberPath(latestPeriod, 1, 1)));
        assert.equal(firstPage.count, 2);
        assert.deepEqual(
          [...firstPage.members, ...nextPage.members].map((x) => x.entryId).sort(),
          [entry.entryId, second.entryId].sort(),
        );
        assert.deepEqual(ok(await request(memberPath(latestPeriod, 2, 1))).members, []);
        assert.equal((await request(memberPath({ ...frozen, sequence: 2 }))).status, 404);
        assert.equal((await request(memberPath(frozen, -1, 1))).status, 400);
        assert.equal((await request(memberPath(frozen), { identity: ids.first })).status, 403);

        assert.equal(
          ok(await request(base + '/period-versions', { method: 'POST', body: firstCommand })).id,
          frozen.id,
        );
        assert.deepEqual(latestPeriod.totals, updated.totals);
        assert.deepEqual(ok(await request(versionPath + '&sequence=1')).totals, frozen.totals);
        assert.equal((await request(versionPath, { identity: ids.first })).status, 403);
        await assert.rejects(
          pool.query('update commercial_tm_period_versions set sequence=99 where id=$1', [frozen.id]),
        );
        assert.equal(
          (
            await pool.query(
              "select count(*)::int n from audit_logs where action='Retain Period' and entity_id=any($1::text[])",
              [[frozen.id, latestPeriod.id]],
            )
          ).rows[0].n,
          2,
        );
        // A finance reader with employee-only scope can see their own totals alone.
        await pool.query(
          "insert into role_permissions(role_name,permission_key,enabled) select 'Employee',k,true from unnest($1::text[]) k on conflict(role_name,permission_key) do update set enabled=true",
          [
            [
              'commercial.contracts.view',
              'commercial.rate_candidates.view',
              'commercial.cost_candidates.view',
              'employees.view',
              'commercial.tm_valuation.view',
            ],
          ],
        );
        assert.deepEqual(ok(await request(range, { identity: ids.first })).totals, []);
        assert.equal(ok(await request(range, { identity: ids.reader })).totals[0].entryCount, '2');
        assert.equal((await request(versionPath, { identity: ids.first })).status, 404);
        assert.deepEqual(
          ok(await request(versionPath, { identity: ids.reader })).totals,
          latestPeriod.totals,
        );
        await pool.query(
          "insert into role_permissions(role_name,permission_key,enabled) values('Employee','commercial.tm_valuation.create',true) on conflict(role_name,permission_key) do update set enabled=true",
        );
        const limitedWrite = await request(base + '/period-versions', {
          method: 'POST',
          identity: ids.first,
          body: {
            ...firstCommand,
            expectedOwnerKey: ok(await request(range, { identity: ids.first })).ownerKey,
          },
        });
        assert.equal(limitedWrite.status, 409);
        assert.ok(!JSON.stringify(limitedWrite.body).includes(frozen.id));
        const pricingPath = base + '/period-versions/' + frozen.id + '/pricing?' +
          new URLSearchParams({engagementId: roots.engagement.id, start:fx.today, end:fx.today, sequence:'1'});
        assert.equal((await request(pricingPath, {identity:ids.first})).status,404);
        const budgetPath = pricingPath.replace('/pricing?', '/project-budgets?');
        assert.equal((await request(budgetPath, {identity:ids.first})).status,404);
        assert.deepEqual(ok(await request(budgetPath)).projects, budgetRows);
        assert.deepEqual(ok(await request(pricingPath)).totals,[{currency:'USD',entryCount:'1',
          gross:'125.15',capReduction:'0.00',excludedValue:'0',billable:'125.15'}]);
        const hiddenMembers = await request(memberPath(frozen), { identity: ids.first });
        assert.equal(hiddenMembers.status, 404);
        assert.ok(!JSON.stringify(hiddenMembers.body).includes(entry.entryId));
        assert.equal(
          ok(await request(memberPath(frozen), { identity: ids.reader })).members[0].entryId,
          entry.entryId,
        );
        await controls.getByLabel('Financial transition reason').fill('Synthetic final close');
        await admin.setViewportSize({width:375,height:700});
        const closePeriod = controls.getByRole('button', { name: 'Permanently close period' });
        await closePeriod.click();
        await periodReview.getByText(/cannot be reopened/).waitFor();
        assert.ok(await periodReview.evaluate(el=>el.scrollWidth<=el.clientWidth && el.offsetWidth<=innerWidth));
        await periodReview.getByRole('button',{name:'Cancel'}).click();
        assert.deepEqual(periodWrites.map(x=>x.action), ['lock','reopen']);
        await closePeriod.click();
        await admin.evaluate(()=>window.dispatchEvent(new Event('workos:organization-scope-switch-requested')));
        await periodReview.waitFor({state:'hidden'});
        assert.equal(await guarded(), false, 'a scope switch retires the old reason');
        assert.equal(await reasonField.count(),0);
        assert.equal(periodWrites.length,2);
        await controls.getByLabel('Reporting date').fill(fx.today);
        await controls.getByRole('button', {name:'Inspect reporting periods'}).click();
        await controls.getByLabel('Reporting period',{exact:true}).selectOption('synthetic-category-current');
        assert.equal(await reasonField.inputValue(),'');
        await reasonField.fill('Synthetic final close');
        await closePeriod.click();
        await verifyLostClosure({admin,controls,periodReview,periodWrites,closePeriod,reasonField});
        assert.deepEqual(periodWrites.map(x=>[x.action,x.reason]), [
          ['lock','Synthetic financial close'], ['reopen','Synthetic correction window'], ['close','Synthetic final close'],
        ]);
        assert.equal(await controls.getByLabel('Financial transition reason').count(), 0);
        await admin.close();
        assert.deepEqual(errors, []);
        assert.deepEqual(external, []);
        await ctx.close();
        console.log(
          'Real React/API/PostgreSQL T&M policy, staged work, adopted rates, exact snapshot, lost receipt and scope fence passed.',
        );
      } finally {
        await browser?.close();
        await fixture.close();
      }
    },
  );
});
