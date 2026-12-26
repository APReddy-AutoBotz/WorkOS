import {createEffectivePermissionReader} from '../server/modules/identity-access/effective-permissions.mjs';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validateRuntimeEnvironment} from '../server/environment.mjs';

const source = readFileSync(new URL('../server/index.mjs', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../server/migrations/021_entra_auth_transactions.sql', import.meta.url), 'utf8');
const identityFixture = readFileSync(new URL('./production-identity-smoke.mjs', import.meta.url), 'utf8');

const readPermissions = createEffectivePermissionReader(() => ['projects.view'], 'audit.organization.view');
const account = 'synthetic-user';
const denied = {configured:true, role_keys:[], account_keys:[], audit_reader:false};
let reads = 0;
const client = {query: async (sql, params) => {
  reads++;
  assert.deepEqual(params, ['Employee',account]);
  assert.match(sql, /from role_permissions/);
  assert.match(sql, /from user_permission_grants/);
  assert.match(sql, /from organization_audit_grants/);
  return {rows:[denied]};
}};
assert.deepEqual(await readPermissions(client,account,'Employee'), [], 'configured deny-all remains empty');
assert.equal(reads, 1, 'one query for role, account and audit inputs');
const missing = Object.assign(new Error('missing relation'), {code:'42P01'});
const unavailable = Object.assign(new Error('permission denied'), {code:'42501'});
const prior = {query: async sql => {
  if (sql.includes('organization_audit_grants')) throw missing;
  return {rows:[{...denied, account_keys:['employees.view','permissions.manage']}]};
}};
assert.deepEqual(await readPermissions(prior,account,'Employee'), ['employees.view']);
assert.deepEqual(await readPermissions({query:async()=>{throw missing;}},account,'Employee'), ['projects.view']);
await assert.rejects(readPermissions({query:async()=>{throw unavailable;}},account,'Employee'), unavailable);
await assert.rejects(readPermissions({query:async sql=>{
  throw sql.includes('organization_audit_grants') ? missing : unavailable;
}},account,'Employee'), unavailable);

const contracts = [
  ['Employee scope is separate from TeamLead hierarchy', /activeRole === 'Employee'[\s\S]*activeRole === 'TeamLead'/],
  ['OAuth state is browser bound', /workos_entra_state[\s\S]*browser_binding_hash/],
  ['OAuth state is atomically consumed once', /delete from entra_auth_transactions[\s\S]*returning id/],
  ['timesheet writes use active-role scope', /Timesheet is outside active-role data scope/],
  ['timesheet saves accept only draft and submitted', /status: z\.enum\(\['Draft', 'Submitted'\]\)/],
  ['project work is date-effectively assigned', /Project work requires an active assignment covering the work date/],
  ['TeamLead decisions are direct-report scoped', /Team Leads can approve only direct-report timesheets/],
  ['generic self-decisions are denied', /Users cannot decide their own approval requests/],
  ['over-allocation checks are serialized', /pg_advisory_xact_lock\(hashtextextended/],
];

for (const [name, pattern] of contracts) assert.match(source + readFileSync(new URL('../server/modules/work-capture/assignment-work-policy.mjs', import.meta.url),'utf8'), pattern, name);
assert.match(migration, /state_hash text not null unique/);
assert.match(migration, /expires_at timestamptz not null/);
assert.equal(validateRuntimeEnvironment({}).loginRateLimit,8,'production login rate limiting retains a validated default of eight attempts');
assert.match(identityFixture, /LOGIN_RATE_LIMIT: '18'/, 'the eighteen-callback identity fixture must use an explicit bounded allowance');
console.log(`Authorization convergence smoke passed (${contracts.length + 1} controls).`);
