import 'dotenv/config';
import {TLSSocket} from 'node:tls';
import {pathToFileURL} from 'node:url';
import pg from 'pg';
import {z} from 'zod';
import {databaseConnectionOptions, runtimePoolLimits} from './database-connection.mjs';
import {validateRuntimeEnvironment} from './environment.mjs';

const count = z.number().int().nonnegative().max(2147483647);
const planSchema = z.object({
  processes:count.min(1), overlap:count,
  otherCluster:count, otherDatabase:count, otherLogin:count,
}).strict().refine(p => p.otherCluster >= Math.max(p.otherDatabase,p.otherLogin));
const limit = z.union([z.literal(-1),count]);
const settingsSchema = z.object({
  maxConnections:count.min(1), superuserReserved:count, reserved:count,
  databaseLimit:limit, loginLimit:limit, maxLocksPerTransaction:count.min(1),
  maxPreparedTransactions:count, sharedBuffers:z.string().min(1), serverVersion:count.min(1),
}).strict();

// Every application process can fill all three pools. The same non-application
// session may count against multiple limits, so check each ceiling separately.
export function connectionBudget(settings, input) {
  const plan = planSchema.parse(input);
  const db = settingsSchema.parse(settings);
  const perProcess = runtimePoolLimits;
  const peak = (plan.processes + plan.overlap) * Object.values(perProcess).reduce((sum,n) => sum + n,0);
  const remaining = {
    cluster: db.maxConnections - db.superuserReserved - db.reserved - plan.otherCluster - peak,
    database: db.databaseLimit === -1 ? null : db.databaseLimit - plan.otherDatabase - peak,
    login: db.loginLimit === -1 ? null : db.loginLimit - plan.otherLogin - peak,
  };
  return {plan, perProcess, peak, remaining, fits:Object.values(remaining).every(n => n === null || n >= 0)};
}

// The client can be talking to a proxy. Verify the peer seen by the driver
// and the backend's view of this transaction separately. Neither proves
// the identity or transport of any intermediate hops.
export async function verifyDatabaseTls(client) {
  const socket = client.connection.stream;
  if (!(socket instanceof TLSSocket) || !socket.encrypted || !socket.authorized) {
    throw new Error('Client TLS unavailable');
  }
  const {rows} = await client.query(
    'select ssl from pg_catalog.pg_stat_ssl where pid = pg_catalog.pg_backend_pid()');
  if (rows.length !== 1 || rows[0].ssl !== true) throw new Error('Database TLS unavailable');
  return {clientVerified:true, backendEncrypted:true};
}

async function measure(input, requireTls) {
  const env = validateRuntimeEnvironment(process.env,{purpose:'migration'});
  // Do not send a startup packet on a plaintext connection in handover mode.
  if (requireTls && !['require','verify-full'].includes(env.pgSslMode)) throw new Error('Verified TLS required');
  const client = new pg.Client({
    ...databaseConnectionOptions({databaseUrl:env.databaseUrl,sslMode:env.pgSslMode,sslRootCert:env.pgSslRootCert}),
    connectionTimeoutMillis:5000, statement_timeout:5000, query_timeout:7000,
  });
  try {
    await client.connect();
    await client.query('begin read only');
    const transport = requireTls ? await verifyDatabaseTls(client) : undefined;
    // Login limits apply to the connecting role, even after SET ROLE.
    const {rows:[{sampledAt,...settings}]} = await client.query(`
      select now() as "sampledAt", current_setting('server_version_num')::int as "serverVersion",
        current_setting('max_connections')::int as "maxConnections",
        current_setting('superuser_reserved_connections')::int as "superuserReserved",
        case when current_setting('server_version_num')::int >= 160000
          then current_setting('reserved_connections')::int else 0 end as reserved,
        d.datconnlimit as "databaseLimit", r.rolconnlimit as "loginLimit",
        current_setting('max_locks_per_transaction')::int as "maxLocksPerTransaction",
        current_setting('max_prepared_transactions')::int as "maxPreparedTransactions",
        current_setting('shared_buffers') as "sharedBuffers"
      from pg_catalog.pg_database d, pg_catalog.pg_roles r
      where d.datname=current_database() and d.datallowconn and r.rolname=session_user and r.rolcanlogin`);
    const budget = connectionBudget(settings,input);
    await client.query('commit');
    return {sampledAt, settings, ...budget, transport};
  } finally {
    await client.end();
  }
}

async function readPlan() {
  if (process.stdin.isTTY) throw new Error('Supply a plan on stdin');
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 2048) throw new Error('Oversized plan');
    chunks.push(chunk);
  }
  return planSchema.parse(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const [mode, ...extra] = process.argv.slice(2);
    if (extra.length || (mode !== undefined && mode !== '--require-tls')) throw new Error('Invalid option');
    const result = await measure(await readPlan(), mode === '--require-tls');
    console.log(JSON.stringify(result));
    if (!result.fits) process.exitCode = 2;
  } catch {
    console.error(JSON.stringify({error:'DATABASE_CAPACITY_UNAVAILABLE'}));
    process.exitCode = 1;
  }
}
