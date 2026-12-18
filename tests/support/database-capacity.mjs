import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {connectionBudget} from '../../server/database-capacity.mjs';

const settings = {
  maxConnections: 100, superuserReserved: 3, reserved: 2, databaseLimit: -1, loginLimit: -1,
  maxLocksPerTransaction: 64, maxPreparedTransactions: 0, sharedBuffers: '128MB', serverVersion: 160000,
};
const plan = {
  processes: 4, overlap: 1, otherCluster: 15, otherDatabase: 4, otherLogin: 2,
};

export async function verifyConnectionBudget({pool,databaseUrl}) {
  // 5 processes * (10 application + 2 exports + 4 throttle) = 80.
  const exact = connectionBudget(settings,plan);
  assert.deepEqual(exact.perProcess,{application:10, exports:2, authentication:4});
  assert.equal(exact.peak,80);
  assert.deepEqual(exact.remaining,{cluster:0, database:null, login:null});
  assert.equal(exact.fits,true);
  for (const [key,limit,expected] of [['maxConnections',99,'cluster'],['databaseLimit',83,'database'],['loginLimit',81,'login']]) {
    const shortage = connectionBudget({...settings,[key]:limit},plan);
    assert.equal(shortage.fits,false);
    assert.equal(shortage.remaining[expected],-1);
  }
  assert.equal(connectionBudget(settings,{...plan,overlap:2}).fits,false);
  assert.equal(connectionBudget({...settings,loginLimit:0},plan).fits,false);
  assert.throws(() => connectionBudget({...settings,databaseLimit:-2},plan));
  assert.throws(() => connectionBudget({...settings,reserved:null},plan));
  for (const edit of [{processes:0},{processes:'1'},{overlap:-1},{overlap:0.5},{overlap:undefined},
    {otherDatabase:16},{otherLogin:16},{otherCluster:Infinity},{application:1}]) {
    assert.throws(() => connectionBudget(settings,{...plan,...edit}));
  }

  const cli = (input,sslMode='disable',...args) => spawnSync(process.execPath, [
    fileURLToPath(new URL('../../server/database-capacity.mjs',import.meta.url)), ...args,
  ], {
    input, encoding:'utf8', timeout:15000,
    env:{...process.env, NODE_ENV:'test', APP_MODE:'test', DATABASE_URL:databaseUrl, PGSSLMODE:sslMode},
  });
  const small = {...plan,processes:1,overlap:0,otherCluster:1,otherDatabase:1,otherLogin:1};
  const sample = cli(JSON.stringify(small));
  assert.equal(sample.status,0,sample.stderr);
  assert.equal(sample.stderr,'');
  const {sampledAt,settings:actual,...result} = JSON.parse(sample.stdout);
  assert.ok(Number.isFinite(Date.parse(sampledAt)));
  assert.deepEqual(result,connectionBudget(actual,small));
  assert.deepEqual(Object.keys(actual).sort(),Object.keys(settings).sort());
  const {rows:[limits]} = await pool.query(`
    select (select rolconnlimit from pg_roles where rolname=session_user) as login,
      (select datconnlimit from pg_database where datname=current_database()) as db`);
  assert.deepEqual([actual.loginLimit,actual.databaseLimit],[limits.login,limits.db]);
  const {rows:configuration} = await pool.query(`
    select name,setting::int as value from pg_settings
    where name in ('max_connections','superuser_reserved_connections','reserved_connections','max_locks_per_transaction')`);
  const values = Object.fromEntries(configuration.map(r=>[r.name,r.value]));
  assert.equal(actual.maxLocksPerTransaction,values.max_locks_per_transaction);
  assert.equal(result.remaining.cluster,values.max_connections - values.superuser_reserved_connections -
    (values.reserved_connections ?? 0) - 17);
  const excess = cli(JSON.stringify({...small,overlap:actual.maxConnections}));
  assert.equal(excess.status,2,excess.stderr);
  assert.equal(JSON.parse(excess.stdout).fits,false);
  for (const blocked of [cli('{'),cli(Buffer.from([255])),cli(' '.repeat(4096)),
    cli(JSON.stringify(small),'disable','--require-tls'),
    cli(JSON.stringify(small),'disable','--require-tls','--require-tls'),
    cli(JSON.stringify(small),'disable','--unknown'),
    cli(JSON.stringify({...small,otherCluster:-1})),cli(JSON.stringify(small),'invalid')]) {
    assert.equal(blocked.status,1);
    assert.equal(blocked.stdout,'');
    assert.equal(blocked.stderr.trim(),'{"error":"DATABASE_CAPACITY_UNAVAILABLE"}');
  }
}
