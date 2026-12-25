import 'dotenv/config';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import pg from 'pg';
import {databaseConnectionOptions} from './database-connection.mjs';
import {validateRuntimeEnvironment} from './environment.mjs';
import {verifyLedger} from './migration-runner.mjs';

// This is a deployment-wide comparison. Only these fixed SQL fragments enter
// the cursor. Bump the format when changing the scope or row representation.
const format = 'invoice-recovery-v1';
const inventory = [
  ['schema_migrations', 'id collate "C"'],
  ['billing_eligibility_events'], ['approved_unbilled_items'],
  ['invoice_draft_batches'], ['invoice_draft_lines'],
  ['invoice_draft_occupancies', 'item_id, item_version'],
  ['invoice_draft_cancellations'], ['invoice_draft_owner_losses', 'batch_id'],
  ['invoice_batch_approval_policies'], ['invoice_batch_approval_instances'],
  ['invoice_batch_approval_transitions'], ['invoice_batch_approval_invalidations'],
  ['invoice_review_identity_receipts', 'instance_id'],
  ['invoice_reviewer_link_changes', 'account_id, generation'],
  ['invoice_delegation_bindings'], ['invoice_delegated_decisions', 'transition_id'],
  ['invoice_csv_request_keys', 'organization_id collate "C", legal_entity_id collate "C", actor_id, request_id'],
  ['invoice_csv_artifacts'], ['invoice_csv_failures'], ['invoice_batch_confirmations'],
  ['invoice_provider_exports'], ['invoice_provider_attempts'],
  ['invoice_line_reversal_requests'], ['invoice_reversal_reviews'], ['invoice_reversal_decisions'],
  ['audit_logs', 'id', "where entity_type like 'Invoice%'"],
];

async function fingerprint(client, hash, table, order = 'id', filter = '') {
  const {rows: [relation]} = await client.query(
    'select relkind, row_security_active(oid) as filtered from pg_class where oid = $1::regclass',
    ['public.' + table]);
  if (relation?.relkind !== 'r' || relation.filtered !== false) throw new Error('Incomplete invoice history');

  // Include the actual payload bytes and every other column. No invoice
  // contents cross the connection. Use a bounded fetch even on large ledgers.
  await client.query(`declare invoice_rows no scroll cursor for
    select sha256(convert_to(to_jsonb(t)::text, 'UTF8')) as digest
    from public.${table} t ${filter} order by ${order}`);
  hash.update(table + '\0');
  let count = 0;
  for (;;) {
    const {rows} = await client.query('fetch forward 512 from invoice_rows');
    for (const row of rows) hash.update(row.digest);
    count += rows.length;
    if (rows.length < 512) break;
  }
  await client.query('close invoice_rows');
  hash.update('\0' + count + '\0');
  return count;
}

export async function captureInvoiceRecovery(client) {
  await client.query('begin isolation level repeatable read read only');
  try {
    await client.query("set local search_path = pg_catalog, pg_temp");
    await client.query("set local time zone 'UTC'");
    await client.query("set local datestyle = 'ISO, YMD'");
    await client.query("set local bytea_output = 'hex'");
    await client.query("set local row_security = off");
    await verifyLedger(client);
    const hash = createHash('sha256').update(format + '\0');
    const counts = {};
    for (const entry of inventory) counts[entry[0]] = await fingerprint(client, hash, ...entry);

    // Earlier uncertain attempts remain in history after a terminal result.
    const {rows: [pending]} = await client.query(`
      select count(*)::int as unresolved from public.invoice_provider_exports e
      where not exists (select from public.invoice_provider_attempts a
        where a.export_id = e.id and a.result in ('accepted', 'permanently_rejected'))`);
    return {format, artifacts: counts.invoice_csv_artifacts, confirmations: counts.invoice_batch_confirmations,
      unresolved: pending.unresolved, sha256: hash.digest('hex')};
  } finally {
    await client.query('rollback');
  }
}

async function readReference(input) {
  const parts = [];
  let length = 0;
  for await (const chunk of input) {
    length += chunk.length;
    if (length > 1024) throw new Error('Oversized reference');
    parts.push(chunk);
  }
  const text = new TextDecoder('utf-8', {fatal:true}).decode(Buffer.concat(parts)).trim();
  const data = JSON.parse(text);
  const {artifacts, confirmations, unresolved, sha256} = data;
  if (![artifacts, confirmations, unresolved].every(n => Number.isSafeInteger(n) && n >= 0) ||
      confirmations > artifacts || typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256) ||
      text !== JSON.stringify({format, artifacts, confirmations, unresolved, sha256})) {
    throw new Error('Invalid reference');
  }
  return text;
}

async function run(args) {
  const [mode] = args;
  if (args.length !== 1 || !['--capture','--compare'].includes(mode)) throw new Error('Invalid mode');
  const reference = mode === '--compare' ? await readReference(process.stdin) : null;
  const {databaseUrl, pgSslMode, pgSslRootCert} = validateRuntimeEnvironment(process.env, {purpose:'migration'});
  const client = new pg.Client({
    ...databaseConnectionOptions({databaseUrl, sslMode:pgSslMode, sslRootCert:pgSslRootCert}),
    connectionTimeoutMillis:5000, statement_timeout:30000, query_timeout:35000,
  });
  let current;
  try {
    await client.connect();
    current = await captureInvoiceRecovery(client);
  } finally {
    await client.end();
  }
  if (reference === null) {
    console.log(JSON.stringify(current));
    return;
  }
  const matches = JSON.stringify(current) === reference;
  const {artifacts, confirmations, unresolved} = current;
  console.log(JSON.stringify({matches, artifacts, confirmations, unresolved}));
  if (!matches || unresolved) process.exitCode = 2;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run(process.argv.slice(2)).catch(() => {
    console.error('{"error":"INVOICE_RECOVERY_UNAVAILABLE"}');
    process.exitCode = 1;
  });
}
