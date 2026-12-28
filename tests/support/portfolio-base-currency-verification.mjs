import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {parseCsv} from './csv-output-test.mjs';
import {portfolioReportGrants} from './cross-model-reconciliation.mjs';

const portfolioPath = '/api/v1/invoice-drafts/reconciliation/portfolio';
const exchangeRates = '/api/organization-setup/exchange-rates';
const settingsGrant = 'settings.manage';

function quarterRateAmount(value, multiplier) {
  const [whole, fraction = ''] = value.replace(/^-/, '').split('.');
  const denominator = 10n ** BigInt(fraction.length) * 4n;
  const numerator = BigInt(whole + fraction) * multiplier * 100n;
  let cents = numerator / denominator;
  const twiceRemainder = 2n * (numerator % denominator);
  if (twiceRemainder > denominator || (twiceRemainder === denominator && cents % 2n !== 0n)) cents++;
  return (value.startsWith('-') && cents > 0n ? '-' : '') +
    String(cents / 100n) + '.' + String(cents % 100n).padStart(2, '0');
}

export async function verifyPortfolioBaseCurrency({pool, apiRequest, executive, createContext, fixtureUrl, today}) {
  const filters = {start:'2000-01-01', end:today, source:'all'};
  const fx = {fxRateOn:'2026-04-15', fxPrecision:'2', fxRounding:'HALF_EVEN'};
  const read = (selection = {}, options = {}) => apiRequest(portfolioPath + '?' + new URLSearchParams({
    ...filters, forExport:'true', ...selection,
  }), {identity:executive, ...options});
  const send = (report, requestId = randomUUID()) => apiRequest(portfolioPath + '/exports', {
    identity:executive, method:'POST', body:{
      ...filters, ...fx, expectedOwnerKey:report.ownerKey, expectedReportToken:report.reportToken,
      requestId, reason:'Verify scoped report-rate evidence',
    },
  });
  const putRate = (currency, expectedId, sourceReference) => apiRequest(exchangeRates, {
    method:'PUT', body:{
      fromCurrency:currency, rateOn:fx.fxRateOn, expectedId, rate:'1.25',
      requestId:randomUUID(), sourceReference, reason:'Verify portfolio base currency',
    },
  });
  const grant = async permission => (await pool.query(
    'insert into user_permission_grants(user_id,permission_key) values($1,$2) on conflict do nothing returning permission_key',
    [executive.id,permission],
  )).rowCount > 0;
  const added = [];
  let viewer;
  try {
    for (const permission of portfolioReportGrants) if (await grant(permission)) added.push(permission);
    const native = await read();
    assert.equal(native.status, 200, JSON.stringify(native.body));
    assert.equal(native.body.baseCurrency, undefined);
    assert.ok(native.body.controls.some(row => row.currency === 'GBP' && /[1-9]/.test(row.amount)));
    assert.equal(native.body.exceptionCount, 0);
    assert.equal((await read(fx)).status, 403);
    assert.equal(await grant(settingsGrant), true);
    added.push(settingsGrant);
    assert.equal((await read({fxRateOn:fx.fxRateOn})).status, 400);
    assert.equal((await read({...fx, source:'retainer'})).status, 400);
    assert.equal((await read(fx, {headers:{'x-legal-entity-id':'unassigned-portfolio-fx'}})).status, 403);

    const incomplete = await read(fx);
    assert.equal(incomplete.status, 200, JSON.stringify(incomplete.body));
    const missing = incomplete.body.baseCurrency;
    assert.equal(missing.target, 'USD');
    assert.equal(missing.available, false);
    assert.ok(missing.missingCurrencies.includes('GBP'));
    assert.ok([...missing.controls, ...missing.totals].every(value => value === null));
    const deniedId = randomUUID();
    assert.equal((await send(incomplete.body, deniedId)).status, 409);
    assert.equal((await pool.query('select id from audit_logs where entity_id=$1',[deniedId])).rowCount, 0);
    await pool.query("insert into role_permissions(role_name,permission_key,enabled) values('Admin','settings.manage',true) "
      + 'on conflict(role_name,permission_key) do update set enabled=true');
    const reference = 'Synthetic portfolio rate bulletin';
    for (const currency of missing.missingCurrencies) {
      const saved = await putRate(currency, null, reference);
      assert.equal(saved.status, 201, JSON.stringify(saved.body));
    }

    const nearby = await read({...fx, fxRateOn:'2026-04-16'});
    assert.equal(nearby.status, 200, JSON.stringify(nearby.body));
    assert.equal(nearby.body.baseCurrency.available, false);
    assert.ok(nearby.body.baseCurrency.missingCurrencies.includes('GBP'));

    const translated = await read(fx);
    assert.equal(translated.status, 200, JSON.stringify(translated.body));
    const comparison = translated.body.baseCurrency;
    assert.equal(comparison.available, true);
    assert.deepEqual(comparison.missingCurrencies, []);
    for (const field of ['controls','totals']) {
      assert.deepEqual(translated.body[field], native.body[field]);
      assert.deepEqual(comparison[field], native.body[field].map(row =>
        quarterRateAmount(row.amount, row.currency === 'USD' ? 4n : 5n)));
    }
    const sterling = comparison.rates.find(rate => rate.currency === 'GBP');
    assert.equal(sterling.rate, '1.25');
    assert.equal(sterling.revision, 1);
    assert.equal(sterling.sourceReference, reference);
    const replacement = await putRate('GBP', sterling.rateId, 'Revised synthetic portfolio rate bulletin');
    assert.equal(replacement.status, 201, JSON.stringify(replacement.body));
    const stale = await send(translated.body);
    assert.equal(stale.status, 409, JSON.stringify(stale.body));
    const latest = await read(fx);
    assert.equal(latest.status, 200, JSON.stringify(latest.body));
    assert.notEqual(latest.body.reportToken, translated.body.reportToken);
    assert.deepEqual(latest.body.baseCurrency.controls, comparison.controls);
    assert.deepEqual(latest.body.baseCurrency.totals, comparison.totals);

    viewer = await createContext(executive, [...portfolioReportGrants, settingsGrant]);
    const {page} = viewer;
    await page.goto(fixtureUrl);
    const report = page.getByRole('region', {name:'Billing reconciliation'});
    await report.getByLabel('Eligible from').fill(filters.start);
    await report.getByLabel('Eligible through').fill(filters.end);
    await report.getByLabel('Portfolio sources').selectOption('all');
    await report.getByLabel('Compare in organization base currency').check();
    await report.getByLabel('FX rate date').fill(fx.fxRateOn);
    await report.getByLabel('Rounding method').selectOption(fx.fxRounding);
    const [loaded] = await Promise.all([
      page.waitForResponse(response => new URL(response.url()).pathname === portfolioPath),
      report.getByRole('button', {name:'Load portfolio reconciliation'}).click(),
    ]);
    assert.equal(loaded.status(), 200, await loaded.text());
    await report.getByText('Control totals and register states', {exact:true}).click();
    const table = report.getByRole('table', {name:'Portfolio billing control totals'});
    await table.getByRole('columnheader', {name:'USD equivalent'}).waitFor();
    const desktop = page.viewportSize();
    const wideRows = await table.locator('tbody tr').evaluateAll(rows =>
      rows.map(row => Array.from(row.cells, cell => cell.textContent)));
    assert.equal(wideRows.length, latest.body.controls.length);
    await page.setViewportSize({width:320,height:900});
    const compact = report.locator('dl[aria-label="Portfolio billing control totals"]');
    await compact.waitFor();
    assert.equal(await table.count(), 0);
    const narrowRows = await compact.locator(':scope > div').evaluateAll(rows =>
      rows.map(row => [row.querySelector('dt').textContent, ...Array.from(row.querySelector('dd').children, el => el.textContent)]));
    assert.deepEqual(narrowRows, wideRows.map(([source, currency, boundary, expected, observed, amount, equivalent, exceptions]) => [
      source + boundary, currency + ' ' + amount, 'USD equivalent ' + equivalent, 'Observed records ' + observed,
      ...(expected === '—' ? [] : ['Expected records ' + expected]),
      ...(exceptions === '—' ? [] : ['Exceptions ' + exceptions]),
    ]));
    assert.ok(await compact.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth));
    await page.setViewportSize(desktop);
    await table.waitFor();
    await report.getByText('Rate evidence', {exact:true}).click();
    await report.getByText(/Revision 2 · Revised synthetic portfolio rate bulletin/).waitFor();
    await report.getByLabel('Portfolio export reason').fill('Verify converted amounts and rate revision');
    const [exported, download] = await Promise.all([
      page.waitForResponse(response => new URL(response.url()).pathname === portfolioPath + '/exports'),
      page.waitForEvent('download'),
      report.getByRole('button', {name:'Download audited portfolio CSV'}).click(),
    ]);
    assert.equal(exported.status(), 201, await exported.text());
    const receipt = await exported.json();
    const bytes = await readFile(await download.path());
    assert.deepEqual(bytes, Buffer.from(receipt.csv));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), receipt.sha256);
    assert.ok(receipt.csv.endsWith('\r\n'));
    const [columns, ...records] = parseCsv(receipt.csv.slice(0,-2).replaceAll('\r\n','\n'));
    const cell = (row, name) => row[columns.indexOf(name)];
    const amount = ['controls','totals'].flatMap(field => latest.body[field].map((row, index) => ({
      ...row, equivalent:latest.body.baseCurrency[field][index],
    })));
    assert.ok(records.every(row => row.length === columns.length));
    const amounts = records.filter(row => ['CONTROL','REGISTER_STATE'].includes(row[0]));
    assert.equal(receipt.amountEncoding, 'signed-decimal-v1');
    assert.deepEqual(amounts.map(row => cell(row,'amount')), amount.map(row => row.amount));
    assert.deepEqual(amounts.map(row => cell(row,'base_amount')), amount.map(row => row.equivalent));
    const legacy = await send(latest.body);
    assert.equal(legacy.status, 201);
    assert.equal(legacy.body.amountEncoding, undefined);
    const [header, ...oldRows] = parseCsv(legacy.body.csv.slice(0,-2).replaceAll('\r\n','\n'));
    assert.deepEqual(header, columns);
    const oldAmounts = oldRows.filter(row => ['CONTROL','REGISTER_STATE'].includes(row[0]));
    assert.deepEqual(oldAmounts.map(row => cell(row,'base_amount')), amount.map(row =>
      row.equivalent.startsWith('-') ? "'" + row.equivalent : row.equivalent));
    const revised = amounts.find(row => cell(row,'currency') === 'GBP');
    assert.equal(cell(revised,'fx_rate_id'), replacement.body.rate.id);
    assert.equal(cell(revised,'fx_rate_revision'), '2');
    assert.equal(cell(revised,'base_currency'), 'USD');
    const {rows:[audit]} = await pool.query(
      "select user_id,new_value from audit_logs where entity_id=$1 and action='Export Portfolio Billing Reconciliation'",
      [receipt.requestId],
    );
    assert.equal(audit.user_id, executive.id);
    for (const [key, value] of Object.entries(fx)) assert.equal(audit.new_value[key], value);
    assert.equal(audit.new_value.artifactSha256, receipt.sha256);
    assert.equal(audit.new_value.amountEncoding, receipt.amountEncoding);
    assert.deepEqual(audit.new_value.baseCurrency, {
      target:'USD', profileId:latest.body.baseCurrency.profileId, rates:latest.body.baseCurrency.rates,
    });
    await pool.query('delete from user_permission_grants where user_id=$1 and permission_key=$2',[executive.id,settingsGrant]);
    assert.equal((await read()).status, 200);
    assert.equal((await read(fx)).status, 403);
    assert.equal((await send(latest.body)).status, 403);
    console.log('Portfolio currency comparison preserved native values and verified coverage, exact rounding, stale rates and the audited browser export.');
  } finally {
    try { await viewer?.context.close(); }
    finally {
      await pool.query('delete from user_permission_grants where user_id=$1 and permission_key=any($2::text[])',
        [executive.id,added]);
    }
  }
}
