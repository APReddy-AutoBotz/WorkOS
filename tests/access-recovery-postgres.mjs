import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {qualifiedDirectorSql} from '../server/modules/identity-access/workforce-authority.mjs';
import {captureAccessRecovery} from '../server/access-recovery.mjs';
import {verifyRestoredArchive} from './support/postgres-archive-recovery.mjs';
import {commercialFixture as f, migrateCommercialDatabase, seedCommercialIdentities,
  seedCommercialReferences, withCommercialDatabase} from './support/commercial-drafting-test.mjs';

function run(db, args, input = '', expected = 0) {
  const response = spawnSync(process.execPath, ['server/access-recovery.mjs', ...args], {
    input, encoding:'utf8', timeout:30000,
    env:{...process.env, NODE_ENV:'test', APP_MODE:'test', DATABASE_URL:db.databaseUrl, PGSSLMODE:'disable'},
  });
  assert.equal(response.status, expected);
  if (expected === 1) {
    assert.equal(response.stdout, '');
    assert.equal(response.stderr.trim(), '{"error":"ACCESS_RECOVERY_UNAVAILABLE"}');
    return;
  }
  assert.equal(response.stderr, '');
  return response.stdout.trim();
}

function compare(db, reference, changed = []) {
  const result = run(db, ['--compare'], reference, changed.length ? 2 : 0);
  assert.equal(result, JSON.stringify({matches:!changed.length, changed}));
}

await withCommercialDatabase(async source => {
  const {pool} = source;
  await migrateCommercialDatabase(pool);
  await seedCommercialReferences(pool);
  const {manager, reader, denied} = await seedCommercialIdentities(pool);
  await pool.query("select public.revoke_account_sessions($1,0,'Synthetic recovery baseline')", [manager.id]);
  await pool.query(`insert into session_revocations(session_hash,user_id,active_role,expires_at)
    select lpad(i::text,64,'0'),$1,'Employee',now()+interval '1 hour' from generate_series(1,513) i`, [reader.id]);
  await pool.query(`insert into identity_provider_links(employee_id,provider_subject)
    values ($1,'synthetic-linked-subject')`, [f.ownerId]);
  await pool.query(`insert into teams_user_links(employee_id,teams_user_id,teams_tenant_id)
    values ($1,'synthetic-linked-subject','synthetic-tenant')`, [f.ownerId]);
  await pool.query(`insert into entra_group_role_mappings(group_id,group_name,role_name)
    values ('synthetic-group','Recovery team','Employee')`);
  await pool.query(`insert into user_permission_grants(user_id,permission_key)
    values ($1,'commercial.contracts.view')`, [denied.id]);
  await pool.query(`insert into approval_delegations(delegator_id,delegate_id,role,start_date,end_date)
    values ($1,$2,'TeamLead',current_date,current_date+1)`, [f.ownerId,f.otherOwnerId]);

  const before = run(source, ['--capture']);
  const data = JSON.parse(before);
  const groups = ['accounts','roles','scopes','permissions','delegations','sessions'];
  assert.deepEqual(Object.keys(data), ['format','migrationLevel',...groups]);
  assert.equal(data.format, 'access-recovery/1');
  assert.ok(groups.every(key => /^[0-9a-f]{64}$/.test(data[key])));
  assert.ok(![manager.id, reader.id, 'synthetic', 'commercial.contracts.view'].some(text => before.includes(text)));
  compare(source, before);
  for (const input of ['', 'x'.repeat(4097), '{}', before + before, before.replace('access-recovery/1','access-recovery/2'),
    JSON.stringify({...data, migrationLevel:'other'}), JSON.stringify({...data, sessions:null}),
    JSON.stringify({...data, extra:true}), '{"format":"access-recovery/1",' + before.slice(1)]) {
    run(source, ['--compare'], input, 1);
  }
  run(source, ['--capture','--compare'], '', 1);

  let latest;
  await verifyRestoredArchive(source, 'Access before withdrawal', async older => {
    compare(older, before);
    // A withdrawal in the application alone must hold an older restore.
    await pool.query("update teams_user_links set status='Disabled' where employee_id=$1", [f.ownerId]);
    const afterTeamsWithdrawal = run(source, ['--capture']);
    compare(older, afterTeamsWithdrawal, ['accounts']);
    compare(source, afterTeamsWithdrawal);
    // No count changes in any of these five areas.
    await pool.query("update identity_provider_links set status='Disabled' where employee_id=$1", [f.ownerId]);
    await pool.query("update entra_group_role_mappings set active=false where group_id='synthetic-group'");
    await pool.query('update user_organization_scopes set active=false where user_id=$1', [denied.id]);
    await pool.query('update user_permission_grants set user_id=$1 where user_id=$2', [manager.id, denied.id]);
    await pool.query("update approval_delegations set status='Inactive' where delegator_id=$1", [f.ownerId]);
    compare(source, afterTeamsWithdrawal, groups.slice(0,5));
    await pool.query("select public.revoke_account_sessions($1,0,'Synthetic recovery withdrawal')", [reader.id]);
    latest = run(source, ['--capture']);
    compare(older, latest, groups);
  });
  await verifyRestoredArchive(source, 'Access after withdrawal', async current => {
    compare(current, latest);
    // Eligibility dates alone can change access even with active accounts.
    for (const [field, day] of [['joining_date','current_date + 1'], ['exit_date','current_date - 1']]) {
      await current.pool.query(`update employees set ${field}=${day} where id=$1`, [f.ownerId]);
      compare(current, latest, ['accounts']);
      await current.pool.query(`update employees set ${field}=null where id=$1`, [f.ownerId]);
      compare(current, latest);
    }
    const director = async () => (await current.pool.query(
      `select ${qualifiedDirectorSql('e')} is not null as qualifies from employees e where e.id=$1`, [f.ownerId])).rows[0].qualifies;
    assert.equal(await director(), false);
    const {rows:[worker]} = await current.pool.query('select department,designation from employees where id=$1', [f.ownerId]);
    for (const [department,designation] of [['Regional Leadership',worker.designation],[worker.department,'Director']]) {
      await current.pool.query('update employees set department=$2,designation=$3 where id=$1', [f.ownerId,department,designation]);
      assert.equal(await director(), true);
      compare(current, latest, ['accounts']);
    }
    await current.pool.query('update employees set department=$2,designation=$3 where id=$1',
      [f.ownerId,worker.department,worker.designation]);
    compare(current, latest);
    await current.pool.query("update users set status='Inactive' where id=$1", [reader.id]);
    compare(current, latest, ['accounts']);
    const inactive = run(current, ['--capture']);
    // Restore the same account fields through the application binding triggers.
    await current.pool.query('update users set employee_record_id=$1 where id=$2', [f.ownerId, reader.id]);
    await current.pool.query('update users set employee_record_id=null where id=$1', [reader.id]);
    const history = await current.pool.query('select generation from invoice_reviewer_link_changes where account_id=$1', [reader.id]);
    assert.equal(history.rowCount, 2);
    compare(current, inactive, ['accounts']);
  });

  const client = await pool.connect();
  const readerRole = 'recovery_' + randomBytes(8).toString('hex');
  try {
    await client.query('create role ' + readerRole + ' nologin');
    try {
      await client.query('grant usage on schema public to ' + readerRole);
      // Keep the synthetic operator away from password hashes and private employee fields.
      await client.query(`grant select on public.schema_migrations, public.identity_provider_links,
        public.roles, public.user_roles, public.entra_group_role_mappings,
        public.organizations, public.legal_entities, public.user_organization_scopes,
        public.country_directors, public.employee_country_director_map, public.organization_audit_grants,
        public.permission_definitions, public.role_permissions, public.user_permission_grants,
        public.permission_change_history, public.module_release_decisions, public.approval_delegations,
        public.canonical_delegations, public.canonical_delegation_revocations, public.canonical_delegation_bindings,
        public.canonical_delegation_decisions, public.invoice_delegation_bindings, public.invoice_delegated_decisions,
        public.commercial_delegation_bindings, public.commercial_delegated_decisions,
        public.commercial_review_delegation_bindings, public.deployment_session_policy,
        public.session_revocations to ${readerRole}`);
      await client.query(`grant select (id,employee_id,employee_record_id,entra_object_id,status,must_change_password)
        on public.users to ${readerRole}`);
      await client.query(`grant select (id,employee_id,organization_id,legal_entity_id,entra_object_id,status,
        joining_date,exit_date,designation,department,reporting_manager_id,primary_country_director_id) on public.employees to ${readerRole}`);
      await client.query(`grant select (id,employee_id,teams_user_id,teams_tenant_id,status,provenance_reference)
        on public.teams_user_links to ${readerRole}`);
      await client.query('grant select on public.invoice_reviewer_link_changes to ' + readerRole);
      await client.query('set role ' + readerRole);
      await assert.rejects(client.query('select password_hash from public.users limit 0'), {code:'42501'});
      await assert.rejects(client.query('select notes from public.employees limit 0'), {code:'42501'});
      assert.ok(JSON.stringify(await captureAccessRecovery(client)) === latest);
      await client.query('reset role');
      await client.query('revoke select (status) on public.teams_user_links from ' + readerRole);
      await client.query('set role ' + readerRole);
      await assert.rejects(captureAccessRecovery(client), {code:'42501'});
      await client.query('reset role');
      await client.query('grant select (status) on public.teams_user_links to ' + readerRole);
      await client.query('alter table user_permission_grants enable row level security');
      await client.query('set role ' + readerRole);
      await assert.rejects(captureAccessRecovery(client), /Incomplete access evidence/);
      await client.query('reset role');
      await client.query('revoke select (status) on public.users from ' + readerRole);
      await client.query('set role ' + readerRole);
      await assert.rejects(captureAccessRecovery(client), {code:'42501'});
    } finally {
      await client.query('reset role');
      await client.query('drop owned by ' + readerRole);
      await client.query('drop role ' + readerRole);
    }
  } finally {
    client.release();
  }
  await pool.query('alter table schema_migrations rename to missing_ledger');
  run(source, ['--compare'], latest, 1);
  await pool.query('alter table missing_ledger rename to schema_migrations');
  await pool.query('alter table identity_provider_links rename to retained_links');
  run(source, ['--capture'], '', 1);
  await pool.query('create view identity_provider_links as select * from retained_links where false');
  run(source, ['--compare'], latest, 1);
});
console.log('Access recovery passed archive comparison, six types of drift, restricted reads and invalid references.');
