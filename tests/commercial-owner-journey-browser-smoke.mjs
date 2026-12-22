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
        fixtures: ['rate-candidates'],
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
        const search = owner.getByRole('searchbox', { name: 'Find an eligible owner' });
        const me = owner.getByRole('radio', { name: 'My account · Admin', exact: true });
        await me.waitFor();
        assert.equal(await me.isChecked(), false);
        await search.fill('no such owner');
        await owner.getByText(/No matching eligible owner/).waitFor();
        assert.equal(await me.count(), 0);
        await search.fill('adMin');
        await me.check();
        await owner.getByRole('button', { name: 'Enter a known account ID and role' }).click();
        assert.equal(await owner.getByLabel('Existing owner account ID').inputValue(), '');
        await owner.getByRole('button', { name: 'Search eligible owners' }).click();
        assert.equal(await me.isChecked(), false);
        await p.setViewportSize({ width: 375, height: 812 });
        await me.focus();
        await p.keyboard.press('Space');
        assert.equal(await me.isChecked(), true);
        assert.ok(await owner.evaluate(e => e.scrollWidth <= e.clientWidth));
        const saveOwner = owner.getByRole('button', { name: 'Record change owner', exact: true });
        const reload = owner.getByRole('button', { name: 'Reload owner', exact: true });
        const reason = owner.getByLabel('Owner change reason', { exact: true });
        const ownerWrites = [];
        p.on('request', q => {
          if (q.method() === 'POST' && new URL(q.url()).pathname === base + '/owners')
            ownerWrites.push(q.postDataJSON().requestId);
        });
        for (const [status, code, message] of [
          [409, 'OWNER_STALE', /owner changed while you were editing/],
          [409, 'OWNER_UNAVAILABLE', /choose another owner or role/],
          [409, 'OWNER_KEY_CONFLICT', /check the account, role and reason/],
          [403, 'OWNER_STALE', /Check your active role and scope/],
        ]) {
          await reason.fill('Synthetic assignment attempt');
          const count = ownerWrites.length;
          await p.route('**' + base + '/owners', route => route.fulfill({
            status,
            json: { error: { code, message: 'Private account data' } },
          }), { times: 1 });
          await saveOwner.press('Enter');
          await owner.getByRole('alert').filter({ hasText: message }).waitFor();
          assert.ok(await reload.evaluate(el => el === document.activeElement));
          assert.ok(await owner.evaluate(el => el.scrollWidth <= el.clientWidth));
          assert.equal(await owner.getByText(/Private account data/).count(), 0);
          assert.equal(await saveOwner.count(), 0);
          assert.equal(await owner.getByText(/Read original owner receipt/).count(), 0);
          w = reply(base + '/owners/' + receipt.candidate.id);
          await reload.press('Enter');
          assert.equal((await body(w)).current, null);
          await me.waitFor();
          assert.equal(await owner.getByRole('alert').count(), 0);
          assert.equal(await me.isChecked(), false);
          assert.equal(await reason.inputValue(), '');
          assert.equal(await saveOwner.isEnabled(), false);
          assert.equal(ownerWrites.length, count + 1);
          await me.check();
        }
        await p.setViewportSize({ width: 1800, height: 1400 });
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
        await me.waitFor();
        // The server commits, but the browser loses the reply. Recovery must only read the receipt.
        const beforeLoss = ownerWrites.length;
        await me.check();
        await reason.fill('Confirm continued responsibility');
        await p.route('**' + base + '/owners', async route => {
          const accepted = await route.fetch();
          assert.equal(accepted.status(), 201, await accepted.text());
          await route.abort('failed');
        }, { times: 1 });
        await saveOwner.click();
        const readReceipt = owner.getByRole('button', { name: 'Read original owner receipt' });
        await readReceipt.waitFor();
        assert.equal(await reload.count(), 0);
        assert.equal(await saveOwner.isEnabled(), false);
        assert.equal(await owner.getByRole('button', { name: 'Inspect change owner' }).isEnabled(), false);
        w = reply(base + '/owner-receipts/' + ownerWrites.at(-1));
        await readReceipt.click();
        const confirmed = await body(w);
        assert.equal(confirmed.owner.previousId, assigned.owner.id);
        await owner.getByText('Original owner version 2 confirmed by read-only receipt.').waitFor();
        assert.equal(ownerWrites.length, beforeLoss + 1);
        const choicesUrl = '**' + base + '/owners/' + receipt.candidate.id + '/choices';
        await p.route(choicesUrl, route => route.fulfill({ status: 404, json: { error: 'Unavailable' } }), { times: 1 });
        await owner.getByRole('button', { name: 'Inspect change owner', exact: true }).click();
        await owner.getByText(/Owner search is unavailable/).waitFor();
        assert.equal(await owner.getByLabel('Existing owner account ID').inputValue(), '');
        assert.equal(await me.count(), 0);
        assert.equal(await owner.getByRole('button', { name: 'Record change owner' }).isEnabled(), false);
        await owner.getByRole('button', { name: 'Close owner editor', exact: true }).click();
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
        await costOwner.getByRole('radio', { name: 'My account · Admin', exact: true }).check();
        await costOwner
          .getByLabel('Owner change reason', { exact: true })
          .fill('Synthetic confidential owner');
        w = reply(base + '/owners', 'POST');
        await costOwner.getByRole('button', { name: 'Record change owner', exact: true }).click();
        const costAssigned = await body(w, 201);
        assert.equal(costAssigned.owner.candidateId, costReceipt.candidate.id);
        await costOwner.getByRole('button', { name: 'Close owner editor', exact: true }).click();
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
          'Commercial owner React/API/PostgreSQL receipt:',
          JSON.stringify({
            commercialBindingChoice: true,
            workerScopeHandoff: true,
            decimalExact: true,
            previewOnly: true,
            lostAckReadOnly: true,
            ownerReceiptReadOnly: true,
            ownerRefusalKeyboardRecovery: true,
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
