import 'dotenv/config';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import pg from 'pg';
import {validateRuntimeEnvironment} from './environment.mjs';
import {databaseConnectionOptions} from './database-connection.mjs';
import {verifyLedger} from './migration-runner.mjs';

// Version the inventory and encoding together. Only fixed identifiers are used.
// Exclude password material, employee notes, login transactions and provider tokens.
const inventory = {
  accounts: ['users', 'employees', 'identity_provider_links', 'teams_user_links', 'invoice_reviewer_link_changes'],
  roles: ['roles', 'user_roles', 'entra_group_role_mappings'],
  scopes: ['organizations', 'legal_entities', 'user_organization_scopes',
    'country_directors', 'employee_country_director_map', 'organization_audit_grants'],
  permissions: ['permission_definitions', 'role_permissions', 'user_permission_grants',
    'permission_change_history', 'module_release_decisions'],
  delegations: ['approval_delegations', 'canonical_delegations', 'canonical_delegation_revocations',
    'canonical_delegation_bindings', 'canonical_delegation_decisions', 'invoice_delegation_bindings',
    'invoice_delegated_decisions', 'commercial_delegation_bindings', 'commercial_delegated_decisions',
    'commercial_review_delegation_bindings'],
  sessions: ['deployment_session_policy', 'session_revocations'],
};
const projections = {
  users: 'id, employee_id, employee_record_id, entra_object_id, status, must_change_password',
  teams_user_links: 'id, employee_id, teams_user_id, teams_tenant_id, status, provenance_reference',
  employees: 'id, employee_id, organization_id, legal_entity_id, entra_object_id, status, joining_date, exit_date, designation, department, reporting_manager_id, primary_country_director_id',
};
const groups = Object.keys(inventory);
const format = 'access-recovery/1';

async function requireUnfilteredTable(client, table) {
  const {rows: [relation]} = await client.query(
    'select relkind, relhassubclass, row_security_active(oid) as filtered from pg_class where oid=$1::regclass',
    ['public.' + table]);
  if (relation?.relkind !== 'r' || relation.relhassubclass !== false || relation.filtered !== false) {
    throw new Error('Incomplete access evidence');
  }
}

async function includeTable(client, hash, table) {
  await requireUnfilteredTable(client, table);
  // Ordering the fixed-width digests also handles composite keys and row reordering on restore.
  // Do not assemble the full table in memory or return any row-level evidence to the operator.
  await client.query(`declare access_rows no scroll cursor for
    select sha256(convert_to(to_jsonb(r)::text, 'UTF8')) as fingerprint
    from (select ${projections[table] ?? '*'} from public.${table}) r order by fingerprint`);
  hash.update(table + '\0');
  let count = 0;
  for (;;) {
    const {rows} = await client.query('fetch forward 512 from access_rows');
    for (const {fingerprint} of rows) {
      if (!Buffer.isBuffer(fingerprint) || fingerprint.length !== 32) throw new Error('Invalid row');
      hash.update(fingerprint);
      count++;
    }
    if (rows.length < 512) break;
  }
  await client.query('close access_rows');
  hash.update('\0' + count + '\0');
}

export async function captureAccessRecovery(client) {
  await client.query('begin isolation level repeatable read read only');
  try {
    await client.query('set local search_path = pg_catalog, pg_temp');
    await client.query("set local time zone 'UTC'");
    await client.query("set local datestyle = 'ISO, YMD'");
    await client.query("set local bytea_output = 'hex'");
    await client.query("set local intervalstyle = 'iso_8601'");
    await client.query('set local extra_float_digits = 3');
    await requireUnfilteredTable(client, 'schema_migrations');
    const {migrationLevel} = await verifyLedger(client);
    const result = {format, migrationLevel};
    for (const [group, tables] of Object.entries(inventory)) {
      const hash = createHash('sha256').update(format + '\0' + group + '\0');
      for (const table of tables) await includeTable(client, hash, table);
      result[group] = hash.digest('hex');
    }
    return result;
  } finally {
    await client.query('rollback');
  }
}

async function readReference(input) {
  const chunks = [];
  let size = 0;
  for await (const chunk of input) {
    size += chunk.length;
    if (size > 4096) throw new Error('Oversized reference');
    chunks.push(chunk);
  }
  const line = new TextDecoder('utf-8', {fatal:true}).decode(Buffer.concat(chunks)).trim();
  const data = JSON.parse(line);
  const expected = {format, migrationLevel:data.migrationLevel};
  if (typeof data.migrationLevel !== 'string' || !data.migrationLevel) throw new Error('Missing level');
  for (const group of groups) {
    if (typeof data[group] !== 'string' || !/^[a-f0-9]{64}$/.test(data[group])) throw new Error('Invalid group');
    expected[group] = data[group];
  }
  if (line !== JSON.stringify(expected)) throw new Error('Invalid reference');
  return expected;
}

async function sample() {
  const env = validateRuntimeEnvironment(process.env, {purpose:'migration'});
  const client = new pg.Client({
    ...databaseConnectionOptions({databaseUrl:env.databaseUrl, sslMode:env.pgSslMode, sslRootCert:env.pgSslRootCert}),
    connectionTimeoutMillis:5000, statement_timeout:30000, query_timeout:35000,
  });
  try {
    await client.connect();
    return await captureAccessRecovery(client);
  } finally {
    await client.end();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [mode, ...extra] = process.argv.slice(2);
    if (extra.length || !['--capture','--compare'].includes(mode)) throw new Error('Invalid mode');
    const reference = mode === '--compare' ? await readReference(process.stdin) : null;
    const current = await sample();
    if (!reference) {
      console.log(JSON.stringify(current));
    } else {
      if (reference.migrationLevel !== current.migrationLevel) throw new Error('Incompatible build');
      const changed = groups.filter(group => reference[group] !== current[group]);
      console.log(JSON.stringify({matches:changed.length === 0, changed}));
      if (changed.length) process.exitCode = 2;
    }
  } catch {
    console.error('{"error":"ACCESS_RECOVERY_UNAVAILABLE"}');
    process.exitCode = 1;
  }
}
