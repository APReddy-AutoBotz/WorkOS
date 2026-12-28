import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {availableParallelism, cpus, platform} from 'node:os';
import {chromium} from 'playwright';
import {runMigrations} from '../server/migrate.mjs';
import {
  commercialFixture, migrateCommercialDatabase, seedCommercialIdentities, seedCommercialReferences,
  withCommercialApi, withCommercialDatabase, withCommercialMigrationsThrough,
} from './support/commercial-drafting-test.mjs';

const warmLimitMs = 3000;
const warmSamples = 5;
const profile = {
  viewport: {width: 1440, height: 900},
  cpuSlowdown: 2,
  latencyMs: 40,
  downloadMbps: 50,
  uploadMbps: 10,
};
const scope = {
  organizationId: commercialFixture.organizationId,
  legalEntityId: commercialFixture.legalEntityId,
};
const pages = [
  {
    path: '/admin/work-capture-modes', name: 'Work capture modes', role: 'Admin',
    ready: page => page.getByText('Version 1: weekly.', {exact: true}),
  },
  {
    path: '/reports/data-quality', name: 'Data Quality', role: 'Admin',
    ready: page => page.getByRole('combobox', {name: 'Issue type', exact: true}),
  },
  {
    path: '/', name: 'Operations Dashboard', role: 'Admin',
    ready: page => page.getByRole('region', {name: 'Data confidence', exact: true}),
  },
  {
    path: '/timesheets', name: 'My Timesheet', role: 'Employee',
    ready: page => page.getByRole('button', {name: 'Save Draft', exact: true}).and(page.locator('button:enabled')),
  },
  {
    path: '/timesheets/approval', name: 'Timesheet Approval Desk', role: 'Admin',
    ready: page => page.getByRole('button', {name: 'Export CSV', exact: true}).and(page.locator('button:enabled')),
  },
];

async function verifyDelayedLabels(page, spec) {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  const pattern = '**/api/organization-setup/terminology?*';
  const reads = [];
  const observe = request => {
    const path = new URL(request.url()).pathname;
    if (['/api/reports/dashboard', '/api/v1/timesheets/approval-desk', '/api/reports/data-quality',
      '/api/v1/work-capture-modes/settings'].includes(path)) reads.push(path);
  };
  page.on('request',observe);
  await page.route(pattern, async route => {
    const response = await route.fetch();
    const json = await response.json();
    await held;
    await route.fulfill({response, json:{...json, terms:{...json.terms, worklog:'activity record'}}});
  });
  try {
    await page.reload({waitUntil:'commit'});
    await spec.ready(page).waitFor();
    const main = page.getByRole('main');
    let input;
    let selected;
    if (spec.path === '/admin/work-capture-modes') {
      input = main.getByLabel('Enable daily entry', {exact: true});
      assert.equal(await input.isChecked(), false);
      await input.check();
    } else if (spec.path === '/reports/data-quality') {
      input = spec.ready(page);
      [selected] = await input.selectOption({index: 1});
      assert.ok(selected);
      await main.getByRole('region', {name:'Exception review'}).locator('p').filter({hasText:selected}).first().waitFor();
    } else if (spec.path === '/timesheets') {
      await main.getByRole('button',{name:'Detailed editor',exact:true}).click();
      await main.getByRole('button',{name:'Add Client Misc Task'}).click();
      input = main.getByLabel(/^Client for entry /).last();
      await input.fill('Unsaved task');
    } else if (spec.path === '/timesheets/approval') {
      input = main.getByPlaceholder('Search by name');
      await input.fill('Synthetic worker');
      await main.getByText('No matching submissions',{exact:true}).waitFor();
    } else {
      input = main.getByRole('button',{name:'Synthetic commercial director',exact:true});
      await input.press('Enter');
      assert.equal(await input.getAttribute('aria-pressed'),'true');
    }
    await input.focus();
    release();
    if (spec.path === '/admin/work-capture-modes' || spec.path === '/reports/data-quality') {
      await page.getByRole('navigation', {name:'Primary'}).getByRole('link', {name:'My Activity Record', exact:true}).waitFor();
      if (spec.path === '/admin/work-capture-modes') {
        assert.ok(await input.isChecked(), 'The unsaved daily entry choice must survive a label refresh');
        assert.deepEqual(reads, ['/api/v1/work-capture-modes/settings']);
      } else {
        assert.equal(await input.inputValue(), selected, 'A label refresh must keep the selected issue type');
        assert.deepEqual(reads, ['/api/reports/data-quality', '/api/reports/data-quality']);
      }
    } else if (spec.path === '/') {
      await main.getByText('Submitted activity records',{exact:true}).waitFor();
      assert.equal(await input.getAttribute('aria-pressed'),'true');
      assert.deepEqual(reads,['/api/reports/dashboard']);
    } else {
      const entry = spec.path === '/timesheets';
      await main.getByRole('heading',{name:entry ? 'My Activity Record' : 'Activity Record approvals',exact:true}).waitFor();
      assert.equal(await input.inputValue(),entry ? 'Unsaved task' : 'Synthetic worker');
      if (!entry) assert.equal(reads.length,2,'Only initial and filtered reads are expected');
    }
    assert.ok(await input.evaluate(el => document.activeElement === el),'Refreshing labels preserves focus');
  } finally {
    release();
    page.off('request',observe);
    await page.unroute(pattern);
  }
}

// Route labels can arrive after a reviewer starts typing in the inbox.
async function verifyInboxRefresh(page, baseUrl) {
  const pattern = '**/api/organization-setup/terminology?*';
  const reference = crypto.randomUUID();
  const input = page.getByLabel('Approval instance reference', {exact: true});
  const load = page.getByRole('button', {name: 'Load current work approval', exact: true});
  const writes = [];
  const observe = request => {
    if (request.method() !== 'GET' && new URL(request.url()).pathname.includes('/work-approvals')) {
      writes.push(request.method());
    }
  };
  page.on('request', observe);
  try {
    for (const leave of [false, true]) {
      let release;
      const hold = new Promise(resolve => { release = resolve; });
      const respond = async route => {
        const response = await route.fetch();
        const json = await response.json();
        await hold;
        await route.fulfill({response, json: {...json, terms: {...json.terms, worklog: 'activity record'},
          releases: {...json.releases, leave}}});
      };
      await page.route(pattern, respond);
      try {
        await page.setViewportSize({width: 768, height: 1024});
        await page.goto(baseUrl + '/approvals', {waitUntil: 'commit'});
        await input.fill(reference);
        assert.ok(await load.isEnabled());
        release();
        await page.setViewportSize(profile.viewport);
        await page.getByRole('navigation', {name: 'Primary'})
          .getByRole('link', {name: 'My Activity Record', exact: true}).waitFor();
        assert.equal(await input.inputValue(), leave ? '' : reference,
          leave ? 'A changed module release must reset the workspace' : 'Labels must preserve a typed approval reference');
        assert.equal(await load.isEnabled(), !leave);
        if (!leave) {
          assert.ok(await input.evaluate(el => el === document.activeElement));
          await input.press('Tab');
          assert.ok(await load.evaluate(el => el === document.activeElement));
        }
      } finally {
        release();
        await page.unrouteAll({behavior: 'wait'});
      }
    }
    assert.deepEqual(writes, []);
  } finally {
    page.off('request', observe);
  }
}

async function measurePage({browser, baseUrl, spec, session, token}) {
  const context = await browser.newContext({viewport: profile.viewport, timezoneId: 'UTC'});
  try {
    await context.addInitScript(({user, scope, token}) => {
      sessionStorage.setItem('workos_session', JSON.stringify(user));
      sessionStorage.setItem('workos_organization_scope', JSON.stringify(scope));
      sessionStorage.setItem('workos_api_token', token);
    }, {user: session, scope, token});
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: profile.latencyMs,
      downloadThroughput: profile.downloadMbps * 1_000_000 / 8,
      uploadThroughput: profile.uploadMbps * 1_000_000 / 8,
      connectionType: 'ethernet',
    });
    await cdp.send('Emulation.setCPUThrottlingRate', {rate: profile.cpuSlowdown});
    const failures = [];
    page.on('request', request => {
      const url = new URL(request.url());
      if ((url.protocol === 'http:' || url.protocol === 'https:') && url.origin !== baseUrl) {
        failures.push('unexpected off-origin request');
      }
    });
    page.on('pageerror', error => failures.push(error.message));
    page.on('response', response => {
      const url = new URL(response.url());
      if (url.origin === baseUrl && /^\/(?:api|assets)\//.test(url.pathname) && response.status() >= 400) {
        failures.push(`${response.status()} ${url.pathname}`);
      }
    });
    const takeSample = async navigate => {
      await navigate();
      try {
        await spec.ready(page).waitFor({timeout: 15_000});
      } catch (error) {
        const path = new URL(page.url()).pathname;
        throw new Error(`${spec.name} did not become usable at ${path}; API or browser errors: ${failures.join(', ') || 'none'}`,
          {cause: error});
      }
      assert.equal(new URL(page.url()).pathname, spec.path);
      const result = await page.evaluate(() => {
        const milliseconds = Math.round(performance.now());
        const resources = performance.getEntriesByType('resource').filter(item => new URL(item.name).origin === location.origin);
        const assets = resources.filter(item => /^\/assets\/.*\.(?:js|css)$/.test(new URL(item.name).pathname));
        const cached = assets.filter(asset => asset.transferSize === 0 && asset.decodedBodySize > 0).length;
        const history = resources.filter(item => new URL(item.name).pathname === '/api/timesheets');
        const approvalDesk = resources.filter(item => new URL(item.name).pathname === '/api/v1/timesheets/approval-desk');
        const dashboardReports = resources.filter(item => new URL(item.name).pathname === '/api/reports/dashboard')
          .map(item => ({start: item.startTime, end: item.responseEnd})).sort((a, b) => a.start - b.start);
        return {milliseconds, assets: assets.length, cached, dashboardReports, legacyTimesheetRequests: history.length,
          legacyTimesheetDecodedBytes: history.reduce((total, item) => total + item.decodedBodySize, 0),
          approvalDeskStatuses: approvalDesk.map(item => new URL(item.name).searchParams.get('status')),
          approvalDeskDecodedBytes: approvalDesk.reduce((total, item) => total + item.decodedBodySize, 0)};
      });
      assert.ok(result.assets > 0, spec.name + ' must load the production frontend');
      if (spec.path === '/') {
        assert.ok(result.dashboardReports.length > 0, 'Dashboard must load its scoped report');
        assert.ok(result.dashboardReports.every((report, index, reports) => index === 0 || report.start >= reports[index - 1].end),
          'Reloading organization branding must not start a concurrent Dashboard report for the same session');
        assert.equal(result.legacyTimesheetRequests, 0, 'Dashboard must avoid the full history route on startup');
      }
      if (spec.path === '/timesheets/approval') {
        assert.equal(result.legacyTimesheetRequests, 0, 'Approval Desk must avoid the full history route on startup');
        assert.deepEqual(result.approvalDeskStatuses, ['Submitted'],
          'The approval desk must request its initial page once');
      }
      return result;
    };
    const cold = await takeSample(() => page.goto(baseUrl + spec.path, {waitUntil: 'commit'}));
    const warm = [];
    for (let sample = 0; sample < warmSamples; sample++) {
      warm.push(await takeSample(() => page.reload({waitUntil: 'commit'})));
    }
    assert.equal(cold.cached, 0, spec.name + ' must start with an uncached browser context');
    assert.ok(warm.every(item => item.cached === item.assets), spec.name + ' must use cached frontend assets');
    if (spec.path === '/timesheets/approval') {
      const history = [];
      page.on('request', request => {
        const url = new URL(request.url());
        if (url.pathname === '/api/v1/timesheets/approval-desk' && url.searchParams.get('status') === 'Approved') {
          history.push(request.postDataJSON()?.cursor);
        }
      });
      const queue = page.getByRole('region', {name:'Approval queue'});
      await queue.getByRole('combobox', {name:'Status'}).selectOption('Approved');
      const more = queue.getByRole('button', {name:'Load more timesheets'});
      await more.waitFor();
      await page.waitForLoadState('networkidle');
      assert.deepEqual(history,[null],'All Weeks with Approved must fetch just the first page');
      const rows = queue.locator('tbody tr');
      assert.equal(await rows.count(),100);
      await more.press('Enter');
      await rows.nth(199).waitFor();
      assert.equal(history.length,2);
      assert.ok(history[1]?.id);
      assert.equal(await rows.count(),200);
    }
    await verifyDelayedLabels(page, spec);
    if (spec.path === '/') await verifyInboxRefresh(page, baseUrl);
    assert.deepEqual(failures, [], spec.name + ' must load without browser, API or asset errors');
    return {name: spec.name, role: spec.role, cold, warm, maxWarmMs: Math.max(...warm.map(item => item.milliseconds))};
  } finally {
    await context.close();
  }
}

execFileSync(process.execPath, ['scripts/build-frontend.mjs'], {
  env: {...process.env, VITE_APP_MODE: 'production', VITE_ALLOW_TEST_FALLBACK: 'false'},
  stdio: 'inherit',
});

await withCommercialDatabase(async ({pool, databaseUrl}) => {
  await withCommercialMigrationsThrough(43, async rootDir => {
    await runMigrations({pool, rootDir, logger: {log() {}}});
    await seedCommercialReferences(pool);
    await pool.query(await readFile(new URL('./support/standard-profile.sql', import.meta.url), 'utf8'));
  });
  await migrateCommercialDatabase(pool);
  const identities = await seedCommercialIdentities(pool);
  const {rows: [volume]} = await pool.query(`select
    (select count(*) from users where username like 'PROFILE-%')::int workers,
    (select count(*) from clients where id like 'profile-client-%')::int clients,
    (select count(*) from projects where id like 'profile-project-%')::int projects,
    (select count(*) from project_allocations where project_id like 'profile-project-%')::int assignments,
    (select count(*) from timesheet_entries e join timesheets t on t.id=e.timesheet_id
      where t.employee_id like 'profile-worker-%')::int entries`);
  assert.deepEqual(volume, {workers: 250, clients: 25, projects: 50, assignments: 250, entries: 10_000});
  const {rows: accounts} = await pool.query(`select u.id,u.username,r.name role
    from users u join user_roles ur on ur.user_id=u.id join roles r on r.id=ur.role_id
    where u.username in ('PROFILE-1','PROFILE-6')`);
  assert.equal(accounts.length, 2);
  await pool.query('analyze');
  await withCommercialApi({databaseUrl, identities, serveStatic: true}, async ({baseUrl, request, tokenFor}) => {
    const enablement = await request('/api/v1/work-capture-modes/settings', {
      method: 'POST', body: {expectedLatestId: null, enabledModes: ['weekly']},
    });
    assert.equal(enablement.status, 201, 'The synthetic legal entity must adopt Weekly capture before timing work entry');
    const browser = await chromium.launch({
      headless: true,
      args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
    });
    try {
      const results = [];
      for (const spec of pages) {
        const identity = accounts.find(account => account.role === spec.role);
        assert.ok(identity, spec.role + ' must have a Standard-profile fixture account');
        const me = await request('/api/auth/me', {identity});
        assert.equal(me.status, 200);
        const user = me.body;
        const session = {
          id: user.employeeRecordId || user.employeeId || user.id, userName: user.username,
          employeeId: user.employeeId, name: user.name || user.username, role: user.activeRole,
          availableRoles: user.roles, permissions: user.permissions, permissionRole: user.permissionRole || user.activeRole,
        };
        assert.equal(session.role, spec.role);
        results.push(await measurePage({browser, baseUrl, spec, session, token: tokenFor(identity)}));
      }
      const host = {platform: platform(), cpu: cpus()[0]?.model ?? 'unknown', parallelism: availableParallelism()};
      console.log(JSON.stringify({chromium: browser.version(), host, profile, volume, warmLimitMs, results}, null, 2));
      for (const result of results) {
        assert.ok(result.maxWarmMs <= warmLimitMs,
          `${result.name} took up to ${result.maxWarmMs} ms with the browser cache warm. Target is ${warmLimitMs} ms.`);
      }
      const identity = accounts.find(account => account.role === 'Admin');
      const historicalWeek = '/api/v1/timesheets/approval-desk?status=Approved&week=2024-01-07';
      const historicalIds = new Set();
      let after = null;
      for (const expectedLength of [100, 100, 50]) {
        const result = await request(historicalWeek + (after ? '&after=' + after : ''), {identity});
        assert.equal(result.status, 200, JSON.stringify(result.body));
        assert.equal(result.body.rows.length, expectedLength);
        for (const row of result.body.rows) {
          assert.equal(row.status, 'Approved');
          assert.equal(row.week_ending, '2024-01-07');
          assert.equal(row.entries.length, 5);
          assert.ok(!historicalIds.has(row.id), 'A historical timesheet must appear on only one page');
          historicalIds.add(row.id);
        }
        after = result.body.nextCursor;
        assert.equal(Boolean(after), expectedLength === 100);
      }
      assert.equal(historicalIds.size, 250);
    } finally {
      await browser.close();
    }
  });
});
