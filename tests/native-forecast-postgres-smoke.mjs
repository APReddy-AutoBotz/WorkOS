import {calculateScopedCapacity,calculateScopedCapacitySeries} from '../server/modules/planning/worker-capacity-service.mjs';
import {calculateScopedNativeForecast} from '../server/modules/planning/native-forecast-service.mjs';
import {clientDeployment} from '../server/modules/reports/client-deployment.mjs';
import {actualPercent} from '../shared/actual-work.mjs';
import {quoteCsvCell} from '../shared/csv-cell.mjs';
import {actualWorklogSelection} from '../shared/actual-worklog-report.mjs';
import {forecastCheckpoints,forecastCurrentPlans,forecastExportSelection,forecastLedgerRows} from '../shared/forecast-utilization.mjs';
import {normalizeTimesheetReportFields} from '../shared/timesheet-report-fields.mjs';
import {shiftCapacityDate} from '../shared/worker-capacity.mjs';
import {canonicalHours,sumHours} from '../shared/work-hours.mjs';
import {expectedMigrationsFrom, includeReleaseGrant} from './support/expected-migrations.mjs';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {runMigrations} from '../server/migrate.mjs';
import {commercialFixture as f,withCommercialDatabase,migrateCommercialDatabase,withCommercialApi} from './support/commercial-drafting-test.mjs';
import {withPreNativeMigrations,seedNativeForecast,adoptNativeForecast} from './support/native-forecast-test.mjs';
import {nativeCheckpoint,readNativeForecast,nativeForecastCsv} from '../shared/native-forecast.mjs';
import {assertWorkforceEvidenceAudit,assertWorkforceEvidenceAuditRollback} from './support/workforce-evidence-audit-test.mjs';
const scopedLead='synthetic-native-team-lead';
const table=async(p,t)=>(await p.query(`select to_jsonb(t) v from ${t} t order by to_jsonb(t)::text`)).rows,base='/api/v1/native-forecast/workers/',sha=v=>createHash('sha256').update(v).digest('hex');
await withCommercialDatabase(async({pool})=>withPreNativeMigrations(async rootDir=>{await runMigrations({pool,rootDir,logger:{log(){}}});await seedNativeForecast(pool);const keep=['employees','project_allocations','assignment_versions','worker_capacity_versions','working_calendars','leave_requests','leave_calendar_evidence','actual_work_evidence','timesheets','timesheet_entries','work_submission_evidence','approval_records','role_permissions','system_settings','audit_logs'],before=Object.fromEntries(await Promise.all(keep.map(async t=>[t,await table(pool,t)])));for(const row of before.project_allocations)row.v.fixed_hours=null;
 assert.deepEqual((await migrateCommercialDatabase(pool)).applied,expectedMigrationsFrom('062_wos04_native_forecast_evidence'));
await includeReleaseGrant(pool, before.role_permissions);
assert.deepEqual(await table(pool,'native_forecast_evidence'),[]);for(const t of keep)assert.deepEqual(await table(pool,t),before[t],t+' neutral upgrade');assert.deepEqual((await migrateCommercialDatabase(pool)).applied,[]);for(const t of keep)assert.deepEqual(await table(pool,t),before[t]);}));
await withCommercialDatabase(async({pool,databaseUrl})=>{await migrateCommercialDatabase(pool);const{identities,today,next}=await seedNativeForecast(pool);
 await pool.query("insert into role_permissions(role_name,permission_key,enabled) values('Employee','leave.self_service',true) on conflict(role_name,permission_key) do update set enabled=true");
 await withCommercialApi({enableLeave:true, databaseUrl,identities,timeZone:'Pacific/Kiritimati'},async({request})=>{
 const q=(months=3,start=today)=>new URLSearchParams({startsOn:start,endsOn:nativeCheckpoint(start,months),months:String(months)}),get=(months=3,id=f.ownerId,options={})=>request(base+id+'/period?'+q(months),options),retain=(r,key=randomUUID(),reason='Synthetic retained forecast',options={})=>request(base+f.ownerId+'/evidence',{method:'POST',body:{startsOn:r.startsOn,endsOn:r.endsOn,months:r.months,expectedSourceToken:r.sourceToken,requestId:key,reason},...options});
 assert.equal((await get()).body.result.status,'unavailable');assert.equal((await get(3,f.foreignOwnerId)).status,404);assert.equal((await get(3,f.ownerId,{authenticated:false})).status,401);assert.equal((await get(3,f.ownerId,{identity:identities.reader})).status,403);assert.equal((await request('/api/v1/native-forecast/workers?extra=true')).status,400);assert.equal((await request(base+f.ownerId+'/period?'+q()+'&months=4')).status,400);assert.equal((await request(base+f.ownerId+'/period?startsOn='+today+'&endsOn='+today+'&months=1')).status,400);
 const ids=await adoptNativeForecast(request,today);let result=(await get()).body.result;readNativeForecast(result,f.ownerId,today,nativeCheckpoint(today,3),3);assert.equal(result.status,'available',JSON.stringify(result));assert.deepEqual(result.points.map(p=>p.declaredPercentageExact),['25','25','20','20']);assert.equal(result.assignments.find(a=>a.id===ids.zero).quantityExact,'0');assert.equal(result.assignments.length,4);assert.equal(result.physicalUtilization,null);assert.equal(result.endings.length,3);assert.doesNotMatch(JSON.stringify(result),/comment|cost_rate|margin|email|private leave|contractId/);
 await checkForecastCapacity(pool,today);
 for(const months of[1,2,3]){const native=(await get(months)).body.result,legacy=await request('/api/reports/forecast-utilization?date='+today+'&months='+months);assert.equal(legacy.status,200,JSON.stringify(legacy.body));assert.equal(Number(native.points.at(-1).declaredPercentageExact),Number(legacy.body.rows.find(x=>x.id===f.ownerId).planned_utilization),'matching native backend horizon vector');assert.equal(native.physicalUtilization,null);}
 const noWrites=['project_allocations','assignment_versions','approval_records','worker_capacity_versions','leave_requests','leave_calendar_evidence','timesheets','timesheet_entries','actual_work_evidence','audit_logs'],before=Object.fromEntries(await Promise.all(noWrites.map(async t=>[t,await table(pool,t)])));await get();for(const t of noWrites)assert.deepEqual(await table(pool,t),before[t],t+' read neutrality');
 const key=randomUUID();
 await assertWorkforceEvidenceAuditRollback(pool,'native_forecast_evidence',key,()=>retain(result,key));
 const saved=await retain(result,key);
 await assertWorkforceEvidenceAudit(pool,saved,identities.manager);
 assert.equal(saved.status,201,JSON.stringify(saved.body));const evidence=saved.body.evidence,csv=saved.body.csv,frozen=(await pool.query('select * from native_forecast_evidence where id=$1',[evidence.id])).rows[0];assert.equal(csv,nativeForecastCsv(f,evidence.result));assert.equal(sha(csv),evidence.artifact.sha256);assert.equal(Buffer.byteLength(csv),evidence.artifact.bytes);assert.deepEqual((await retain(result,key)).body.evidence,evidence);assert.equal((await retain(result,key,'Different payload')).status,409);const race=await Promise.all([retain(result,'11111111-1111-4111-8111-111111111111'),retain(result,'11111111-1111-4111-8111-111111111111')]);assert.deepEqual(race.map(x=>x.status).sort(),[200,201]);assert.equal(race[0].body.evidence.id,race[1].body.evidence.id);await assert.rejects(pool.query('update native_forecast_evidence set reason=reason where id=$1',[evidence.id]));await assert.rejects(pool.query('delete from native_forecast_evidence where id=$1',[evidence.id]));await assert.rejects(pool.query("insert into native_forecast_evidence select gen_random_uuid(),organization_id,legal_entity_id,employee_id,99,gen_random_uuid(),request_fingerprint,starts_on,ends_on,months,calculation_version,input_canonical,source_token,result,artifact_csv,artifact_sha256,artifact_bytes,actor_id,active_role,source,reason,created_at from native_forecast_evidence where id=$1",[evidence.id]),{code:'WNF01'});
 const forged=await pool.connect();try{await forged.query('begin');await forged.query("select set_config('workos.native_forecast_context',$1,true)",[JSON.stringify({actorId:frozen.actor_id,activeRole:frozen.active_role,organizationId:frozen.organization_id,legalEntityId:frozen.legal_entity_id,employeeId:frozen.employee_id})]);await assert.rejects(forged.query("insert into native_forecast_evidence select gen_random_uuid(),organization_id,legal_entity_id,employee_id,98,gen_random_uuid(),request_fingerprint,starts_on,ends_on,months,calculation_version,input_canonical,source_token,result,artifact_csv||'changed',artifact_sha256,artifact_bytes,actor_id,active_role,source,reason,created_at from native_forecast_evidence where id=$1",[evidence.id]),{code:'WNF02'});}finally{await forged.query('rollback');forged.release();}
 const versionPath='/api/v1/assignment-versions/assignments/'+ids.primary,current=(await request(versionPath)).body.current;let edited=await request(versionPath+'/versions',{method:'POST',body:{expectedRevision:current.revision,expectedLatestId:current.versionId,definition:{...current.snapshot,quantityExact:'20.00000000000000001'},reason:'Synthetic exact native planner edit'}});assert.equal(edited.status,400,'snapshot contains immutable identity fields; command requires exact definition');const{assignmentId,employeeId,projectId,...definition}=current.snapshot;edited=await request(versionPath+'/versions',{method:'POST',body:{expectedRevision:current.revision,expectedLatestId:current.versionId,definition:{...definition,quantityExact:'20.00000000000000001'},reason:'Synthetic exact native planner edit'}});assert.equal(edited.status,201,JSON.stringify(edited.body));let changed=(await get()).body.result;assert.equal(changed.points[0].declaredPercentageExact,'25.00000000000000001');assert.equal((await retain(result)).status,409);assert.deepEqual((await retain(result,key)).body.evidence,evidence);
 const planningRelease=await request('/api/v1/organization-setup/module-releases/planning',{method:'PUT',body:{
   enabled:true,expectedRevision:0,evidence:'Synthetic utilization report boundary validation'
 }});
 assert.equal(planningRelease.status,201,JSON.stringify(planningRelease.body));
 const splitPlan=await request('/api/reports/resource-planning?date='+today);
 assert.equal(splitPlan.status,200,JSON.stringify(splitPlan.body));
 const splitWorker=splitPlan.body.rows.find(row=>row.employee_id===f.ownerId);
 assert.deepEqual(splitWorker.allocations.map(row=>row.allocation_id).sort(),[ids.primary,ids.split,ids.zero].sort());
 assert.equal(splitWorker.active_project_count,1);
 assert.equal(splitWorker.planned_utilization,25);
 for(const mode of ['actual','planned','forecast']){
   const report=await request('/api/reports/'+mode+'-utilization?date='+today+'&months=1');
   assert.equal(report.status,200,JSON.stringify(report.body));
   const worker=report.body.rows.find(row=>row.id===f.ownerId);
   assert.equal(worker.active_project_count,1);
   assert.equal(Number(worker.planned_utilization),25);
 }
 await pool.query(`insert into timesheets(id,employee_id,week_ending,status,total_hours,billable_hours,organization_id,legal_entity_id)
   values(gen_random_uuid(),$1,'2020-03-22','Submitted',38,38,$2,$3),
         (gen_random_uuid(),$1,'2020-03-29','Approved',20,20,$2,$3),
         (gen_random_uuid(),$1,'2020-04-05','Approved',20,0,$2,$3)`,[f.ownerId,f.organizationId,f.legalEntityId]);
 for(const [day,week,hours] of [
   ['2020-03-14',null,0],
   ['2020-03-15','2020-03-15',7.25],
   ['2020-03-28','2020-03-15',7.25],
   ['2020-03-29','2020-03-29',20],
   ['2020-04-05','2020-04-05',0]
 ]){
   let expected;
   for(const mode of ['actual','planned','forecast']){
     const response=await request('/api/reports/'+mode+'-utilization?date='+day);
     assert.equal(response.status,200,JSON.stringify(response.body));
     const row=response.body.rows.find(worker=>worker.id===f.ownerId);
     assert.equal(row.latest_approved_week,week && week+'T00:00:00.000Z');
     expected=Math.round(hours*1000/response.body.expectedWeeklyHours)/10;
     assert.equal(Number(row.actual_utilization),expected);
     const {summary,thresholds}=response.body;
     assert.equal(summary.actualWorkerCount,week ? 1 : 0);
     assert.equal(summary.averageActual,week ? expected : null);
     assert.equal(summary.actualBelowThreshold,week && (expected<thresholds.low || expected<=thresholds.bench) ? 1 : 0);
   }
   const planning=await request('/api/reports/resource-planning?date='+day);
   assert.equal(planning.status,200,JSON.stringify(planning.body));
   assert.equal(planning.body.rows.find(row=>row.employee_id===f.ownerId).actual_utilization,expected);
 }
 const thresholdKeys=['utilizationThresholdHigh','utilizationThresholdLow','benchThreshold'];
 const originalSettings=(await pool.query('select key,value from system_settings where key=any($1)',[thresholdKeys])).rows;
 await pool.query("insert into system_settings(key,value) select k,'0'::jsonb from unnest($1::text[]) k on conflict(key) do update set value=excluded.value",[thresholdKeys]);
 const reportDate=nativeCheckpoint(today,3);
 const planning=await request('/api/reports/resource-planning?date='+reportDate);
 assert.equal(planning.status,200,JSON.stringify(planning.body));
 const plannedWorker=planning.body.rows.find(row=>row.employee_id===f.ownerId);
 assert(plannedWorker.planned_utilization>0);
 assert.equal(plannedWorker.overloaded,true);
 assert.equal(plannedWorker.bench,false);
 assert.equal(plannedWorker.underloaded,false);
 const reported=await request('/api/reports/forecast-utilization?date='+today+'&months=3');
 assert.equal(reported.status,200,JSON.stringify(reported.body));
 assert.deepEqual(reported.body.thresholds,{high:0,low:0,bench:0});
 assert.equal(reported.body.rows.find(row=>row.id===f.ownerId).utilization_band,'Overloaded');
 const afterRollOff=await request('/api/reports/planned-utilization?date='+shiftCapacityDate(reportDate,1));
 assert.equal(afterRollOff.status,200,JSON.stringify(afterRollOff.body));
 const zeroLoad=afterRollOff.body.rows.filter(row=>Number(row.planned_utilization)===0);
 assert(zeroLoad.some(row=>row.id===f.ownerId));
 assert(zeroLoad.every(row=>row.utilization_band==='Bench'));
 assert.equal(afterRollOff.body.summary.bench,zeroLoad.length);
 await pool.query('delete from system_settings where key=any($1)',[thresholdKeys]);
 const defaults=await request('/api/reports/forecast-utilization?date='+today+'&months=3');
 assert.deepEqual(defaults.body.thresholds,{high:100,low:80,bench:20});
 for(const {key,value} of originalSettings)await pool.query('insert into system_settings(key,value)values($1,$2)',[key,JSON.stringify(value)]);
 const nextForecast=()=>request(base+f.ownerId+'/period?'+q(1,next));
 const baseline=(await nextForecast()).body,beforeFixed=baseline.plannedHours[0];
 const clientReport=async(date,options)=>{
   const response=await request('/api/reports/dashboard/client-deployment?date='+date,options);
   assert.equal(response.status,200,JSON.stringify(response.body));
   assert.equal(response.body.status,'available',JSON.stringify(response.body));
   return response.body;
 };
 // Use a transaction so the portfolio-scale case cannot affect later leave or fixed-hour checks.
 const cohort=await pool.connect();
 try {
   await cohort.query('begin');
   await cohort.query(`insert into employees(id,employee_id,name,email,designation,department,country,primary_country_director_id,status,organization_id,legal_entity_id)
     select 'load-'||n,'LOAD-'||n,'Synthetic '||n,'load-'||n||'@example.invalid',designation,department,country,primary_country_director_id,'Active',organization_id,legal_entity_id
     from employees cross join generate_series(1,100) n where id=$1`,[f.ownerId]);
   await cohort.query(`insert into project_allocations(employee_id,project_id,percentage,start_date,end_date,billable,status,organization_id,legal_entity_id)
     select id,$1,50,$2,$2,true,'Active',organization_id,legal_entity_id from employees where id like 'load-%'`,[f.projectId,next]);
   const scope={organizationScope:{organizationId:f.organizationId,legalEntityId:f.legalEntityId}};
   const workers=()=>"e.id like 'load-%'",projects=()=>'p.organization_id=$1 and p.legal_entity_id=$2';
   let queries=0;
   const counted={query:(...args)=>{queries++;return cohort.query(...args);}};
   const load=()=>clientDeployment(counted,scope,next,null,workers,projects);
   assert.deepEqual(await load(),{status:'unavailable',date:next});
   await cohort.query(`insert into worker_capacity_versions(id,organization_id,legal_entity_id,employee_id,sequence,effective_from,contract_version,definition,weekly_hours,worker_group_id,calendar_override_id,actor_id,active_role,source,reason)
     select gen_random_uuid(),organization_id,legal_entity_id,'load-'||n,1,effective_from,contract_version,definition,weekly_hours,worker_group_id,calendar_override_id,actor_id,active_role,source,'Synthetic portfolio load'
     from worker_capacity_versions cross join generate_series(1,100) n where employee_id=$1 and sequence=1`,[f.ownerId]);
   queries=0;
   const report=await load();
   assert.equal(report.status,'available');
   assert.equal(report.hours,'400');
   assert.equal(report.clients.length,1);
   assert.equal(report.clients[0].people,100);
   assert.ok(queries<=16,`Expected bounded portfolio reads, got ${queries}`);
   const narrowed=await clientDeployment(cohort,scope,next,null,()=>"e.id='load-2'",projects);
   assert.equal(narrowed.hours,'4');
   assert.equal(narrowed.clients[0].people,1);
   assert.deepEqual(await clientDeployment(cohort,scope,next,null,workers,()=>'false'),
     {date:next,status:'available',hours:'0',clients:[],topThreeShare:null});
 } finally {
   await cohort.query('rollback');
   cohort.release();
 }
 const beforeClient=await clientReport(next);
 const outsideDirector=await request('/api/reports/dashboard/client-deployment?date='+next+'&directorId=outside-director');
 assert.deepEqual(outsideDirector.body,{date:next,status:'available',hours:'0',clients:[],topThreeShare:null});
 assert.equal((await request('/api/reports/dashboard/client-deployment?date='+next,{identity:identities.reader})).status,403);
 const fixed=await request('/api/allocations',{method:'POST',body:{employee_id:f.ownerId,project_id:f.projectId,fixed_hours:'8',start_date:today,end_date:next,billable:false,status:'Active'}});
 assert.equal(fixed.status,200,JSON.stringify(fixed.body));
 const withFixed=(await nextForecast()).body;
 assert.equal(withFixed.fixedTotals.find(row=>row.assignmentId===fixed.body.id).hours,'8');
 assert.equal(withFixed.plannedHours[0],sumHours([beforeFixed,'4']));
 assert.equal(withFixed.periodLoad.plannedHours,sumHours([baseline.periodLoad.plannedHours,'4']));
 assert.equal(withFixed.periodLoad.eligibleHours,baseline.periodLoad.eligibleHours);
 assert.equal((await clientReport(next)).hours,sumHours([beforeClient.hours,'4']));
 const projectClient=(await pool.query('select client from projects where id=$1',[f.projectId])).rows[0].client;
 const clientBefore=beforeClient.clients.find(row=>row.client===projectClient);
 const clientWithFixed=(await clientReport(next)).clients.find(row=>row.client===projectClient);
 assert.equal(clientWithFixed.hours,sumHours([clientBefore.hours,'4']));
 assert.equal(clientWithFixed.billableHours,clientBefore.billableHours);
 const leave=await request('/api/leave/requests',{method:'POST',identity:identities.reader,body:{employee_id:f.ownerId,leave_type_id:'leave-type-annual',start_date:today,end_date:today,reason:'Synthetic private forecast leave'}});assert.equal(leave.status,200,JSON.stringify(leave.body));assert(leave.body.calendar_evidence_id);assert.equal((await request('/api/leave/requests/'+leave.body.id+'/status',{method:'PATCH',body:{status:'Approved'}})).status,200);assert.equal((await nextForecast()).body.plannedHours[0],sumHours([beforeFixed,'8']),'Leave on another day reallocates the fixed total to the remaining day');
 const afterLeave=(await nextForecast()).body;
 assert.equal(afterLeave.periodLoad.plannedHours,sumHours([baseline.periodLoad.plannedHours,'8']));
 assert.equal((await clientReport(next)).hours,sumHours([beforeClient.hours,'8']));
 const middle=shiftCapacityDate(next,1);
 const oneDay=await request('/api/allocations',{method:'POST',body:{employee_id:f.ownerId,project_id:f.projectId,percentage:50,start_date:middle,end_date:middle,billable:false,status:'Active'}});
 assert.equal(oneDay.status,200,JSON.stringify(oneDay.body));
 const between=(await nextForecast()).body;
 assert.deepEqual(between.plannedHours,afterLeave.plannedHours);
 assert.equal((await clientReport(next)).hours,sumHours([beforeClient.hours,'8']),'Future assignments leave the selected day unchanged');
 const expectedHours=sumHours([afterLeave.periodLoad.plannedHours,'4']);
 assert.equal(between.periodLoad.plannedHours,expectedHours);
 assert.deepEqual(between.periodLoad.percentage,actualPercent(expectedHours,baseline.periodLoad.eligibleHours));
 const converted=await request('/api/allocations',{method:'POST',body:{id:fixed.body.id,employee_id:f.ownerId,project_id:f.projectId,percentage:10,start_date:today,end_date:next,billable:false,status:'Active'}});
 assert.equal(converted.status,200,JSON.stringify(converted.body));
 assert.equal(converted.body.fixed_hours,null);
 await pool.query('delete from project_allocations where id=$1',[fixed.body.id]);
 changed=(await get()).body.result;assert.equal(changed.points[0].capacity.totals.leaveReductionHoursExact,'8');assert.equal(changed.points[0].declaredPercentageExact,'25.00000000000000001');assert.equal(changed.points[0].band,'underload');assert.equal(changed.physicalUtilization,null);assert.equal((await retain(result)).status,409);const future=await request('/api/v1/actual-work/workers/'+f.ownerId+'/period?startsOn='+today+'&endsOn='+next);assert(future.body.result.reasonCodes.includes('FUTURE_ACTUAL_PERIOD'));
 await pool.query("delete from system_settings where key='benchThreshold'");changed=(await get()).body.result;assert.equal(changed.thresholds,null);assert.equal(changed.points[0].band,null);assert(changed.points[0].reasonCodes.includes('THRESHOLDS_NOT_CONFIGURED'));await pool.query("insert into system_settings(key,value)values('benchThreshold','20')");
 await pool.query("update role_permissions set enabled=true where role_name='Employee'and permission_key='reports.view_utilization'");await pool.query("insert into role_permissions(role_name,permission_key,enabled)values('Employee','reports.view_utilization',true),('Employee','allocations.view',true),('Employee','reports.export',true)on conflict(role_name,permission_key)do update set enabled=true");
 // Reader owns the worker but cannot see a second project's assignment. Return
 // no hidden record/count/quantity and never label the visible subset as bench.
 await pool.query("insert into projects(id,project_code,name,client,manager_id,manager_name,project_type,billable,start_date,end_date,status,country,organization_id,legal_entity_id)values('synthetic-hidden-forecast-project','SYN-HIDDEN','Synthetic confidential hidden project','Synthetic local client',$1,'Synthetic manager','Synthetic',false,$2::date-1,$2::date+400,'Active','US',$3,$4)",[f.otherOwnerId,today,f.organizationId,f.legalEntityId]);const hiddenCreated=await request('/api/allocations',{method:'POST',body:{employee_id:f.ownerId,project_id:'synthetic-hidden-forecast-project',percentage:7,start_date:today,end_date:nativeCheckpoint(today,3),billable:false,status:'Active'}});assert.equal(hiddenCreated.status,200,JSON.stringify(hiddenCreated.body));await pool.query("insert into employees(id,employee_id,name,email,designation,department,country,primary_country_director_id,status,organization_id,legal_entity_id)values($1,'SYN-NATIVE-LEAD','Synthetic native team lead','synthetic-native-lead@example.test','Consultant','Delivery','US','director-commercial','Active',$2,$3)",[scopedLead,f.organizationId,f.legalEntityId]);await pool.query("insert into role_permissions(role_name,permission_key,enabled)select 'TeamLead',k,true from unnest($1::text[])k on conflict(role_name,permission_key)do update set enabled=true",[['employees.view','projects.view','allocations.view','reports.view_utilization','reports.export']]);identities.denied.employeeRecordId=scopedLead;identities.denied.employeeId=(await pool.query('select employee_id from employees where id=$1',[scopedLead])).rows[0].employee_id;await pool.query('update users set employee_record_id=$1,employee_id=$2 where id=$3',[scopedLead,identities.denied.employeeId,identities.denied.id]);await pool.query('update employees set reporting_manager_id=$1 where id=$2',[scopedLead,f.ownerId]);assert.equal((await request(base+f.ownerId+'/evidence?'+q(),{identity:identities.denied})).status,404,'historical project rows are re-scoped');const teamSource=await request('/api/allocations',{method:'POST',body:{employee_id:scopedLead,project_id:f.projectId,percentage:1,start_date:today,end_date:nativeCheckpoint(today,3),billable:true,status:'Active'}});assert.equal(teamSource.status,200,JSON.stringify(teamSource.body));const hidden=await get(3,f.ownerId,{identity:identities.denied});assert.equal(hidden.status,200,JSON.stringify(hidden.body));assert.equal(hidden.body.result.assignments,null);assert.equal(hidden.body.result.sourceReason,'SCOPED_SOURCE_UNAVAILABLE');assert.equal(hidden.body.result.points[0].declaredPercentageExact,null);assert.doesNotMatch(JSON.stringify(hidden.body),/SYN-HIDDEN|confidential|synthetic-hidden-forecast-project|"7"/);
 const history=await request(base+f.ownerId+'/evidence?'+q());assert.equal(history.status,200);assert.equal(history.body.evidence.length,2);const artifact=await request(base+f.ownerId+'/evidence/'+evidence.id+'/artifact?'+q());assert.equal(artifact.status,200);assert.equal(artifact.body.csv,csv);assert.deepEqual((await pool.query('select * from native_forecast_evidence where id=$1',[evidence.id])).rows[0],frozen);await pool.query('update projects set manager_id=$1 where id=$2',[f.otherOwnerId,f.projectId]);assert.equal((await request(base+f.ownerId+'/evidence?'+q(),{identity:identities.reader})).status,200,'own allocation still grants project read');assert.equal((await request(base+f.foreignOwnerId+'/evidence/'+evidence.id+'/artifact?'+q())).status,404);
 // A team lead can see the worker and one of their two projects. Both assignments
 // have timeline issues, but only the visible project contributes to scoped reporting.
 await pool.query("insert into role_permissions(role_name,permission_key,enabled) values('TeamLead','reports.data_quality',true) on conflict(role_name,permission_key) do update set enabled=true");
 const issueType='Allocation outside project timeline';
 const scoped={identity:identities.denied};
 const quality=async(options)=>{
   const response=await request('/api/reports/data-quality',options);
   assert.equal(response.status,200,JSON.stringify(response.body));
   return response.body;
 };
 const beforeQuality=await quality(scoped);
 const planPath='/api/reports/resource-planning?date='+today;
 const restrictedPlan=await request(planPath,scoped);
 for(const mode of ['actual','planned','forecast']){
   const path='/api/reports/'+mode+'-utilization?date='+today+'&months=1';
   const restricted=await request(path,scoped),full=await request(path);
   assert.equal(restricted.status,200,JSON.stringify(restricted.body));
   assert.equal(full.status,200,JSON.stringify(full.body));
   const worker=restricted.body.rows.find(row=>row.id===f.ownerId);
   const fullWorker=full.body.rows.find(row=>row.id===f.ownerId);
   assert.equal(worker.planned_utilization,null);
   assert.equal(worker.active_project_count,null);
   assert.equal(worker.utilization_band,'Unavailable');
   assert.equal(restricted.body.summary.averagePlanned,null);
   assert.equal(restricted.body.summary.bench,restricted.body.rows.filter(row=>row.utilization_band==='Bench').length);
   assert.equal(worker.actual_utilization,fullWorker.actual_utilization);
   assert.ok(Number(fullWorker.planned_utilization)>0);
 }
 const utilizationExport = '/api/reports/utilization-analysis/export';
 const prepareExport = (date, options={}) => request(utilizationExport,{...options,method:'POST',body:{date}});
 const auditResult = async (response, date, options={}) => {
   assert.equal(response.status,200,JSON.stringify(response.body));
   const {csv, recordCount, sha256, sourceDate, fileName, formatVersion} = response.body;
   const observed = await request('/api/reports/planned-utilization?date='+date,options);
   assert.equal(observed.status,200,JSON.stringify(observed.body));
   const {rows,expectedWeeklyHours} = observed.body;
   const expected = rows.map(row => [
     row.employee_id,row.name,row.department,row.country,
     row.planned_utilization === null ? '' : canonicalHours(row.planned_utilization),
     row.latest_approved_week && expectedWeeklyHours>0 ? canonicalHours(row.actual_utilization) : '',
     row.active_project_count,row.status,date,row.latest_approved_week?.slice(0,10),expectedWeeklyHours,
   ].map(quoteCsvCell).join(','));
   assert.equal(sourceDate,date);
   assert.equal(formatVersion,'workos.utilization-analysis/1');
   assert.equal(sha256,sha(csv));
   assert.equal(recordCount,rows.length);
   assert.deepEqual(csv.split('\n').slice(1),expected);
   const correlationId=response.response.headers.get('x-correlation-id');
   const {rows:[receipt]}=await pool.query(
     `select a.new_value, a.legal_entity_id, h.file_name, h.total_rows, h.channel
       from audit_logs a join import_export_logs h on h.id=a.import_batch_id
       where a.correlation_id=$1 and a.action='Export Utilization Analysis'`,[correlationId]);
   assert.equal(receipt.legal_entity_id,f.legalEntityId);
   assert.equal(receipt.file_name,fileName);
   assert.equal(receipt.total_rows,recordCount);
   assert.equal(receipt.channel,'Utilization Analysis');
   assert.deepEqual(receipt.new_value.filters,{date,roster:'scoped eligible workers'});
   assert.equal(receipt.new_value.sha256,sha256);
   assert.equal(receipt.new_value.bytes,Buffer.byteLength(csv));
   return {rows,expected,csv};
 };
 const restrictedExport=await auditResult(await prepareExport(today,scoped),today,scoped);
 assert.doesNotMatch(restrictedExport.csv,/SYN-HIDDEN|confidential|synthetic-hidden-forecast-project/);
 assert.equal(restrictedExport.rows.find(row=>row.id===f.ownerId).planned_utilization,null);
 const measuredZero=await auditResult(await prepareExport('2020-04-05'),'2020-04-05');
 const missingWeek=await auditResult(await prepareExport('2020-03-14'),'2020-03-14');
 const workerCsv=(result)=>result.expected[result.rows.findIndex(row=>row.id===f.ownerId)].split(',');
 assert.equal(workerCsv(measuredZero)[5],quoteCsvCell(0));
 assert.equal(workerCsv(missingWeek)[5],quoteCsvCell(null));
 assert.equal((await prepareExport(today,{authenticated:false})).status,401);
 assert.equal((await request(utilizationExport,{method:'POST',body:{date:today,worker:f.foreignOwnerId},...scoped})).status,400);
 await pool.query("update role_permissions set enabled=false where role_name='TeamLead' and permission_key='reports.export'");
 assert.equal((await prepareExport(today,scoped)).status,403);
 await pool.query("update role_permissions set enabled=true where role_name='TeamLead' and permission_key='reports.export'");
 // The Current overview submits the exact worker snapshot it reviewed.
 const weeklyReport=await request('/api/reports/actual-utilization?date='+today);
 assert.equal(weeklyReport.status,200);
 assert.equal(weeklyReport.response.headers.get('cache-control'),'no-store');
 assert.match(weeklyReport.body.exportToken,/^[a-f0-9]{64}$/);
 const weeklyCommand={date:today,expectedWeeklyToken:weeklyReport.body.exportToken};
 const weeklyExport=(body=weeklyCommand,options={})=>request(utilizationExport,{method:'POST',body,...options});
 const weeklyFile=await weeklyExport();
 assert.equal(weeklyFile.status,200,JSON.stringify(weeklyFile.body));
 assert.equal(weeklyFile.body.sha256,sha(weeklyFile.body.csv));
 assert.equal(weeklyFile.body.recordCount,weeklyReport.body.summary.rows);
 const weeklyLines=weeklyFile.body.csv.split('\n').slice(1);
 assert.deepEqual(weeklyLines,weeklyReport.body.rows.map(row=>[
   row.employee_id,row.name,row.department,row.country,
   row.planned_utilization===null?'':canonicalHours(row.planned_utilization),
   row.latest_approved_week && weeklyReport.body.expectedWeeklyHours>0?canonicalHours(row.actual_utilization):'',
   row.active_project_count,row.status,today,row.latest_approved_week?.slice(0,10),weeklyReport.body.expectedWeeklyHours,
 ].map(quoteCsvCell).join(',')));
 const {rows:[weeklyReceipt]}=await pool.query(
   "select new_value from audit_logs where action='Export Utilization Analysis' and correlation_id=$1",
   [weeklyFile.response.headers.get('x-correlation-id')]);
 assert.equal(weeklyReceipt.new_value.reportToken,weeklyCommand.expectedWeeklyToken);
 assert.equal(weeklyReceipt.new_value.sha256,weeklyFile.body.sha256);
 assert.deepEqual(weeklyReceipt.new_value.filters,{date:today,roster:'scoped eligible workers',basis:'latest approved week'});
 const weeklyHistory=async()=> (await pool.query("select count(*)::int n from import_export_logs where channel='Utilization Analysis'")).rows[0].n;
 const weeklyHistoryCount=await weeklyHistory();
 assert.equal((await weeklyExport({expectedWeeklyToken:weeklyCommand.expectedWeeklyToken})).status,400);
 assert.equal((await weeklyExport({...weeklyCommand,expectedWeeklyToken:weeklyCommand.expectedWeeklyToken.slice(1)})).status,400);
 assert.equal((await weeklyExport({...weeklyCommand,date:'2020-04-05'})).status,409);
 assert.equal((await weeklyExport(weeklyCommand,scoped)).status,409);
 const leadWeekly = await request('/api/reports/actual-utilization?date='+today,scoped);
 const leadCommand = {date:today,expectedWeeklyToken:leadWeekly.body.exportToken};
 await pool.query("update role_permissions set enabled=false where role_name='TeamLead' and permission_key='reports.export'");
 try {
   const deniedWeekly=await weeklyExport(leadCommand,scoped);
   assert.equal(deniedWeekly.status,403);
   assert.equal(deniedWeekly.body.csv,undefined);
 } finally {
   await pool.query("update role_permissions set enabled=true where role_name='TeamLead' and permission_key='reports.export'");
 }
 assert.equal((await weeklyExport(weeklyCommand,{authenticated:false})).status,401);
 const selectedPath = '/api/reports/planned-utilization/export';
 const fullReport = await request('/api/reports/planned-utilization?date='+today);
 assert.equal(fullReport.status,200,JSON.stringify(fullReport.body));
 assert.match(fullReport.body.exportToken,/^[a-f0-9]{64}$/);
 assert.equal((await weeklyExport({...weeklyCommand,expectedWeeklyToken:fullReport.body.exportToken})).status,409);
 const availableRows=fullReport.body.rows.filter(row=>row.planned_utilization!==null).slice(0,2).reverse();
 assert.equal(availableRows.length,2);
 const selection={date:today,expectedToken:fullReport.body.exportToken,workerIds:availableRows.map(row=>row.id)};
 const selectExport=(body=selection,options={})=>request(selectedPath,{method:'POST',body,...options});
 const selective=await selectExport();
 assert.equal(selective.status,200,JSON.stringify(selective.body));
 assert.equal(selective.body.fileName,'planned-utilization-export.csv');
 assert.equal(selective.body.formatVersion,'workos.planned-utilization/1');
 assert.equal(selective.body.recordCount,2);
 assert.equal(sha(selective.body.csv),selective.body.sha256);
 assert.deepEqual(selective.body.csv.split('\n').slice(1).map(line=>line.split(',')[0]),
   availableRows.map(row=>quoteCsvCell(row.employee_id)));
 const {rows:[selectionReceipt]}=await pool.query(
   `select a.new_value,h.channel,h.total_rows from audit_logs a join import_export_logs h on h.id=a.import_batch_id
     where a.correlation_id=$1 and a.action='Export Planned Utilization'`,
   [selective.response.headers.get('x-correlation-id')]);
 assert.deepEqual(selectionReceipt.new_value.filters,{date:today,workerIds:selection.workerIds});
 assert.equal(selectionReceipt.new_value.reportToken,selection.expectedToken);
 assert.equal(selectionReceipt.new_value.sha256,selective.body.sha256);
 assert.equal(selectionReceipt.channel,'Planned Utilization');
 assert.equal(selectionReceipt.total_rows,2);

 const utilisationSelectionCount=async()=> (await pool.query("select count(*)::int n from import_export_logs where channel='Planned Utilization'")).rows[0].n;
 const emptySelection=await selectExport({...selection,workerIds:[]});
 assert.equal(emptySelection.status,200,JSON.stringify(emptySelection.body));
 assert.equal(emptySelection.body.recordCount,0);
 assert.equal(emptySelection.body.csv.split('\n').length,1);
 const selectionHistoryBeforeRefusal=await utilisationSelectionCount();
 const leadReport=await request('/api/reports/planned-utilization?date='+today,scoped);
 assert.equal(leadReport.status,200,JSON.stringify(leadReport.body));
 const incomplete=await selectExport({date:today,expectedToken:leadReport.body.exportToken,workerIds:[f.ownerId]},scoped);
 assert.equal(incomplete.status,409);
 assert.equal(incomplete.body.csv,undefined);
 assert.equal((await selectExport({...selection,workerIds:[f.foreignOwnerId]})).status,409);
 assert.equal((await selectExport({...selection,workerIds:[selection.workerIds[0],selection.workerIds[0]]})).status,400);
 assert.equal((await selectExport(selection,scoped)).status,409);
 const worker=availableRows[0];
 await pool.query('update employees set name=$2 where id=$1',[worker.id,'Synthetic changed planned worker']);
 try {
   const staleWeekly=await weeklyExport();
   assert.equal(staleWeekly.status,409);
   assert.equal(staleWeekly.body.csv,undefined);
   assert.equal(await weeklyHistory(),weeklyHistoryCount);
   const stale=await selectExport();
   assert.equal(stale.status,409,JSON.stringify(stale.body));
   assert.equal(stale.body.csv,undefined);
 } finally {
   await pool.query('update employees set name=$2 where id=$1',[worker.id,worker.name]);
 }
 assert.equal(await utilisationSelectionCount(),selectionHistoryBeforeRefusal);
 const actualPath='/api/reports/actual-utilization/export';
 const sheets=okActual(await request('/api/timesheets'));
 const employees=okActual(await request('/api/employees'));
 function okActual(response) {
   assert.equal(response.status,200,JSON.stringify(response.body));
   return response.body;
 }
 const employeeNames=new Map(employees.map(row=>[row.id,row.name]));
 const displayRows=sheets.map(row=>normalizeTimesheetReportFields(row,employeeNames.get(row.employee_id)));
 const expectedWeeklyHours=fullReport.body.expectedWeeklyHours;
 const globalFilter={sourceDate:today,month:'2020-03',status:'Approved Only',mode:'global'};
 const globalView=actualWorklogSelection(displayRows,globalFilter,expectedWeeklyHours);
 assert.ok(globalView.rows.length>0);
 const ownerRow=displayRows.find(row=>row.employeeId===f.ownerId && row.entries.length>0);
 assert.ok(ownerRow);
 const visibleFilter={sourceDate:today,month:'all',status:'Consolidated',mode:'visible',search:ownerRow.employeeName};
 const visibleView=actualWorklogSelection(displayRows,visibleFilter,expectedWeeklyHours);
 assert.ok(visibleView.rows.some(row=>JSON.parse(row.entries).length>0));
 const exportActual=(filter,view,options={})=>request(actualPath,
   {method:'POST',body:{...filter,expectedDigest:sha(view.observation)},...options});
 for(const [filter,view] of [[globalFilter,globalView],[visibleFilter,visibleView]]){
   const response=await exportActual(filter,view), result=okActual(response);
   assert.equal(result.csv,view.csv);
   assert.equal(result.recordCount,view.rows.length);
   assert.equal(result.sha256,sha(view.csv));
   const {rows:[receipt]}=await pool.query(
     `select a.new_value, a.legal_entity_id, h.total_rows from audit_logs a join import_export_logs h on h.id=a.import_batch_id
       where a.action='Export Actual Utilization' and a.correlation_id=$1`,
     [response.response.headers.get('x-correlation-id')]);
   const {sourceDate,...requestFilters}=filter;
   assert.equal(receipt.legal_entity_id,f.legalEntityId);
   assert.equal(receipt.total_rows,view.rows.length);
   assert.equal(receipt.new_value.sha256,result.sha256);
   assert.equal(receipt.new_value.sourceDate,sourceDate);
   assert.deepEqual(receipt.new_value.filters,{...requestFilters,timesheetIds:view.ids});
 }
 const missingFilter={...visibleFilter,search:'Synthetic no worker match'};
 const missingLedger=okActual(await exportActual(missingFilter,actualWorklogSelection(displayRows,missingFilter,expectedWeeklyHours)));
 assert.equal(missingLedger.recordCount,0);
 assert.equal(missingLedger.csv,'');
 assert.equal((await exportActual({...globalFilter,search:'ignored'},globalView)).status,400);
 assert.equal((await exportActual(globalFilter,globalView,{authenticated:false})).status,401);
 await pool.query("insert into role_permissions(role_name,permission_key,enabled) values('TeamLead','timesheets.submit',true) on conflict(role_name,permission_key)do update set enabled=true");
 assert.equal((await exportActual(visibleFilter,visibleView,scoped)).status,409);
 const actualHistoryCount=async()=> (await pool.query("select count(*)::int n from import_export_logs where channel='Actual Utilization'")).rows[0].n;
 const actualHistory=await actualHistoryCount();
 await pool.query("update system_settings set value=to_jsonb($1::numeric) where key='expectedWeeklyHours'",[expectedWeeklyHours+1]);
 try {
   const staleActual=await exportActual(globalFilter,globalView);
   assert.equal(staleActual.status,409,JSON.stringify(staleActual.body));
   assert.equal(staleActual.body.csv,undefined);
 } finally {
   await pool.query("update system_settings set value=to_jsonb($1::numeric) where key='expectedWeeklyHours'",[expectedWeeklyHours]);
 }
 assert.equal(await actualHistoryCount(),actualHistory);
 const forecastPath='/api/reports/forecast-utilization/export';
 const forecastFilter={sourceDate:today,horizonMonths:3,department:null,search:ownerRow.employeeName};
 const forecastFromRead=async (filters,options={})=>{
   const [readWorkers,readProjects,readAllocations,report]=await Promise.all([
     request('/api/employees',options), request('/api/projects',options), request('/api/allocations',options),
     request('/api/reports/forecast-utilization?'+new URLSearchParams({date:filters.sourceDate,months:filters.horizonMonths}),options),
   ]).then(results=>results.map(okActual));
   const unavailable=new Set(report.rows.filter(row=>row.planned_utilization===null).map(row=>row.id));
   const workers=readWorkers.filter(row=>!unavailable.has(row.id)).map(row=>({
     id:row.id, employeeId:row.employee_id, name:row.name, country:row.country, department:row.department,
     designation:row.designation, status:row.status, utilizationEligible:row.utilization_eligible,
   }));
   const dates=row=>({id:row.id,status:row.status,startDate:row.start_date.slice(0,10),endDate:row.end_date.slice(0,10)});
   const projects=readProjects.map(dates);
   const allocations=readAllocations.filter(row=>!unavailable.has(row.employee_id)).map(row=>({
     ...dates(row),employeeId:row.employee_id,projectId:row.project_id,percentage:Number(row.percentage),
   }));
   const settings={utilizationThresholdHigh:report.thresholds.high,utilizationThresholdLow:report.thresholds.low};
   const points=forecastCheckpoints(filters.sourceDate,filters.horizonMonths);
   const rows=forecastLedgerRows(forecastCurrentPlans(workers,allocations,projects,filters.sourceDate),
     allocations,projects,points,settings,report.rows.filter(row=>!unavailable.has(row.id))
       .map(row=>({id:row.id,plannedUtilization:Number(row.planned_utilization)})));
   return {report,points,selection:forecastExportSelection(rows,filters,settings)};
 };
 const exportForecast=(filters,selection,options={})=>request(forecastPath,{
   method:'POST',body:{...filters,expectedDigest:sha(selection.observation)},...options,
 });
 const forecastView=await forecastFromRead(forecastFilter);
 assert.deepEqual(forecastView.selection.ids,[f.ownerId]);
 assert.equal(forecastView.selection.records[0].horizonLoad,
   Number(forecastView.report.rows.find(row=>row.id===f.ownerId).planned_utilization));
 assert.equal(forecastView.selection.records[0]['Now'],forecastView.selection.records[0].currentPlannedUtilization);
 const forecastResponse=await exportForecast(forecastFilter,forecastView.selection);
 const forecastResult=okActual(forecastResponse);
 assert.equal(forecastResult.formatVersion,'workos.forecast-utilization/1');
 assert.equal(forecastResult.fileName,'forecast-utilization-export.csv');
 assert.equal(forecastResult.csv,forecastView.selection.csv);
 assert.equal(forecastResult.recordCount,1);
 assert.equal(forecastResult.sha256,sha(forecastResult.csv));
 const {rows:[forecastReceipt]}=await pool.query(`
   select a.new_value,a.legal_entity_id,h.total_rows from audit_logs a join import_export_logs h on h.id=a.import_batch_id
   where a.correlation_id=$1 and a.action='Export Forecast Utilization'`,
   [forecastResponse.response.headers.get('x-correlation-id')]);
 assert.equal(forecastReceipt.total_rows,1);
 assert.equal(forecastReceipt.legal_entity_id,f.legalEntityId);
 assert.equal(forecastReceipt.new_value.sourceDate,today);
 assert.equal(forecastReceipt.new_value.sha256,forecastResult.sha256);
 assert.equal(forecastReceipt.new_value.reportToken,sha(forecastView.selection.observation));
 assert.deepEqual(forecastReceipt.new_value.filters,{
   horizonMonths:3,search:forecastFilter.search,department:null,horizonDate:forecastView.report.asOfDate,
   checkpointDates:forecastView.points.map(point=>point.iso),workerIds:[f.ownerId],
   thresholds:{high:forecastView.report.thresholds.high,low:forecastView.report.thresholds.low},
 });
 const scopedView=await forecastFromRead(forecastFilter,scoped);
 assert.deepEqual(scopedView.selection.ids,[],'the worker with hidden project evidence has no export row');
 assert.equal(okActual(await exportForecast(forecastFilter,scopedView.selection,scoped)).csv,'');
 const scopeRefusal=await exportForecast(forecastFilter,forecastView.selection,scoped);
 assert.equal(scopeRefusal.status,409);
 assert.equal(scopeRefusal.body.csv,undefined);
 assert.equal((await exportForecast(forecastFilter,forecastView.selection,{authenticated:false})).status,401);
 assert.equal((await exportForecast({...forecastFilter,horizonMonths:4},forecastView.selection)).status,400);
 assert.equal((await exportForecast({...forecastFilter,sourceDate:'9999-11-30'},forecastView.selection)).status,400);
 assert.equal((await exportForecast({...forecastFilter,workerIds:[f.foreignOwnerId]},forecastView.selection)).status,400);
 await pool.query("update role_permissions set enabled=false where role_name='TeamLead' and permission_key='reports.export'");
 try {
   assert.equal((await exportForecast(forecastFilter,scopedView.selection,scoped)).status,403);
 } finally {
   await pool.query("update role_permissions set enabled=true where role_name='TeamLead' and permission_key='reports.export'");
 }
 const departmentFilter={...forecastFilter,department:forecastView.selection.records[0].department};
 assert.equal((await exportForecast(departmentFilter,forecastView.selection)).status,409,'filter changes invalidate the inspected command');
 const departmentView=await forecastFromRead(departmentFilter);
 assert.equal(okActual(await exportForecast(departmentFilter,departmentView.selection)).csv,forecastResult.csv);
 await pool.query("update employees set department='Synthetic new forecast department' where id=$1",[f.ownerId]);
 try {
   const stale=await exportForecast(departmentFilter,departmentView.selection);
   assert.equal(stale.status,409);
   assert.equal(stale.body.csv,undefined);
 } finally {
   await pool.query('update employees set department=$2 where id=$1',[f.ownerId,departmentFilter.department]);
 }
 const utilizationHistoryCount=async()=> (await pool.query("select count(*)::int n from import_export_logs where channel in ('Utilization Analysis','Planned Utilization','Actual Utilization','Forecast Utilization')")).rows[0].n;
 const historyBeforeFailure=await utilizationHistoryCount();
 await pool.query(`create function synthetic_refuse_utilization_audit() returns trigger language plpgsql
   as $$begin raise exception 'Synthetic receipt refusal'; end$$;
   create trigger synthetic_refuse_utilization_audit before insert on audit_logs for each row
   when (new.action in ('Export Utilization Analysis','Export Planned Utilization','Export Actual Utilization','Export Forecast Utilization')) execute function synthetic_refuse_utilization_audit()`);
 try {
   const refused=await prepareExport(today,scoped);
   assert.equal(refused.status,503);
   assert.equal(refused.body.csv,undefined);
   const refusedWeekly=await weeklyExport();
   assert.equal(refusedWeekly.status,503,JSON.stringify(refusedWeekly.body));
   assert.equal(refusedWeekly.body.csv,undefined);
   const refusedSelection=await selectExport();
   assert.equal(refusedSelection.status,503,JSON.stringify(refusedSelection.body));
   assert.equal(refusedSelection.body.csv,undefined);
   const refusedActual=await exportActual(visibleFilter,visibleView);
   assert.equal(refusedActual.status,503,JSON.stringify(refusedActual.body));
   assert.equal(refusedActual.body.csv,undefined);
   const refusedForecast=await exportForecast(forecastFilter,forecastView.selection);
   assert.equal(refusedForecast.status,503,JSON.stringify(refusedForecast.body));
   assert.equal(refusedForecast.body.csv,undefined);
   assert.equal(await utilizationHistoryCount(),historyBeforeFailure);
 } finally {
   await pool.query('drop trigger synthetic_refuse_utilization_audit on audit_logs; drop function synthetic_refuse_utilization_audit()');
 }
 assert.equal(restrictedPlan.status,200,JSON.stringify(restrictedPlan.body));
 const mixed=restrictedPlan.body.rows.find(row=>row.employee_id===f.ownerId);
 assert.ok(mixed.allocations.some(a=>a.project_id===f.projectId));
 assert.ok(mixed.allocations.every(a=>a.project_id===f.projectId));
 assert.doesNotMatch(JSON.stringify(restrictedPlan.body),/SYN-HIDDEN|synthetic-hidden-forecast-project|Synthetic confidential hidden project/);
 for(const field of ['planned_utilization','billable_allocation_percent','active_project_count','roll_off_date'])assert.equal(mixed[field],null,field);
 for(const band of ['overloaded','bench','underloaded'])assert.equal(mixed[band],false,band);
 assert.equal(restrictedPlan.body.summary.averagePlanned,null);
 assert.ok(restrictedPlan.body.summary.unavailableLoadCount>0);
 const fullPlan=await request(planPath);
 assert.equal(fullPlan.status,200,JSON.stringify(fullPlan.body));
 const fullWorker=fullPlan.body.rows.find(row=>row.employee_id===f.ownerId);
 assert.ok(fullWorker.allocations.some(a=>a.project_id==='synthetic-hidden-forecast-project'));
 assert.ok(fullWorker.planned_utilization>0);
 const command=await request('/api/reports/workforce-command-center?date='+today,scoped);
 assert.equal(command.status,200,JSON.stringify(command.body));
 assert.equal(command.body.unavailableLoadCount,restrictedPlan.body.summary.unavailableLoadCount);
 await pool.query(`insert into project_allocations(id,employee_id,project_id,percentage,start_date,end_date,billable,status,organization_id,legal_entity_id)
   select 'quality-scope-'||id,$1,id,0,start_date-1,start_date,false,'Completed',organization_id,legal_entity_id
   from projects where id=any($2::text[])`,[f.ownerId,[f.projectId,'synthetic-hidden-forecast-project']]);
 const visibleIssue='quality-scope-'+f.projectId,hiddenIssue='quality-scope-synthetic-hidden-forecast-project';
 const globalQuality=await quality();
 assert.ok(globalQuality.issues.some(i=>i.entity_id===visibleIssue));
 assert.ok(globalQuality.issues.some(i=>i.entity_id===hiddenIssue));
 const scopedQuality=await quality(scoped);
 assert.ok(scopedQuality.issues.some(i=>i.entity_id===visibleIssue));
 assert.ok(!scopedQuality.issues.some(i=>i.entity_id===hiddenIssue));
 assert.equal(scopedQuality.issueCount,beforeQuality.issueCount+1);
 assert.equal(scopedQuality.byType[issueType],(beforeQuality.byType[issueType]??0)+1);
 const dashboard=await request('/api/reports/dashboard',scoped);
 assert.equal(dashboard.status,200);
 assert.equal(dashboard.body.dataQuality.issueCount,scopedQuality.issueCount);
 const exported=await request('/api/reports/data-quality/export',{...scoped,method:'POST',body:{}});
 assert.equal(exported.status,200,JSON.stringify(exported.body));
 assert.equal(exported.body.issueCount,scopedQuality.issueCount);
 assert.ok(exported.body.csv.includes(visibleIssue));
 assert.ok(!exported.body.csv.includes(hiddenIssue));
 // Explicit ambiguous existing legacy absence remains unavailable at a future
 // checkpoint. No days-to-hours allocation or zero-availability conclusion.
 const futurePoint=nativeCheckpoint(today,1);await pool.query("insert into leave_requests(id,employee_id,leave_type_id,start_date,end_date,total_days,status,reason)values('synthetic-native-legacy-absence',$1,'leave-type-annual',$2::date,$2::date+1,0.5,'Approved','Synthetic existing ambiguous legacy fixture')",[f.ownerId,futurePoint]);const unknown=(await get()).body.result;assert.equal(unknown.points[1].capacity.status,'unavailable');assert(unknown.points[1].capacity.reasonCodes.includes('LEGACY_ABSENCE_ALLOCATION_UNAVAILABLE'));assert.equal(unknown.points[1].band,null);assert.equal(unknown.physicalUtilization,null);
 // Genuine bounded-read overflow: separate zero source rows are not silently
 // dropped or capped. This only populates the disposable synthetic database.
 await pool.query("insert into project_allocations(id,employee_id,project_id,percentage,start_date,end_date,billable,status,organization_id,legal_entity_id)select 'synthetic-native-limit-'||n,$1,$2,0,$3::date,$4::date,true,'Active',$5,$6 from generate_series(1,1001)n",[f.ownerId,f.projectId,today,nativeCheckpoint(today,3),f.organizationId,f.legalEntityId]);const limited=(await get()).body.result;assert.equal(limited.sourceReason,'FORECAST_SOURCE_LIMIT');assert.equal(limited.assignments,null);assert.equal(limited.points[0].declaredPercentageExact,null);assert.equal(limited.endings,null);assert.deepEqual((await pool.query('select * from native_forecast_evidence where id=$1',[frozen.id])).rows[0],frozen);
 });});
console.log('Native forecast real PostgreSQL fresh/061 upgrade/replay neutrality, API native backend parity/1-2-3 horizons, exact guarded planner edits, full-day leave context/future actual denial, scope/unknown/missing-threshold negatives, concurrent CAS/replay and immutable server CSV/history passed.');

async function checkForecastCapacity(pool,today) {
 const c=await pool.connect();
 const scope={organizationId:f.organizationId,legalEntityId:f.legalEntityId};
 const req={organizationScope:scope};
 const where=(_req,p,alias)=>{
   p.push(scope.organizationId,scope.legalEntityId);
   return `${alias}.organization_id=$1 and ${alias}.legal_entity_id=$2`;
 };
 const start=shiftCapacityDate(today,-1);
 const dates=[0,1,2,3].map(i=>nativeCheckpoint(start,i));
 const end=dates.at(-1);
 try {
   await c.query('begin isolation level repeatable read');
   await c.query(`insert into leave_requests(id,employee_id,leave_type_id,start_date,end_date,total_days,status,reason)
     values('forecast-day-leave',$1,'leave-type-annual',$2,$2,1,'Approved','Synthetic dated absence')`,[f.ownerId,dates[1]]);
   await c.query(`insert into working_calendar_holidays(id,organization_id,calendar_id,holiday_date,label,holiday_type,active,effective_from)
     values('forecast-day-holiday',$1,'synthetic-actual-calendar',$2,'Synthetic holiday','Company',true,'1970-01-01')`,[f.organizationId,dates[2]]);
   const single=(from,to)=>calculateScopedCapacity(c,req,f.ownerId,from,to,where);
   const expected=[];
   for(const date of dates)expected.push(await single(date,date));
   assert.deepEqual(expected.map(({sources:s})=>[s.profiles.length,s.approvedAbsences.length,s.holidays.length]),
     [[0,0,0],[1,1,0],[1,0,1],[1,0,0]]);
   let profileReads=0,simulateCap=false;
   const counted={query:async(sql,params)=>{
     if(sql.includes('from worker_capacity_versions'))profileReads++;
     const response=await c.query(sql,params);
     // Simulate truncation only on the wide holiday read, leaving actual daily reads intact.
     if(simulateCap&&sql.includes('from working_calendar_holidays')&&params[2]!==params[3])
       return {rows:Array(1001).fill(response.rows[0])};
     return response;
   }};
   const forecast=await calculateScopedNativeForecast(counted,req,f.ownerId,start,end,3,where,where);
   assert.equal(profileReads,1,'checkpoints and planned hours share a complete capacity read');
   const inputs=JSON.parse(forecast.inputCanonical);
   assert.deepEqual(inputs.capacityInputs,expected.map(v=>JSON.parse(v.inputCanonical)));
   assert.deepEqual(inputs.fixedRangeCapacityTokens,[(await single(start,end)).result.sourceToken]);
   const series=()=>calculateScopedCapacitySeries(counted,req,f.ownerId,start,end,dates,where);
   assert.deepEqual((await series()).checkpoints,expected);
   simulateCap=true;
   profileReads=0;
   const limited=await series();
   assert.equal(limited.period.sources.limitExceeded,true);
   assert.equal(limited.period.result.status,'unavailable');
   assert.equal(profileReads,5);
   assert.deepEqual(limited.checkpoints,expected);
   await assert.rejects(calculateScopedCapacitySeries(c,req,f.ownerId,start,end,[shiftCapacityDate(end,1)],where),
     {code:'WORKER_CAPACITY_RANGE_INVALID'});
   await assert.rejects(calculateScopedCapacitySeries(c,req,f.foreignOwnerId,start,end,dates,where),
     {code:'WORKER_CAPACITY_NOT_FOUND'});
 } finally {
   await c.query('rollback');
   c.release();
 }
}
