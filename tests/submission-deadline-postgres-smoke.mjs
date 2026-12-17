import {expectedMigrationsFrom, includeReleaseGrant} from './support/expected-migrations.mjs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {copyFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {runMigrations} from '../server/migrate.mjs';
import {commercialFixture as f,commercialServerDir,withCommercialDatabase,withPreCommercialMigrations,migrateCommercialDatabase,seedCommercialReferences,seedCommercialLegacyWork,seedCommercialIdentities,withCommercialApi} from './support/commercial-drafting-test.mjs';
import {amendmentToday,addUtcDays} from './support/commercial-amendments-test.mjs';
import {grantWorkPermissions,workSnapshot} from './support/work-assignment-test.mjs';
const migration='052_wos04_submission_deadline',rule={anchor:'weekly-end-date',timezone:'UTC',daysAfterPeriodEnd:0,time:'00:00',graceMinutes:0,lateTreatment:'warn'};
const periods=async(pool,today)=>{for(const [id,start,end] of [['past',addUtcDays(today,-7),addUtcDays(today,-1)],['boundary',today,today],['future',addUtcDays(today,1),addUtcDays(today,7)],['later',addUtcDays(today,8),addUtcDays(today,14)],['off',addUtcDays(today,15),addUtcDays(today,21)]])await pool.query("insert into reporting_periods(id,organization_id,legal_entity_id,code,name,starts_on,ends_on,status,frequency) values($1,$2,$3,$1,'Synthetic explicit boundary period',$4,$5,'Open','Weekly')",[`deadline-${id}`,f.organizationId,f.legalEntityId,start,end]);};
const table=async(pool,name)=>(await pool.query(`select to_jsonb(t) value from ${name} t order by to_jsonb(t)::text`)).rows;
await withCommercialDatabase(async({pool})=>{await withPreCommercialMigrations(async rootDir=>{
 for(const file of(await readdir(join(commercialServerDir,'migrations'))).filter(file=>/^0(?:4\d|5[01])_/.test(file)))await copyFile(join(commercialServerDir,'migrations',file),join(rootDir,'migrations',file));await runMigrations({pool,rootDir,logger:{log(){}}});await seedCommercialReferences(pool);await seedCommercialLegacyWork(pool);const identities=await seedCommercialIdentities(pool),today=await amendmentToday(pool);await periods(pool,today);
 await pool.query("insert into work_capture_policy_versions(id,organization_id,legal_entity_id,sequence,policy_version,effective_from,minimum_increment,daily_maximum,weekly_maximum,comment_required,actor_id,active_role,source,correlation_id,operation_id) values('synthetic-pre052-policy',$1,$2,1,'work-capture-rules/1',$3,0.25,8,40,false,$4,'Admin','Synthetic upgrade','synthetic-upgrade-correlation','synthetic-upgrade-operation')",[f.organizationId,f.legalEntityId,today,identities.manager.id]);
 await pool.query("update timesheets set status='Submitted' where id=$1",[f.timesheetId]);await pool.query(`insert into work_submission_evidence(id,organization_id,legal_entity_id,timesheet_id,sequence,policy_version,entries,period_references,actor_id,active_role,source,correlation_id,operation_id) select 'synthetic-pre052-submission',$1,$2,$3,1,'assignment-work-date/1',jsonb_build_array(jsonb_build_object('entryId',e.id,'projectId',e.project_id,'workType',e.work_type,'workDate',e.work_date::text,'hours',e.hours::text,'billable',e.billable,'clientName',e.client_name,'category',e.category,'remark',e.remark,'evidenceUrl',e.evidence_url,'workReference',e.work_reference)),'[]'::jsonb,$4,'Admin','Web','synthetic-pre052-correlation','synthetic-pre052-operation' from timesheet_entries e where e.timesheet_id=$3`,[f.organizationId,f.legalEntityId,f.timesheetId,identities.manager.id]);
 await pool.query("insert into import_export_logs(operation,channel,file_name,status,total_rows,valid_rows,error_rows,user_name,organization_id,legal_entity_id,capture_warnings) values('Import','Timesheet Import','synthetic-pre052.csv','Success',1,1,0,'Synthetic upgrade',$1,$2,'[]')",[f.organizationId,f.legalEntityId]);
 const oldRules=await table(pool,'work_capture_policy_versions'),oldLogs=await table(pool,'import_export_logs'),before=await workSnapshot(pool),grants=await table(pool,'role_permissions');for(const row of before.timesheet_entries){row.value.source_identity=null;row.value.category_code=null;row.value.category_reference=null;}assert.deepEqual((await migrateCommercialDatabase(pool)).applied,expectedMigrationsFrom(migration));
 await includeReleaseGrant(pool, grants);
 const after=await workSnapshot(pool);for(const row of after.work_submission_evidence)delete row.value.submission_timing;assert.deepEqual(after,before);assert.deepEqual(await table(pool,'role_permissions'),grants);assert.deepEqual((await migrateCommercialDatabase(pool)).applied,[]);assert.equal((await pool.query('select count(*)::int n from work_capture_policy_versions where submission_deadline is not null')).rows[0].n,0);assert.deepEqual((await pool.query("select to_jsonb(t)-'submission_deadline' value from work_capture_policy_versions t order by to_jsonb(t)::text")).rows,oldRules);assert.deepEqual((await pool.query("select to_jsonb(t)-array['submission_timing','source_identity_check'] value from import_export_logs t order by to_jsonb(t)::text")).rows,oldLogs.map(row=>({value:{...row.value,assignment_policy_warnings:null}})));
});});
for(const lateTreatment of ['warn','block'])await withCommercialDatabase(async({pool,databaseUrl})=>{
 await migrateCommercialDatabase(pool);await seedCommercialReferences(pool);await seedCommercialLegacyWork(pool);const identities=await seedCommercialIdentities(pool);await grantWorkPermissions(pool);await pool.query("insert into role_permissions(role_name,permission_key,enabled) values('TeamLead','timesheets.submit',false) on conflict(role_name,permission_key) do update set enabled=false");const today=await amendmentToday(pool);await periods(pool,today);
 const worker=async()=>{const id=`worker-deadline-${randomUUID()}`;await pool.query("insert into employees(id,employee_id,name,email,designation,department,country,primary_country_director_id,status,organization_id,legal_entity_id) values($1,$1,'Synthetic deadline worker',$2,'Consultant','Delivery','US','director-commercial','Active',$3,$4)",[id,`${id}@example.test`,f.organizationId,f.legalEntityId]);return id;};
 await withCommercialApi({databaseUrl,identities},async({request,baseUrl})=>{
  const path='/api/v1/work-capture-policy',input={expectedLatestId:null,effectiveFrom:today,minimumIncrement:'0.25',dailyMaximum:'8',weeklyMaximum:'40',commentRequired:false,submissionDeadline:{...rule,lateTreatment}},query='/api/v1/work-submission-deadline?dates='+today;
  assert.deepEqual((await request(query)).body.checks,[]);assert.equal((await fetch(baseUrl+query)).status,401);assert.equal((await request(query,{identity:identities.denied})).status,403);assert.equal((await request(query+'&asOf=1900-01-01')).status,200,'unsupported client clock is not used');assert.equal((await request('/api/v1/work-submission-deadline?dates=invalid')).status,400);assert.equal((await request(query,{scope:{organizationId:f.organizationId,legalEntityId:f.otherLegalEntityId}})).status,403);
  assert.equal((await request(path,{method:'POST',identity:identities.reader,body:input})).status,403);
  for(const submissionDeadline of [{...rule,timezone:'Asia/Kolkata'},{...rule,anchor:'browser-date'},{...rule,time:'24:00'},{...rule,daysAfterPeriodEnd:-1},{...rule,graceMinutes:0.1},{...rule,lateTreatment:'allow'}])assert.equal((await request(path,{method:'POST',body:{...input,submissionDeadline}})).status,400);
  const configured=await request(path,{method:'POST',body:input});assert.equal(configured.status,201,JSON.stringify(configured.body));assert.deepEqual(configured.body.submissionDeadline,input.submissionDeadline);assert.equal((await request(path,{method:'POST',body:input})).status,409);
  const timing=(await request(query)).body.checks;assert.equal(timing.length,1);assert.equal(timing[0].state,'overdue');assert.equal(timing[0].timezone,'UTC');assert.equal(timing[0].lateTreatment,lateTreatment);assert.equal(timing[0].policyId,configured.body.id);assert.equal((await request(query+'&evaluated_at=1900-01-01')).body.checks[0].state,'overdue');
  const exact=await pool.query('select work_submission_timing($1,$2,array[$3::date],$4::timestamptz) checks',[f.organizationId,f.legalEntityId,today,today+'T00:00:00Z']);assert.equal(exact.rows[0].checks[0].state,'before-deadline');
  const draftBody={employee_id:await worker(),week_ending:today,status:'Draft',entries:[{work_type:'Client Misc Task',client_name:'Synthetic deadline context',category:'Synthetic deadline work',work_date:today,hours:'0.25',remark:'Synthetic retained deadline note',billable:false,evidence_url:'https://example.test/deadline',work_reference:'TASK-DEADLINE'}]};
  const qualityPath='/api/reports/data-quality',lateIssue='Late timesheet submission';
  await pool.query("insert into user_permission_grants(user_id,permission_key) values($1,'reports.data_quality'),($2,'reports.data_quality') on conflict do nothing",
    [identities.manager.id,identities.reader.id]);
  const lateRows=async identity=>{
    const quality=await request(qualityPath,{identity});
    assert.equal(quality.status,200,JSON.stringify(quality.body));
    return quality.body.issues.filter(row=>row.issue_type===lateIssue);
  };
  const saved=await request('/api/timesheets',{method:'POST',body:draftBody});
  assert.equal(saved.status,200,JSON.stringify(saved.body));
  assert.deepEqual(await lateRows(identities.manager),[]);
  const before=await workSnapshot(pool);
  const submitted=await request('/api/timesheets',{method:'POST',body:{...draftBody,status:'Submitted',submission_timing:[],evaluated_at:'1900-01-01'}});
  if(lateTreatment==='block'){assert.equal(submitted.status,422,JSON.stringify(submitted.body));assert.equal(submitted.body.code,'WORK_SUBMISSION_DEADLINE_BLOCKED');assert.deepEqual(await workSnapshot(pool),before);await assert.rejects(pool.query("update timesheets set status='Submitted' where id=$1",[saved.body.id]),error=>error.code==='WDL01');assert.deepEqual(await workSnapshot(pool),before);}
  else {
    assert.equal(submitted.status,200,JSON.stringify(submitted.body));
    assert.equal(submitted.body.work_assurance.submissionTiming[0].state,'overdue');
    const snapshot=(await pool.query('select * from work_submission_evidence where timesheet_id=$1',[saved.body.id])).rows[0];
    assert.deepEqual(snapshot.submission_timing,submitted.body.work_assurance.submissionTiming);
    const history=await request('/api/v1/timesheets/'+saved.body.id+'/submissions');
    assert.deepEqual(history.body.submissions[0].submissionTiming,snapshot.submission_timing);
    const submittedIssues=await lateRows(identities.manager);
    assert.deepEqual(submittedIssues.map(row=>[row.entity_type,row.entity_id,row.owner]),
      [['Timesheet',saved.body.id,draftBody.employee_id]]);
    assert.deepEqual(await lateRows(identities.reader),[]);
    assert.equal((await request('/api/timesheets/'+saved.body.id+'/status',{method:'PATCH',body:{status:'Approved'}})).status,200);
    assert.deepEqual(await lateRows(identities.manager),submittedIssues);
    assert.deepEqual((await pool.query('select * from work_submission_evidence where id=$1',[snapshot.id])).rows[0],snapshot);
    await assert.rejects(pool.query("update work_submission_evidence set submission_timing='[]' where id=$1",[snapshot.id]));
  }
  for(const versioned of [false,true]){
   const employeeId=await worker(),row={employeeId,weekEnding:today,workType:'Client Misc Task',clientName:'Synthetic deadline import',category:'Synthetic imported work',date:today,hours:0.25,billable:false,status:'Submitted',remark:'Synthetic import note'},url=versioned?'/api/v1/imports/timesheets/apply':'/api/imports/timesheets/apply';const call=(status,dryRun=false,key=randomUUID())=>request(url,{method:'POST',headers:versioned?{'Idempotency-Key':key}:{},body:{fileName:'synthetic-deadline.csv',rows:[{...row,status}],...(versioned?{schemaVersion:'timesheet-import/1',dryRun}:{})}});
   const original=await workSnapshot(pool);if(versioned){const preview=await call('Submitted',true);assert.equal(preview.status,200,JSON.stringify(preview.body));assert.equal(preview.body.validRows,lateTreatment==='warn'?1:0);assert.deepEqual(await workSnapshot(pool),original);}
   const key=randomUUID(),applied=await call('Submitted',false,key);assert.equal(applied.status,200,JSON.stringify(applied.body));assert.equal(applied.body.validRows,lateTreatment==='warn'?1:0);if(lateTreatment==='block'){assert(applied.body.errors.some(error=>error.code==='WORK_SUBMISSION_DEADLINE_BLOCKED'));assert.deepEqual(await workSnapshot(pool),original);const draft=await call('Draft');assert.equal(draft.body.validRows,1);assert.equal(draft.body.submissionTiming[0].checks[0].state,'overdue');}else{assert.equal(applied.body.submissionTiming[0].checks[0].state,'overdue');assert.deepEqual(applied.body.log.submission_timing,applied.body.submissionTiming);if(versioned)assert.deepEqual((await call('Submitted',false,key)).body,applied.body,'replay retains original timing instant/result');}
  }
  if (lateTreatment==='warn') {
    await pool.query("insert into roles(name) values('ProjectManager') on conflict(name) do nothing");
    await pool.query("insert into user_roles(user_id,role_id) select $1,id from roles where name='ProjectManager'",
      [identities.reader.id]);
    await pool.query('update users set employee_id=$1,employee_record_id=$1 where id=$2',
      [f.ownerId,identities.reader.id]);
    const hiddenProject='synthetic-deadline-hidden-project';
    await pool.query("insert into projects(id,project_code,name,client_id,client,manager_id,manager_name,start_date,end_date,status,organization_id,legal_entity_id) select $1,'SYN-DEADLINE-HIDDEN','Synthetic hidden project',client_id,client,$2,manager_name,start_date,end_date,status,organization_id,legal_entity_id from projects where id=$3",
      [hiddenProject,f.otherOwnerId,f.projectId]);
    const makeSheet=async (week,projects,latestState)=>{
      const {rows:[sheet]}=await pool.query("insert into timesheets(employee_id,week_ending,status,total_hours,billable_hours,organization_id,legal_entity_id) values($1,$2,'Submitted',1,1,$3,$4) returning id",
        [f.ownerId,week,f.organizationId,f.legalEntityId]);
      const {rows:entries}=await pool.query("insert into timesheet_entries(timesheet_id,project_id,work_type,work_date,hours) select $1,id,'Project Work',$2,1 from unnest($3::text[]) id returning id,project_id",
        [sheet.id,week,projects]);
      const pinned=entries.map(entry=>({entryId:entry.id,projectId:entry.project_id,workDate:week,kind:'legacy-neutral'}));
      const states=latestState==='overdue'?['overdue']:['overdue',latestState];
      for (const [sequence,state] of states.entries()) {
        await pool.query("insert into work_submission_evidence(id,organization_id,legal_entity_id,timesheet_id,sequence,policy_version,entries,period_references,actor_id,active_role,source,correlation_id,operation_id,submission_timing) values($1,$2,$3,$4,$5,'assignment-work-date/1',$6,'[]',$7,'Admin','Synthetic report fixture',$1,$1,$8)",
          [randomUUID(),f.organizationId,f.legalEntityId,sheet.id,sequence+1,JSON.stringify(pinned),identities.manager.id,
            JSON.stringify([{version:'submission-deadline/1',state,lateTreatment:'warn'}])]);
      }
      return sheet.id;
    };
    const visible=await makeSheet('2020-03-22',[f.projectId],'overdue');
    const mixed=await makeSheet('2020-03-29',[f.projectId,hiddenProject],'overdue');
    const timely=await makeSheet('2020-04-05',[f.projectId],'before-deadline');
    const admin=await lateRows(identities.manager);
    assert.ok(admin.some(row=>row.entity_id===mixed));
    assert.ok(!admin.some(row=>row.entity_id===timely));
    const scoped=await request(qualityPath,{identity:identities.reader,role:'ProjectManager'});
    assert.equal(scoped.status,200,JSON.stringify(scoped.body));
    assert.deepEqual(scoped.body.issues.filter(row=>row.issue_type===lateIssue).map(row=>row.entity_id),[visible]);
  }
  const oldBody={...input,expectedLatestId:configured.body.id,effectiveFrom:addUtcDays(today,1)};delete oldBody.submissionDeadline;const inherited=await request(path,{method:'POST',body:oldBody});assert.equal(inherited.status,201);assert.deepEqual(inherited.body.submissionDeadline,input.submissionDeadline);
  // Real SQL inheritance preserves enabled policy; explicit future disable stays neutral.
  const sql=await pool.query("insert into work_capture_policy_versions(id,organization_id,legal_entity_id,sequence,policy_version,effective_from,minimum_increment,daily_maximum,weekly_maximum,comment_required,actor_id,active_role,source,correlation_id,operation_id) values($1,$2,$3,3,'work-capture-rules/1',$4,0.25,8,40,false,$5,'Admin','Synthetic SQL','synthetic-deadline-correlation','synthetic-deadline-operation') returning submission_deadline",['deadline-inherited-'+randomUUID(),f.organizationId,f.legalEntityId,addUtcDays(today,8),identities.manager.id]);assert.deepEqual(sql.rows[0].submission_deadline,input.submissionDeadline);
  const off=await request(path,{method:'POST',body:{...input,expectedLatestId:(await request(path)).body.latestId,effectiveFrom:addUtcDays(today,15),submissionDeadline:null}});assert.equal(off.status,201);assert.equal(off.body.submissionDeadline,null);assert.deepEqual((await request('/api/v1/work-submission-deadline?dates='+addUtcDays(today,15))).body.checks,[]);assert.equal((await request(query)).body.checks[0].state,'overdue');
  const unknown=await request('/api/v1/work-submission-deadline?dates='+addUtcDays(today,30));assert.deepEqual(unknown.body.checks,[],'explicit off remains off where later period is absent');
  // Supported short initial Weekly boundary exercises real-clock enforcement.
  // Ordinary seven-day periods and year-crossing grace use the same real SQL evaluator.
  const year=new Date(today+'T00:00:00Z').getUTCFullYear()+1,startYear=`${year}-12-25`,endYear=`${year}-12-31`;await pool.query("insert into reporting_periods(id,organization_id,legal_entity_id,code,name,starts_on,ends_on,status,frequency) values('deadline-year',$1,$2,'SYN-YEAR','Synthetic seven-day year boundary',$3,$4,'Open','Weekly')",[f.organizationId,f.legalEntityId,startYear,endYear]);
  const graceRule={...rule,daysAfterPeriodEnd:1,time:'23:30',graceMinutes:90},graceVersion=await request(path,{method:'POST',body:{...input,expectedLatestId:off.body.id,effectiveFrom:startYear,submissionDeadline:graceRule}});assert.equal(graceVersion.status,201,JSON.stringify(graceVersion.body));
  const evaluate=async instant=>(await pool.query('select work_submission_timing($1,$2,array[$3::date],$4::timestamptz) checks',[f.organizationId,f.legalEntityId,endYear,instant])).rows[0].checks[0];
  const nextYear=year+1;assert.equal((await evaluate(`${nextYear}-01-01T23:30:00Z`)).state,'before-deadline');assert.equal((await evaluate(`${nextYear}-01-02T00:00:00Z`)).state,'grace');assert.equal((await evaluate(`${nextYear}-01-02T01:00:00Z`)).state,'grace');assert.equal((await evaluate(`${nextYear}-01-02T01:00:00.001Z`)).state,'overdue');
  assert.equal((await request('/api/v1/work-submission-deadline?dates='+`${nextYear}-01-03`)).body.checks,null,'enabled rule plus missing Weekly authority remains unavailable');
  if(lateTreatment==='block'){const raceWorker=await worker(),raceBody={...draftBody,employee_id:raceWorker,status:'Submitted'},original=await workSnapshot(pool);const responses=await Promise.all([request('/api/timesheets',{method:'POST',body:raceBody}),request('/api/timesheets',{method:'POST',body:raceBody})]);assert(responses.every(response=>response.status===422&&response.body.code==='WORK_SUBMISSION_DEADLINE_BLOCKED'));assert.deepEqual(await workSnapshot(pool),original);}

 });
});
console.log('Submission deadlines real PostgreSQL/API fresh/051 upgrade/replay neutrality; explicit UTC warn/block/off, equality, Draft preservation, manual/both imports/preview/replay, SQL guard, scope/CAS/history and old-editor inheritance passed.');
