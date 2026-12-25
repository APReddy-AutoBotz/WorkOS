import assert from 'node:assert/strict';
import {seedDeliverySignals, verifyRecoveredSignals} from './support/recovered-delivery-signals.mjs';
import {verifyRestoredArchive} from './support/postgres-archive-recovery.mjs';
import {verifyConnectionBudget} from './support/database-capacity.mjs';
import {commercialFixture, migrateCommercialDatabase, seedCommercialIdentities, seedCommercialReferences,
  withCommercialApi, withCommercialDatabase, withCommercialMigrationsThrough} from './support/commercial-drafting-test.mjs';

import {runMigrations} from '../server/migration-runner.mjs';
import {randomBytes, randomUUID} from 'node:crypto';

async function readContractCreationEvidence(pool, id) {
  const {rows}=await pool.query(`
    select a.id,a.user_id,a.active_role,a.source,a.organization_id,a.legal_entity_id,a.operation_id,a.correlation_id,
      a.old_value,a.new_value,e.id as event_id,e.actor_id,e.active_role as event_role,e.operation_id as event_operation,
      e.correlation_id as event_correlation,e.before_value,e.after_value,e.reason as protected_reason
    from audit_logs a join commercial_draft_events e on e.id=a.new_value->>'commercialEventId'
      and (e.organization_id,e.legal_entity_id,e.entity_id,e.action)=(a.organization_id,a.legal_entity_id,a.entity_id,a.action)
    where a.module='Commercial Drafting' and a.entity_type='Contract' and a.action='Create Draft' and a.entity_id=$1`,[id]);
  assert.equal(rows.length,1);
  return rows[0];
}


// Compare the isolated restore with the last authorized state, not just with its own dump.
// Keep session hashes and account details out of assertion messages.
async function accessEvidence(pool, userId) {
  const {rows:[state]} = await pool.query(`
    select
      (select array_agg(id order by id) from user_permission_grants where user_id=$1) as personal,
      (select array_agg(id order by id) from permission_change_history where user_id=$1) as history,
      (select count(*)::int from session_revocations where user_id=$1) as logouts`, [userId]);
  return state;
}

async function assertSignedOut(request, session) {
  const replay = await request('/workspace', session);
  assert.equal(replay.status, 401);
  assert.equal(replay.body.error.code, 'SESSION_REVOKED');
}

async function verifyWithdrawal(source, identities, contractId, contract) {
  // A unique key shared only by the disposable APIs makes the session valid across restarts.
  // Keep both key and credential in memory and out of the evidence comparison.
  const sessionSecret = randomBytes(48).toString('base64url');
  const api = {...source, identities, sessionSecret};
  let session;
  const identity = identities.denied;
  const access = () => accessEvidence(source.pool, identity.id);
  let grantId;
  await withCommercialApi(api, async ({request, tokenFor}) => {
    assert.equal((await request('/workspace', {identity})).status, 403);
    const granted = await request('/api/permissions/user-grants', {
      method:'POST', body:{userId:identity.id, permissionKey:'commercial.contracts.view'},
    });
    assert.equal(granted.status, 200);
    grantId = granted.body.id;
    session = {authenticated:false, headers:{Authorization:'Bearer '+tokenFor(identity)}};
    assert.equal((await request('/workspace', session)).status, 200);
  });
  const before = await access();
  assert.deepEqual(before.personal, [grantId]);
  assert.equal(before.logouts, 0);
  await verifyRestoredArchive(source, 'Before access withdrawal', async earlier => {
    // Only the source accepts requests. Keep the older recovery database offline.
    await withCommercialApi(api, async ({request}) => {
      assert.equal((await request('/api/permissions/user-grants/'+grantId, {method:'DELETE'})).status, 200);
      assert.equal((await request('/workspace', session)).status, 403);
      assert.equal((await request('/api/auth/logout', {...session, method:'POST'})).status, 200);
      await assertSignedOut(request, session);
    });
    const latest = await access();
    assert.equal(latest.personal, null);
    assert.equal(latest.history.length, before.history.length + 1);
    assert.equal(latest.logouts, 1);
    assert.deepEqual(await readContractCreationEvidence(earlier.pool, contractId), contract);
    assert.deepEqual(await readContractCreationEvidence(source.pool, contractId), contract);
    const stale = await accessEvidence(earlier.pool, identity.id);
    assert.deepEqual(stale, before);
    assert.notDeepEqual(stale, latest, 'Do not reopen a restored database missing access withdrawals');
  });
  return {state:await access(), sessionSecret, session};
}

for (const historical082p of [false,true]) await withCommercialDatabase(async source => {
  if (historical082p) {
    await withCommercialMigrationsThrough('082p_wos06_retainer_credit',rootDir=>runMigrations({pool:source.pool,rootDir,logger:{log(){}}}));
  } else {
    await migrateCommercialDatabase(source.pool);
  }
  await seedCommercialReferences(source.pool);
  const identities = await seedCommercialIdentities(source.pool);
  const input = {
    number: 'SYN-RESTORE', name: 'Restore rehearsal', clientId: commercialFixture.clientId,
    model: 'time_and_materials', currency: 'GBP', value: '23456.7891',
    startsOn: '2020-01-01', effectiveFrom: '2020-01-01', endsOn: '2099-12-31',
    billingTerms: 'Synthetic terms', documents: [], reason: 'Exercise commercial backup recovery',
  };
  let contractId;
  await withCommercialApi({...source, identities}, async ({request}) => {
    const saved = await request('/contracts', {method:'POST', body:input});
    assert.equal(saved.status,201);
    contractId = saved.body.id;
  });
  const sourceEvidence = await readContractCreationEvidence(source.pool,contractId);
  const withdrawal = historical082p ? null : await verifyWithdrawal(source, identities, contractId, sourceEvidence);
  const sampled = await seedDeliverySignals(source.pool);
  const profile = {skills:[{skill:'Synthetic recovery skill',proficiency:'Experienced'}],certifications:[],availabilityNote:null};
  if (historical082p) {
    await source.pool.query(`insert into workforce_capability_versions(id,organization_id,legal_entity_id,employee_id,sequence,contract_version,
      profile,actor_id,active_role,source,reason) values($1,$2,$3,$4,1,'workforce-capabilities/1',$5,$6,'Admin','Web','Synthetic historical archive')`,
      [randomUUID(),commercialFixture.organizationId,commercialFixture.legalEntityId,commercialFixture.ownerId,profile,identities.manager.id]);
  }
  await verifyRestoredArchive(source,historical082p ? '082p archive recovery' : 'Commercial contract recovery',async target => {
    if (withdrawal) assert.deepEqual(await accessEvidence(target.pool, identities.denied.id), withdrawal.state);
    await verifyConnectionBudget(target);
    await verifyRecoveredSignals(target.pool, sampled);
    assert.deepEqual(await readContractCreationEvidence(target.pool,contractId),sourceEvidence);
    await target.pool.query(`insert into user_permission_grants(user_id,permission_key)
      select $1,unnest($2::text[]) on conflict do nothing`,[identities.reader.id,['audit.view','reports.export']]);
    await withCommercialApi({...target, identities, sessionSecret:withdrawal?.sessionSecret}, async ({request}) => {
      if (withdrawal) await assertSignedOut(request, withdrawal.session);
      if (historical082p) assert.deepEqual((await target.pool.query('select profile from workforce_capability_versions')).rows,[{profile}]);
      const read = await request('/contracts/'+contractId,{identity:identities.reader});
      assert.equal(read.status,200);
      assert.equal(read.body.versions[0].value,input.value);
      // The same reader in a new session must authenticate but lack the withdrawn permission.
      assert.equal((await request('/workspace',{identity:identities.denied})).status,403);
      assert.equal((await request('/workspace',{identity:identities.reader,scope:{
        organizationId:commercialFixture.organizationId,legalEntityId:commercialFixture.otherLegalEntityId,
      }})).status,403);
      const postRestore = {...input,number:'SYN-RECOVERED',name:'After recovery',reason:'Synthetic post-restore reason'};
      const created = await request('/contracts', {method:'POST',body:postRestore});
      assert.equal(created.status, 201);
      assert.notEqual(created.body.id, contractId);
      const audit=await readContractCreationEvidence(target.pool,created.body.id);
      assert.deepEqual([audit.user_id,audit.actor_id,audit.active_role,audit.event_role,audit.source,
        audit.organization_id,audit.legal_entity_id],
        [identities.manager.id,identities.manager.id,identities.manager.role,identities.manager.role,'Web',
          commercialFixture.organizationId,commercialFixture.legalEntityId]);
      const operation=created.response.headers.get('x-operation-id'),correlation=created.response.headers.get('x-correlation-id');
      assert.ok(operation && correlation);
      assert.deepEqual([audit.operation_id,audit.event_operation,audit.correlation_id,audit.event_correlation],
        [operation,operation,correlation,correlation]);
      assert.equal(audit.old_value,null);
      assert.equal(audit.before_value,null);
      assert.deepEqual(audit.new_value,{commercialEventId:audit.event_id,snapshot:'after'});
      assert.deepEqual(audit.after_value,created.body);
      assert.equal(audit.protected_reason,postRestore.reason);

      const history=await request('/api/v1/audit-logs',{identity:identities.reader});
      assert.equal(history.status,200);
      const rows=history.body.filter(row=>[sourceEvidence.id,audit.id].includes(row.id));
      assert.equal(rows.length,2);
      assert.deepEqual(rows.find(row=>row.id===audit.id).new_value,audit.new_value);
      assert.equal((await request('/api/v1/audit-logs',{identity:identities.denied})).status,403);
      const csv=await request('/api/v1/audit-logs/export',{method:'POST',identity:identities.reader,body:{rowIds:rows.map(row=>row.id)}});
      assert.equal(csv.status,200);
      assert.equal(csv.body.recordCount,2);
      assert.ok(csv.body.csv.includes(created.body.id));
      for (const content of [JSON.stringify(rows),csv.body.csv]) {
        assert(!content.includes(postRestore.value));
        assert(!content.includes(postRestore.reason));
      }
    });
  },{historical082p,checkHistoricalMismatch:!historical082p});
});
