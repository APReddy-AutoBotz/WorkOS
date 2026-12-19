import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

export function routingCommand(databaseUrl, input, mode = '--commercial-routing') {
  const script = fileURLToPath(new URL('../../server/delivery-health.mjs', import.meta.url));
  return spawnSync(process.execPath, [script,mode], {
    input, encoding:'utf8', timeout:15000,
    env:{...process.env, NODE_ENV:'test', APP_MODE:'test', DATABASE_URL:databaseUrl, PGSSLMODE:'disable'},
  });
}

export function coverageSummary(databaseUrl, {organizationId,legalEntityId}) {
  const result = routingCommand(databaseUrl, JSON.stringify({organizationId,legalEntityId}), '--commercial-coverage');
  assert.equal(result.stderr,'');
  const {sampledAt,counts,complete,...extra} = JSON.parse(result.stdout);
  assert.deepEqual(extra,{});
  assert.ok(Number.isFinite(Date.parse(sampledAt)));
  assert.deepEqual(Object.keys(counts).sort(),['fixedFee','purchaseOrder','retainer','serviceMargin']);
  for (const row of Object.values(counts)) {
    assert.deepEqual(Object.keys(row).sort(),['missingPolicy','resolved','total','unavailableRecipients']);
    assert.ok(Object.values(row).every(n => Number.isSafeInteger(n) && n >= 0));
    assert.equal(row.total,row.resolved + row.missingPolicy + row.unavailableRecipients);
  }
  const rows = Object.values(counts);
  assert.equal(complete,rows.some(row => row.total > 0) && rows.every(row => row.total === row.resolved));
  assert.equal(result.status,complete ? 0 : 2);
  return {counts,complete};
}

export function checkRoster(databaseUrl, {organizationId,legalEntityId}, sources, complete) {
  const result = routingCommand(databaseUrl, JSON.stringify({organizationId,legalEntityId,sources}), '--commercial-reconcile');
  assert.equal(result.status,complete ? 0 : 2, result.stderr);
  assert.equal(result.stderr,'');
  const {sampledAt, counts, ...summary} = JSON.parse(result.stdout);
  assert.deepEqual(summary,{complete});
  assert.ok(Number.isFinite(Date.parse(sampledAt)));
  assert.deepEqual(Object.keys(counts).sort(),['fixedFee','purchaseOrder','retainer','serviceMargin']);
  for (const [kind,row] of Object.entries(counts)) {
    assert.deepEqual(Object.keys(row).sort(),['approved','matched','missingFromRoster','missingFromScope',
      'missingPolicy','resolved','total','unavailableRecipients']);
    assert.ok(Object.values(row).every(n => Number.isSafeInteger(n) && n >= 0));
    assert.equal(row.approved,sources.filter(source => source.kind === kind).length);
    assert.equal(row.approved,row.matched+row.missingFromScope);
    assert.equal(row.total,row.matched+row.missingFromRoster);
    assert.equal(row.total,row.resolved+row.missingPolicy+row.unavailableRecipients);
  }
  return counts;
}

export function assertRouting(databaseUrl, {organizationId,legalEntityId}, kind, sourceId, status) {
  const sources = [{kind,sourceId}];
  const result = routingCommand(databaseUrl, JSON.stringify({organizationId,legalEntityId,sources}));
  assert.equal(result.status, status === 'RESOLVED' ? 0 : 2, result.stderr);
  assert.equal(result.stderr,'');
  const {sampledAt,...summary} = JSON.parse(result.stdout);
  assert.ok(Number.isFinite(Date.parse(sampledAt)));
  assert.deepEqual(summary, {allListedResolved:status==='RESOLVED',checks:[{position:1,kind,status}]});
  const {counts,complete} = coverageSummary(databaseUrl,{organizationId,legalEntityId});
  if (status==='RESOLVED') assert.ok(counts[kind].resolved > 0);
  if (status==='RECIPIENTS_UNAVAILABLE') {
    assert.ok(counts[kind].unavailableRecipients > 0);
    assert.equal(complete,false);
  }
  if (status==='POLICY_UNAVAILABLE') assert.equal(counts[kind].total,0,'Other entity must not include this source');
}
