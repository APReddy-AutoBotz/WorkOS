import {expectedMigrationsFrom, includeReleaseGrant} from './support/expected-migrations.mjs';
import {createAmendmentHierarchy,grantAmendmentPermissions} from './support/commercial-amendments-test.mjs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readdir,copyFile} from 'node:fs/promises';
import {join} from 'node:path';
import {commercialFixture as f,commercialServerDir,withCommercialDatabase,withPreCommercialMigrations,migrateCommercialDatabase,withCommercialApi} from './support/commercial-drafting-test.mjs';
import {runMigrations} from '../server/migrate.mjs';
import {seedCapacity,capacityDefinition,approveCapacityLeave,rejectCalendarHolidayAndRetainLegacyFixture} from './support/worker-capacity-test.mjs';
import {seedWorkPeriods,workInput} from './support/work-assignment-test.mjs';
import {verifyAllocationChangeDates} from './support/allocation-change-dates.mjs';
const prefix='/api/v1/assignment-versions/assignments/',table=async(p,t)=>(await p.query(`select to_jsonb(t) value from ${t} t order by to_jsonb(t)::text`)).rows;
const legacy=(today,end,extra={})=>({employee_id:f.ownerId,project_id:f.projectId,role_on_project:'Synthetic assignment role',percentage:20,start_date:today,end_date:end,billable:false,status:'Active',comments:'Synthetic assignment source',...extra});
await withCommercialDatabase(async ({pool,databaseUrl}) => {
  await migrateCommercialDatabase(pool);
  const {dates,identities} = await seedCapacity(pool);
  await verifyAllocationChangeDates({pool,databaseUrl,identities,dates});
});
const def=s=>Object.fromEntries(['role','quantityUnit','quantityExact','startsOn','endsOn','billable','status','comment'].map(k=>[k,s[k]]));
await withCommercialDatabase(async({pool,databaseUrl})=>withPreCommercialMigrations(async rootDir=>{
 for(const name of(await readdir(join(commercialServerDir,'migrations'))).filter(n=>/^0(?:4\d|5[0-6][a-z]?)_/.test(n)))await copyFile(join(commercialServerDir,'migrations',name),join(rootDir,'migrations',name));await runMigrations({pool,rootDir,logger:{log(){}}});const fixture=await seedCapacity(pool),keep=['project_allocations','employees','working_calendars','leave_requests','role_permissions','timesheets','timesheet_entries','work_submission_evidence','commercial_contract_versions','resource_demand_versions','worker_capacity_versions','worker_capacity_evidence'],before=Object.fromEntries(await Promise.all(keep.map(async t=>[t,await table(pool,t)])));for(const row of before.project_allocations)row.value.fixed_hours=null;for(const row of before.leave_requests){row.value.calendar_evidence_id=null;}for(const row of before.timesheet_entries){row.value.category_code=null;row.value.category_reference=null;}
 assert.deepEqual((await migrateCommercialDatabase(pool)).applied,expectedMigrationsFrom('057_wos04_assignment_versions'));
 await includeReleaseGrant(pool, before.role_permissions);
 assert.deepEqual(await table(pool,'assignment_versions'),[]);for(const t of keep)assert.deepEqual(await table(pool,t),before[t]);assert.deepEqual((await migrateCommercialDatabase(pool)).applied,[]);for(const t of keep)assert.deepEqual(await table(pool,t),before[t]);
 await withCommercialApi({databaseUrl,identities:fixture.identities},async({request})=>{const old=await request(prefix+f.allocationId);assert.equal(old.status,200);assert.equal(old.body.current.sequence,0);assert.deepEqual(old.body.versions,[]);const changed=await request(prefix+f.allocationId+'/versions',{method:'POST',body:{expectedRevision:old.body.current.revision,expectedLatestId:null,definition:{role:'Synthetic assignment role',quantityUnit:'percentage',quantityExact:'20',startsOn:fixture.monday,endsOn:fixture.dates[4],billable:false,status:'Active',comment:'Synthetic baseline adoption'},reason:'Synthetic first guarded change'}});assert.equal(changed.status,201,JSON.stringify(changed.body));assert.equal(changed.body.current.sequence,2);const rows=(await pool.query('select * from assignment_versions order by sequence')).rows;assert.equal(rows.length,2);assert.equal(rows[0].change_kind,'ObservedBaseline');assert.equal(rows[0].snapshot.quantityExact,'37.5');assert.equal(rows[0].snapshot.startsOn,'2020-03-08');assert.deepEqual(rows[0].binding_observation,{status:'not_recorded'});assert.equal(rows[0].actor_id,fixture.identities.manager.id);assert(rows[0].reason.includes('original author'));assert.equal(rows[1].snapshot.quantityExact,'20');assert.equal(rows[1].source,'Web');assert.equal(rows[1].active_role,'Admin');assert.deepEqual(await table(pool,'work_submission_evidence'),before.work_submission_evidence);assert.deepEqual(await table(pool,'timesheet_entries'),before.timesheet_entries);});
}));
await withCommercialDatabase(async({pool,databaseUrl})=>{
 await migrateCommercialDatabase(pool);const{identities,today,monday,dates}=await seedCapacity(pool);await pool.query('update projects set start_date=$1 where id=$2',[today,f.projectId]);await seedWorkPeriods(pool,today);await grantAmendmentPermissions(pool);
 await withCommercialApi({enableLeave:true, databaseUrl,identities},async({request})=>{
  const created=await request('/api/allocations',{method:'POST',body:legacy(today,dates[4])});assert.equal(created.status,200,JSON.stringify(created.body));const id=created.body.id,path=prefix+id,get=(options={})=>request(path,options),save=(current,definition=def(current.snapshot),options={})=>request(path+'/versions',{method:'POST',body:{expectedRevision:current.revision,expectedLatestId:current.versionId,definition,reason:'Synthetic guarded assignment change'},...options});let page=(await get()).body,current=page.current;assert.equal(current.sequence,1);assert.equal((await request(path+'/versions',{method:'POST',body:{expectedRevision:current.revision,expectedLatestId:null,definition:def(current.snapshot),reason:'Synthetic stale ledger'}})).status,409);assert.equal(page.versions[0].source,'Web');assert.equal(page.versions[0].changeKind,'Created');const first=page.versions[0];
  assert.equal((await get({authenticated:false})).status,401);assert.equal((await get({identity:identities.reader})).status,200);assert.equal((await get({identity:identities.denied})).status,404);assert.equal((await save(current,def(current.snapshot),{identity:identities.reader})).status,403);assert.equal((await request(prefix+f.allocationId,{identity:identities.reader})).status,200);assert.equal((await request(prefix+'absent')).status,404);assert.equal((await get({scope:{organizationId:f.organizationId,legalEntityId:f.otherLegalEntityId}})).status,403);
  const creationEvidence = (await pool.query('select operation_id, correlation_id, approval_transition_id from assignment_notice_sources where version_id=$1', [first.id])).rows[0];
  assert.deepEqual(creationEvidence, {
    operation_id: created.response.headers.get('x-operation-id'),
    correlation_id: created.response.headers.get('x-correlation-id'),
    approval_transition_id: null,
  });
  await assert.rejects(pool.query('update assignment_notice_sources set operation_id=$1 where version_id=$2', ['synthetic-rewrite', first.id]), { code: '55000' });
  for(const bad of[{quantityUnit:'minutes'},{quantityExact:20},{quantityExact:'20.0'},{status:'Approved'},{startsOn:'2026-02-30'},{employeeId:f.otherOwnerId}])assert.equal((await save(current,{...def(current.snapshot),...bad})).status,400);
  const precise='20.00000000000000001',changed=await save(current,{...def(current.snapshot),quantityExact:precise,comment:'Synthetic exact version é›ª'});assert.equal(changed.status,201,JSON.stringify(changed.body));current=changed.body.current;assert.equal(current.snapshot.quantityExact,precise);assert.equal(changed.body.version.reason,'Synthetic guarded assignment change');assert.equal((await save(page.current)).status,409);assert.equal((await pool.query('select percentage::text q from project_allocations where id=$1',[id])).rows[0].q,precise);
  const unknown=await request(path+'/context?'+new URLSearchParams({startsOn:monday,endsOn:dates[4],expectedRevision:current.revision}));assert.equal(unknown.status,200);assert.equal(unknown.body.capacity.totals.availableHoursExact,null);assert(unknown.body.capacity.reasonCodes.includes('CAPACITY_PROFILE_NOT_ADOPTED'));
  const cap=await request('/api/v1/worker-capacity/workers/'+f.ownerId+'/profiles',{method:'POST',body:{expectedLatestId:null,effectiveFrom:today,definition:capacityDefinition,reason:'Synthetic assignment capacity'}});assert.equal(cap.status,201);await approveCapacityLeave(request,dates[1],identities.reader);await rejectCalendarHolidayAndRetainLegacyFixture(pool,request,dates[2],identities.reader);const context=await request(path+'/context?'+new URLSearchParams({startsOn:monday,endsOn:dates[4],expectedRevision:current.revision}));assert.equal(context.status,200,JSON.stringify(context.body));assert.equal(context.body.capacity.totals.availableHoursExact,'10');assert(context.body.declaredPercentageByDate.every(d=>d.percentageExact===precise));assert.equal(Object.hasOwn(context.body,'plannedHours'),false);
  const fixed=await save(current,{...def(current.snapshot),startsOn:monday,endsOn:dates[4],quantityUnit:'hours',quantityExact:'4'});
  assert.equal(fixed.status,201,JSON.stringify(fixed.body));assert.equal(fixed.body.version.snapshot.quantityUnit,'hours');
  const stored=(await get()).body.current;
  assert.equal(stored.snapshot.quantityExact,'4');
  const planned=await request(path+'/context?'+new URLSearchParams({startsOn:monday,endsOn:dates[4],expectedRevision:stored.revision}));
  assert.equal(planned.status,200,JSON.stringify(planned.body));
  assert.equal(planned.body.fixedHours,'4');
  assert.deepEqual(planned.body.dailyFixedHours,planned.body.capacity.days.map(day=>String(Number(day.availableHoursExact)*0.4)));
  const restored=await save(stored,def(current.snapshot));assert.equal(restored.status,201,JSON.stringify(restored.body));current=restored.body.current;

  const submitted=await request('/api/timesheets',{method:'POST',body:workInput(f.projectId,today,{entries:[{...workInput(f.projectId,today).entries[0],billable:false}]})});assert.equal(submitted.status,200,JSON.stringify(submitted.body));const evidence=(await pool.query('select * from work_submission_evidence where timesheet_id=$1',[submitted.body.id])).rows[0];assert.equal(evidence.entries[0].assignmentSnapshots.find(a=>a.id===id).assignmentVersionId,current.versionId);assert.equal(evidence.entries[0].assignmentSnapshots.find(a=>a.id===id).percentage,precise);const frozen=(await pool.query('select * from work_submission_evidence where id=$1',[evidence.id])).rows[0],frozenEntries=await table(pool,'timesheet_entries'),claims=await table(pool,'work_entry_source_claims'),grants=await table(pool,'role_permissions');
  const race=await Promise.all([save(current,{...def(current.snapshot),quantityExact:'21'}),save(current,{...def(current.snapshot),quantityExact:'22'})]);assert.deepEqual(race.map(x=>x.status).sort(),[201,409]);current=race.find(x=>x.status===201).body.current;
  const importRow={id,employeeId:f.ownerId,projectId:f.projectId,roleOnProject:'Synthetic assignment role',percentage:30,startDate:today,endDate:dates[4],billable:false,status:'Active',comments:'Synthetic CSV update'},call=(rows,versioned,key=randomUUID(),dryRun=false)=>request(versioned?'/api/v1/imports/allocations/apply':'/api/imports/allocations/apply',{method:'POST',headers:versioned?{'Idempotency-Key':key}:{},body:{fileName:'synthetic-assignment.csv',rows,...(versioned?{schemaVersion:'allocation-control/1',dryRun}:{})}}),count=async()=>(await pool.query('select count(*)::int n from assignment_versions where assignment_id=$1',[id])).rows[0].n;
  let n=await count();assert.equal((await call([importRow],true,randomUUID(),true)).body.validRows,1);assert.equal(await count(),n);for(const versioned of[false,true]){const key=randomUUID(),response=await call([importRow,{...importRow,id:'synthetic-failed-row',employeeId:'missing-worker'}],versioned,key);assert.equal(response.status,200);assert.equal(response.body.validRows,1);assert.equal(response.body.status,'Partial');assert.equal(await count(),++n);const newest=(await get()).body.versions[0];assert.equal(newest.source,'Allocation Control CSV');assert(newest.importBatchId);assert.equal(newest.sourceIdentifier,id);if(versioned){assert.deepEqual((await call([importRow,{...importRow,id:'synthetic-failed-row',employeeId:'missing-worker'}],true,key)).body,response.body);assert.equal(await count(),n);}}
  current=(await get()).body.current;await pool.query("insert into system_settings(key,value)values('blockOverAllocation','true'::jsonb) on conflict(key)do update set value='true'::jsonb");const blocked=await save(current,{...def(current.snapshot),quantityExact:'101'});assert.equal(blocked.status,422);assert.equal(await count(),n);await pool.query("update system_settings set value='false'::jsonb where key='blockOverAllocation'");
  const outside=await save(current,{...def(current.snapshot),startsOn:'2000-01-01'});assert.equal(outside.status,422);assert.equal(await count(),n);const format=await pool.connect();try{await format.query('begin');const normal=(await format.query('select assignment_version_snapshot(a) s,resource_assignment_revision(a) r from project_allocations a where id=$1',[id])).rows;await format.query("set local timezone='Pacific/Kiritimati'");await format.query("set local datestyle='SQL, DMY'");assert.deepEqual((await format.query('select assignment_version_snapshot(a) s,resource_assignment_revision(a) r from project_allocations a where id=$1',[id])).rows,normal);await format.query('rollback');}finally{format.release();}
  const sql=await pool.connect();try{await sql.query('begin');await sql.query('update project_allocations set percentage=31 where id=$1',[id]);await sql.query('rollback');assert.equal(await count(),n);}finally{sql.release();}await pool.query('update project_allocations set percentage=32 where id=$1',[id]);assert.equal(await count(),++n);assert.equal((await get()).body.versions[0].source,'Database');
  assert.equal((await request('/api/allocations/'+id,{method:'DELETE'})).status,200);assert.equal(await count(),++n);page=(await get()).body;assert.equal(page.current.snapshot.status,'Completed');assert.equal(page.versions[0].changeKind,'Ended');assert(page.versions.some(v=>v.id===first.id));assert.deepEqual((await pool.query('select * from work_submission_evidence where id=$1',[evidence.id])).rows[0],frozen);assert.deepEqual(await table(pool,'timesheet_entries'),frozenEntries);assert.deepEqual(await table(pool,'work_entry_source_claims'),claims);assert.deepEqual(await table(pool,'role_permissions'),grants);
  await assert.rejects(pool.query('update assignment_versions set reason=$1 where id=$2',['rewrite',first.id]),e=>e.code==='55000');await assert.rejects(pool.query('delete from assignment_versions where id=$1',[first.id]),e=>e.code==='55000');await assert.rejects(pool.query(`insert into assignment_versions select gen_random_uuid(),organization_id,legal_entity_id,assignment_id,999,contract_version,change_kind,source_revision,snapshot,binding_observation,actor_id,active_role,source,reason,import_batch_id,source_identifier,recorded_at from assignment_versions limit 1`),e=>e.code==='ASV01');
  const former='synthetic-version-former-worker';await pool.query("insert into employees(id,employee_id,name,email,designation,department,country,primary_country_director_id,status,organization_id,legal_entity_id) values($1,$1,'Synthetic former worker','assignment-former@example.test','Consultant','Delivery','US','director-commercial','Active',$2,$3)",[former,f.organizationId,f.legalEntityId]);const oldOwner=await request('/api/allocations',{method:'POST',body:legacy(today,dates[4],{employee_id:former})});assert.equal(oldOwner.status,200);assert.equal((await request(prefix+oldOwner.body.id,{identity:identities.reader})).status,404);assert.equal((await request('/api/allocations',{method:'POST',body:legacy(today,dates[4],{id:oldOwner.body.id})})).status,200);const moved=await request(prefix+oldOwner.body.id,{identity:identities.reader});assert.equal(moved.status,200);assert.deepEqual(moved.body.versions[1],{id:moved.body.versions[1].id,sequence:1,visible:false});assert.equal(JSON.stringify(moved.body).includes(former),false);await pool.query('delete from project_allocations where id=$1',[oldOwner.body.id]);assert.equal((await pool.query('select change_kind from assignment_versions where assignment_id=$1 order by sequence desc limit 1',[oldOwner.body.id])).rows[0].change_kind,'Deleted');assert.equal((await request(prefix+oldOwner.body.id)).status,404);
  const governed=await createAmendmentHierarchy(request,'SYN-ASV-READ-SCOPE'),governedAllocation=await request('/api/allocations',{method:'POST',body:legacy(today,dates[4],{project_id:governed.project.id})});assert.equal(governedAllocation.status,200,JSON.stringify(governedAllocation.body));const governedRead=await request(prefix+governedAllocation.body.id,{identity:identities.reader});assert.equal(governedRead.status,200);assert.deepEqual(Object.keys(governedRead.body.current.bindingObservation).sort(),['bindingId','model','status']);assert.doesNotMatch(JSON.stringify(governedRead.body),/contractVersionId|contractId|engagementId|billing_terms|budget_allocation/);assert.equal(JSON.stringify(governedRead.body).includes(governed.pin),false);assert.equal((await pool.query('select binding_observation from assignment_versions where assignment_id=$1',[governedAllocation.body.id])).rows[0].binding_observation.contractVersionId,governed.pin,'full observed commercial pins remain in server evidence');
  await pool.query("update role_permissions set enabled=false where role_name='Employee' and permission_key like 'commercial.%'");
  await pool.query("insert into role_permissions(role_name,permission_key,enabled) values('Employee','approvals.view',true) on conflict(role_name,permission_key) do update set enabled=true");
  const governedCurrent=(await request(prefix+governedAllocation.body.id)).body.current;
  const governedChange=await request(prefix+governedAllocation.body.id+'/versions',{method:'POST',body:{expectedRevision:governedCurrent.revision,expectedLatestId:governedCurrent.versionId,definition:{...def(governedCurrent.snapshot),quantityExact:'21'},reason:'Synthetic private binding boundary'}});assert.equal(governedChange.status,201,JSON.stringify(governedChange.body));
  assert.equal((await request('/contracts/'+governed.contract.id,{identity:identities.reader})).status,403);
  const approvals=await request('/api/approvals',{identity:identities.reader});assert.equal(approvals.status,200);
  assert.equal(JSON.stringify(approvals.body).includes(governed.pin),false,'approval comments must not disclose commercial version pins');
  assert.doesNotMatch(JSON.stringify(approvals.body),/bindingObservation|contractVersionId|engagementId/);
  const auditBoundary=(await pool.query('select to_jsonb(a) value from audit_logs a where entity_id=$1',[governedAllocation.body.id])).rows;
  assert.equal(JSON.stringify(auditBoundary).includes(governed.pin),false,'ordinary allocation audit excludes private query enrichment');
  const rows=(await pool.query("select * from assignment_versions where assignment_id=$1 and source='Web'",[id])).rows;assert(rows.every(v=>v.actor_id===identities.manager.id&&v.active_role==='Admin'));assert.equal((await pool.query("select count(*)::int n from audit_logs where entity_id=$1 and reason='Synthetic guarded assignment change'",[id])).rows[0].n,4);
 });
});
await withCommercialDatabase(async({pool,databaseUrl})=>{
 await migrateCommercialDatabase(pool);const{identities,today,dates}=await seedCapacity(pool);await seedWorkPeriods(pool,today);await pool.query('update projects set start_date=$1 where id=$2',[today,f.projectId]);
 await withCommercialApi({databaseUrl,identities},async({request})=>{
  const made=await request('/api/allocations',{method:'POST',body:legacy(today,dates[4])});assert.equal(made.status,200);const id=made.body.id;
  const writer=await pool.connect();let pending;
  try{
   await writer.query('begin');const pid=(await writer.query('select pg_backend_pid() pid')).rows[0].pid;
   await writer.query('update project_allocations set percentage=21 where id=$1',[id]);
   pending=request('/api/timesheets',{method:'POST',body:workInput(f.projectId,today,{entries:[{...workInput(f.projectId,today).entries[0],billable:false}]})});
   let waiting=false;
   for(let i=0;i<100&&!waiting;i++){
    waiting=(await pool.query("select exists(select 1 from pg_stat_activity where datname=current_database() and $1=any(pg_blocking_pids(pid)) and wait_event_type='Lock' and wait_event='advisory' and query='select pg_advisory_xact_lock(hashtextextended($1,0))') waiting",[pid])).rows[0].waiting;
    if(!waiting)await new Promise(resolve=>setTimeout(resolve,25));
   }
   assert.equal(waiting,true,'work submission must wait on the direct SQL assignment writer');
   await writer.query('commit');const submitted=await pending;pending=null;assert.equal(submitted.status,200,JSON.stringify(submitted.body));
   const latest=(await pool.query('select id,snapshot from assignment_versions where assignment_id=$1 order by sequence desc limit 1',[id])).rows[0];
   const evidence=(await pool.query('select entries from work_submission_evidence where timesheet_id=$1',[submitted.body.id])).rows[0];
   const observed=evidence.entries[0].assignmentSnapshots.find(a=>a.id===id);
   assert.equal(observed.percentage,'21');assert.equal(observed.assignmentVersionId,latest.id,'work pins the version matching the locked source after a concurrent SQL commit');assert.equal(latest.snapshot.quantityExact,observed.percentage);
  }finally{await writer.query('rollback');writer.release();if(pending)await pending;}

  await pool.query("insert into role_permissions(role_name,permission_key,enabled) values('Admin','projects.status_update',true) on conflict(role_name,permission_key) do update set enabled=true");
  const statusPath = '/api/projects/' + f.projectId + '/status';
  const reason = 'Delivery team confirmed project completion';
  const complete = options => request(statusPath, {method:'PATCH', body:{status:'Completed', reason}, ...options});
  const history = async assignmentId => (await pool.query(
    'select actor_id, active_role, source, change_kind, reason, snapshot from assignment_versions where assignment_id=$1 order by sequence',
    [assignmentId]
  )).rows;
  const prior = await history(id);
  const alreadyCompleted = await history(f.allocationId);
  const future = await request('/api/allocations', {method:'POST', body:legacy(dates[5], dates[6])});
  assert.equal(future.status, 200, JSON.stringify(future.body));
  const workEvidence = await table(pool, 'work_submission_evidence');
  const projectState=async ()=>(await pool.query('select id,status,end_date::text from projects where id=$1',[f.projectId])).rows[0];
  const projectAudit=async ()=>(await pool.query(`select user_id,active_role,source,organization_id,legal_entity_id,
      operation_id,correlation_id,created_at,reason,old_value,new_value from audit_logs
    where entity_id=$1 and entity_type='Project' and action='Update Project Status'`,[f.projectId])).rows;
  const previousProject=await projectState();
  const previousAudit=await projectAudit();
  assert.equal((await complete({identity:identities.reader})).status, 403);
  assert.deepEqual(await history(id), prior);
  assert.deepEqual(await projectAudit(),previousAudit);
  const previousCascade={assignments:await table(pool,'project_allocations'),versions:await table(pool,'assignment_versions'),
    operations:await table(pool,'assignment_notice_sources')};
  await pool.query(`create function reject_synthetic_project_completion_audit() returns trigger language plpgsql as $$
    begin if new.action='Update Project Status' then raise exception 'Synthetic project status audit failure'; end if;
    return new; end $$;
    create trigger reject_synthetic_project_completion_audit before insert on audit_logs
    for each row execute function reject_synthetic_project_completion_audit()`);
  try {
    assert.equal((await complete()).status,500);
    assert.deepEqual(await projectState(),previousProject);
    assert.deepEqual(await projectAudit(),previousAudit);
    assert.deepEqual(await table(pool,'project_allocations'),previousCascade.assignments);
    assert.deepEqual(await table(pool,'assignment_versions'),previousCascade.versions);
    assert.deepEqual(await table(pool,'assignment_notice_sources'),previousCascade.operations);
    assert.deepEqual(await table(pool,'work_submission_evidence'),workEvidence);
  } finally {
    await pool.query(`drop trigger reject_synthetic_project_completion_audit on audit_logs;
      drop function reject_synthetic_project_completion_audit()`);
  }
  const completion = await complete();
  assert.equal(completion.status, 200, JSON.stringify(completion.body));
  const operationId=completion.response.headers.get('x-operation-id');
  const correlationId=completion.response.headers.get('x-correlation-id');
  assert(operationId&&correlationId);
  const auditRows=(await projectAudit()).filter(row=>row.operation_id===operationId);
  assert.equal(auditRows.length,1);
  const [event]=auditRows;
  assert.deepEqual([event.user_id,event.active_role,event.source,event.organization_id,event.legal_entity_id,event.reason,event.correlation_id],
    [identities.manager.id,'Admin','Web',f.organizationId,f.legalEntityId,reason,correlationId]);
  assert(event.created_at instanceof Date);
  const material=project=>({id:project.id,status:project.status,end_date:String(project.end_date).slice(0,10)});
  assert.deepEqual(material(event.old_value),previousProject);
  assert.deepEqual(material(event.new_value),await projectState());
  assert.equal(event.new_value.status,'Completed');
  const {rows:cascade}=await pool.query(`select v.assignment_id,s.operation_id,s.correlation_id,s.approval_transition_id
    from assignment_notice_sources s join assignment_versions v on v.id=s.version_id where s.operation_id=$1`,[operationId]);
  assert.deepEqual(cascade.sort((a,b)=>a.assignment_id.localeCompare(b.assignment_id)),[id,future.body.id].sort().map(assignment_id=>({
    assignment_id,operation_id:operationId,correlation_id:correlationId,approval_transition_id:null,
  })));
  const after = await history(id);
  assert.deepEqual(after.slice(0, -1), prior);
  assert.equal(after.length, prior.length + 1);
  const {snapshot, ...attribution} = after.at(-1);
  assert.deepEqual(attribution, {actor_id:identities.manager.id, active_role:'Admin', source:'Web', change_kind:'Ended', reason});
  assert.equal(snapshot.status, 'Completed');
  assert.equal(snapshot.endsOn, today);
  const futureVersion = (await history(future.body.id)).at(-1);
  assert.equal(futureVersion.actor_id, identities.manager.id);
  assert.equal(futureVersion.change_kind, 'Ended');
  assert.equal(futureVersion.snapshot.endsOn, dates[5]);
  assert.equal((await complete()).status, 200);
  assert.deepEqual(await history(id), after);
  assert.deepEqual(await history(f.allocationId), alreadyCompleted);
  assert.deepEqual(await table(pool, 'work_submission_evidence'), workEvidence);
  const changeStatus = status => request(statusPath,{method:'PATCH',body:{status,reason:'Synthetic reopening review'}});
  await pool.query("update clients set status='Inactive' where id=$1",[f.clientId]);
  for (const status of ['Proposed','Active','On Hold']) {
    const denied = await changeStatus(status);
    assert.equal(denied.status,422);
    assert.match(denied.body.error,/active client/);
  }
  assert.equal((await complete()).status,200);
  await pool.query('update projects set client_id=null, client=(select name from clients where id=$1) where id=$2',[f.clientId,f.projectId]);
  assert.equal((await changeStatus('Active')).status,422);
  await pool.query('update projects set client=(select name from clients where id=$1) where id=$2',[f.otherClientId,f.projectId]);
  assert.equal((await changeStatus('Active')).status,422,'a name in a different legal entity cannot authorize reopening');
  await pool.query("update clients set status='Active' where id=$1",[f.clientId]);
  await pool.query('update projects set client=(select name from clients where id=$1) where id=$2',[f.clientId,f.projectId]);
  assert.equal((await changeStatus('Active')).status,200);
  assert.deepEqual(await history(id),after);
  assert.deepEqual(await table(pool,'work_submission_evidence'),workEvidence);
 });
});
console.log('Assignment versions real PostgreSQL/API fresh/056 upgrade/replay, honest baseline, exact guarded edits/capacity, actual work pins, manual/both imports/end/SQL parity, rollback/CAS/concurrency/audit/scope and immutable prior evidence passed.');
