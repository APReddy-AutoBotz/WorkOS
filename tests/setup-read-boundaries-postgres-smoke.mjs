import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {withCommercialDatabase,migrateCommercialDatabase,seedCommercialIdentities,seedCommercialReferences,commercialFixture as f,withCommercialApi} from './support/commercial-drafting-test.mjs';
await withCommercialDatabase(async ({pool,databaseUrl})=>{
 await migrateCommercialDatabase(pool);
 await seedCommercialReferences(pool);
 const identities=await seedCommercialIdentities(pool);
 identities.reader.employeeRecordId=f.ownerId;
 identities.reader.employeeId='SYNTHETIC-COMMERCIAL-LOCAL';
 identities.denied.employeeRecordId='synthetic-setup-team-lead';
 await pool.query('update users set employee_record_id=$1 where id=$2',[f.ownerId,identities.reader.id]);
 await pool.query(`insert into employees(id,employee_id,name,email,designation,department,country,primary_country_director_id,organization_id,legal_entity_id,status)
 values ('synthetic-setup-team-lead','SYNTHETIC-SETUP-LEAD','Synthetic setup lead','setup-lead@example.test','Lead','Delivery','US','director-commercial','org-default','legal-default','Active')`);
 await pool.query('update users set employee_record_id=$1 where id=$2',[identities.denied.employeeRecordId,identities.denied.id]);
 await pool.query("insert into role_permissions(role_name,permission_key,enabled) values ('Employee','employees.view',true),('TeamLead','employees.view',true) on conflict(role_name,permission_key) do update set enabled=true");
 await pool.query(`insert into employees(id,employee_id,name,email,designation,department,country,primary_country_director_id,organization_id,legal_entity_id,status)
 values ('synthetic-unrelated-worker','SYNTHETIC-UNRELATED','Synthetic unrelated worker','unrelated@example.test','Analyst','Delivery','US','director-commercial','org-default','legal-default','Active')`);
 for(const id of [f.ownerId,'synthetic-unrelated-worker']) await pool.query(`insert into worker_history(employee_id,organization_id,legal_entity_id,effective_from,status,snapshot,actor_id)
 values ($1,'org-default','legal-default','2020-01-01','Active','{"reason":"Synthetic private lifecycle history","private_marker":"private-worker-history-sentinel"}',$2)`,[id,identities.manager.id]);
 await pool.query(`insert into worker_profiles(employee_id,organization_id,legal_entity_id,lifecycle_status,effective_from)
   values ('synthetic-unrelated-worker','org-default','legal-default','Active','2020-01-01')
   on conflict(employee_id) do update set lifecycle_status=excluded.lifecycle_status,effective_from=excluded.effective_from`);
 await withCommercialApi({databaseUrl,identities,timeZone:'Asia/Kolkata'},async({request})=>{
  assert.equal((await request('/api/organization-setup/workers/synthetic-unrelated-worker/history',{identity:identities.reader})).status,404,'Unrelated worker history must remain private');
  for(const prefix of ['/api','/api/v1']) {
   for(const route of ['/context','/profile','/legal-entities','/legal-entities/legal-default','/terminology']) {
    for(const query of ['asOf=not-a-date','asOf=2026-02-30','asOf=2026-01-01&asOf=2026-01-02','asOf%5Bday%5D=2026-01-01','asOf=']) {
     const r=await request(`${prefix}/organization-setup${route}?${query}`);
     assert.equal(r.status,400,`${route} ${query}: ${JSON.stringify(r.body)}`);
    }
   }
   for(const endpoint of ['history']) {
    assert.equal((await request(`${prefix}/organization-setup/workers/${f.ownerId}/${endpoint}`,{identity:identities.reader})).status,200);
    assert.equal((await request(`${prefix}/organization-setup/workers/synthetic-unrelated-worker/${endpoint}`,{identity:identities.reader})).status,404);
    assert.equal((await request(`${prefix}/organization-setup/workers/synthetic-unrelated-worker/${endpoint}`,{identity:identities.denied})).status,404);
    assert.equal((await request(`${prefix}/organization-setup/workers/${f.foreignOwnerId}/${endpoint}`,{identity:identities.manager})).status,404);
    assert.equal((await request(`${prefix}/organization-setup/workers/synthetic-unrelated-worker/${endpoint}`,{identity:identities.manager})).status,200);
   }
   for(const id of [f.ownerId,'synthetic-unrelated-worker']) {
    assert.equal((await request(`${prefix}/organization-setup/workers/${id}/dependencies`,{identity:identities.reader})).status,403,'Lifecycle impact analysis requires operator authority');
    assert.equal((await request(`${prefix}/organization-setup/workers/${id}/dependencies`,{identity:identities.manager})).status,200);
   }
   assert.equal((await request(`${prefix}/organization-setup/workers/${f.foreignOwnerId}/dependencies`,{identity:identities.manager})).status,404);
   for(const route of ['/context','/profile','/legal-entities','/legal-entities/legal-default','/catalogs/business_unit','/calendars','/calendars/synthetic/holidays','/reporting-periods','/readiness']) {
    assert.equal((await request(`${prefix}/organization-setup${route}`,{identity:identities.reader})).status,403,`Administrative setup ${route} requires protected permission`);
   }
   assert.equal((await request(`${prefix}/organization-setup/terminology`,{identity:identities.reader})).status,200,'Runtime terminology remains available');
   const history=await request(`${prefix}/organization-setup/workers/${f.ownerId}/history`,{identity:identities.reader});
   assert.equal(JSON.stringify(history.body).includes('private-worker-history-sentinel'),false);
   assert.equal(JSON.stringify(history.body).includes('actor_id'),false);
   assert.deepEqual(history.body[0].snapshot,{status:'Active'});
   const healthy=await request(`${prefix}/organization-setup/context`);
   assert.equal(healthy.status,200,'API remains available after malformed requests');
  }
  await pool.query("insert into role_permissions(role_name,permission_key,enabled) values ('TeamLead','employees.manage',true) on conflict(role_name,permission_key) do update set enabled=true");
  assert.equal((await request('/api/organization-setup/workers/synthetic-unrelated-worker/dependencies',{identity:identities.denied})).status,404,'Operator permission does not bypass worker relationship scope');
  const workerId='synthetic-unrelated-worker';
  const leadId=identities.denied.employeeRecordId;
  const transitionPath='/api/v1/organization-setup/workers/'+workerId+'/transition';
  const transitionFields={status:'On Leave',effectiveFrom:'2020-01-02',reason:'Synthetic scoped status change',
    idempotencyKey:'synthetic-worker-transition-2020'};
  const transition=(path=transitionPath,fields=transitionFields,identity=identities.denied)=>
    request(path,{method:'POST',identity,body:fields});
  const readWorker=async()=> (await pool.query(`select e.status employee_status,p.lifecycle_status,p.effective_from::text effective_from
    from employees e join worker_profiles p on p.employee_id=e.id where e.id=$1`,[workerId])).rows[0];
  const readHistory=async()=> (await pool.query(`select id::text id,status,effective_from::text effective_from,effective_to::text effective_to
    from worker_history where employee_id=$1 order by worker_history.effective_from`,[workerId])).rows;
  const readAudit=async()=> (await pool.query(`select action,old_value,new_value,reason,user_id,active_role,source,operation_id,
    organization_id,legal_entity_id from audit_logs where entity_type='Employee' and entity_id=$1 order by action`,[workerId])).rows;
  const originalWorker=await readWorker(),originalHistory=await readHistory();
  for (const path of [transitionPath,transitionPath.replace('/api/v1/','/api/')]){
   assert.equal((await transition(path)).status,404);
   assert.equal((await transition(path,transitionFields,identities.reader)).status,403);
  }
  assert.equal((await transition(transitionPath.replace(workerId,f.foreignOwnerId),transitionFields,identities.manager)).status,404);
  assert.deepEqual(await readWorker(),originalWorker);
  assert.deepEqual(await readHistory(),originalHistory);
  assert.deepEqual(await readAudit(),[]);
  await pool.query("update employees set reporting_manager_id=$1 where id='synthetic-unrelated-worker'",[identities.denied.employeeRecordId]);
  for(const endpoint of ['history']) assert.equal((await request(`/api/organization-setup/workers/synthetic-unrelated-worker/${endpoint}`,{identity:identities.denied})).status,200,'TeamLead can read a currently visible direct report');
  assert.equal((await request('/api/v1/organization-setup/workers/synthetic-unrelated-worker/dependencies',{identity:identities.denied})).status,200,'Scoped lifecycle operator can inspect current direct report');
  const blocker=await pool.connect();
  let queued;
  try{
   await blocker.query('begin');
   await blocker.query("select pg_advisory_xact_lock(hashtext('employee:org-default:SYNTHETIC-UNRELATED'))");
   queued=transition();
   const deadline=Date.now()+10000;
   for(;;){
    const waiters=await blocker.query(`select 1 from pg_locks where not granted and locktype='advisory'
      and pg_backend_pid()=any(pg_blocking_pids(pid))`);
    if(waiters.rowCount)break;
    assert(Date.now()<deadline,'Transition must reach the worker serialization boundary');
    await delay(25);
   }
   await blocker.query('update employees set reporting_manager_id=null where id=$1',[workerId]);
   await blocker.query('commit');
  } finally {
   await blocker.query('rollback');
   blocker.release();
  }
  assert.equal((await queued).status,404,'The locked write must recheck the worker relationship');
  assert.deepEqual(await readAudit(),[]);
  await pool.query('update employees set reporting_manager_id=$2 where id=$1',[workerId,leadId]);
  assert.equal((await transition(transitionPath,{...transitionFields,effectiveFrom:'2020-01-01'})).status,409);
  await pool.query(`create function refuse_worker_transition_audit() returns trigger language plpgsql as $$
    begin raise exception 'Synthetic worker transition audit failure'; end $$;
    create trigger refuse_worker_transition_audit before insert on audit_logs for each row
    when (new.action='Worker Lifecycle Transition') execute function refuse_worker_transition_audit()`);
  assert.equal((await transition()).status,500);
  assert.deepEqual(await readWorker(),originalWorker);
  assert.deepEqual(await readHistory(),originalHistory);
  assert.deepEqual(await readAudit(),[]);
  await pool.query('drop trigger refuse_worker_transition_audit on audit_logs');
  const applied=await transition();
  assert.equal(applied.status,200,JSON.stringify(applied.body));
  assert.equal(applied.body.replayed,false);
  assert.deepEqual(await readWorker(),{employee_status:'On Leave',lifecycle_status:'On Leave',effective_from:transitionFields.effectiveFrom});
  const [closedHistory,currentHistory]=await readHistory();
  assert.deepEqual(closedHistory,{...originalHistory[0],effective_to:'2020-01-01'});
  assert.deepEqual(currentHistory,{id:currentHistory.id,status:'On Leave',effective_from:transitionFields.effectiveFrom,effective_to:null});
  const auditRows=await readAudit();
  assert.equal(auditRows.length,2);
  const closure=auditRows.find(row=>row.action==='Close Superseded Worker History');
  const publication=auditRows.find(row=>row.action==='Worker Lifecycle Transition');
  assert.deepEqual(closure.old_value,originalHistory[0]);
  assert.deepEqual(closure.new_value,closedHistory);
  assert.deepEqual(publication.old_value,{status:'Active',effective_from:'2020-01-01'});
  assert.deepEqual(publication.new_value,currentHistory);
  assert.ok(closure.operation_id);
  assert.equal(closure.operation_id,publication.operation_id);
  for(const audit of auditRows){
   assert.equal(audit.user_id,identities.denied.id);
   assert.equal(audit.active_role,'TeamLead');
   assert.equal(audit.organization_id,f.organizationId);
   assert.equal(audit.legal_entity_id,f.legalEntityId);
   assert.equal(audit.source,'Web');
   assert.equal(audit.reason,transitionFields.reason);
  }
  const legacyReplay=await transition(transitionPath.replace('/api/v1/','/api/'));
  assert.deepEqual(legacyReplay.body,{worker:applied.body.worker,replayed:true});
  assert.deepEqual(await readAudit(),auditRows);
  await pool.query('update employees set reporting_manager_id=null where id=$1',[workerId]);
  assert.equal((await transition()).status,404,'A replay cannot reveal lifecycle evidence after worker scope changes');
  assert.deepEqual(await readAudit(),auditRows);

  const {rows:[account]} = await pool.query(`insert into users(username,email,employee_record_id,status)
    values('synthetic-transition-target','synthetic-transition-target@example.test',$1,'Active') returning id`,[workerId]);
  await pool.query('insert into user_organization_scopes(user_id,organization_id,legal_entity_id,active) values($1,$2,$3,true)',
    [account.id,f.organizationId,f.legalEntityId]);
  const readAccountAudit = async () => (await pool.query(`select old_value,new_value,source,reason,user_id,active_role,
    operation_id,correlation_id,organization_id,legal_entity_id from audit_logs
    where entity_type='User' and entity_id=$1 and action='Synchronize Worker Account Access' order by created_at,id`,[account.id])).rows;
  const deactivate = {status:'Disabled',effectiveFrom:'2020-01-03',reason:'Synthetic governed account suspension',
    idempotencyKey:'synthetic-worker-disable-2020'};
  assert.equal((await transition(transitionPath,deactivate)).status,404);
  assert.deepEqual(await readAccountAudit(),[]);
  await pool.query('update employees set reporting_manager_id=$2 where id=$1',[workerId,leadId]);
  const disabled = await transition(transitionPath,deactivate);
  assert.equal(disabled.status,200,JSON.stringify(disabled.body));
  assert.equal((await transition(transitionPath.replace('/api/v1/','/api/'),deactivate)).body.replayed,true);
  const reactivate = {status:'Active',effectiveFrom:'2020-01-04',reason:'Synthetic governed account restoration',
    idempotencyKey:'synthetic-worker-restore-2020'};
  const restored = await transition(transitionPath,reactivate);
  assert.equal(restored.status,200,JSON.stringify(restored.body));
  const accountAudits = await readAccountAudit();
  assert.equal(accountAudits.length,2);
  const activeAccess = {employee_id:workerId,status:'Active',scope_active:true};
  const disabledAccess = {employee_id:workerId,status:'Disabled',scope_active:false};
  const cases = [[disabled,deactivate,activeAccess,disabledAccess],[restored,reactivate,disabledAccess,activeAccess]];
  for (const [response,fields,oldValue,newValue] of cases) {
   const operationId = response.response.headers.get('x-operation-id');
   assert.deepEqual(accountAudits.find(row => row.operation_id === operationId),{
    old_value:oldValue,new_value:newValue,source:'Web',reason:fields.reason,user_id:identities.denied.id,active_role:'TeamLead',
    operation_id:operationId,correlation_id:response.response.headers.get('x-correlation-id'),
    organization_id:f.organizationId,legal_entity_id:f.legalEntityId,
   });
  }
  await pool.query("update role_permissions set enabled=false where role_name='Employee' and permission_key='employees.view'");
  for(const endpoint of ['history']) assert.equal((await request(`/api/organization-setup/workers/${f.ownerId}/${endpoint}`,{identity:identities.reader})).status,403,'Own scope does not bypass required permission');
  await pool.query('alter table terminology_versions rename to synthetic_unavailable_terminology');
  try {
   const failed=await request('/api/organization-setup/terminology');
   assert.equal(failed.status,500);
   assert.equal(failed.body.code,'ORGANIZATION_SETUP_FAILED');
   assert.equal(JSON.stringify(failed.body).includes('synthetic_unavailable'),false,'Internal database details stay private');
   assert.equal((await request('/api/organization-setup/context')).status,200,'Unexpected asynchronous query failure does not kill the API');
  } finally { await pool.query('alter table synthetic_unavailable_terminology rename to terminology_versions'); }
 });
});
console.log('Setup API: scoped reads, same-scope lifecycle writes, locked relationship recheck, private replay, lifecycle and account access audit, and rollback passed.');
