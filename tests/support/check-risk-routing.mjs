import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

export function routingCommand(databaseUrl, input) {
  const script = fileURLToPath(new URL('../../server/delivery-health.mjs', import.meta.url));
  return spawnSync(process.execPath, [script,'--commercial-routing'], {
    input, encoding:'utf8', timeout:15000,
    env:{...process.env, NODE_ENV:'test', APP_MODE:'test', DATABASE_URL:databaseUrl, PGSSLMODE:'disable'},
  });
}

export function assertRouting(databaseUrl, {organizationId,legalEntityId}, kind, sourceId, status) {
  const sources = [{kind,sourceId}];
  const result = routingCommand(databaseUrl, JSON.stringify({organizationId,legalEntityId,sources}));
  assert.equal(result.status, status === 'RESOLVED' ? 0 : 2, result.stderr);
  assert.equal(result.stderr,'');
  const {sampledAt,...summary} = JSON.parse(result.stdout);
  assert.ok(Number.isFinite(Date.parse(sampledAt)));
  assert.deepEqual(summary, {allListedResolved:status==='RESOLVED',checks:[{position:1,kind,status}]});
}
