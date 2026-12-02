import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {commercialFixture as fixture, withCommercialDraftingApi} from './support/commercial-drafting-test.mjs';

const hours = rows => rows.find(row => row.key === 'expectedWeeklyHours')?.value;
const settings = count => ({
  expectedWeeklyHours: count, utilizationThresholdHigh: 100, utilizationThresholdLow: 80, benchThreshold: 20,
});

await withCommercialDraftingApi(async ({pool, request, identities, actorId}) => {
  await pool.query(`insert into role_permissions(role_name,permission_key,enabled)
    values ('Admin','settings.manage',true),('Employee','settings.manage',false)
    on conflict(role_name,permission_key) do update set enabled=excluded.enabled`);
  const otherAdmin = {...identities.denied,role:'Admin'};
  await pool.query("insert into user_roles(user_id,role_id) select $1,id from roles where name='Admin'",[otherAdmin.id]);
  const save = (count, identity) => request('/api/settings', {method:'POST', body:settings(count), identity});
  assert.equal((await save(40)).status,200);
  assert.equal((await save(50,identities.reader)).status,403);

  const blocker = await pool.connect();
  let pending;
  try {
    await blocker.query('begin');
    await blocker.query('lock table system_settings in share mode');
    pending = Promise.allSettled([save(36),save(32,otherAdmin)]);
    const deadline = Date.now()+10000;
    for (;;) {
      const {rows:[{writers}]} = await blocker.query(`select count(distinct pid)::int as writers from pg_locks
        where relation='system_settings'::regclass and database=(select oid from pg_database where datname=current_database()) and not granted`);
      if (writers === 2) break;
      assert(Date.now()<deadline,'Both Settings API requests must be waiting to write');
      await delay(25);
    }
  } finally {
    try { await blocker.query('rollback'); } finally { blocker.release(); }
  }
  const replies = await pending;
  for (const [i,reply] of replies.entries()) {
    assert.equal(reply.status,'fulfilled');
    assert.equal(reply.value.status,200);
    assert.equal(hours(reply.value.body),[36,32][i]);
  }
  const audit = () => pool.query(`select old_value,new_value,user_id,active_role,source,organization_id,legal_entity_id
    from audit_logs where action='Update Settings' and entity_type='SystemSettings' and entity_id='system'`);
  const {rows} = await audit();
  assert.equal(rows.length,3);
  const changes = rows.filter(row => row.new_value.expectedWeeklyHours !== 40);
  const first = changes.find(row => hours(row.old_value) === 40);
  assert(first);
  const second = changes.find(row => row !== first);
  assert.equal(hours(second.old_value),first.new_value.expectedWeeklyHours);
  for (const row of rows) {
    assert.equal(row.user_id,row.new_value.expectedWeeklyHours === 32 ? otherAdmin.id : actorId);
    assert.equal(row.active_role,'Admin');
    assert.equal(row.source,'Web');
    assert.equal(row.organization_id,null);
    assert.equal(row.legal_entity_id,null);
  }
  for (const [path,entity,lockPrefix,fields] of [
    ['/api/catalogs/industries','CatalogItem','catalog-item',{}],
    ['/api/country-directors','CountryDirector','country-director',{region:'Synthetic region'}],
  ]) {
    const id = 'synthetic-concurrent-'+lockPrefix;
    const gate = await pool.connect();
    let saves;
    try {
      await gate.query('begin');
      await gate.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[lockPrefix+':'+id]);
      saves = Promise.allSettled([identities.manager,otherAdmin].map((identity,index) =>
        request(path,{method:'POST',identity,body:{id,...fields,name:'Synthetic revision '+index}})));
      const deadline = Date.now()+10000;
      for (;;) {
        const {rows:[{writers}]} = await gate.query(`select count(*)::int as writers from pg_locks
          where locktype='advisory' and not granted and database=(select oid from pg_database where datname=current_database())`);
        if (writers === 2) break;
        assert(Date.now()<deadline,'Both first-time saves must reach the serialization point');
        await delay(25);
      }
    } finally {
      try { await gate.query('rollback'); } finally { gate.release(); }
    }
    const responses = await saves;
    const {rows:events} = await pool.query('select action,user_id,old_value,new_value from audit_logs where entity_type=$1 and entity_id=$2',[entity,id]);
    assert.equal(events.length,2);
    const create = events.find(row => row.action.startsWith('Create '));
    const update = events.find(row => row.action.startsWith('Update '));
    assert.equal(create.old_value,null);
    assert.deepEqual(update.old_value,create.new_value);
    for (const [i,response] of responses.entries()) {
      assert.equal(response.status,'fulfilled');
      assert.equal(response.value.status,200);
      assert.equal(response.value.body.name,'Synthetic revision '+i);
      const event = events.find(row => row.user_id === [actorId,otherAdmin.id][i]);
      assert.deepEqual(event.new_value,response.value.body);
    }
  }
  const catalogPath='/api/v1/organization-setup/catalogs/department';
  const catalogCode='SYN-CATALOG-SUPERSESSION';
  const publishCatalog=(name,effectiveFrom,options={})=>request(options.path??catalogPath,{
    method:'POST',identity:options.identity,body:{code:catalogCode,name,effectiveFrom,...options.fields},
  });
  const original=await publishCatalog('Synthetic original department','2030-01-01');
  assert.equal(original.status,201,JSON.stringify(original.body));
  assert.equal((await publishCatalog('Synthetic unauthorized department','2030-02-01',{identity:identities.reader})).status,403);
  assert.equal((await publishCatalog('Synthetic out-of-scope department','2030-02-01',{fields:{legalEntityId:fixture.otherLegalEntityId}})).status,403);
  const storedCatalog=()=>pool.query(`select id,effective_to::text,active from organization_catalog_items
    where organization_id=$1 and legal_entity_id=$2 and catalog_type='department' and code=$3 order by effective_from`,
  [fixture.organizationId,fixture.legalEntityId,catalogCode]);
  const storedOriginal=(await storedCatalog()).rows;
  await pool.query(`create function refuse_catalog_close_audit() returns trigger language plpgsql as $$
    begin raise exception 'Synthetic catalog audit failure'; end $$;
    create trigger refuse_catalog_close_audit before insert on audit_logs for each row
    when (new.action='Close Superseded Catalog Version') execute function refuse_catalog_close_audit()`);
  assert.equal((await publishCatalog('Synthetic rolled back department','2030-02-01')).status,500);
  assert.deepEqual((await storedCatalog()).rows,storedOriginal);
  await pool.query('drop trigger refuse_catalog_close_audit on audit_logs');
  const catalogRace=await Promise.all([
    publishCatalog('Synthetic department from versioned API','2030-02-01'),
    publishCatalog('Synthetic department from compatibility API','2030-02-01',{path:'/api/organization-setup/catalogs/department'}),
  ]);
  assert.deepEqual(catalogRace.map(response=>response.status).sort(),[201,409],JSON.stringify(catalogRace.map(r=>r.body)));
  const successor=catalogRace.find(response=>response.status===201).body;
  assert.deepEqual((await storedCatalog()).rows,[{id:original.body.id,effective_to:'2030-01-31',active:true},
    {id:successor.id,effective_to:null,active:true}]);
  const catalogAudit=(await pool.query(`select action,entity_id,user_id,active_role,source,reason,operation_id,
    organization_id,legal_entity_id,old_value,new_value from audit_logs where entity_type='department' and entity_id=any($1::text[])`,
  [[original.body.id,successor.id]])).rows;
  assert.equal(catalogAudit.length,3);
  const closure=catalogAudit.find(row=>row.action==='Close Superseded Catalog Version');
  const creation=catalogAudit.find(row=>row.entity_id===successor.id);
  assert.equal(closure.entity_id,original.body.id);
  assert.deepEqual(closure.old_value,original.body);
  const {updated_at:updatedAt,...closedRecord}=closure.new_value;
  const {updated_at:originalUpdatedAt,...originalRecord}=original.body;
  assert.deepEqual({...closedRecord,effective_to:closedRecord.effective_to.slice(0,10)},{...originalRecord,effective_to:'2030-01-31'});
  assert.ok(updatedAt>=originalUpdatedAt);
  assert.equal(creation.action,'Create Catalog Item');
  assert.deepEqual(creation.new_value,successor);
  assert.ok(closure.operation_id);
  assert.equal(closure.operation_id,creation.operation_id);
  for(const row of [closure,creation]){
    assert.equal(row.user_id,actorId);
    assert.equal(row.active_role,'Admin');
    assert.equal(row.source,'Web');
    assert.equal(row.organization_id,fixture.organizationId);
    assert.equal(row.legal_entity_id,fixture.legalEntityId);
  }
  assert.equal(closure.reason,'New catalog version takes effect.');
  await pool.query(`insert into role_permissions(role_name,permission_key,enabled) values('Admin','audit.view',true)
    on conflict(role_name,permission_key) do update set enabled=true`);
  const scopedAudit=await request('/api/v1/audit-logs');
  assert.equal(scopedAudit.status,200,JSON.stringify(scopedAudit.body));
  assert.ok(scopedAudit.body.some(row=>row.entity_id===original.body.id
    && row.action===closure.action && row.operation_id===closure.operation_id));
  const otherScopeAudit=await request('/api/v1/audit-logs',{scope:{organizationId:fixture.organizationId,legalEntityId:fixture.otherLegalEntityId}});
  assert.equal(otherScopeAudit.status,403);

  const permissionKey='projects.view';
  await pool.query("insert into role_permissions(role_name,permission_key,enabled) values('Admin','permissions.manage',true) on conflict(role_name,permission_key) do update set enabled=true");
  await pool.query("delete from role_permissions where role_name='Employee' and permission_key=$1",[permissionKey]);
  const gate=await pool.connect();
  let permissionSaves;
  try {
    await gate.query('begin');
    const lockKey='workos:permission-administration';
    await gate.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[lockKey]);
    permissionSaves=Promise.allSettled([identities.manager,otherAdmin].map((identity,i)=>
      request('/api/permissions/roles/Employee',{method:'PATCH',identity,body:{permissionKey,enabled:i===0}})));
    const deadline=Date.now()+10000;
    for(;;){
      const {rows:[{writers}]}=await gate.query(`select count(*)::int as writers from pg_locks
        where locktype='advisory' and not granted and database=(select oid from pg_database where datname=current_database())
          and classid::bigint=((hashtextextended($1,0)>>32)&4294967295)
          and objid::bigint=(hashtextextended($1,0)&4294967295)`,[lockKey]);
      if(writers===2)break;
      assert(Date.now()<deadline,'Both permission saves must reach the same first-write boundary');
      await delay(25);
    }
  } finally {
    try {await gate.query('rollback');} finally {gate.release();}
  }
  for(const [i,reply] of (await permissionSaves).entries()){
    assert.equal(reply.status,'fulfilled');
    assert.equal(reply.value.status,200,JSON.stringify(reply.value.body));
    assert.equal(reply.value.body.enabled,i===0);
  }
  const permissionRows=(await pool.query(`select changed_by,old_value,new_value from permission_change_history
    where role_name='Employee' and permission_key=$1`,[permissionKey])).rows;
  const permissionEvents=(await pool.query(`select user_id,old_value,new_value from audit_logs
    where entity_type='RolePermission' and entity_id=$1`,['Employee:'+permissionKey])).rows;
  assert.equal(permissionRows.length,2);
  assert.equal(permissionEvents.length,2);
  const initial=permissionRows.find(row=>row.old_value===null);
  assert(initial,'One history entry must record the initial permission');
  const replacement=permissionRows.find(row=>row!==initial);
  assert.deepEqual(replacement.old_value,initial.new_value);
  const stored=(await pool.query("select * from role_permissions where role_name='Employee' and permission_key=$1",[permissionKey])).rows[0];
  assert.deepEqual(JSON.parse(JSON.stringify(stored)),replacement.new_value);
  for(const row of permissionRows){
    const event=permissionEvents.find(event=>event.user_id===row.changed_by);
    assert.deepEqual(event.old_value,row.old_value);
    assert.deepEqual(event.new_value,row.new_value);
  }
  await pool.query("alter table audit_logs add constraint reject_role_permission_audit check (action <> 'Update Role Permission') not valid");
  const rejected=await request('/api/permissions/roles/Employee',{
    method:'PATCH',body:{permissionKey,enabled:!stored.enabled},
  });
  assert.equal(rejected.status,500);
  const retained=await pool.query("select * from role_permissions where role_name='Employee' and permission_key=$1",[permissionKey]);
  assert.deepEqual(retained.rows,[stored]);
  const history=await pool.query("select count(*)::int as count from permission_change_history where role_name='Employee' and permission_key=$1",[permissionKey]);
  assert.equal(history.rows[0].count,2);
  const grantPath='/api/permissions/user-grants';
  const managerGrant = await request(grantPath, {
    method: 'POST', body: {userId: otherAdmin.id, permissionKey: 'permissions.manage'},
  });
  assert.equal(managerGrant.status, 200);
  for (const [path, options] of [
    ['/api/permissions/config', {}],
    ['/api/permissions/roles/Employee', {method:'PATCH', body:{permissionKey, enabled:true}}],
    [grantPath, {method:'POST', body:{userId:identities.reader.id, permissionKey}}],
    [grantPath+'/'+managerGrant.body.id, {method:'DELETE'}],
  ]) {
    const reply = await request(path, {...options, identity:identities.denied});
    assert.equal(reply.status, 403, 'The non-admin active role cannot administer permissions');
  }
  assert.equal((await request(grantPath+'/'+managerGrant.body.id, {method:'DELETE'})).status, 200);
  const target=identities.reader.id;
  const grantToReader=identity=>request(grantPath,{method:'POST',identity,body:{userId:target,permissionKey}});
  assert.equal((await grantToReader(identities.reader)).status,403);
  const results=await Promise.all([grantToReader(identities.manager),grantToReader(otherAdmin)]);
  for(const reply of results)assert.equal(reply.status,200,JSON.stringify(reply.body));
  const grant=results[0].body;
  assert.deepEqual(results[1].body,grant);
  const grantor=grant.granted_by;
  assert([actorId,otherAdmin.id].includes(grantor));
  const confirmer=grantor===actorId?otherAdmin:identities.manager;
  const grantEvents=async()=>(await pool.query(`select action,user_id,old_value,new_value from audit_logs
    where entity_type='UserPermissionGrant' and entity_id=$1`,[grant.id])).rows;
  const events=await grantEvents();
  assert.equal(events.length,2);
  assert.deepEqual(events.find(e=>e.action==='Grant User Permission'),{
    action:'Grant User Permission',user_id:grantor,old_value:null,new_value:grant,
  });
  assert.deepEqual(events.find(e=>e.action==='Confirm Existing User Permission'),{
    action:'Confirm Existing User Permission',user_id:confirmer.id,old_value:grant,new_value:grant,
  });
  const grantHistory=(await pool.query(`select changed_by,new_value from permission_change_history
    where change_type='UserGrant' and user_id=$1 and permission_key=$2`,[target,permissionKey])).rows;
  assert.deepEqual(grantHistory,[{changed_by:grantor,new_value:grant}]);
  assert.equal((await request(grantPath+'/'+grant.id,{method:'DELETE',identity:confirmer})).status,200);
  const reissued=await grantToReader(confirmer);
  assert.equal(reissued.status,200);
  assert.notEqual(reissued.body.id,grant.id);
  assert.equal(reissued.body.granted_by,confirmer.id);
  assert.deepEqual((await grantEvents()).find(e=>e.action==='Revoke User Permission').old_value,grant);
  await pool.query("alter table audit_logs add constraint reject_new_user_grant check (action <> 'Grant User Permission') not valid");
  assert.equal((await request(grantPath+'/'+reissued.body.id,{method:'DELETE',identity:confirmer})).status,200);
  assert.equal((await grantToReader(confirmer)).status,500);
  assert.equal((await pool.query('select id from user_permission_grants where user_id=$1 and permission_key=$2',[target,permissionKey])).rowCount,0);
  assert.equal((await pool.query("select id from permission_change_history where change_type='UserGrant' and user_id=$1 and permission_key=$2",[target,permissionKey])).rowCount,2);
  const authorityGate = await pool.connect();
  let queuedEdit;
  try {
    await authorityGate.query('begin');
    await authorityGate.query("select pg_advisory_xact_lock(hashtextextended('workos:permission-administration',0))");
    queuedEdit = grantToReader(otherAdmin);
    const deadline = Date.now() + 10000;
    for (;;) {
      const waiting = await authorityGate.query(`select 1 from pg_locks where not granted
        and pg_backend_pid() = any(pg_blocking_pids(pid)) and locktype='advisory'`);
      if (waiting.rowCount) break;
      assert(Date.now() < deadline, 'The authenticated permission edit must reach the transaction gate');
      await delay(25);
    }
    await authorityGate.query("delete from user_roles where user_id=$1 and role_id=(select id from roles where name='Admin')", [otherAdmin.id]);
    await authorityGate.query('commit');
  } finally {
    await authorityGate.query('rollback');
    authorityGate.release();
  }
  const deniedEdit = await queuedEdit;
  assert.equal(deniedEdit.status, 403);
  assert.equal(deniedEdit.body.code, 'IDENTITY_ADMINISTRATION_REQUIRED');
  assert.equal((await pool.query('select id from user_permission_grants where user_id=$1 and permission_key=$2',[target,permissionKey])).rowCount,0);
  const before = (await request('/api/settings')).body;
  assert.equal(hours(before),second.new_value.expectedWeeklyHours);
  await pool.query("alter table audit_logs add constraint simulate_audit_failure check (action <> 'Update Settings') not valid");
  assert.equal((await save(42)).status,500);
  assert.deepEqual((await request('/api/settings')).body,before);
  assert.equal((await audit()).rowCount,3);
});
console.log('Concurrent settings, catalog, role-permission and individual grant audit history, per-save responses and atomic rollback passed.');
