import 'dotenv/config';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import pg from 'pg';
import {validateRuntimeEnvironment} from './environment.mjs';
import {databaseConnectionOptions} from './database-connection.mjs';

// Version 1 covers channel queues, attempts and digest membership.
// Extend the manifest version when changing this inventory or serialization.
const channels = [
  'protected_approval_channel', 'work_period_channel', 'approval_stage_channel',
  'assignment_notice_channel', 'commercial_prompt_channel', 'commercial_risk_channel',
  'invoice_action_channel', 'approval_completion_channel', 'invoice_success_channel',
  'legacy_notification_channel', 'informational_digest',
];

function settledDelivery(channel) {
  const direct = "t.status in ('Accepted','Suppressed')";
  // Daily items stay parked even after dispatch. Membership is unique within
  // each source ledger. An unassigned item or unresolved bundle stays on hold.
  const member = channel === 'approval_completion_channel' ? 'approval_delivery_id'
    : channel === 'invoice_success_channel' ? 'invoice_delivery_id' : null;
  if (!member) return direct;
  return `${direct} or (
    t.status='Pending' and t.digest_due_at is not null and t.next_attempt_at='infinity'
    and exists (
      select 1 from public.informational_digest_members m
      join public.informational_digest_deliveries b on b.id=m.bundle_id
      where m.${member}=t.id and b.status in ('Accepted','Suppressed')
    )
  )`;
}

async function fingerprint(client, hash, table, settled) {
  const {rows: [relation]} = await client.query(
    'select relkind, row_security_active(oid) as filtered from pg_class where oid = $1::regclass',
    ['public.' + table]);
  if (relation?.relkind !== 'r' || relation.filtered !== false) throw new Error('Incomplete ledger');

  // Only fixed identifiers and predicates from the inventory above. Keep the
  // contents on the server and stream fixed-width digests in primary key order.
  await client.query(`declare recovery_rows no scroll cursor for
    select sha256(convert_to(to_jsonb(t)::text, 'UTF8')) as digest, (${settled}) as settled
    from public.${table} t order by t.id`);
  hash.update(table + '\0');
  let count = 0, unresolved = 0;
  for (;;) {
    const {rows} = await client.query('fetch forward 512 from recovery_rows');
    for (const row of rows) {
      hash.update(row.digest);
      count++;
      if (row.settled !== true) unresolved++;
    }
    if (rows.length < 512) break;
  }
  await client.query('close recovery_rows');
  hash.update('\0' + count + '\0');
  return {count, unresolved};
}

export async function captureDeliveryRecovery(client) {
  await client.query('begin isolation level repeatable read read only');
  try {
    await client.query("set local search_path = pg_catalog, pg_temp");
    await client.query("set local time zone 'UTC'");
    await client.query("set local datestyle = 'ISO, YMD'");
    await client.query("set local bytea_output = 'hex'");
    const hash = createHash('sha256').update('channel-recovery-v1\0');
    const result = {version: 1, deliveries: 0, attempts: 0, unsettledDeliveries: 0, unsettledAttempts: 0};
    for (const channel of channels) {
      const deliveries = await fingerprint(client, hash, channel + '_deliveries', settledDelivery(channel));
      const attempts = await fingerprint(client, hash, channel + '_attempts',
        "settled_at is not null and outcome in ('Accepted','Suppressed','NotDelivered')");
      result.deliveries += deliveries.count;
      result.attempts += attempts.count;
      result.unsettledDeliveries += deliveries.unresolved;
      result.unsettledAttempts += attempts.unresolved;
    }
    // Include the links that determine settlement without counting them as sends.
    await fingerprint(client, hash, 'informational_digest_members', 'true');
    return {...result, sha256: hash.digest('hex')};
  } finally {
    await client.query('rollback');
  }
}

async function readCapture(input) {
  const chunks = [];
  let size = 0;
  for await (const chunk of input) {
    size += chunk.length;
    if (size > 4096) throw new Error('Oversized capture');
    chunks.push(chunk);
  }
  const line = new TextDecoder('utf-8', {fatal: true}).decode(Buffer.concat(chunks)).trim();
  const {version, deliveries, attempts, unsettledDeliveries, unsettledAttempts, sha256} = JSON.parse(line);
  const counts = [deliveries, attempts, unsettledDeliveries, unsettledAttempts];
  if (version !== 1 || counts.some(n => !Number.isSafeInteger(n) || n < 0) ||
      unsettledDeliveries > deliveries || unsettledAttempts > attempts ||
      typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256) ||
      JSON.stringify({version, deliveries, attempts, unsettledDeliveries, unsettledAttempts, sha256}) !== line) {
    throw new Error('Invalid capture');
  }
  return line;
}

async function sample() {
  const env = validateRuntimeEnvironment(process.env, {purpose: 'migration'});
  const client = new pg.Client({
    ...databaseConnectionOptions({databaseUrl: env.databaseUrl, sslMode: env.pgSslMode, sslRootCert: env.pgSslRootCert}),
    connectionTimeoutMillis: 5000, statement_timeout: 30000, query_timeout: 35000,
  });
  try {
    await client.connect();
    return await captureDeliveryRecovery(client);
  } finally {
    await client.end();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [mode, ...extra] = process.argv.slice(2);
    if (extra.length || !['--capture', '--compare'].includes(mode)) throw new Error('Invalid mode');
    const reference = mode === '--compare' ? await readCapture(process.stdin) : null;
    const current = await sample();
    if (reference === null) {
      console.log(JSON.stringify(current));
    } else {
      const matches = reference === JSON.stringify(current);
      const {deliveries, attempts, unsettledDeliveries, unsettledAttempts} = current;
      console.log(JSON.stringify({matches, deliveries, attempts, unsettledDeliveries, unsettledAttempts}));
      if (!matches || unsettledDeliveries || unsettledAttempts) process.exitCode = 2;
    }
  } catch {
    console.error('{"error":"DELIVERY_RECOVERY_UNAVAILABLE"}');
    process.exitCode = 1;
  }
}
