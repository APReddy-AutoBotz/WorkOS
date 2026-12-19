import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {Readable} from 'node:stream';
import test from 'node:test';
import {approvedInventory, pilotSettings, verifyServing} from '../server/pilot-check.mjs';

const commit = 'a'.repeat(40);
const origin = 'https://pilot.example.test';
const environment = {
  NODE_ENV:'production', APP_MODE:'production', BUILD_SHA:commit, APP_VERSION:'0.0.0',
  APP_URL:origin, WORKOS_RELEASE_ENVIRONMENT:'staging', LOCAL_LOGIN_ENABLED:'false',
};

test('pilot scope requires the nominated production-mode replica and exact release', () => {
  const args = ['--before-start',commit,'staging',origin];
  assert.equal(pilotSettings(args,environment).commit,commit);
  for (const change of [{NODE_ENV:'test'},{APP_MODE:'development'},{BUILD_SHA:commit.slice(0,8)},
    {LOCAL_LOGIN_ENABLED:'true'},{WORKOS_RELEASE_ENVIRONMENT:'pilot'}, {APP_URL:'https://other.example.test'},
    {APP_VERSION:'unknown'},{NODE_TLS_REJECT_UNAUTHORIZED:'0'}]) {
    assert.throws(() => pilotSettings(args,{...environment,...change}));
  }
  assert.throws(() => pilotSettings(['--before-start',commit,'production',origin],
    {...environment,WORKOS_RELEASE_ENVIRONMENT:'production'}));
  assert.throws(() => pilotSettings(['--running',...args.slice(1)],environment));
  assert.throws(() => pilotSettings([...args,'ignored'],environment));
});

test('pilot inventory digest covers the full original stream before the database is contacted', async () => {
  const body = Buffer.from('{"sources":[]}\r\n');
  const hash = createHash('sha256').update(body).digest('hex');
  const input = (...chunks) => Readable.from(chunks);
  assert.deepEqual(await approvedInventory(input(body.subarray(0,3),body.subarray(3)),hash),{sources:[]});
  await assert.rejects(approvedInventory(input(body.subarray(0,-2)),hash));
  await assert.rejects(approvedInventory(input(body),'other'));
  await assert.rejects(approvedInventory(input(body,Buffer.alloc(1048576)),hash),/too large/);
});

const expected = {commit,version:'0.0.0',migrationLevel:'123_test'};
const replies = {
  live:{status:'live'},
  ready:{...expected,status:'ready',database:'connected',migrations:'current',identityProvider:'available'},
  build:expected,
};

test('both the direct listener and proxy must serve this revision and deny anonymous access', async () => {
  const visited = [];
  const probe = async (change = {}) => verifyServing(origin,expected,async (url,options) => {
    assert.equal(options.redirect,'error');
    assert.equal(options.credentials,'omit');
    assert.equal(options.cache,'no-store');
    assert.ok(options.signal);
    visited.push(url);
    const key = url.split('/').at(-1);
    if (key === 'employees') return new Response(null,{status:change.access ?? 401});
    return new Response(JSON.stringify({...replies[key],...change[key]}),{
      status:change.status ?? 200, headers:{'cache-control':change.cache ?? 'no-store'},
    });
  });
  await probe();
  assert.deepEqual(visited,['health/live','health/ready','health/build','employees'].map(path=>origin+'/api/'+path));
  for (const change of [{ready:{commit:'b'.repeat(40)}},{ready:{identityProvider:'unavailable'}},
    {ready:{database:'unavailable'}},{ready:{migrations:'pending'}},{ready:{status:'unready'}},
    {build:{migrationLevel:null}},{build:{version:'0.1.0'}},{build:{commit:commit.slice(0,7)}},
    {live:{status:'unready'}},{cache:'public'},{access:200},{access:302},{status:503},{status:302},
    {live:{extra:'x'.repeat(4097)}}]) await assert.rejects(probe(change));
});
