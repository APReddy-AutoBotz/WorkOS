import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import pg from 'pg';
import {validateRuntimeEnvironment} from './environment.mjs';
import {getGovernedAppUrls} from './identity-discovery.mjs';
import {databaseConnectionOptions} from './database-connection.mjs';
import {getMigrationManifest} from './migration-runner.mjs';
import {assertSessionLifetime} from './modules/identity-access/session-policy.mjs';
import {readBoundedBody} from './bounded-response.mjs';
import {readDeliveryHealth, readCommercialRiskHealth} from './delivery-health.mjs';
import {readRoutingInventory, reconcileCommercialSources} from './modules/commercial-drafting/risk-routing-check.mjs';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const requireCheck = condition => {
  if (!condition) throw new Error('Pilot check failed');
};

// The digest is supplied independently, over the original bytes including line endings.
export async function approvedInventory(input, expected) {
  requireCheck(!input.isTTY && /^[0-9a-f]{64}$/.test(expected));
  const hash = createHash('sha256');
  async function* measured() {
    for await (const chunk of input) {
      hash.update(chunk);
      yield chunk;
    }
  }
  const inventory = await readRoutingInventory(measured(), {reconcile:true});
  requireCheck(hash.digest('hex') === expected);
  return inventory;
}

export async function verifyLedger(client) {
  const manifest = await getMigrationManifest();
  const {rows} = await client.query('select id, checksum from public.schema_migrations');
  const entries = new Map(rows.map(row => [row.id, row.checksum]));
  requireCheck(rows.length === manifest.length && entries.size === manifest.length);
  // Null legacy checksums need separate review. Never backfill them to obtain a pass.
  for (const {id, file, baseline} of manifest) {
    const path = new URL(baseline ? file : 'migrations/' + file, import.meta.url);
    requireCheck(entries.get(id) === sha256(await readFile(path)));
  }
  return {migrationLevel:manifest.at(-1).id, checked:manifest.length};
}

export async function verifyServing(origin, expected, request = fetch) {
  const get = async path => {
    const response = await request(origin + '/api/' + path, {
      signal:AbortSignal.timeout(5000), redirect:'error', cache:'no-store', credentials:'omit',
    });
    requireCheck(!response.redirected);
    return response;
  };
  for (const name of ['live','ready','build']) {
    const response = await get('health/' + name);
    requireCheck(response.status === 200 && response.headers.get('cache-control')?.split(',')
      .some(value => value.trim().toLowerCase() === 'no-store'));
    const bytes = await readBoundedBody(response, 'Health', 4096);
    const data = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
    if (name === 'live') {
      requireCheck(data.status === 'live');
      continue;
    }
    requireCheck(data.commit === expected.commit && data.version === expected.version &&
      data.migrationLevel === expected.migrationLevel);
    if (name === 'ready') requireCheck(data.status === 'ready' && data.database === 'connected' &&
      data.migrations === 'current' && data.identityProvider === 'available');
  }
  const protectedRoute = await get('employees');
  await protectedRoute.body?.cancel();
  requireCheck(protectedRoute.status === 401);
}

export function pilotSettings(args, env) {
  const [mode, commit, environment, origin, digest] = args;
  requireCheck(mode === '--before-start' ? args.length === 4 : mode === '--running' && args.length === 5);
  requireCheck(/^[0-9a-f]{40}$/.test(commit) && commit === env.BUILD_SHA);
  requireCheck(['pilot','staging','uat'].includes(environment) && environment === env.WORKOS_RELEASE_ENVIRONMENT);
  requireCheck(env.NODE_ENV === 'production' && env.APP_MODE === 'production' && env.LOCAL_LOGIN_ENABLED === 'false');
  requireCheck(/^[0-9]+\.[0-9]+\.[0-9]+(?:[-+][a-zA-Z0-9.-]+)?$/.test(env.APP_VERSION));
  requireCheck(env.NODE_TLS_REJECT_UNAUTHORIZED !== '0');
  requireCheck(origin === new URL(env.APP_URL).origin && origin.startsWith('https://'));
  return {mode,commit,environment,origin,digest,version:env.APP_VERSION};
}

async function main() {
  let stage = 'configuration';
  try {
    const {mode,commit,environment,origin,digest,version} = pilotSettings(process.argv.slice(2),process.env);
    const runtime = validateRuntimeEnvironment(process.env, {purpose:'production'});
    requireCheck(getGovernedAppUrls().appUrl === origin + '/');
    const running = mode === '--running';
    stage = 'inventory';
    const inventory = running ? await approvedInventory(process.stdin,digest) : null;
    stage = 'connection';
    const client = new pg.Client({
      ...databaseConnectionOptions({databaseUrl:runtime.databaseUrl, sslMode:runtime.pgSslMode, sslRootCert:runtime.pgSslRootCert}),
      connectionTimeoutMillis:5000, statement_timeout:5000, query_timeout:7000,
    });
    const report = {commit,version,environment,mode};
    try {
      await client.connect();
      await client.query('begin isolation level repeatable read read only');
      await client.query('set local search_path = pg_catalog, public, pg_temp');
      await client.query('set local row_security = off');
      stage = 'ledger';
      report.ledger = await verifyLedger(client);
      stage = 'session-policy';
      await assertSessionLifetime(client, runtime.sessionTtlMs);
      if (running) {
        stage = 'routing';
        report.inventorySha256 = digest;
        report.routing = await reconcileCommercialSources(client,inventory);
        stage = 'monitoring';
        report.delivery = await readDeliveryHealth(client);
        report.risk = await readCommercialRiskHealth(client);
      }
      stage = 'snapshot';
      await client.query('commit');
    } finally {
      await client.end();
    }
    // Never hold a database transaction open while waiting for the reverse proxy.
    if (running) {
      const expected = {commit,version,migrationLevel:report.ledger.migrationLevel};
      stage = 'replica';
      await verifyServing('http://127.0.0.1:' + runtime.port, expected);
      stage = 'https';
      await verifyServing(origin, expected);
    }
    const hold = running && !report.routing.complete;
    console.log(JSON.stringify({...report, sampledAt:new Date().toISOString(),
      result:hold ? 'routing-hold' : running ? 'sampled' : 'preflight-passed'}));
    if (hold) process.exitCode = 2;
  } catch {
    console.error(JSON.stringify({error:'PILOT_CHECK_UNAVAILABLE', stage}));
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
