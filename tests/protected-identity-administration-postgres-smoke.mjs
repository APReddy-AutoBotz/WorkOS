import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {randomBytes,randomUUID} from 'node:crypto';
const initialPassword = randomBytes(24).toString('base64url').concat('Aa!9');
const replacementPassword = randomBytes(24).toString('base64url').concat('Aa!9');
import {commercialFixture as fixture, withCommercialDatabase, migrateCommercialDatabase, seedCommercialIdentities, seedCommercialReferences, withCommercialApi} from './support/commercial-drafting-test.mjs';

async function verifyCommercialOptIns(pool, request, identities, userId, previewFor, registry) {
  const delivery = 'commercial.invoice_export.deliver';
  const fixedCost = 'commercial.fixed_fee_cost.view';
  const registered = (await pool.query(
    "select permission_key from permission_definitions where permission_key like 'commercial.%' and module='Commercial' and not protected order by permission_key"
  )).rows.map(row => row.permission_key);
  const commercial = registry.permissions.filter(row => row.key.startsWith('commercial.'));
  const missing = registered.filter(key => !commercial.some(row => row.key === key));
  assert.equal(missing.length,0,'Commercial permissions omitted from settings: '+missing.join(', '));
  assert.equal(new Set(commercial.map(row => row.key)).size,commercial.length);
  const additions = commercial.filter(row => row.optIn);
  assert.equal(additions.length,38);
  assert.ok(additions.every(row => !row.protected && row.module === 'Commercial' && row.label && row.description));
  const keys = additions.map(row => row.key);
  assert.ok(keys.includes(delivery) && keys.includes(fixedCost));
  assert.equal(registry.role_permissions.some(row => row.enabled && keys.includes(row.permission_key)),false);
  for (const role of ['Employee','Admin']) {
    assert.equal((await previewFor(role)).body.permissions.some(key => keys.includes(key)),false);
  }

  const patch = (permissionKey,enabled,identity=identities.manager) =>
    request('/api/permissions/roles/Employee',{method:'PATCH',body:{permissionKey,enabled},identity});
  const grant = (permissionKey,identity=identities.manager) =>
    request('/api/permissions/user-grants',{method:'POST',body:{userId,permissionKey},identity});
  const revoke = id => request('/api/permissions/user-grants/'+id,{method:'DELETE'});
  assert.equal((await patch(delivery,true,identities.reader)).status,403);
  assert.equal((await grant(delivery,identities.reader)).status,403);
  const unknown = 'commercial.synthetic.unreviewed';
  await pool.query("insert into permission_definitions(permission_key,module,label,description,protected) values($1,'Commercial','Synthetic','Unreviewed',false)",[unknown]);
  const unavailable = async key => {
    const config = (await request('/api/permissions/config')).body;
    assert.ok(config.previewPermissionKeys.includes(key));
    assert.ok(!config.permissions.some(row => row.key === key));
    assert.equal((await patch(key,true)).status,400);
    assert.equal((await grant(key)).status,400);
  };
  await unavailable(unknown);
  await pool.query("update permission_definitions set protected=true where permission_key=$1",[delivery]);
  await unavailable(delivery);
  await pool.query("update permission_definitions set protected=false,module='Synthetic' where permission_key=$1",[delivery]);
  await unavailable(delivery);
  await pool.query("update permission_definitions set module='Commercial' where permission_key=$1",[delivery]);
  assert.equal((await patch(delivery,true)).status,200);
  assert.ok((await previewFor('Employee')).body.permissions.includes(delivery));
  assert.ok(!(await previewFor('Admin')).body.permissions.includes(delivery));
  assert.equal((await patch(delivery,false)).status,200);
  assert.ok(!(await previewFor('Employee')).body.permissions.includes(delivery));

  const saved = await grant(fixedCost);
  assert.equal(saved.status,200);
  assert.ok(saved.body.id);
  assert.equal((await grant(fixedCost)).body.id,saved.body.id);
  for (const role of ['Employee','Admin']) assert.ok((await previewFor(role)).body.permissions.includes(fixedCost));
  assert.equal((await revoke(saved.body.id)).status,200);
  assert.ok(!(await previewFor('Employee')).body.permissions.includes(fixedCost));
  const history = (await pool.query(
    'select * from permission_change_history where permission_key=any($1::text[]) order by created_at,id',
    [[unknown,delivery,fixedCost]]
  )).rows;
  assert.deepEqual(history.map(row => row.change_type),['RolePermission','RolePermission','UserGrant','UserGrantRevoked']);
  assert.ok(history.every(row => row.changed_by === identities.manager.id && row.active_role === 'Admin'));
  assert.equal(history[0].new_value.enabled,true);
  assert.equal(history[1].old_value.enabled,true);
  assert.equal(history[1].new_value.enabled,false);
  assert.equal(history[2].new_value.id,history[3].old_value.id);
  console.log('38 commercial opt-ins verified. No default grants. Role, individual, replay, revoke, registry and authority checks passed.');
}

async function verifyRoleScopedPreview(pool, request, identities) {
  const userId = randomUUID();
  const target = {id:userId, username:'synthetic-permission-preview'};
  const grantKey = 'commercial.clients.view';
  const registry=await request('/api/permissions/config');
  assert.equal(registry.status,200);
  assert.ok(registry.body.previewPermissionKeys.includes('commercial.fixed_fee_cost.view'));
  assert.ok(registry.body.previewPermissionKeys.includes('releases.manage'));
  assert.deepEqual(registry.body.previewPermissionKeys,(await pool.query(
    'select permission_key from permission_definitions order by permission_key')).rows.map(row=>row.permission_key));
  const previewFor = (role, options={}, id=userId) =>
    request('/api/permissions/users/' + id + '/preview?' + new URLSearchParams({role}), options);
  await pool.query("insert into users(id,username,email,status) values ($1,$2,'access-preview@example.test','Active')",
    [userId,target.username]);
  await pool.query("insert into user_roles(user_id,role_id) select $1,id from roles where name in ('Admin','Employee')",
    [userId]);
  await pool.query("insert into user_organization_scopes(user_id,organization_id,legal_entity_id,active) values ($1,$2,$3,true)",
    [userId,fixture.organizationId,fixture.legalEntityId]);
  await verifyCommercialOptIns(pool,request,identities,userId,previewFor,registry.body);
  await pool.query('insert into user_permission_grants(user_id,permission_key) values ($1,$2)',[userId,grantKey]);
  for (const role of ['Admin','Employee']) {
    const preview = await previewFor(role);
    assert.equal(preview.status,200,JSON.stringify(preview.body));
    assert.equal(preview.response.headers.get('cache-control'),'no-store');
    assert.deepEqual([preview.body.userId,preview.body.role],[userId,role]);
    assert.deepEqual([preview.body.organizationId,preview.body.legalEntityId],[fixture.organizationId,fixture.legalEntityId]);
    const session = await request('/api/auth/me',{identity:{...target,role}});
    assert.equal(session.status,200,JSON.stringify(session.body));
    assert.deepEqual(preview.body.permissions,[...session.body.permissions].sort());
    assert.equal(preview.body.permissions.includes('permissions.manage'),role==='Admin');
    assert.equal(preview.body.permissions.includes(grantKey),true);
  }
  assert.equal((await previewFor('Employee',{identity:identities.reader})).status,403);
  assert.equal((await previewFor('TeamLead')).status,404);
  assert.equal((await previewFor('Everyone')).status,400);
  assert.equal((await previewFor('Employee',{},'invalid-id')).status,400);

  const otherScope = {organizationId:fixture.organizationId,legalEntityId:fixture.otherLegalEntityId};
  await pool.query('insert into user_organization_scopes(user_id,organization_id,legal_entity_id,active) values($1,$2,$3,true)',
    [identities.manager.id,otherScope.organizationId,otherScope.legalEntityId]);
  assert.equal((await previewFor('Employee',{scope:otherScope})).status,404);
  await pool.query('delete from user_organization_scopes where user_id=$1 and organization_id=$2 and legal_entity_id=$3',
    [identities.manager.id,otherScope.organizationId,otherScope.legalEntityId]);

  await pool.query('insert into organization_audit_grants(organization_id,user_id,granted_by_active_role) values ($1,$2,$3)',
    [fixture.otherOrganizationId,userId,'Admin']);
  const localAudit = await previewFor('Employee');
  assert.equal(localAudit.status,200);
  assert(!localAudit.body.permissions.includes('audit.organization.view'));
  const foreignScope = {organizationId:fixture.otherOrganizationId,legalEntityId:fixture.foreignLegalEntityId};
  await pool.query('insert into user_organization_scopes(user_id,organization_id,legal_entity_id,active) select unnest($1::uuid[]),$2,$3,true',
    [[identities.manager.id,userId],foreignScope.organizationId,foreignScope.legalEntityId]);
  const foreignAudit = await previewFor('Employee',{scope:foreignScope});
  assert.equal(foreignAudit.status,200);
  assert.equal(foreignAudit.body.organizationId,foreignScope.organizationId);
  assert.equal(foreignAudit.body.legalEntityId,foreignScope.legalEntityId);
  assert(foreignAudit.body.permissions.includes('audit.organization.view'));
  await pool.query('delete from user_organization_scopes where user_id=$1 and organization_id=$2 and legal_entity_id=$3',
    [identities.manager.id,foreignScope.organizationId,foreignScope.legalEntityId]);

  await pool.query('delete from user_permission_grants where user_id=$1 and permission_key=$2',[userId,grantKey]);
  const afterRevocation = await previewFor('Employee');
  assert.equal(afterRevocation.status,200);
  assert(!afterRevocation.body.permissions.includes(grantKey));
  await pool.query("update users set status='Inactive' where id=$1",[userId]);
  assert.equal((await previewFor('Employee')).status,404);
}

async function verifyImportedRoleAudit(pool, request, identities) {
  const code = 'SYN-IMPORT-ROLES';
  const profile = {employee_id:code,name:'Synthetic role review worker',email:'import-roles@example.test',
    designation:'Analyst',department:'Delivery',country:'US',primary_country_director_id:'director-commercial'};
  const created = await request('/api/employees',{method:'POST',body:{...profile,initial_password:initialPassword}});
  assert.equal(created.status,200,JSON.stringify(created.body));
  const {rows:[account]} = await pool.query('select id from users where employee_record_id=$1',[created.body.id]);
  const history = async () => (await pool.query(`select old_value,new_value,source,source_identifier,import_batch_id,
    import_processing_result,user_id,active_role,operation_id,correlation_id,organization_id,legal_entity_id
    from audit_logs where action='Assign User Roles' and entity_type='User' and entity_id=$1 order by created_at,id`,[account.id])).rows;
  const roles = async () => (await pool.query(`select r.name from user_roles ur join roles r on r.id=ur.role_id
    where ur.user_id=$1 order by r.name`,[account.id])).rows.map(row=>row.name);
  const verify = async (reply,before,after) => {
    assert.equal(reply.status,200,JSON.stringify(reply.body));
    const [row] = (await history()).filter(entry=>entry.operation_id===reply.response.headers.get('x-operation-id'));
    assert.ok(row,'the role assignment must be attributable to the accepted operation');
    assert.equal(row.correlation_id,reply.response.headers.get('x-correlation-id'));
    assert.deepEqual([row.user_id,row.active_role,row.organization_id,row.legal_entity_id],
      [identities.manager.id,identities.manager.role,fixture.organizationId,fixture.legalEntityId]);
    assert.deepEqual([row.source,row.source_identifier,row.import_batch_id,row.import_processing_result],
      reply.body.log ? ['Employee Master CSV',code,reply.body.log.id,'Success'] : ['Web',null,null,null]);
    assert.deepEqual([row.old_value,row.new_value],[{roles:before},{roles:after}]);
    assert.deepEqual(await roles(),after);
  };
  const apply = (versioned,requestedRoles,{identity=identities.manager,key=randomUUID(),dryRun=false}={}) =>
    request(versioned?'/api/v1/imports/employees/apply':'/api/imports/employees/apply',{method:'POST',identity,
      headers:{'Idempotency-Key':key},body:{fileName:'Employee Master import.csv',rows:[{employeeId:code,name:profile.name,
        email:profile.email,primaryCountryDirectorId:profile.primary_country_director_id,roles:requestedRoles}],
      ...(versioned?{schemaVersion:'employee-master/1',dryRun}:{})}});
  await verify(created,[],['Employee']);
  await verify(await apply(false,'Employee|Admin'),['Employee'],['Admin','Employee']);
  const prior = await history();
  assert.equal((await apply(false,'Admin|Employee')).status,200);
  assert.equal((await apply(true,undefined)).status,200);
  assert.equal((await apply(true,'Employee',{dryRun:true})).status,200);
  assert.equal((await apply(true,'Employee',{identity:identities.reader})).status,403);
  assert.deepEqual(await history(),prior);
  assert.deepEqual(await roles(),['Admin','Employee']);
  const key = randomUUID();
  await pool.query(`create function refuse_import_role_audit() returns trigger language plpgsql as $$
    begin raise exception 'Synthetic role evidence unavailable'; end $$;
    create trigger refuse_import_role_audit before insert on audit_logs for each row
    when (new.action='Assign User Roles' and new.source='Employee Master CSV') execute function refuse_import_role_audit()`);
  const failed = await apply(true,'Employee',{key});
  assert.equal(failed.status,500);
  assert.deepEqual(await roles(),['Admin','Employee']);
  assert.deepEqual(await history(),prior);
  assert.equal((await pool.query('select 1 from import_export_idempotency where idempotency_key=$1',[key])).rowCount,0);
  await pool.query('drop trigger refuse_import_role_audit on audit_logs; drop function refuse_import_role_audit()');
  const replies = await Promise.all([apply(true,'Employee',{key}),apply(true,'Employee',{key})]);
  assert.deepEqual(replies.map(reply=>reply.status),[200,200]);
  assert.deepEqual(replies.map(reply=>reply.body.replayed).sort(),[false,true]);
  assert.equal(replies[0].body.log.id,replies[1].body.log.id);
  await verify(replies.find(reply=>!reply.body.replayed),['Admin','Employee'],['Employee']);
  assert.equal((await history()).length,3);
}

async function verifyWorkerIdentityBindingAudit(pool, request, identities) {
  const code = 'SYN-WORKER-BINDING';
  const profile = {employee_id:code, name:'Synthetic binding worker', email:'worker-binding@example.test',
    designation:'Analyst', department:'Delivery', country:'US', primary_country_director_id:'director-commercial'};
  const save = (body, identity=identities.manager) => request('/api/employees',{method:'POST',identity,body:{...profile,...body}});
  const subjects = ['synthetic-worker-first','synthetic-worker-second','synthetic-worker-third','synthetic-worker-refused'];
  const created = await save({initial_password:initialPassword,entra_object_id:subjects[0]});
  assert.equal(created.status,200,JSON.stringify(created.body));
  const employee = created.body.id;
  const readState = async () => (await pool.query(`select l.provenance_reference,l.status,l.provider_subject,
    e.entra_object_id as employee_subject,u.entra_object_id as user_subject from employees e
    join users u on u.employee_record_id=e.id join identity_provider_links l on l.employee_id=e.id and l.provider='entra'
    where e.id=$1`,[employee])).rows[0];
  const reference = (await readState()).provenance_reference;
  const readHistory = async () => (await pool.query(`select user_id,active_role,source,source_identifier,organization_id,legal_entity_id,
    correlation_id,operation_id,import_batch_id,import_processing_result,old_value,new_value
    from audit_logs where entity_type='IdentityProviderLink' and entity_id=$1 and action='Set Worker Identity Binding' order by created_at,id`,[reference])).rows;
  const verify = async (reply,index,batch=null) => {
    assert.equal(reply.status,200,JSON.stringify(reply.body));
    const history = await readHistory();
    assert.equal(history.length,index+1);
    const row = history[index];
    assert.deepEqual([row.user_id,row.active_role,row.organization_id,row.legal_entity_id],
      [identities.manager.id,identities.manager.role,fixture.organizationId,fixture.legalEntityId]);
    assert.deepEqual([row.operation_id,row.correlation_id],[reply.response.headers.get('x-operation-id'),reply.response.headers.get('x-correlation-id')]);
    assert.deepEqual([row.source,row.source_identifier,row.import_batch_id,row.import_processing_result],
      batch ? ['Employee Master CSV',code,batch,'Success'] : ['Web',reference,null,null]);
    assert.deepEqual(row.old_value,{status:index ? 'Linked' : null,hasEmployeeSubject:index>0,hasUserSubject:index>0});
    assert.deepEqual(row.new_value,{status:'Linked',hasEmployeeSubject:true,hasUserSubject:true,providerIdentifierChanged:true});
    const state = await readState();
    assert.deepEqual([state.provider_subject,state.employee_subject,state.user_subject],Array(3).fill(subjects[index]));
  };
  await verify(created,0);
  assert.equal((await save({entra_object_id:subjects[0]})).status,200);
  assert.equal((await save({entra_object_id:subjects[1]},identities.reader)).status,403);
  assert.equal((await readHistory()).length,1);
  const apply = (versioned,subject,key) => request(versioned?'/api/v1/imports/employees/apply':'/api/imports/employees/apply',{
    method:'POST',headers:{'Idempotency-Key':key},body:{fileName:'synthetic-worker-binding.csv',
      rows:[{employeeId:code,name:profile.name,email:profile.email,primaryCountryDirectorId:profile.primary_country_director_id,entraObjectId:subject}],
      ...(versioned?{schemaVersion:'employee-master/1',dryRun:false}:{})},
  });
  const legacy = await apply(false,subjects[1],randomUUID());
  await verify(legacy,1,legacy.body.log?.id);
  const key = randomUUID();
  const versioned = await apply(true,subjects[2],key);
  await verify(versioned,2,versioned.body.log?.id);
  const committed = await readHistory();
  const replay = await apply(true,subjects[2],key);
  assert.equal(replay.body.replayed,true);
  assert.equal(replay.body.log.id,versioned.body.log.id);
  await pool.query(`create function reject_worker_binding_audit() returns trigger language plpgsql as $$
    begin raise exception 'Synthetic worker binding audit unavailable'; end $$;
    create trigger reject_worker_binding_audit before insert on audit_logs for each row
    when (new.action='Set Worker Identity Binding') execute function reject_worker_binding_audit()`);
  assert.equal((await save({entra_object_id:subjects[3]})).status,500);
  assert.equal((await apply(true,subjects[3],randomUUID())).status,500);
  assert.deepEqual(await readHistory(),committed);
  const retained = await readState();
  assert.deepEqual([retained.provider_subject,retained.employee_subject,retained.user_subject],Array(3).fill(subjects[2]));
  const evidence = (await pool.query(`select old_value,new_value from audit_logs where entity_id in ($1,$2)`,[employee,reference])).rows;
  for (const subject of subjects) assert.ok(!JSON.stringify(evidence).includes(subject),'Worker profile and link audit exclude provider subjects');
  await pool.query('drop trigger reject_worker_binding_audit on audit_logs; drop function reject_worker_binding_audit()');
}

async function verifyDirectorScopeAudit(pool, request, actor) {
  const primary = 'director-commercial';
  const additional = ['director-synthetic-a','director-synthetic-z'];
  for (const id of additional) {
    await pool.query('insert into country_directors(id,name,region) values($1,$2,$3)', [id,'Synthetic additional director','Synthetic region']);
  }
  const profile = {employee_id:'SYN-DIRECTOR-AUDIT',name:'Synthetic scope subject',email:'director-audit@example.test',
    designation:'Analyst',department:'Delivery',country:'US',primary_country_director_id:primary};
  const save = (body, authenticated = true) => request('/api/employees',{method:'POST',body,authenticated});
  const created = await save({...profile,initial_password:initialPassword,mapped_country_director_ids:[additional[1],additional[0],additional[1]]});
  assert.equal(created.status,200,JSON.stringify(created.body));
  assert.deepEqual(created.body.mapped_country_director_ids,[primary,additional[1],additional[0]]);
  const employeeId = created.body.id;
  const auditRows = async () => (await pool.query(`select old_value,new_value,source,user_id,active_role,operation_id,correlation_id,
    organization_id,legal_entity_id,import_batch_id,source_identifier from audit_logs
    where entity_type='Employee' and entity_id=$1 and action in ('Create Employee','Update Employee','Import Update Employee')`,[employeeId])).rows;
  const persisted = async () => (await pool.query(`select country_director_id from employee_country_director_map
    where employee_id=$1 order by country_director_id`,[employeeId])).rows.map(row => row.country_director_id);
  const checkReceipt = async (response, before, after, source='Web') => {
    assert.equal(response.status,200,JSON.stringify(response.body));
    const [receipt,...duplicates] = (await auditRows()).filter(row=>row.operation_id===response.response.headers.get('x-operation-id'));
    assert.deepEqual(duplicates,[]);
    assert.deepEqual(receipt.old_value?.mapped_country_director_ids??null,before);
    assert.deepEqual(receipt.new_value.mapped_country_director_ids,after);
    assert.deepEqual([receipt.user_id,receipt.active_role,receipt.source,receipt.organization_id,receipt.legal_entity_id,receipt.correlation_id],
      [actor.id,'Admin',source,fixture.organizationId,fixture.legalEntityId,response.response.headers.get('x-correlation-id')]);
    if (source==='Employee Master CSV') {
      assert.ok(receipt.import_batch_id);
      assert.equal(receipt.source_identifier,profile.employee_id);
    }
    assert.deepEqual(await persisted(),after);
  };
  await checkReceipt(created,null,[primary,...additional]);
  const update = {...profile,id:employeeId,mapped_country_director_ids:[additional[0]]};
  assert.equal((await save(update,false)).status,401);
  assert.equal((await auditRows()).length,1);
  await checkReceipt(await save(update),[primary,...additional],[primary,additional[0]]);

  const importRow = {employeeId:profile.employee_id,name:profile.name,email:profile.email,designation:profile.designation,
    department:profile.department,country:profile.country,primaryCountryDirectorId:primary,mappedCountryDirectorIds:[additional[1]]};
  const legacy = () => request('/api/imports/employees/apply',{method:'POST',body:{fileName:'synthetic-director-scope.csv',rows:[importRow]}});
  await pool.query(`create function refuse_synthetic_director_audit() returns trigger language plpgsql as $$
    begin raise exception 'Synthetic director scope audit failure'; end $$;
    create trigger refuse_synthetic_director_audit before insert on audit_logs for each row
    when (new.action='Import Update Employee') execute function refuse_synthetic_director_audit()`);
  try {
    assert.equal((await legacy()).status,500);
    assert.deepEqual(await persisted(),[primary,additional[0]]);
    assert.equal((await auditRows()).length,2);
  } finally { await pool.query('drop trigger refuse_synthetic_director_audit on audit_logs; drop function refuse_synthetic_director_audit()'); }
  await checkReceipt(await legacy(),[primary,additional[0]],[primary,additional[1]],'Employee Master CSV');
  const key = randomUUID();
  const versioned = () => request('/api/v1/imports/employees/apply',{method:'POST',headers:{'Idempotency-Key':key},
    body:{fileName:'synthetic-director-scope.csv',schemaVersion:'employee-master/1',dryRun:false,
      rows:[{...importRow,mappedCountryDirectorIds:[]}]}});
  await checkReceipt(await versioned(),[primary,additional[1]],[primary],'Employee Master CSV');
  const replay = await versioned();
  assert.equal(replay.status,200,JSON.stringify(replay.body));
  assert.equal(replay.body.replayed,true);
  assert.equal((await auditRows()).length,4);
}

async function verifyWorkerHistoryAudit(pool,request,actor){
  const {today,yesterday,beforeYesterday}=(await pool.query(`select (now() at time zone 'UTC')::date::text today,
    ((now() at time zone 'UTC')::date-1)::text yesterday,
    ((now() at time zone 'UTC')::date-2)::text "beforeYesterday"`)).rows[0];
  const start='2020-01-01';
  const save=body=>request('/api/employees',{method:'POST',body});
  const readHistory=async id=>(await pool.query(`select id::text id,status,effective_from::text effective_from,effective_to::text effective_to
    from worker_history where employee_id=$1 order by worker_history.effective_from`,[id])).rows;
  const readClosures=async id=>(await pool.query(`select id,old_value,new_value,reason,source,user_id,active_role,operation_id,
    organization_id,legal_entity_id,import_batch_id,source_identifier,import_processing_result
    from audit_logs where entity_id=$1 and action='Close Superseded Worker History' order by created_at,id`,[id])).rows;
  const readAccessAudit = async id => (await pool.query(`select a.old_value,a.new_value,a.reason,a.source,a.user_id,a.active_role,
    a.operation_id,a.correlation_id,a.organization_id,a.legal_entity_id,a.import_batch_id,a.source_identifier,a.import_processing_result
    from audit_logs a join users u on a.entity_type='User' and a.entity_id=u.id::text
    where u.employee_record_id=$1 and a.action='Synchronize Worker Account Access' order by a.created_at,a.id`,[id])).rows;
  const readIdentity=async id=>(await pool.query(`select e.status employee_status,p.lifecycle_status,u.status user_status,s.active
    from employees e join worker_profiles p on p.employee_id=e.id join users u on u.employee_record_id=e.id
    join user_organization_scopes s on s.user_id=u.id and s.organization_id=e.organization_id and s.legal_entity_id=e.legal_entity_id
    where e.id=$1`,[id])).rows[0];
  const verifyInitialAccess=async (id,response,source='Web',batchId=null,sourceIdentifier=null)=>{
    const rows=await readAccessAudit(id);
    assert.equal(rows.length,1,'creating a linked account must record its initial legal-entity access');
    const [audit]=rows;
    const identity=await readIdentity(id);
    assert.equal(audit.old_value,null);
    assert.deepEqual(audit.new_value,{employee_id:id,status:identity.user_status,scope_active:identity.active});
    assert.deepEqual([audit.source,audit.user_id,audit.active_role,audit.organization_id,audit.legal_entity_id],
      [source,actor.id,actor.role,fixture.organizationId,fixture.legalEntityId]);
    assert.deepEqual([audit.operation_id,audit.correlation_id],[response.headers.get('x-operation-id'),response.headers.get('x-correlation-id')]);
    assert.deepEqual([audit.import_batch_id,audit.source_identifier,audit.import_processing_result],
      [batchId,sourceIdentifier,batchId?'Success':null]);
    const origin=source==='Employee Master CSV'?'Employee Master import':'employee save';
    assert.equal(audit.reason,'Provisioned worker account through '+origin);
    return audit;
  };
  const create=async suffix=>{
    const body={employee_id:'SYN-AUDIT-'+suffix,name:'Synthetic lifecycle '+suffix,email:`lifecycle-${suffix.toLowerCase()}@example.test`,
      designation:'Analyst',department:'Delivery',country:'US',primary_country_director_id:'director-commercial',joining_date:start,status:'Active'};
    const created=await save({...body,initial_password:initialPassword});
    assert.equal(created.status,200);
    await verifyInitialAccess(created.body.id,created.response);
    const history=(await readHistory(created.body.id))[0];
    assert.equal(history.effective_from,start);
    return {...body,id:created.body.id,initialHistory:history};
  };
  const verify=async(worker,prior,endDate,action,source='Web')=>{
    const closed={...prior,effective_to:endDate};
    const closure=(await readClosures(worker.id)).find(row=>row.old_value.id===prior.id);
    assert.ok(closure);
    assert.deepEqual(closure.old_value,{...prior,effective_to:null});
    assert.deepEqual(closure.new_value,closed);
    assert.ok(closure.operation_id);
    assert.equal(closure.source,source);
    assert.equal(closure.user_id,actor.id);
    assert.equal(closure.active_role,'Admin');
    assert.equal(closure.organization_id,fixture.organizationId);
    assert.equal(closure.legal_entity_id,fixture.legalEntityId);
    assert.deepEqual((await readHistory(worker.id)).find(row=>row.id===prior.id),closed);
    const receipt=(await pool.query(`select source,import_batch_id from audit_logs where entity_id=$1 and operation_id=$2 and action=$3`,
      [worker.id,closure.operation_id,action])).rows[0];
    assert.deepEqual(receipt,{source,import_batch_id:closure.import_batch_id});
    if(source==='Employee Master CSV'){
      assert.ok(closure.import_batch_id);
      assert.equal(closure.source_identifier,worker.employee_id);
      assert.equal(closure.import_processing_result,'Success');
    }
    const [access,...duplicates] = (await readAccessAudit(worker.id)).filter(row => row.operation_id === closure.operation_id);
    assert.deepEqual(duplicates,[]);
    assert.ok(access?.correlation_id);
    const active = prior.status === 'Exited';
    assert.deepEqual(access.old_value,{employee_id:worker.id,status:active?'Disabled':'Active',scope_active:!active});
    assert.deepEqual(access.new_value,{employee_id:worker.id,status:active?'Active':'Disabled',scope_active:active});
    assert.deepEqual([access.source,access.user_id,access.active_role,access.organization_id,access.legal_entity_id],
      [source,actor.id,'Admin',fixture.organizationId,fixture.legalEntityId]);
    assert.ok(access.reason);
    assert.deepEqual([access.import_batch_id,access.source_identifier,access.import_processing_result],
      [closure.import_batch_id,closure.source_identifier,closure.import_processing_result]);
    return closure;
  };

  const saved=await create('SAVE');
  const {initialHistory:saveStart,...savedBody}=saved;
  const originalAccess=await readAccessAudit(saved.id);
  assert.equal((await save(savedBody)).status,200);
  assert.deepEqual(await readAccessAudit(saved.id),originalAccess,'unchanged access on profile save adds no entry');
  const {rows:[account]}=await pool.query('select id from users where employee_record_id=$1',[saved.id]);
  await pool.query('insert into user_organization_scopes(user_id,organization_id,legal_entity_id,active) values($1,$2,$3,false)',
    [account.id,fixture.organizationId,fixture.otherLegalEntityId]);
  await pool.query('delete from user_organization_scopes where user_id=$1 and organization_id=$2 and legal_entity_id=$3',
    [account.id,fixture.organizationId,fixture.legalEntityId]);
  const addedMembership=await save(savedBody);
  assert.equal(addedMembership.status,200);
  const accessHistory=await readAccessAudit(saved.id);
  assert.equal(accessHistory.length,2);
  const [grant]=accessHistory.filter(row=>row.operation_id===addedMembership.response.headers.get('x-operation-id'));
  assert.deepEqual(grant.old_value,{employee_id:saved.id,status:'Active',scope_active:null});
  assert.deepEqual(grant.new_value,{employee_id:saved.id,status:'Active',scope_active:true});
  assert.equal(grant.legal_entity_id,fixture.legalEntityId);
  assert.deepEqual((await pool.query('select active from user_organization_scopes where user_id=$1 and legal_entity_id=$2',
    [account.id,fixture.otherLegalEntityId])).rows,[{active:false}]);
  const exited=await save({...savedBody,status:'Exited',exit_date:yesterday});
  assert.equal(exited.status,200,JSON.stringify(exited.body));
  await verify(saved,saveStart,beforeYesterday,'Update Employee');
  const savedExit=(await readHistory(saved.id)).at(-1);
  assert.equal(savedExit.effective_from,yesterday);
  assert.deepEqual(await readIdentity(saved.id),{employee_status:'Exited',lifecycle_status:'Exited',user_status:'Disabled',active:false});
  assert.equal((await save({...savedBody,status:'Active',exit_date:null})).status,200);
  await verify(saved,savedExit,yesterday,'Update Employee');
  assert.equal((await readHistory(saved.id)).at(-1).effective_from,today);
  assert.deepEqual(await readIdentity(saved.id),{employee_status:'Active',lifecycle_status:'Active',user_status:'Active',active:true});

  const deactivated=await create('DELETE');
  const deactivatedAccount=(await pool.query('select id from users where employee_record_id=$1',[deactivated.id])).rows[0].id;
  await pool.query('insert into user_organization_scopes(user_id,organization_id,legal_entity_id,active) values($1,$2,$3,true)',
    [deactivatedAccount,fixture.organizationId,fixture.otherLegalEntityId]);
  const deactivate=()=>request('/api/employees/'+deactivated.id,{method:'DELETE',body:{reason:'Synthetic deactivation'}});
  assert.equal((await deactivate()).status,200);
  await verify(deactivated,deactivated.initialHistory,yesterday,'Deactivate Employee');
  assert.equal((await deactivate()).status,200);
  assert.equal((await readClosures(deactivated.id)).length,1,'the terminal-date replay retains one closure receipt');
  assert.equal((await readAccessAudit(deactivated.id)).length,2,'one provisioning and one deactivation entry survive replay');
  assert.deepEqual((await pool.query('select active from user_organization_scopes where user_id=$1 and legal_entity_id=$2',
    [deactivatedAccount,fixture.otherLegalEntityId])).rows,[{active:true}]);

  const imported=await create('IMPORT');
  const importRow={employeeId:imported.employee_id,name:imported.name,email:imported.email,designation:imported.designation,
    department:imported.department,country:imported.country,primaryCountryDirectorId:'director-commercial'};
  const legacyExit=()=>request('/api/imports/employees/apply',{method:'POST',body:{fileName:'synthetic-lifecycle.csv',
    rows:[{...importRow,status:'Exited',exitDate:yesterday}]}});
  const provisionBefore=await readAccessAudit(imported.id);
  const newRow={...importRow,employeeId:'SYN-AUDIT-NEW-V1',email:'new-v1@example.test'};
  const key=randomUUID();
  const applyVersioned=()=>request('/api/v1/imports/employees/apply',{method:'POST',headers:{'Idempotency-Key':key},
    body:{fileName:'synthetic-new-workers.csv',schemaVersion:'employee-master/1',rows:[{...newRow,initialPassword}]}});
  const preview=await request('/api/v1/imports/employees/apply',{method:'POST',headers:{'Idempotency-Key':randomUUID()},
    body:{fileName:'Employee Master import.csv',schemaVersion:'employee-master/1',dryRun:true,rows:[{...newRow,initialPasswordPresent:true}]}});
  assert.equal(preview.status,200);
  assert.equal(preview.body.validRows,1);
  const businessCounts=async()=>(await pool.query(`select (select count(*) from employees) employees,(select count(*) from users) users,
    (select count(*) from user_organization_scopes) memberships,(select count(*) from user_roles) roles,
    (select count(*) from worker_history) history,(select count(*) from audit_logs) audit,
    (select count(*) from import_export_logs) batches,(select count(*) from import_export_idempotency) keys`)).rows[0];
  const beforeFailure=await businessCounts();
  assert.equal((await pool.query('select id from employees where employee_id=$1',[newRow.employeeId])).rowCount,0);
  await pool.query(`create function refuse_worker_import_audit() returns trigger language plpgsql as $$
    begin raise exception 'Synthetic import audit failure'; end $$;
    create trigger refuse_worker_import_audit before insert on audit_logs for each row
    when (new.action='Synchronize Worker Account Access') execute function refuse_worker_import_audit()`);
  assert.equal((await legacyExit()).status,500);
  assert.equal((await applyVersioned()).status,500);
  const rejectedSave=await save({...savedBody,id:undefined,employee_id:'SYN-AUDIT-NEW-SAVE',email:'new-save@example.test',initial_password:initialPassword});
  assert.equal(rejectedSave.status,500);
  assert.deepEqual(await businessCounts(),beforeFailure);
  assert.deepEqual(await readHistory(imported.id),[imported.initialHistory]);
  assert.deepEqual(await readIdentity(imported.id),{employee_status:'Active',lifecycle_status:'Active',user_status:'Active',active:true});
  assert.deepEqual(await readClosures(imported.id),[]);
  assert.deepEqual(await readAccessAudit(imported.id),provisionBefore);
  await pool.query('drop trigger refuse_worker_import_audit on audit_logs');
  const results=await Promise.all([applyVersioned(),applyVersioned()]);
  assert.deepEqual(results.map(result=>result.status),[200,200]);
  assert.deepEqual(results.map(result=>result.body.replayed).sort(),[false,true]);
  const applied=results.find(result=>!result.body.replayed);
  assert.equal(applied.body.validRows,1);
  assert.equal(results[0].body.log.id,results[1].body.log.id);
  const createdId=async code=>(await pool.query('select id from employees where employee_id=$1',[code])).rows[0].id;
  await verifyInitialAccess(await createdId(newRow.employeeId),applied.response,'Employee Master CSV',applied.body.log.id,newRow.employeeId);
  const exitedRow={...newRow,employeeId:'SYN-AUDIT-NEW-LEGACY',email:'new-legacy@example.test',status:'Exited',joiningDate:start,exitDate:yesterday};
  const legacyCreate=await request('/api/imports/employees/apply',{method:'POST',body:{
    fileName:'synthetic-retired-workers.csv',rows:[{...exitedRow,initialPassword}]}});
  assert.equal(legacyCreate.status,200);
  assert.equal(legacyCreate.body.validRows,1);
  const retiredId=await createdId(exitedRow.employeeId);
  const disabled=await verifyInitialAccess(retiredId,legacyCreate.response,'Employee Master CSV',legacyCreate.body.log.id,exitedRow.employeeId);
  assert.equal(disabled.new_value.status,'Disabled');
  assert.equal(disabled.new_value.scope_active,false);
  const importedExit=await legacyExit();
  assert.equal(importedExit.status,200,JSON.stringify(importedExit.body));
  await verify(imported,imported.initialHistory,beforeYesterday,'Import Update Employee','Employee Master CSV');
  const terminal=(await readHistory(imported.id)).at(-1);
  assert.equal(terminal.effective_from,yesterday);
  const reactivate=await request('/api/v1/imports/employees/apply',{method:'POST',headers:{'Idempotency-Key':randomUUID()},
    body:{fileName:'synthetic-lifecycle.csv',schemaVersion:'employee-master/1',dryRun:false,rows:[{...importRow,status:'Active'}]}});
  assert.equal(reactivate.status,200,JSON.stringify(reactivate.body));
  await verify(imported,terminal,yesterday,'Import Update Employee','Employee Master CSV');
  assert.deepEqual(await readIdentity(imported.id),{employee_status:'Active',lifecycle_status:'Active',user_status:'Active',active:true});
}

async function verifyMappingSaveHistory(pool,request,identities,mappingPath) {
  // Both requests initially target a new group. Their audit records must form one chain.
  const secondAdmin={...identities.denied,role:'Admin'};
  const addedRole=(await pool.query("insert into user_roles(user_id,role_id) select $1,id from roles where name='Admin' returning role_id",[secondAdmin.id])).rows[0];
  const groupId='synthetic-concurrent-mapping';
  const writers=[identities.manager,secondAdmin];
  const mappings=['TeamLead','ProjectManager'].map(role=>({group_id:groupId,group_name:'Synthetic '+role,role_name:role,active:true}));
  const barrier=await pool.connect();
  let pending;
  try{
    await barrier.query('begin');
    await barrier.query('lock table entra_group_role_mappings in share mode');
    pending=Promise.all(writers.map((identity,i)=>request(mappingPath,{method:'POST',identity,body:mappings[i]})));
    const deadline=Date.now()+10000;
    for(;;){
      const {rows:[{count}]}=await barrier.query(`select count(distinct pid)::int as count from pg_locks
        where relation='entra_group_role_mappings'::regclass and database=(select oid from pg_database where datname=current_database())
        and not granted`);
      if(count===2)break;
      assert(Date.now()<deadline,'Both administrator saves must be waiting for the mapping table');
      await delay(25);
    }
  }finally{
    try{await barrier.query('rollback');}finally{barrier.release();}
  }
  const replies=await pending;
  for(const [i,reply] of replies.entries()){
    assert.equal(reply.status,200,JSON.stringify(reply.body));
    assert.equal(reply.body.role_name,mappings[i].role_name);
    assert.equal(reply.body.id,replies[0].body.id);
  }
  const entityId=replies[0].body.id;
  const {rows:auditRows}=await pool.query(`select action,user_id,active_role,source,old_value,new_value,organization_id,legal_entity_id
    from audit_logs where entity_type='EntraRoleMapping' and entity_id=$1`,[entityId]);
  assert.equal(auditRows.length,2);
  const created=auditRows.find(row=>row.action==='Create Entra Role Mapping');
  const updated=auditRows.find(row=>row.action==='Update Entra Role Mapping');
  assert.ok(created);
  assert.ok(updated);
  assert.equal(created.old_value,null);
  assert.deepEqual(updated.old_value,created.new_value);
  for(const row of auditRows){
    const i=mappings.findIndex(m=>m.role_name===row.new_value.role_name);
    assert.equal(row.user_id,writers[i].id);
    assert.deepEqual(row.new_value,replies[i].body);
    assert.equal(row.active_role,'Admin');
    assert.equal(row.source,'System');
    assert.equal(row.organization_id,null);
    assert.equal(row.legal_entity_id,null);
  }
  const live=(await pool.query('select role_name from entra_group_role_mappings where group_id=$1',[groupId])).rows[0];
  assert.equal(live.role_name,updated.new_value.role_name);
  const history=async()=>(await pool.query(`select response_payload,organization_id,legal_entity_id
    from integration_event_logs where provider='entra' and event_type='RoleMappingUpserted' and entity_id=$1`,[entityId])).rows;
  const events=await history();
  assert.equal(events.length,2);
  for(const event of events){
    assert.deepEqual(event.response_payload,replies.find(r=>r.body.role_name===event.response_payload.role_name).body);
    assert.equal(event.organization_id,null);
    assert.equal(event.legal_entity_id,null);
  }
  await pool.query(`create function reject_synthetic_mapping_audit() returns trigger language plpgsql as $$
    begin if new.entity_type='EntraRoleMapping' and new.new_value->>'group_id'='synthetic-concurrent-mapping'
      then raise exception 'Synthetic mapping audit unavailable'; end if; return new; end $$;
    create trigger reject_synthetic_mapping_audit before insert on audit_logs for each row execute function reject_synthetic_mapping_audit()`);
  const failed=await request(mappingPath,{method:'POST',body:{...mappings[0],active:false}});
  assert.equal(failed.status,500);
  const retained=(await pool.query('select active,role_name from entra_group_role_mappings where id=$1',[entityId])).rows[0];
  assert.deepEqual(retained,{active:true,role_name:live.role_name});
  assert.equal((await history()).length,2);
  assert.equal((await pool.query("select 1 from audit_logs where entity_type='EntraRoleMapping' and entity_id=$1",[entityId])).rowCount,2);
  await pool.query('delete from user_roles where user_id=$1 and role_id=$2',[secondAdmin.id,addedRole.role_id]);
}

await withCommercialDatabase(async ({pool, databaseUrl}) => {
  await migrateCommercialDatabase(pool);
  await seedCommercialReferences(pool);
  const identities = await seedCommercialIdentities(pool);
  for (const key of ['employees.manage','employees.view','employees.password_reset','integrations.identity','imports.manage']) {
    await pool.query(`insert into role_permissions(role_name,permission_key,enabled) values ('Employee',$1,true),('Admin',$1,true)
      on conflict(role_name,permission_key) do update set enabled=true`, [key]);
  }
  await pool.query(`insert into role_permissions(role_name,permission_key,enabled) values ('Admin','permissions.manage',true)
    on conflict(role_name,permission_key) do update set enabled=true`);
  await withCommercialApi({databaseUrl,identities,timeZone:'Asia/Kolkata'},async({request})=>{
    await verifyDirectorScopeAudit(pool,request,identities.manager);
    await verifyWorkerHistoryAudit(pool,request,identities.manager);
  });
  console.log('Employee country-director scope audit passed for save and both import aliases, same-operation provenance, replay and rollback.');
  console.log('Canonical worker lifecycle and account access audit passed for save, deactivation, both import aliases, replay and rollback in Asia/Kolkata.');
  await withCommercialApi({databaseUrl, identities}, async ({request}) => {
    const base = {employee_id:'ADMIN-SYNTHETIC', name:'Synthetic worker', email:'worker@example.test', designation:'Analyst', department:'Delivery',
      country:'US', primary_country_director_id:'director-commercial', initial_password:initialPassword};
    const save = (body, identity=identities.reader) => request('/api/employees', {method:'POST', identity, body});
    const roles = async id => (await pool.query(`select r.name from users u join user_roles ur on ur.user_id=u.id join roles r on r.id=ur.role_id where u.employee_record_id=$1 order by r.name`,[id])).rows.map(r=>r.name);
    const created = await save(base);
    assert.equal(created.status,200,JSON.stringify(created.body));
    const employeeId=created.body.id;
    assert.deepEqual(await roles(employeeId),['Employee'],'Employee codes never grant security roles');
    const {initial_password: _password,...profile}=base;
    const target=(await pool.query('select id,password_hash from users where employee_record_id=$1',[employeeId])).rows[0];
    const ordinary = await save({...base,employee_id:'SYNTHETIC-RESET',email:'reset@example.test'});
    assert.equal(ordinary.status,200);
    const ordinaryUser=(await pool.query('select id from users where employee_record_id=$1',[ordinary.body.id])).rows[0];
    await pool.query("insert into user_roles(user_id,role_id) select $1,id from roles where name='Admin'",[ordinaryUser.id]);
    await pool.query("insert into organization_audit_grants(organization_id,user_id,granted_by_active_role) values ('org-default',$1,'Admin')",[ordinaryUser.id]);
    for (const [index,path] of ['/api/employees','/api/imports/employees/apply','/api/v1/imports/employees/apply'].entries()) {
      const code=`SYNTHETIC-COLLISION-${index}`,username=code.toLowerCase();
      await pool.query('update users set username=$1 where id=$2',[`${username}-org-default-legal-default`,ordinaryUser.id]);
      await pool.query("insert into users(username,email,password_hash,status) values ($1,$2,'synthetic-unusable-hash','Active')",[username,`reserved-${index}@example.test`]);
      const before=(await pool.query('select id,username,employee_record_id,password_hash from users where id=$1',[ordinaryUser.id])).rows[0];
      const body=path==='/api/employees'?{...base,employee_id:code,email:`collision-${index}@example.test`}
        :{fileName:'synthetic.csv',...(path.includes('/v1/')?{schemaVersion:'employee-master/1',dryRun:false}:{}),
          rows:[{employeeId:code,name:'Synthetic collision',email:`collision-${index}@example.test`,primaryCountryDirectorId:'director-commercial',initialPassword:initialPassword}]};
      const collision=await request(path,{method:'POST',identity:identities.reader,headers:{'Idempotency-Key':randomUUID()},body});
      assert.equal(collision.status,409,'A new worker must not overwrite an existing fallback username');
      assert.deepEqual((await pool.query('select id,username,employee_record_id,password_hash from users where id=$1',[ordinaryUser.id])).rows[0],before);
      assert.deepEqual(await roles(ordinary.body.id),['Admin','Employee']);
      assert.equal((await pool.query('select 1 from organization_audit_grants where user_id=$1',[ordinaryUser.id])).rowCount,1);
      assert.equal((await pool.query("select 1 from user_organization_scopes where user_id=$1 and organization_id='org-default' and legal_entity_id='legal-default' and active",[ordinaryUser.id])).rowCount,1);
      assert.equal((await pool.query('select 1 from employees where employee_id=$1',[code])).rowCount,0);
    }
    await pool.query("delete from user_roles where user_id=$1 and role_id=(select id from roles where name='Admin')",[ordinaryUser.id]);
    await pool.query('delete from organization_audit_grants where user_id=$1',[ordinaryUser.id]);
    const resetOrdinary=()=>request(`/api/users/${ordinaryUser.id}/password-reset`,{
      method:'POST',identity:identities.reader,body:{newPassword:replacementPassword},
    });
    const resetAudit=async()=>(await pool.query(`select user_id,active_role,source,organization_id,legal_entity_id,old_value,new_value
      from audit_logs where entity_type='User' and action='Reset Password' and entity_id=$1`,[ordinaryUser.id])).rows;
    assert.equal((await resetOrdinary()).status,200,'Ordinary unbound Employee reset remains available');
    const firstReset={
      user_id:identities.reader.id,active_role:identities.reader.role,source:'Web',
      organization_id:'org-default',legal_entity_id:'legal-default',
      old_value:{mustChangePassword:false},new_value:{mustChangePassword:true},
    };
    assert.deepEqual(await resetAudit(),[firstReset]);
    const resetHash=async()=>(await pool.query('select password_hash from users where id=$1',[ordinaryUser.id])).rows[0].password_hash;
    const protectedHash=await resetHash();
    await pool.query("insert into organization_audit_grants(organization_id,user_id,granted_by_active_role) values ('org-default',$1,'Admin')",[ordinaryUser.id]);
    assert.equal((await resetOrdinary()).status,403,'Organization audit grants protect an Employee-only account');
    assert.equal(await resetHash(),protectedHash);
    await pool.query('delete from organization_audit_grants where user_id=$1',[ordinaryUser.id]);
    for (const status of ['Linked','Disabled','Pending']) {
      await pool.query(`insert into identity_provider_links(id,employee_id,provider,provider_subject,status)
        values ('synthetic-reset-binding',$1,'entra','synthetic-reset-subject',$2)
        on conflict(employee_id,provider) do update set status=excluded.status`,[ordinary.body.id,status]);
      assert.equal((await resetOrdinary()).status,403,'Entra-bound accounts require security administration regardless of link state');
      assert.equal(await resetHash(),protectedHash);
    }
    await pool.query('delete from identity_provider_links where employee_id=$1',[ordinary.body.id]);
    for (const table of ['users','employees']) {
      const id=table==='users'?ordinaryUser.id:ordinary.body.id;
      await pool.query(`update ${table} set entra_object_id='synthetic-legacy-reset-subject' where id=$1`,[id]);
      assert.equal((await resetOrdinary()).status,403,'Legacy Entra bindings also protect credentials');
      assert.equal(await resetHash(),protectedHash);
      await pool.query(`update ${table} set entra_object_id=null where id=$1`,[id]);
    }
    await pool.query(`insert into identity_provider_links(id,employee_id,provider,provider_subject,status)
      values ('synthetic-reset-authorized',$1,'entra','synthetic-authorized-reset-subject','Linked')`,[ordinary.body.id]);
    assert.deepEqual(await resetAudit(),[firstReset],'denied requests must leave the successful audit history unchanged');
    const resetAsAdmin=()=>request(`/api/users/${ordinaryUser.id}/password-reset`,{
      method:'POST',identity:identities.manager,body:{newPassword:replacementPassword,mustChangePassword:false},
    });
    await pool.query(`create function reject_synthetic_password_audit() returns trigger language plpgsql as $$
      begin if new.action='Reset Password' then raise exception 'Synthetic reset audit unavailable'; end if; return new; end $$;
      create trigger reject_synthetic_password_audit before insert on audit_logs for each row execute function reject_synthetic_password_audit()`);
    try {
      assert.equal((await resetAsAdmin()).status,500);
      assert.ok(await resetHash()===protectedHash,'audit persistence failure must roll back the stored credential');
      const {rows:[retained]}=await pool.query('select must_change_password from users where id=$1',[ordinaryUser.id]);
      assert.equal(retained.must_change_password,true);
      assert.deepEqual(await resetAudit(),[firstReset]);
    } finally {
      await pool.query('drop trigger reject_synthetic_password_audit on audit_logs; drop function reject_synthetic_password_audit()');
    }
    assert.equal((await resetAsAdmin()).status,200,
      'Security administrator can reset a protected target');
    const allResets=await resetAudit();
    assert.equal(allResets.length,2);
    assert.deepEqual(allResets.find(row=>row.user_id===identities.manager.id),{
      ...firstReset,user_id:identities.manager.id,active_role:'Admin',
      old_value:{mustChangePassword:true},new_value:{mustChangePassword:false},
    });
    await pool.query('delete from identity_provider_links where employee_id=$1',[ordinary.body.id]);
    let result=await save({...profile,roles:['Admin']});
    assert.equal(result.status,403,JSON.stringify(result.body));
    assert.deepEqual(await roles(employeeId),['Employee']);
    result=await save({...profile,roles:['Admin']},identities.manager);
    assert.equal(result.status,200,JSON.stringify(result.body));
    result=await save({...profile,name:'Synthetic updated worker'});
    assert.equal(result.status,200,JSON.stringify(result.body));
    assert.deepEqual(await roles(employeeId),['Admin'],'Omitted roles preserve existing assignment');
    result=await save({...profile,initial_password:replacementPassword});
    assert.equal(result.status,422,JSON.stringify(result.body));
    assert.equal((await pool.query('select password_hash from users where id=$1',[target.id])).rows[0].password_hash,target.password_hash);
    result=await request(`/api/users/${target.id}/password-reset`,{method:'POST',identity:identities.reader,body:{newPassword:replacementPassword}});
    assert.equal(result.status,403,JSON.stringify(result.body));
    result=await save({...profile,entra_object_id:'synthetic-attacker-subject'});
    assert.equal(result.status,403,JSON.stringify(result.body));
    assert.equal((await pool.query('select entra_object_id from employees where id=$1',[employeeId])).rows[0].entra_object_id,null);
    const mappingPath = '/api/integrations/entra-role-mappings';
    const releasePath = '/api/organization-setup/module-releases/entra';
    assert.equal((await request(mappingPath)).body.code,'MODULE_DISABLED');
    const release = (enabled,expectedRevision) => request(releasePath,{method:'PUT',body:{
      enabled, expectedRevision, evidence:'Synthetic identity administration review',
    }});
    assert.equal((await release(true,0)).status,201);
    result=await request('/api/integrations/identity-links',{method:'POST',identity:identities.reader,body:{employee_id:employeeId,provider_subject:'synthetic-attacker-subject'}});
    assert.equal(result.status,403,JSON.stringify(result.body));
    result=await request('/api/integrations/entra-role-mappings',{method:'POST',identity:identities.reader,body:{group_id:'synthetic-elevation',group_name:'Synthetic group',role_name:'Admin'}});
    assert.equal(result.status,403,JSON.stringify(result.body));
    result=await request('/api/integrations/entra-role-mappings',{method:'POST',identity:identities.manager,body:{group_id:'synthetic-approved',group_name:'Synthetic group',role_name:'Employee'}});
    assert.equal(result.status,200,JSON.stringify(result.body));
    await verifyMappingSaveHistory(pool,request,identities,mappingPath);
    assert.equal((await release(false,1)).status,201);
    assert.equal((await request(mappingPath)).body.code,'MODULE_DISABLED');
    assert.equal((await request('/api/auth/me')).status,200);
    const blockedBinding = await save({...profile,entra_object_id:'synthetic-disabled-binding'},identities.manager);
    assert.equal(blockedBinding.status,403);
    assert.equal(blockedBinding.body.code,'MODULE_DISABLED');
    assert.equal((await pool.query('select entra_object_id from employees where id=$1',[employeeId])).rows[0].entra_object_id,null);
    assert.equal((await release(true,2)).status,201);
    await verifyWorkerIdentityBindingAudit(pool,request,identities);
    await verifyImportedRoleAudit(pool,request,identities);
    await verifyRoleScopedPreview(pool,request,identities);

    const importRow={employeeId:profile.employee_id,name:profile.name,email:profile.email,primaryCountryDirectorId:profile.primary_country_director_id};
    result=await request('/api/imports/employees/apply',{method:'POST',identity:identities.reader,body:{fileName:'synthetic.csv',rows:[{...importRow,roles:'Employee'}]}});
    assert.equal(result.status,403,JSON.stringify(result.body));
    assert.deepEqual(await roles(employeeId),['Admin']);
    result=await request('/api/imports/employees/apply',{method:'POST',identity:identities.reader,body:{fileName:'synthetic.csv',rows:[importRow]}});
    assert.equal(result.status,200,JSON.stringify(result.body));
    assert.deepEqual(await roles(employeeId),['Admin'],'Import omission preserves roles');
    await pool.query('delete from user_roles where user_id=$1',[ordinaryUser.id]);
    await pool.query(`insert into identity_provider_links(id,employee_id,provider,provider_subject,status)
      values ('synthetic-mapped-only',$1,'entra','synthetic-mapped-only-subject','Linked')`,[ordinary.body.id]);
    await pool.query(`insert into entra_group_role_mappings(id,group_id,group_name,role_name,active)
      values ('synthetic-maintenance-map','synthetic-maintenance-group','Synthetic maintenance group','Employee',true)`);
    result=await save({...profile,employee_id:'SYNTHETIC-RESET',email:'reset@example.test',name:'Synthetic mapped-only worker'});
    assert.equal(result.status,200,'Omitted roles preserve mapped-only accounts with no local roles');
    assert.deepEqual(await roles(ordinary.body.id),[]);
    result=await save({...profile,employee_id:'SYNTHETIC-RESET',email:'reset@example.test',roles:[]},identities.manager);
    assert.equal(result.status,422,'Explicit empty assignments remain invalid');
    for (const path of ['/api/imports/employees/apply','/api/v1/imports/employees/apply']) {
      result=await request(path,{method:'POST',identity:identities.reader,headers:{'Idempotency-Key':randomUUID()},
        body:{fileName:'synthetic.csv',...(path.includes('/v1/')?{schemaVersion:'employee-master/1',dryRun:false}:{}),
          rows:[{employeeId:'SYNTHETIC-RESET',name:'Synthetic mapped-only imported',email:'reset@example.test',primaryCountryDirectorId:'director-commercial'}]}});
      assert.equal(result.status,200,JSON.stringify(result.body));
      assert.deepEqual(await roles(ordinary.body.id),[]);
    }
    const beforeName=(await pool.query('select name from employees where id=$1',[ordinary.body.id])).rows[0].name;
    for (const path of ['/api/imports/employees/apply','/api/v1/imports/employees/apply']) {
      const versioned=path.includes('/v1/');
      const importBody={fileName:'synthetic.csv',rows:[
        {employeeId:'SYNTHETIC-RESET',name:'Synthetic rolled back change',email:'reset@example.test',primaryCountryDirectorId:'director-commercial'},
        {...importRow,roles:'Employee'},
      ],...(versioned?{schemaVersion:'employee-master/1',dryRun:false}:{})};
      result=await request(path,{method:'POST',identity:identities.reader,headers:{'Idempotency-Key':randomUUID()},body:importBody});
      assert.equal(result.status,403,JSON.stringify(result.body));
      assert.equal((await pool.query('select name from employees where id=$1',[ordinary.body.id])).rows[0].name,beforeName,
        'Forbidden security mutation rolls back earlier import rows');
      assert.deepEqual(await roles(employeeId),['Admin']);
      result=await request(path,{method:'POST',identity:identities.reader,headers:{'Idempotency-Key':randomUUID()},
        body:{...importBody,rows:[{...importRow,entraObjectId:'synthetic-import-binding'}]}});
      assert.equal(result.status,403,JSON.stringify(result.body));
      assert.equal((await pool.query('select entra_object_id from employees where id=$1',[employeeId])).rows[0].entra_object_id,null);
      result=await request(path,{method:'POST',identity:identities.reader,headers:{'Idempotency-Key':randomUUID()},body:{...importBody,rows:[importRow]}});
      assert.equal(result.status,200,JSON.stringify(result.body));
      assert.deepEqual(await roles(employeeId),['Admin']);
    }
    const weakPassword = randomUUID().concat('SYNTHETIC-WEAK');
    result=await save({...base,employee_id:'SYNTHETIC-WEAK',email:'weak@example.test',initial_password:weakPassword});
    assert.equal(result.status,422,JSON.stringify(result.body));
    assert.equal((await pool.query("select 1 from employees where employee_id='SYNTHETIC-WEAK'")).rowCount,0,'Rejected account creation rolls back profile writes');
    const unlinkProfile={...profile,employee_id:'SYNTHETIC-UNLINK-CORRECTION',email:'unlink-correction@example.test'};
    const unlinkCreated=await save({...unlinkProfile,initial_password:initialPassword});
    assert.equal(unlinkCreated.status,200);
    const teamId = async () => (await pool.query('select teams_user_id from employees where id=$1',[unlinkCreated.body.id])).rows[0].teams_user_id;
    assert.equal((await save({...unlinkProfile,teams_user_id:'synthetic-team-recipient'})).status,200);
    assert.equal((await save(unlinkProfile)).status,200);
    assert.equal(await teamId(),'synthetic-team-recipient','An omitted Teams recipient must survive profile edits');
    assert.equal((await save({...unlinkProfile,teams_user_id:null})).status,200);
    assert.equal(await teamId(),null,'Explicit clearing still works');
    for (const legacy of ['both','employee','user']) {
      await pool.query('delete from identity_provider_links where employee_id=$1',[unlinkCreated.body.id]);
      await pool.query('update employees set entra_object_id=$2 where id=$1',[unlinkCreated.body.id,legacy==='user'?null:'synthetic-cleared-subject']);
      await pool.query('update users set entra_object_id=$2 where employee_record_id=$1',[unlinkCreated.body.id,legacy==='employee'?null:'synthetic-cleared-subject']);
      assert.equal((await save(unlinkProfile)).status,200,'Omitted binding leaves legacy identity unchanged');
      assert.equal((await pool.query('select entra_object_id from users where employee_record_id=$1',[unlinkCreated.body.id])).rows[0].entra_object_id,legacy==='employee'?null:'synthetic-cleared-subject');
      assert.equal((await save({...unlinkProfile,entra_object_id:''},identities.manager)).status,200);
      const state=(await pool.query(`select e.entra_object_id as employee_subject,u.entra_object_id as user_subject,l.status,l.provider_subject
        from employees e join users u on u.employee_record_id=e.id left join identity_provider_links l on l.employee_id=e.id and l.provider='entra' where e.id=$1`,[unlinkCreated.body.id])).rows[0];
      assert.deepEqual(state,{employee_subject:null,user_subject:null,status:'Disabled',provider_subject:'synthetic-cleared-subject'},'Explicit clear revokes every legacy representation and persists a Disabled binding');
      const unlinkAudit=(await pool.query(`select user_id,active_role,source,old_value,new_value from audit_logs
        where action='Clear Identity Binding' order by created_at desc limit 1`)).rows[0];
      assert.equal(unlinkAudit.user_id,identities.manager.id);
      assert.equal(unlinkAudit.active_role,'Admin');
      assert.equal(unlinkAudit.source,'Entra');
      assert.deepEqual(unlinkAudit.old_value,{status:'Legacy',hasEmployeeSubject:legacy!=='user',hasUserSubject:legacy!=='employee'});
      assert.deepEqual(unlinkAudit.new_value,{status:'Disabled',hasEmployeeSubject:false,hasUserSubject:false});
      assert.equal(JSON.stringify(unlinkAudit).includes('synthetic-cleared-subject'),false,'Unlink audit uses safe state evidence, not raw provider identity');
    }
    // Older profile editors echo both hidden fields, even when they are null.
    const stale={...unlinkProfile,id:unlinkCreated.body.id,name:'Stale edit',entra_object_id:'synthetic-cleared-subject',teams_user_id:null};
    assert.equal((await save({...unlinkProfile,teams_user_id:'synthetic-current'})).status,200);
    const snapshot=async ()=>(await pool.query(`select e.name,e.teams_user_id,e.entra_object_id,u.entra_object_id as account_subject,
      l.status,l.provider_subject,(select count(*) from audit_logs where entity_id=e.id) as events
      from employees e join users u on u.employee_record_id=e.id
      join identity_provider_links l on l.employee_id=e.id and l.provider='entra' where e.id=$1`,[unlinkCreated.body.id])).rows[0];
    const original=await snapshot();
    assert.equal(original.status,'Disabled');
    for (const body of [stale,{...stale,entra_object_id:null},{...stale,id:undefined,teams_user_id:'synthetic-old'}]) {
      const conflict=await save(body,identities.manager);
      assert.equal(conflict.status,409);
      assert.equal(conflict.body.code,'EMPLOYEE_PROFILE_RELOAD_REQUIRED');
      assert.doesNotMatch(JSON.stringify(conflict.body),/synthetic-/i);
      assert.deepEqual(await snapshot(),original);
    }
    const explicit={...stale,provider_link_intent:'manage'};
    assert.equal((await save({...stale,provider_link_intent:true},identities.manager)).status,400);
    assert.equal((await save(explicit,identities.reader)).status,403);
    assert.deepEqual(await snapshot(),original);
    assert.equal((await save(explicit,identities.manager)).status,200);
    const linked=await snapshot();
    assert.equal(linked.status,'Linked');
    assert.equal(linked.account_subject,stale.entra_object_id);
    assert.equal(linked.teams_user_id,null);
    assert.equal((await save({...stale,entra_object_id:null},identities.manager)).status,409);
    assert.deepEqual(await snapshot(),linked);
    assert.equal((await save({...explicit,entra_object_id:null},identities.manager)).status,200);
    assert.equal((await snapshot()).status,'Disabled');
    await pool.query("delete from user_roles where user_id=$1 and role_id=(select id from roles where name='Admin')",[identities.manager.id]);
    const targetIdentity={id:target.id,username:profile.employee_id.toLowerCase(),role:'Admin'};
    result=await save({...profile,roles:['Employee']},targetIdentity);
    assert.equal(result.status,422,JSON.stringify(result.body));
    assert.deepEqual(await roles(employeeId),['Admin'],'Last assigned administrator removal is refused');

  });
});
console.log('Protected identity administration: role escalation, code prefix, omitted roles, credential replacement, privileged reset/binding, mapping authority and password policy passed.');
