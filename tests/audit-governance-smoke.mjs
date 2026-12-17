import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync, statSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {recordAuditEvent} from '../server/modules/audit/audit-record.mjs';
import {commercialFixture, migrateCommercialDatabase, withCommercialDatabase} from './support/commercial-drafting-test.mjs';

const review = new URL('../docs/04-quality/PRODUCTION_MUTATION_REVIEW.md', import.meta.url);
const root = new URL('../', import.meta.url);
const mounted = JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL('./support/mounted-mutation-routes.mjs', import.meta.url))], {
  encoding: 'utf8',
  timeout: 90_000,
}));
assert(mounted.length > 0, 'The test must inspect actual mounted write registrations');

const reviewed = new Set();
const evidenceFiles = new Set();
for (const [index, line] of readFileSync(review, 'utf8').split(/\r?\n/).entries()) {
  const paths = [...line.matchAll(/\x60((?:POST|PUT|PATCH|DELETE) \/[^ \x60]+)\x60/g)].map(match => match[1]);
  if (!line.startsWith('|') || !paths.length) continue;
  const links = [...line.split('|').at(-2).matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)].map(match => match[1]);
  const testsRoot = new URL('tests/', root);
  const evidence = links.map(link => {
    const target = new URL(link, review);
    if (target.protocol === 'https:' && target.hostname === 'github.com') {
      const historical = target.pathname.match(/^\/APReddy-AutoBotz\/WorkOS\/blob\/[a-f0-9]{40}\/(tests\/.+)$/i);
      if (historical) return new URL(historical[1], root);
    }
    return target;
  }).filter(file => file.href.startsWith(testsRoot.href));
  assert(evidence.length > 0, 'Missing executable evidence at mutation review line ' + (index + 1));
  for (const file of evidence) {
    assert(statSync(file, {throwIfNoEntry: false})?.isFile(), 'Evidence source is missing: ' + file.pathname);
    evidenceFiles.add(file.href);
  }
  for (const path of paths) {
    if (path.includes('[/v1]')) {
      reviewed.add(path.replace('[/v1]', ''));
      reviewed.add(path.replace('[/v1]', '/v1'));
    } else {
      reviewed.add(path);
    }
  }
}
const mountedSet = new Set(mounted);
const undocumented = mounted.filter(path => !reviewed.has(path));
const unmounted = [...reviewed].filter(path => !mountedSet.has(path));
assert.deepEqual({undocumented, unmounted}, {undocumented: [], unmounted: []},
  'Production mutation review must match mounted write routes, including compatibility aliases');
console.log('Mutation evidence cites ' + evidenceFiles.size + ' repository test files for ' + mounted.length + ' mounted write routes.');

await withCommercialDatabase(async ({pool}) => {
  await migrateCommercialDatabase(pool);
  const {organizationId, legalEntityId} = commercialFixture;
  const actor = randomUUID();
  const entityId = randomUUID();
  const request = {
    user: {sub: actor, username: 'synthetic-audit-operator', activeRole: 'Admin'},
    organizationScope: {organizationId, legalEntityId},
    correlationId: 'synthetic-audit-trace',
    operationId: 'synthetic-audit-operation',
  };
  const event = {
    module: 'Platform', action: 'Update Synthetic Policy', entityType: 'SyntheticPolicy', entityId,
    reason: 'Synthetic governance evidence', details: 'Saved independently verifiable policy change.',
    oldValue: {version: 1}, newValue: {version: 2},
  };
  await recordAuditEvent(pool, request, event);
  const read = async () => (await pool.query(
    'select * from audit_logs where entity_id=$1 order by action', [entityId])).rows;
  const [original] = await read();
  assert(original);
  assert.deepEqual([original.user_id, original.active_role, original.source, original.entity_type, original.action, original.reason],
    [actor, 'Admin', 'Web', event.entityType, event.action, event.reason]);
  assert.deepEqual([original.organization_id, original.legal_entity_id, original.operation_id, original.correlation_id],
    [organizationId, legalEntityId, request.operationId, request.correlationId]);
  assert.deepEqual([original.old_value, original.new_value], [event.oldValue, event.newValue]);
  assert(original.created_at instanceof Date);

  const immutable = {code: 'P0001', message: /audit_logs are immutable/};
  await assert.rejects(pool.query('update audit_logs set details=$1 where id=$2', ['Synthetic replacement', original.id]), immutable);
  await assert.rejects(pool.query('delete from audit_logs where id=$1', [original.id]), immutable);
  assert.deepEqual(await read(), [original]);

  await recordAuditEvent(pool, {...request, operationId: 'synthetic-audit-correction'}, {
    ...event, action: 'Correct Synthetic Policy', oldValue: {version: 2}, newValue: {version: 3},
  });
  const [correction, unchanged] = await read();
  assert.deepEqual(unchanged, original);
  assert.deepEqual([correction.old_value, correction.new_value], [{version: 2}, {version: 3}]);
  assert.equal(correction.operation_id, 'synthetic-audit-correction');
  assert.notEqual(correction.id, original.id);
});
console.log('PostgreSQL refused audit updates and deletes and retained a separate correction receipt.');
