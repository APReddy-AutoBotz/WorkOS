import assert from 'node:assert/strict';
import {parseCsv} from './support/csv-output-test.mjs';
import {
  combinePortfolioReconciliation,
  portfolioSummary,
  readBillingReconciliation,
  readPortfolioReconciliation,
} from '../server/modules/invoice-drafts/reconciliation.mjs';
import {
  reconciliationCsv,
  portfolioReconciliationCsv,
  reconciliationToken,
} from '../server/modules/invoice-drafts/reconciliation-csv.mjs';

import {combineUnbatchedAgingReports} from '../server/modules/invoice-drafts/unbatched-aging.mjs';

const scope = { organizationId: 'synthetic-org', legalEntityId: 'synthetic-legal' };
const req = { organizationScope: scope };
const row = (n, currency = 'USD') => ({
  itemId: `item-${n}`,
  itemVersion: 1,
  eventId: `event-${n}`,
  eventVersion: 1,
  sourceType: 'TM_SNAPSHOT',
  snapshotId: `source-${n}`,
  engagementId: 'synthetic-engagement',
  currency,
  amount: '0.0001',
  sourceCurrency: currency,
  sourceAmount: '0.0001',
  sourceMatches: true,
  sourceCurrent: true,
  batchId: null,
  lineId: null,
  lineAmount: null,
  lineCurrency: null,
  batchState: null,
  artifactId: null,
  artifactHash: null,
  confirmationId: null,
  lineMatches: true,
  artifactMatches: true,
  history: [],
  historicalLineCount: 0,
});
const fake = (rows, missing = []) => ({
  query: async (sql) =>
    sql.includes('select ev.id as "eventId"')
      ? { rows: missing }
      : sql.includes('from approved_unbilled_items item')
        ? { rows }
        : { rows: [{ ts: new Date('2026-01-01T00:00:00Z') }] },
});
const options = { buildEmployeeScopeWhere: () => 'true' };
const atLimit = await readBillingReconciliation(
  fake(Array.from({ length: 500 }, (_, n) => row(n))),
  req,
  'synthetic-engagement',
  options,
);
assert.equal(atLimit.items.length, 500);
assert.equal(atLimit.controls.find((c) => c.boundary === 'REGISTER_ITEM').amount, '0.05');
await assert.rejects(
  readBillingReconciliation(
    fake(Array.from({ length: 501 }, (_, n) => row(n))),
    req,
    'synthetic-engagement',
    options,
  ),
  (e) => e.statusCode === 422 && e.code === 'BILLING_RECONCILIATION_LIMIT',
);
const missing = {
  eventId: 'missing',
  snapshotId: 'missing-source',
  currency: 'USD',
  amount: '1.0000',
  sourceCurrency: 'USD',
  sourceAmount: '1.0000',
};
const exception = await readBillingReconciliation(
  fake([row(0)], [missing]),
  req,
  'synthetic-engagement',
  options,
);
assert.equal(exception.exceptionCount, 1);
assert.equal(exception.controls.find((c) => c.boundary === 'ELIGIBILITY_EVENT').amount, '1.0001');
assert.equal(exception.controls.find((c) => c.boundary === 'REGISTER_ITEM').amount, '0.0001');
await assert.rejects(
  readBillingReconciliation(
    fake(
      Array.from({ length: 500 }, (_, n) => row(n)),
      [missing],
    ),
    req,
    'synthetic-engagement',
    options,
  ),
  (e) => e.statusCode === 422 && e.code === 'BILLING_RECONCILIATION_LIMIT',
);
const mixed = await readBillingReconciliation(
  fake([row(1), row(2, 'EUR')]),
  req,
  'synthetic-engagement',
  options,
);
assert.deepEqual(
  mixed.controls.filter((c) => c.boundary === 'REGISTER_ITEM').map((c) => [c.currency, c.amount]),
  [
    ['EUR', '0.0001'],
    ['USD', '0.0001'],
  ],
);
const token = reconciliationToken(scope, mixed),
  csv = reconciliationCsv({ ...scope, organizationId: '=synthetic' }, mixed, token);
const signedFormat = 'signed-decimal-v1';
const readRows = text => {
  const [columns, ...rows] = parseCsv(text.slice(0, -2).replaceAll('\r\n', '\n'));
  return rows.map(cells => {
    assert.equal(cells.length, columns.length);
    return Object.fromEntries(columns.map((field, index) => [field, cells[index]]));
  });
};
const example = {
  ...mixed,
  items: ['617.2800', ...Array(4).fill('987.6500'), '-987.6500', '-987.6500'].map((amount, i) => ({
    ...row(i), amount, history: i === 6 ? [{amount, currency:'USD', batchState:'Cancelled'}] : [],
  })),
  controls: [{currency:'USD', boundary:'REGISTER_ITEM', lineCount:7, amount:'2592.58'}],
};
for (const version of ['workos.tm-reconciliation/1', 'workos.milestone-reconciliation/1']) {
  const sample = {...example, version};
  const legacy = readRows(reconciliationCsv(scope, sample, token));
  assert.equal(legacy.at(-1).amount, "'-987.6500");
  const result = readRows(reconciliationCsv({...scope, legalEntityId:'-987.6500'}, sample, token, signedFormat));
  assert(result.every(x => x.legal_entity_id === "'-987.6500"));
  assert.equal(result.at(-1).record_type, 'HISTORY');
  assert.equal(result.at(-1).amount, '-987.6500');
  const items = result.filter(x => x.record_type === 'ITEM');
  assert.deepEqual(items.map(x => x.amount), example.items.map(x => x.amount));
  assert.equal(items.reduce((sum, x) => sum + BigInt(x.amount.replace('.', '')), 0n), 25925800n);
}
for (const unsafe of ['-1+1', '-1e4', '-1,2', '-1\n', ' -1', '-1\t', '-1"', '-.1', '--1', '－10', '=1+1', '@SUM(1)']) {
  const sample = {...example, items: [{...row(0), amount: unsafe}]};
  assert.equal(readRows(reconciliationCsv(scope, sample, token, signedFormat)).at(-1).amount, "'" + unsafe);
}
assert(csv.includes('"\'=synthetic"'), 'Spreadsheet formula prefixes must be escaped');
assert(csv.includes('EVENT_BACKED_SOURCE') && csv.includes('REGISTER_ITEM'));
assert(
  csv
    .trimEnd()
    .split('\r\n')
    .every((line) => line.split('","').length === 23),
  'Every CSV row must have the declared columns',
);
console.log('Scoped reconciliation 500/501 boundary, currency isolation and CSV escaping passed.');

for (const unsafeId of ['\t=1+1', '\r=1+1', '  ＝1+1', '＠SUM(1)', '\nordinary']) {
  const protectedCsv = reconciliationCsv({ ...scope, organizationId: unsafeId }, mixed, token);
  assert(
    protectedCsv.includes('"\'' + unsafeId + '"'),
    'Reconciliation uses the shared literal-text prefix rule',
  );
}

const tmEntries = Array.from({ length: 502 }, (_, n) => ({
  ...row(n),
  engagementId: n % 2 ? 'alpha' : 'beta',
}));
const milestoneEntries = [
  { ...row(503), acceptanceMatches: true },
  { ...row(504, 'EUR'), acceptanceMatches: true },
];
const missingEvents = Array.from({ length: 501 }, (_, n) => ({ ...missing, eventId: 'missing-' + n }));
const pagedClient = {
  query: async (sql, args) => {
    if (!args) return { rows: [{ ts: new Date('2026-01-01T00:00:00Z') }] };
    const isMissing = sql.includes('select ev.id as "eventId"'),
      isMilestone = sql.includes("eng.model='milestone'");
    const data = isMissing ? (isMilestone ? [] : missingEvents) : isMilestone ? milestoneEntries : tmEntries,
      label = isMissing ? 'eventId' : 'itemId';
    const offset = args[4] === null ? 0 : data.findIndex((x) => x[label] === args[4]) + 1;
    return { rows: data.slice(offset, offset + 501) };
  },
};
const portfolio = await readPortfolioReconciliation(pagedClient, req, options, {
  start: '2026-01-01',
  end: '2026-01-31',
  source: 'both',
});
assert.equal(portfolio.exceptionCount, 501);
assert.equal(portfolio.summary, undefined);
const detailed = await readPortfolioReconciliation(pagedClient, req, options, {
  start: portfolio.start, end: portfolio.end, source: 'both', summary: 'true',
});
assert.deepEqual(detailed.summary, [
  {billingSource:'both', currency:'EUR', charges:1, credits:0, gross:'0.0001', adjustments:'0', net:'0.0001'},
  {billingSource:'both', currency:'USD', charges:503, credits:0, gross:'0.0503', adjustments:'0', net:'0.0503'},
]);
const signed = portfolioSummary();
signed.add({currency:'USD',amount:'-987.65'});
signed.add({currency:'USD',amount:'4567.88',lineCount:5});
signed.add({currency:'JPY',amount:'-9007199254740993',lineCount:2});
assert.deepEqual(signed.rows('retainer'), [
  {billingSource:'retainer', currency:'JPY', charges:0, credits:2, gross:'0', adjustments:'-9007199254740993', net:'-9007199254740993'},
  {billingSource:'retainer', currency:'USD', charges:5, credits:1, gross:'4567.88', adjustments:'-987.65', net:'3580.23'},
]);
assert.deepEqual(
  portfolio.controls
    .filter((x) => x.boundary === 'REGISTER_ITEM')
    .map((x) => [x.currency, x.lineCount, x.amount]),
  [
    ['EUR', 1, '0.0001'],
    ['USD', 503, '0.0503'],
  ],
);
assert.equal(
  portfolio.controls.find((x) => x.currency === 'USD' && x.boundary === 'ELIGIBILITY_EVENT').amount,
  '501.0503',
);

const emptyCsv = portfolioReconciliationCsv(
  { ...scope, organizationId: '=synthetic' },
  { ...portfolio, controls: [], totals: [], reportToken: token },
);
assert.equal(emptyCsv.trimEnd().split('\r\n').length, 2);
assert.ok(emptyCsv.includes("'=synthetic"));

const filters = { start: '2026-01-01', end: '2026-01-31', source: 'time_and_materials' };
const inspected = await readPortfolioReconciliation(fake([row(1)]), req, options, filters, true);
const replaced = await readPortfolioReconciliation(fake([row(2)]), req, options, filters, true);
assert.deepEqual(inspected.controls, replaced.controls);
assert.notEqual(
  inspected.reportToken,
  replaced.reportToken,
  'Equal totals must preserve distinct source membership',
);

const agingPolicy = {asOf: '2026-01-31', maxAgeDays: 5, cutoff: '2026-01-26'};
const agingRows = [
  {...row(2), eligibleOn: '2026-01-26'},
  {...row(3), eligibleOn: '2026-01-20', sourceCurrent: false},
  {...row(1), eligibleOn: '2026-01-25'},
  {...row(4), eligibleOn: '2026-01-19', sourceMatches: false},
];
const aged = await readPortfolioReconciliation(fake(agingRows), req, options, filters, true, agingPolicy);
assert.deepEqual(aged.aging.signals.map(x => [x.itemId, x.ageDays]), [['item-1', 6]]);
assert.equal(aged.aging.next, null);
const signedAgeCsv = portfolioReconciliationCsv(scope, aged);
assert.match(signedAgeCsv, /"AGING_POLICY".+"2026-01-31","5"/);
assert.match(signedAgeCsv, /"UNBATCHED_AGING".+"item-1","1","event-1","1".+"2026-01-25","6"/);
const creditPortfolio = {
  ...aged,
  controls:[{currency:'USD', boundary:'REGISTER_ITEM', lineCount:1, amount:'-0.0001'}],
  totals:[{currency:'USD', status:'AVAILABLE', lineCount:1, amount:'-0.0001'}],
  aging:{...aged.aging, signals:[{...aged.aging.signals[0], amount:'-0.0001', reason:'-123'}]},
  baseCurrency:{rates:[], controls:['-9007199254740993.1200'], totals:['-1+1'], target:'USD'},
};
const [,control,state,,aging] = readRows(portfolioReconciliationCsv(scope, creditPortfolio, signedFormat));
assert.deepEqual([control.amount, state.amount, aging.amount], Array(3).fill('-0.0001'));
assert.equal(aging.reason, "'-123");
assert.equal(control.base_amount, '-9007199254740993.1200');
assert.equal(state.base_amount, "'-1+1");
assert.equal(readRows(portfolioReconciliationCsv(scope, creditPortfolio))[1].base_amount, "'-9007199254740993.1200");
const changedPolicy = await readPortfolioReconciliation(fake(agingRows.map(x => ({...x}))), req, options, filters, true,
  {...agingPolicy, maxAgeDays: 6, cutoff: '2026-01-25'});
assert.equal(changedPolicy.aging.signals.length, 0);
assert.notEqual(changedPolicy.reportToken, aged.reportToken);
const boundedAge = await readPortfolioReconciliation(
  fake(Array.from({length: 101}, (_, n) => ({...row(n), eligibleOn: '2026-01-02'}))),
  req, options, filters, true, agingPolicy,
);
assert.equal(boundedAge.aging.signals.length, 100);
assert.equal(boundedAge.aging.next, '2026-01-02/item-98');
const agingNext = await readPortfolioReconciliation(
  fake(Array.from({length: 101}, (_, n) => ({...row(n), eligibleOn: '2026-01-02'}))),
  req, options, filters, true,
  {...agingPolicy, after:boundedAge.aging.next, afterDate:'2026-01-02', afterItemId:'item-98'},
);
assert.deepEqual(agingNext.aging.signals.map(item => item.itemId), ['item-99']);
assert.equal(agingNext.aging.next, null);
assert.notEqual(agingNext.reportToken,boundedAge.reportToken);
assert.match(portfolioReconciliationCsv(scope,agingNext),/2026-01-02\/item-98/);
console.log('Unbatched portfolio aging policy, SQL-date boundary, evidence token, CSV and result limit passed.');


const mergedAging = combineUnbatchedAgingReports([
  {asOf:'2026-01-31',maxAgeDays:5,after:null,next:'2026-01-01/item-100',
    signals:Array.from({length:100},(_,n)=>({itemId:'item-'+String(n).padStart(3,'0'),eligibleOn:'2026-01-01'}))},
  {asOf:'2026-01-31',maxAgeDays:5,after:null,next:null,signals:[{itemId:'item-before',eligibleOn:'2025-12-31'}]},
]);
assert.equal(mergedAging.signals.length,100);
assert.equal(mergedAging.signals[0].itemId,'item-before');
assert.equal(mergedAging.next,'2026-01-01/item-098');
const sources = [
  {...inspected, controls:[{currency:'USD',boundary:'REGISTER_ITEM',lineCount:1,amount:'10'}]},
  {...inspected, source:'retainer',reportToken:inspected.reportToken,
    controls:[{currency:'EUR',boundary:'Register item',lineCount:2,amount:'-5',expected:2,exceptions:0}]},
];
const combined = combinePortfolioReconciliation(sources,true);
assert.deepEqual(combined.controls.map(row=>[row.billingSource,row.currency,row.amount]),
  [['time_and_materials','USD','10'],['retainer','EUR','-5']]);
assert.notEqual(combined.reportToken,combinePortfolioReconciliation(
  [sources[0],{...sources[1],reportToken:replaced.reportToken}],true).reportToken);
assert.match(portfolioReconciliationCsv(scope,combined),/"billing_source"/);
console.log('Combined portfolio controls preserve source and currency and page the union of aging signals.');
