import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {shiftCapacityDate} from '../shared/worker-capacity.mjs';
import {currentFridayWorkWeek} from '../shared/own-work-actions.mjs';
import {commercialFixture as f,withCommercialDatabase,migrateCommercialDatabase,withCommercialApi} from './support/commercial-drafting-test.mjs';
import {seedCapacity,capacityDefinition,approveCapacityLeave,insertLegacyCapacityLeave,rejectCalendarHolidayAndRetainLegacyFixture} from './support/worker-capacity-test.mjs';
import {seedWorkPeriods,workInput} from './support/work-assignment-test.mjs';
import {createAmendmentHierarchy,grantAmendmentPermissions} from './support/commercial-amendments-test.mjs';
const path='/api/v1/my-work-planning',table=async(p,t)=>(await p.query(`select to_jsonb(t) value from ${t} t order by to_jsonb(t)::text`)).rows;
await withCommercialDatabase(async({pool,databaseUrl})=>{
 await migrateCommercialDatabase(pool);const{identities,today,monday,dates}=await seedCapacity(pool);await seedWorkPeriods(pool,today);await grantAmendmentPermissions(pool);await pool.query('update projects set start_date=$1 where id=$2',[today,f.projectId]);
 await pool.query("insert into role_permissions(role_name,permission_key,enabled) select role,key,true from unnest(array['Employee','Admin']) role cross join unnest(array['employee_workspace.view','timesheets.submit','employees.view','projects.view']) key on conflict(role_name,permission_key)do update set enabled=true");
 const readerOptions={identity:identities.reader};let initial,approvedSummary,actionSummary;
 await withCommercialApi({enableLeave:true, databaseUrl,identities,timeZone:'Pacific/Kiritimati'},async({request})=>{
  const get=(from=monday,to=dates[4],query={},options=readerOptions)=>request(path+'?'+new URLSearchParams({startsOn:from,endsOn:to,...query}),options),allocate=async(id,employee=f.ownerId,project=f.projectId)=>{const a=await request('/api/allocations',{method:'POST',body:{id,employee_id:employee,project_id:project,role_on_project:'Synthetic own work role',percentage:20,start_date:today,end_date:dates[4],billable:false,status:'Active',comments:'Synthetic own source'}});assert.equal(a.status,200,JSON.stringify(a.body));return a.body;};
  assert.equal((await get(monday,dates[4],{},{authenticated:false})).status,401);assert.equal((await get(monday,dates[4],{},{})).status,409,'unlinked Admin must not substitute a visible worker');assert.equal((await get(monday,dates[4],{employeeId:f.otherOwnerId})).status,400);assert.equal((await get('2026-02-30',dates[4])).status,400);assert.equal((await get(monday,dates[4],{expectedOwnerKey:'0'.repeat(64)})).status,409);assert.equal((await get(monday,dates[4],{},{identity:identities.reader,scope:{organizationId:f.organizationId,legalEntityId:f.otherLegalEntityId}})).status,403);
  const actions=(params={},options=readerOptions)=>request(path+'/actions?'+new URLSearchParams(params),options);
  assert.equal((await actions({},{authenticated:false})).status,401);
  assert.equal((await actions({},{})).status,409);
  assert.equal((await actions({employeeId:f.otherOwnerId})).status,400);
  assert.equal((await actions({}, {identity:identities.reader,scope:{organizationId:f.organizationId,legalEntityId:f.otherLegalEntityId}})).status,403);
  const emptyActions=await actions();
  assert.equal(emptyActions.status,200);
  assert.equal(emptyActions.body.weekEnding,currentFridayWorkWeek(today));
  assert.equal(emptyActions.body.current,null);
  assert.deepEqual(emptyActions.body.corrections,[]);
  initial=await get();assert.equal(initial.status,200,JSON.stringify(initial.body));assert.equal(initial.body.worker.id,f.ownerId);assert.equal(initial.body.capacity.totals.availableHoursExact,null);assert(initial.body.capacity.reasonCodes.includes('CAPACITY_PROFILE_NOT_ADOPTED'));
  const cap=await request('/api/v1/worker-capacity/workers/'+f.ownerId+'/profiles',{method:'POST',body:{expectedLatestId:null,effectiveFrom:today,definition:capacityDefinition,reason:'Synthetic own period profile'}});assert.equal(cap.status,201);await approveCapacityLeave(request,dates[1],identities.reader);await rejectCalendarHolidayAndRetainLegacyFixture(pool,request,dates[2],identities.reader);const source=await allocate('synthetic-own-main');let page=await get();assert.equal(page.body.capacity.totals.availableHoursExact,'10');assert.equal(page.body.assignments.find(a=>a.id===source.id).snapshot.quantityExact,'20');assert.equal(page.body.assignments[0].snapshot.employeeId,f.ownerId);assert(page.body.assignments[0].versionId);const zero=await get(dates[5],dates[6]);assert.equal(zero.status,200);assert.equal(zero.body.capacity.totals.availableHoursExact,'0');
  const draft=await request('/api/timesheets',{method:'POST',identity:identities.reader,body:workInput(f.projectId,today,{status:'Draft',entries:[{...workInput(f.projectId,today).entries[0],hours:'1.25',billable:false}]})});assert.equal(draft.status,200,JSON.stringify(draft.body));const id=draft.body.id;let status=(await get(today,dates[4])).body.workPeriods.find(w=>w.id===id);assert.equal(status.status,'Draft');assert.equal(status.retainedSubmissionSequence,0);assert.equal(status.retainedDecisionStatus,null);
  const submitted=await request('/api/timesheets',{method:'POST',identity:identities.reader,body:workInput(f.projectId,today,{expected_write_token:draft.body.write_token,entries:[{...workInput(f.projectId,today).entries[0],hours:'1.25',billable:false}]})});assert.equal(submitted.status,200,JSON.stringify(submitted.body));status=(await get(today,dates[4])).body.workPeriods.find(w=>w.id===id);assert.equal(status.status,'Submitted');assert.equal(status.retainedSubmissionSequence,1);assert.equal(status.retainedDecisionStatus,null);
  const first=(await pool.query('select * from work_submission_evidence where timesheet_id=$1',[id])).rows[0];assert.equal((await request('/api/timesheets/'+id+'/status',{method:'PATCH',body:{status:'Rejected',reason:'Synthetic own status correction'}})).status,200);status=(await get(today,dates[4])).body.workPeriods.find(w=>w.id===id);assert.equal(status.status,'Rejected');assert.equal(status.retainedDecisionStatus,'Rejected');
  const current=(await request('/api/timesheets',readerOptions)).body.find(t=>t.id===id);const corrected=await request('/api/timesheets',{method:'POST',identity:identities.reader,body:workInput(f.projectId,today,{expected_write_token:current.write_token,entries:[{...workInput(f.projectId,today).entries[0],hours:'2.5',billable:false}]})});assert.equal(corrected.status,200,JSON.stringify(corrected.body));assert.equal((await request('/api/timesheets/'+id+'/status',{method:'PATCH',body:{status:'Approved'}})).status,200);status=(await get(today,dates[4])).body.workPeriods.find(w=>w.id===id);assert.equal(status.status,'Approved');assert.equal(status.retainedSubmissionSequence,2);assert.equal(status.retainedDecisionStatus,'Approved');assert.deepEqual((await pool.query('select * from work_submission_evidence where id=$1',[first.id])).rows[0],first);
  const other='synthetic-own-other-worker';await pool.query("insert into employees(id,employee_id,name,email,designation,department,country,primary_country_director_id,status,organization_id,legal_entity_id) values($1,$1,'Synthetic other person','own-other@example.test','Consultant','Delivery','US','director-commercial','Active',$2,$3)",[other,f.organizationId,f.legalEntityId]);await allocate('synthetic-own-other-assignment',other);assert.equal(JSON.stringify((await get(today,dates[4])).body).includes(other),false);
  const governed=await createAmendmentHierarchy(request,'SYN-OWN-READ');await allocate('synthetic-own-governed',f.ownerId,governed.project.id);const projection=(await get(today,dates[4])).body;assert.doesNotMatch(JSON.stringify(projection),/contractVersionId|contractId|engagementId|billing_terms|budget_allocation|salary|cost_rate|margin|example\.test/);assert.equal(JSON.stringify(projection).includes(governed.pin),false);assert.equal(Object.hasOwn(projection,'utilizationPercent'),false);
  for(let i=0;i<22;i++)await allocate('synthetic-own-page-'+String(i).padStart(2,'0'));let a=(await get()).body;assert.equal(a.assignments.length,20);assert(a.nextAssignment);const b=(await get(monday,dates[4],{afterAssignment:a.nextAssignment,expectedOwnerKey:a.ownerKey})).body;assert(b.assignments.length>0);assert.equal(new Set([...a.assignments,...b.assignments].map(v=>v.id)).size,a.assignments.length+b.assignments.length);
  for(let i=0;i<22;i++)await pool.query("insert into timesheets(id,employee_id,week_ending,status,total_hours,organization_id,legal_entity_id)values($1,$2,$3,'Draft',0,$4,$5)",[randomUUID(),f.ownerId,shiftCapacityDate(today,-30-i),f.organizationId,f.legalEntityId]);a=(await get(shiftCapacityDate(today,-60),dates[4])).body;assert.equal(a.workPeriods.length,20);assert(a.nextWork);const wb=(await get(shiftCapacityDate(today,-60),dates[4],{beforeWork:a.nextWork,expectedOwnerKey:a.ownerKey})).body;assert(wb.workPeriods.length>0);assert.equal(new Set([...a.workPeriods,...wb.workPeriods].map(v=>v.id)).size,a.workPeriods.length+wb.workPeriods.length);
  const rejected=async(employee,week,reason)=>pool.query(`insert into timesheets(id,employee_id,week_ending,status,total_hours,rejection_reason,organization_id,legal_entity_id)
    values($1,$2,$3,'Rejected',0,$4,$5,$6)`,[randomUUID(),employee,week,reason,f.organizationId,f.legalEntityId]);
  const friday=emptyActions.body.weekEnding;
  const currentWeekExists=(await pool.query('select status from timesheets where employee_id=$1 and week_ending=$2',[f.ownerId,friday])).rows[0];
  if(!currentWeekExists)await pool.query(`insert into timesheets(id,employee_id,week_ending,status,total_hours,organization_id,legal_entity_id)
    values($1,$2,$3,'Draft',4.25,$4,$5)`,[randomUUID(),f.ownerId,friday,f.organizationId,f.legalEntityId]);
  const previousFridays=Array.from({length:12},(_,i)=>shiftCapacityDate(friday,-70-7*i));
  for(const week of previousFridays)await rejected(f.ownerId,week,'Synthetic retained correction');
  await rejected(other,previousFridays[0],'Foreign correction reason');
  await rejected(f.ownerId,shiftCapacityDate(friday,-71),'Legacy non-Friday reason');
  await rejected(f.ownerId,shiftCapacityDate(friday,7),'Future correction reason');
  actionSummary=(await actions()).body;
  assert.deepEqual(actionSummary.current,currentWeekExists ? {status:'Approved',totalHours:'2.5'} : {status:'Draft',totalHours:'4.25'});
  assert.equal(actionSummary.correctionCount,12);
  assert.deepEqual(actionSummary.corrections.map(item=>item.weekEnding),previousFridays.slice(0,10));
  assert.equal(actionSummary.nextBefore,previousFridays[9]);
  assert.equal((await actions({before:actionSummary.nextBefore})).status,400);
  assert.equal((await actions({before:actionSummary.nextBefore,expectedOwnerKey:'0'.repeat(64)})).status,409);
  const secondActions=(await actions({before:actionSummary.nextBefore,expectedOwnerKey:actionSummary.ownerKey})).body;
  assert.deepEqual(secondActions.corrections.map(item=>item.weekEnding),previousFridays.slice(10));
  assert.equal(secondActions.nextBefore,null);
  assert.doesNotMatch(JSON.stringify([actionSummary,secondActions]),/Foreign correction|Legacy non-Friday|Future correction/);
  const keep=['project_allocations','assignment_versions','timesheets','timesheet_entries','work_submission_evidence','work_submission_decisions','worker_capacity_versions','worker_capacity_evidence','leave_requests','role_permissions','commercial_contract_versions','audit_logs'],before=Object.fromEntries(await Promise.all(keep.map(async t=>[t,await table(pool,t)])));approvedSummary=(await get(today,dates[4])).body;assert.equal((await get(monday,dates[4],{afterAssignment:'zzzz'})).body.assignments.length,0);for(const t of keep)assert.deepEqual(await table(pool,t),before[t],'own-period reads must not mutate '+t);
  assert.deepEqual((await actions()).body,actionSummary);
  for(const t of keep)assert.deepEqual(await table(pool,t),before[t],'work action reads must not mutate '+t);
  for(const key of['employee_workspace.view','timesheets.submit','employees.view','projects.view']){await pool.query("update role_permissions set enabled=false where role_name='Employee' and permission_key=$1",[key]);assert.equal((await get()).status,403,key);await pool.query("update role_permissions set enabled=true where role_name='Employee' and permission_key=$1",[key]);}
  for(const key of['employee_workspace.view','timesheets.submit','employees.view']){
    await pool.query("update role_permissions set enabled=false where role_name='Employee' and permission_key=$1",[key]);
    assert.equal((await actions()).status,403,key);
    await pool.query("update role_permissions set enabled=true where role_name='Employee' and permission_key=$1",[key]);
  }
  // New binding is authoritative only after normal server/user session linking.
  const originalCode=identities.reader.employeeId;await pool.query('update users set employee_record_id=$1,employee_id=$1 where id=$2',[other,identities.reader.id]);identities.reader.employeeRecordId=other;identities.reader.employeeId=other;assert.equal((await get(monday,dates[4],{expectedOwnerKey:page.body.ownerKey})).status,409);const changed=await get();assert.equal(changed.status,200,JSON.stringify(changed.body));assert.equal(changed.body.worker.id,other);assert.equal(changed.body.assignments[0].id,'synthetic-own-other-assignment');assert.equal(changed.body.capacity.totals.availableHoursExact,null);
  assert.equal((await actions({before:actionSummary.nextBefore,expectedOwnerKey:actionSummary.ownerKey})).status,409);
  assert.deepEqual((await actions()).body.corrections,[{weekEnding:previousFridays[0],reason:'Foreign correction reason'}]);
  await pool.query('update users set employee_record_id=$1,employee_id=$2 where id=$3',[f.ownerId,originalCode,identities.reader.id]);identities.reader.employeeRecordId=f.ownerId;identities.reader.employeeId=originalCode;
  assert.equal((await actions({expectedOwnerKey:actionSummary.ownerKey})).status,200);
 });
 await withCommercialApi({databaseUrl,identities,timeZone:'America/Los_Angeles'},async({request})=>{
  const normal=await request(path+'?'+new URLSearchParams({startsOn:today,endsOn:dates[4]}),readerOptions);assert.equal(normal.status,200);assert.deepEqual(normal.body,approvedSummary,'date/cursor/source proof must not depend on server connection timezone');
  assert.deepEqual((await request(path+'/actions',readerOptions)).body,actionSummary,'work actions must use UTC in every server timezone');
 });
});
console.log('Own period real PostgreSQL/API canonical binding/permission/scope/override guards, exact single-count capacity, source assignment pages, saved/retained work distinctions, immutable history, read neutrality, governed projection, paging and timezone stability passed.');

await withCommercialDatabase(async({pool,databaseUrl})=>{
  await migrateCommercialDatabase(pool);
  const {identities,today,calendarId}=await seedCapacity(pool);
  const tomorrow=shiftCapacityDate(today,1);
  await pool.query("update working_calendars set working_days=array[0,1,2,3,4,5,6] where id=$1",[calendarId]);
  await pool.query('update projects set start_date=$1 where id=$2',[today,f.projectId]);
  await pool.query("insert into role_permissions(role_name,permission_key,enabled) select role,key,true from unnest(array['Employee','Admin']) role cross join unnest(array['employee_workspace.view','timesheets.submit','employees.view','projects.view']) key on conflict(role_name,permission_key)do update set enabled=true");

  await withCommercialApi({enableLeave:true,databaseUrl,identities,timeZone:'Pacific/Kiritimati'},async({request})=>{
    const read=(options={identity:identities.reader})=>request(path+'/current-load',options);
    assert.equal((await read({authenticated:false})).status,401);
    assert.equal((await read({})).status,409);
    assert.equal((await request(path+'/current-load?employeeId='+f.otherOwnerId,{identity:identities.reader})).status,400);
    assert.equal((await request(path+'/current-load?date='+tomorrow,{identity:identities.reader})).status,400);
    assert.equal((await read({identity:identities.reader,scope:{organizationId:f.organizationId,legalEntityId:f.otherLegalEntityId}})).status,403);
    const base={organizationId:f.organizationId,legalEntityId:f.legalEntityId,workerId:f.ownerId,date:today};
    assert.deepEqual((await read()).body,{...base,status:'unavailable',plannedHours:null,eligibleHours:null,displayPercent:null});

    const profile=await request('/api/v1/worker-capacity/workers/'+f.ownerId+'/profiles',{
      method:'POST',body:{expectedLatestId:null,effectiveFrom:today,
        definition:{...capacityDefinition,partTimePercentExact:'70',hoursByWeekdayExact:['4','4','4','4','4','4','4']},
        reason:'Synthetic daily planned load capacity'},
    });
    assert.equal(profile.status,201,JSON.stringify(profile.body));
    assert.deepEqual((await read()).body,{...base,status:'available',plannedHours:'0',eligibleHours:'4',displayPercent:'0'});
    const allocate=async(id,quantity,status='Active')=>{
      const added=await request('/api/allocations',{method:'POST',body:{id,employee_id:f.ownerId,
        project_id:f.projectId,start_date:today,end_date:tomorrow,status,billable:false,...quantity}});
      assert.equal(added.status,200,JSON.stringify(added.body));
    };
    await allocate('synthetic-own-daily-percentage',{percentage:25});
    await allocate('synthetic-own-daily-hours',{fixed_hours:'4'});
    await allocate('synthetic-own-daily-paused',{percentage:30},'Paused');
    assert.deepEqual((await read()).body,{...base,status:'available',plannedHours:'3',eligibleHours:'4',displayPercent:'75'});

    await approveCapacityLeave(request,tomorrow,identities.reader);
    const before=await table(pool,'project_allocations');
    assert.deepEqual((await read()).body,{...base,status:'available',plannedHours:'5',eligibleHours:'4',displayPercent:'125'});
    assert.deepEqual(await table(pool,'project_allocations'),before,'daily planning must preserve saved assignment quantities');
    await insertLegacyCapacityLeave(pool,'synthetic-own-daily-no-capacity',today,today,1);
    assert.deepEqual((await read()).body,{...base,status:'not_applicable',plannedHours:'0',eligibleHours:'0',displayPercent:null});

    await pool.query("update role_permissions set enabled=false where role_name='Employee' and permission_key='projects.view'");
    assert.equal((await read()).status,403);
  });
});
console.log('Own planned load real PostgreSQL/API mixed-unit recalculation, UTC date, missing or zero capacity, permission and own binding passed.');
