import {assertReleaseGrantUpgrade, expectedMigrationsFrom} from './support/expected-migrations.mjs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {copyFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {runMigrations} from '../server/migrate.mjs';
import {commercialFixture as f,commercialServerDir,withCommercialDatabase,withPreCommercialMigrations,migrateCommercialDatabase,seedCommercialReferences,seedCommercialLegacyWork,seedCommercialIdentities,withCommercialApi} from './support/commercial-drafting-test.mjs';
import {amendmentToday,addUtcDays} from './support/commercial-amendments-test.mjs';
import {grantWorkPermissions,seedWorkPeriods,workSnapshot} from './support/work-assignment-test.mjs';
const migration='053_wos04_work_source_identity',source={namespace:'synthetic.account/Case',externalId:'WORK-Case<雪>'};
const claims=async pool=>(await pool.query('select to_jsonb(c) value from work_entry_source_claims c order by namespace,external_id')).rows;
await withCommercialDatabase(async({pool})=>{await withPreCommercialMigrations(async rootDir=>{
 for(const file of(await readdir(join(commercialServerDir,'migrations'))).filter(file=>/^0(?:4\d|5[0-2])_/.test(file)))await copyFile(join(commercialServerDir,'migrations',file),join(rootDir,'migrations',file));await runMigrations({pool,rootDir,logger:{log(){}}});await seedCommercialReferences(pool);await seedCommercialLegacyWork(pool);const actors=await seedCommercialIdentities(pool);await pool.query("update timesheets set status='Submitted' where id=$1",[f.timesheetId]);await pool.query(`insert into work_submission_evidence(id,organization_id,legal_entity_id,timesheet_id,sequence,policy_version,entries,period_references,actor_id,active_role,source,correlation_id,operation_id) select 'synthetic-pre053-submission',$1,$2,$3,1,'assignment-work-date/1',jsonb_build_array(jsonb_build_object('entryId',e.id,'projectId',e.project_id,'workType',e.work_type,'workDate',e.work_date::text,'hours',e.hours::text,'billable',e.billable,'clientName',e.client_name,'category',e.category,'remark',e.remark,'evidenceUrl',e.evidence_url,'workReference',e.work_reference)),'[]'::jsonb,$4,'Admin','Web','synthetic-pre053-correlation','synthetic-pre053-operation' from timesheet_entries e where e.timesheet_id=$3`,[f.organizationId,f.legalEntityId,f.timesheetId,actors.manager.id]);
 await pool.query("insert into import_export_logs(operation,channel,file_name,status,total_rows,valid_rows,error_rows,user_name,organization_id,legal_entity_id) values('Import','Timesheet Import','synthetic-pre053.csv','Success',1,1,0,'Synthetic legacy source',$1,$2)",[f.organizationId,f.legalEntityId]);const oldLogs=(await pool.query('select to_jsonb(t) value from import_export_logs t order by id')).rows;
 const before=await workSnapshot(pool),grants=(await pool.query('select to_jsonb(r) value from role_permissions r order by role_name,permission_key')).rows;for(const row of before.timesheet_entries){row.value.source_identity=null;row.value.category_code=null;row.value.category_reference=null;}
 assert.deepEqual((await migrateCommercialDatabase(pool)).applied,expectedMigrationsFrom(migration));assert.deepEqual(await workSnapshot(pool),before);assertReleaseGrantUpgrade(grants.map(r=>r.value),(await pool.query('select to_jsonb(r) value from role_permissions r order by role_name,permission_key')).rows.map(r=>r.value));assert.deepEqual(await claims(pool),[]);assert.deepEqual((await pool.query("select to_jsonb(t)-'source_identity_check' value from import_export_logs t order by id")).rows,oldLogs.map(row=>({value:{...row.value,assignment_policy_warnings:null}})));assert.equal((await pool.query('select count(*)::int n from import_export_logs where source_identity_check is not null')).rows[0].n,0);assert.deepEqual((await migrateCommercialDatabase(pool)).applied,[]);assert.deepEqual(await workSnapshot(pool),before);
});});
await withCommercialDatabase(async({pool,databaseUrl})=>{
 await migrateCommercialDatabase(pool);await seedCommercialReferences(pool);await seedCommercialLegacyWork(pool);const identities=await seedCommercialIdentities(pool);await grantWorkPermissions(pool);const today=await amendmentToday(pool);await seedWorkPeriods(pool,today);
 const worker=async(legal=f.legalEntityId)=>{const id='worker-source-'+randomUUID();await pool.query("insert into employees(id,employee_id,name,email,designation,department,country,primary_country_director_id,status,organization_id,legal_entity_id) values($1,$1,'Synthetic source worker',$2,'Consultant','Delivery','US','director-commercial','Active',$3,$4)",[id,id+'@example.test',f.organizationId,legal]);return id;};
 for(const externalId of ['bad\u0085control','edge\u00a0','edge\ufeff','bad\u2028line'])assert.equal((await pool.query('select valid_work_source_identity($1::jsonb) valid',[JSON.stringify({...source,externalId})])).rows[0].valid,false,'SQL identity shape must match exact Unicode rules');
 const entry={work_type:'Client Misc Task',client_name:'Synthetic source context',category:'Synthetic source category',work_date:today,hours:'0.25000000000000001',remark:'Synthetic source work note',billable:false,evidence_url:'https://example.test/source',work_reference:'TASK-SOURCE',source_identity:source};
 await withCommercialApi({databaseUrl,identities},async({request})=>{
  const id=await worker(),body={employee_id:id,week_ending:today,status:'Draft',entries:[entry]},post=value=>request('/api/timesheets',{method:'POST',body:value});
  for(const value of [{namespace:'x'},{...source,extra:true},{...source,externalId:' edged '},{...source,namespace:'invalid space'},{...source,externalId:'bad\nvalue'}])assert.equal((await post({...body,entries:[{...entry,source_identity:value}]})).status,400);
  assert.equal((await post({...body,organization_id:'forged',actor_id:'forged'})).status,200);const saved=(await request('/api/timesheets')).body.find(row=>row.employee_id===id);assert.deepEqual(saved.entries[0].source_identity,source);const header=saved.id,initialClaims=await claims(pool);assert.equal(initialClaims.length,1);assert.equal((await pool.query("select payload->>'hours' hours from work_entry_source_claims")).rows[0].hours,entry.hours);
  assert.equal((await post({...body,entries:[{...entry,hours:entry.hours+'0'}]})).status,200,'equivalent exact quantities retain the claim');assert.deepEqual(await claims(pool),initialClaims,'unchanged full replacement retains original claim');const omitted={...entry};delete omitted.source_identity;delete omitted.evidence_url;delete omitted.work_reference;const compatibility=await post({...body,entries:[omitted]});assert.equal(compatibility.status,200,JSON.stringify(compatibility.body));assert.deepEqual(compatibility.body.entries[0].source_identity,source);assert.deepEqual(await claims(pool),initialClaims);
  const assertRejected=async value=>{const before=await workSnapshot(pool),sourceBefore=await claims(pool),result=await post(value);assert.equal(result.status,409,JSON.stringify(result.body));assert.match(result.body.code,/^WORK_SOURCE_/);assert.deepEqual(await workSnapshot(pool),before);assert.deepEqual(await claims(pool),sourceBefore);};
  const beforeFailedSource=await claims(pool);assert.equal((await post({...body,employee_id:await worker(),week_ending:addUtcDays(today,1),status:'Submitted',entries:[{...entry,source_identity:{...source,externalId:'FUTURE-DENIED'}}]})).status,422);assert.deepEqual(await claims(pool),beforeFailedSource);
  await assertRejected({...body,entries:[{...entry,hours:'0.5'}]});await assertRejected({...body,entries:[{...entry,hours:'0.25000000000000002'}]});await assertRejected({...body,entries:[{...entry,source_identity:null}]});await assertRejected({...body,entries:[{...entry,source_identity:{...source,externalId:'changed'}}]});await assertRejected({...body,entries:[{...entry,source_identity:null,client_name:'New unrelated context'}]});await assertRejected({...body,employee_id:await worker()});await assertRejected({...body,week_ending:addUtcDays(today,-1),entries:[{...entry,work_date:addUtcDays(today,-1)}]});await assertRejected({...body,entries:[entry,{...entry,client_name:'Another source context'}]});
  for(const sql of ["update timesheet_entries set hours=0.5 where timesheet_id=$1","update timesheet_entries set source_identity=null where timesheet_id=$1","delete from timesheet_entries where timesheet_id=$1"]){const before=await workSnapshot(pool);await assert.rejects(pool.query(sql,[header]),error=>['WSI01','WSI02'].includes(error.code));assert.deepEqual(await workSnapshot(pool),before);assert.deepEqual(await claims(pool),initialClaims);}
  await assert.rejects(pool.query("update timesheets set week_ending=$2 where id=$1",[header,addUtcDays(today,-1)]),error=>error.code==='WSI02');await assert.rejects(pool.query('delete from work_entry_source_claims where timesheet_id=$1',[header]));await assert.rejects(pool.query("insert into work_entry_source_claims(organization_id,legal_entity_id,namespace,external_id,timesheet_id,payload) values($1,$2,'unbacked','unbacked',$3,'{}')",[f.organizationId,f.legalEntityId,header]),error=>error.code==='WSI02');
  const caseBody={...body,employee_id:await worker(),entries:[{...entry,source_identity:{...source,namespace:source.namespace.toLowerCase()}}]};assert.equal((await post(caseBody)).status,200,'explicit namespace case remains distinct');
  const otherWorker=await worker(f.otherLegalEntityId),otherHeader=(await pool.query("insert into timesheets(employee_id,week_ending,status,total_hours,billable_hours,organization_id,legal_entity_id) values($1,$2,'Draft',0.25,0,$3,$4) returning id",[otherWorker,today,f.organizationId,f.otherLegalEntityId])).rows[0].id;
  await pool.query("insert into timesheet_entries(timesheet_id,work_type,client_name,work_date,hours,billable,source_identity) values($1,'Client Misc Task','Synthetic other legal source',$2,0.25,false,$3)",[otherHeader,today,JSON.stringify(source)]);assert.equal((await pool.query('select count(*)::int n from work_entry_source_claims where namespace=$1 and external_id=$2',[source.namespace,source.externalId])).rows[0].n,2,'exact keys are independently scoped by legal entity');assert.equal((await request('/api/timesheets',{scope:{organizationId:f.organizationId,legalEntityId:f.otherLegalEntityId}})).status,403);
  const plain={...body,employee_id:await worker(),entries:[{...entry,source_identity:null}]},plainSaved=await post(plain);assert.equal(plainSaved.status,200);const plainHeader=plainSaved.body.id,tokenBefore=(await pool.query('select work_capture_write_token($1) token',[plainHeader])).rows[0].token;await pool.query('update timesheet_entries set source_identity=$2 where timesheet_id=$1',[plainHeader,JSON.stringify({...source,externalId:'DIRECT-ONLY'})]);assert.notEqual((await pool.query('select work_capture_write_token($1) token',[plainHeader])).rows[0].token,tokenBefore,'identity-only SQL changes invalidate complete-row revisions');
  const raced={...source,externalId:'CONCURRENT'},raceWorkers=[await worker(),await worker()],race=await Promise.all(raceWorkers.map(employee_id=>post({...body,employee_id,entries:[{...entry,source_identity:raced}]})));assert.deepEqual(race.map(result=>result.status).sort(),[200,409]);assert.equal((await pool.query('select count(*)::int n from timesheets where employee_id=any($1::text[])',[raceWorkers])).rows[0].n,1);
  for(const versioned of [false,true]){
   const employeeId=await worker(),identity={...source,externalId:'IMPORT-'+versioned},row={employeeId,weekEnding:today,workType:'Client Misc Task',clientName:'Synthetic imported source',category:'Synthetic imported identity',date:today,hours:'0.5',remark:'Synthetic imported note',billable:versioned?' N ':' no ',status:'Draft',sourceIdentity:identity},url=versioned?'/api/v1/imports/timesheets/apply':'/api/imports/timesheets/apply';const call=(rows,dryRun=false,key=randomUUID())=>request(url,{method:'POST',headers:versioned?{'Idempotency-Key':key}:{},body:{fileName:'synthetic-source.csv',rows,...(versioned?{schemaVersion:'timesheet-import/1',dryRun}:{})}});
   const retainedWorker = await worker();
   const retainedCode = 'code-'+randomUUID();
   await pool.query('update employees set employee_id=$1 where id=$2',[retainedCode,retainedWorker]);
   const wholeRow = {...row, employeeId:retainedWorker, sourceIdentity:null};
   const independentWorker = await worker();
   assert.equal((await call([wholeRow])).body.validRows,1);
   const savedWeek = async () => (await pool.query(`select to_jsonb(t) header, to_jsonb(e) entry from timesheets t
     join timesheet_entries e on e.timesheet_id=t.id where t.employee_id=$1 and t.week_ending=$2 order by e.id`,[retainedWorker,today])).rows;
   const beforeWeek = await savedWeek();
   assert.equal(beforeWeek.length,1);
   const independent = {...wholeRow, employeeId:independentWorker};
   const sibling = {...wholeRow, employeeId:retainedCode, clientName:'Synthetic companion', hours:'1'};
   for (const bad of [
     {...wholeRow, clientName:''},
     {...wholeRow, status:'Submitted'},
   ]) {
     const rows=[sibling, bad, independent];
     if (versioned) {
       const preview=await call(rows,true);
       assert.equal(preview.body.validRows,1,JSON.stringify(preview.body));
       assert.deepEqual(await savedWeek(),beforeWeek);
     }
     const result=await call(rows);
     assert.equal(result.body.status,'Partial',JSON.stringify(result.body));
     assert.equal(result.body.validRows,1);
     assert(result.body.errors.some(e=>e.rowNumber===2 && e.code==='WORK_IMPORT_WEEK_INVALID'));
     assert.deepEqual(await savedWeek(),beforeWeek);
   }
   assert.equal((await pool.query('select count(*)::int n from timesheets where employee_id=$1 and week_ending=$2',[independentWorker,today])).rows[0].n,1);
   const beforeBillable = await workSnapshot(pool);
   const existingClaims = await claims(pool);
   const invalid = await call([row, {...row, billable:'treu'}]);
   assert.equal(invalid.status, 400);
   assert.equal(versioned ? invalid.body.error.code : invalid.body.code, 'INVALID_IMPORT_BILLABLE');
   assert.deepEqual(await workSnapshot(pool), beforeBillable);
   assert.deepEqual(await claims(pool), existingClaims);
   for (const [channel, schemaVersion, fields] of [
     ['allocations', 'allocation-control/1', {employeeId, projectId:f.projectId, percentage:10, startDate:today, endDate:today}],
     ['projects', 'project-master/1', {projectCode:'SYN-BILLABLE', name:'Synthetic import', client:'Synthetic client', managerId:employeeId, startDate:today, endDate:today}],
   ]) {
     const result = await request((versioned ? '/api/v1' : '/api')+'/imports/'+channel+'/apply', {
       method:'POST', headers: versioned ? {'Idempotency-Key':randomUUID()} : {},
       body:{fileName:'synthetic.csv', rows:[{...fields, billable:'treu'}], ...(versioned ? {schemaVersion} : {})},
     });
     assert.equal(result.status, 400, JSON.stringify(result.body));
     assert.equal(versioned ? result.body.error.code : result.body.code, 'INVALID_IMPORT_BILLABLE');
   }
   if(versioned){const workBefore=await workSnapshot(pool),sourceBefore=await claims(pool),preview=await call([row],true);assert.equal(preview.status,200,JSON.stringify(preview.body));assert.equal(preview.body.validRows,1);assert.deepEqual(await workSnapshot(pool),workBefore);assert.deepEqual(await claims(pool),sourceBefore);}
   const key=randomUUID(),applied=await call([row],false,key);assert.equal(applied.status,200,JSON.stringify(applied.body));assert.equal(applied.body.validRows,1);assert.equal(applied.body.sourceIdentityCheck.version,'work-source/1');assert.equal(applied.body.sourceIdentityCheck.linkedEntries,1);await assert.rejects(pool.query("update import_export_logs set source_identity_check=null where id=$1",[applied.body.log.id]),error=>error.code==='23514');if(versioned){assert.deepEqual((await call([row],false,key)).body,applied.body);assert.equal((await call([{...row,hours:'1'}],false,key)).status,409);}
   if (versioned) {
     const before = await workSnapshot(pool);
     const retryKey = randomUUID();
     await withCommercialApi({databaseUrl, identities, worklogProvider:'disabled'}, async ({request: offlineRequest}) => {
       const intake = (requestKey, entries) => offlineRequest(url, {
         method:'POST', headers:{'Idempotency-Key':requestKey},
         body:{fileName:'synthetic-source.csv', rows:entries, schemaVersion:'timesheet-import/1', dryRun:false},
       });
       assert.deepEqual((await intake(key, [row])).body, applied.body);
       assert.equal((await intake(key, [{...row, hours:'1'}])).status, 409);
       const unavailable = await intake(retryKey, [row]);
       assert.equal(unavailable.status, 503);
       assert.equal(unavailable.body.error.code, 'WORKLOG_PROVIDER_UNAVAILABLE');
       assert.deepEqual(await workSnapshot(pool), before);
       assert.equal((await pool.query('select count(*)::int as n from import_export_idempotency where idempotency_key=$1', [retryKey])).rows[0].n, 0);
     });
     const retried = await call([row], false, retryKey);
     assert.equal(retried.body.validRows, 1);
     assert.deepEqual((await call([row], false, retryKey)).body, retried.body);
   }
   const persisted = await pool.query('select billable from timesheet_entries where source_identity=$1::jsonb', [JSON.stringify(identity)]);
   assert.deepEqual(persisted.rows, [{billable:false}]);
   const workBefore=await workSnapshot(pool),sourceBefore=await claims(pool),conflict=await call([{...row,hours:'1'}]);assert.equal(conflict.status,200);assert.equal(conflict.body.validRows,0);assert(conflict.body.errors.some(error=>error.code==='WORK_SOURCE_IDENTITY_CONFLICT'));assert.deepEqual(await workSnapshot(pool),workBefore);assert.deepEqual(await claims(pool),sourceBefore);const unchanged=await call([row]);assert.equal(unchanged.body.validRows,1);assert.deepEqual(await claims(pool),sourceBefore);
  }
  const stagedSource={...source,externalId:'STAGED'},rows=await Promise.all([0,1].map(async n=>({employeeId:await worker(),weekEnding:today,workType:'Client Misc Task',clientName:'Synthetic staged '+n,date:today,hours:0.25,billable:false,status:'Draft',sourceNamespace:stagedSource.namespace,externalWorklogId:stagedSource.externalId})));const batch=(dryRun,values=rows)=>request('/api/v1/imports/timesheets/apply',{method:'POST',headers:{'Idempotency-Key':randomUUID()},body:{fileName:'synthetic-staged-source.csv',schemaVersion:'timesheet-import/1',dryRun,rows:values}});const workBefore=await workSnapshot(pool),sourceBefore=await claims(pool),preview=await batch(true);assert.equal(preview.body.validRows,1,JSON.stringify(preview.body));assert.equal(preview.body.errorRows,1);assert.deepEqual(await workSnapshot(pool),workBefore);assert.deepEqual(await claims(pool),sourceBefore);const applied=await batch(false);assert.equal(applied.body.validRows,1);assert.equal(applied.body.errorRows,1);assert.equal((await claims(pool)).length,sourceBefore.length+1);
  const partial=await batch(true,[{...rows[0],sourceNamespace:'missing',externalWorklogId:undefined}]);assert.equal(partial.body.validRows,0);assert(partial.body.errors.some(error=>error.code==='WORK_SOURCE_IDENTITY_INVALID'));
  const submitted=await post({...body,status:'Submitted'});assert.equal(submitted.status,200,JSON.stringify(submitted.body));const snapshot=(await pool.query('select * from work_submission_evidence where timesheet_id=$1',[header])).rows[0];assert.deepEqual(snapshot.entries[0].sourceIdentity,source);assert.deepEqual((await request(`/api/v1/timesheets/${header}/submissions`)).body.submissions[0].entries[0].sourceIdentity,source);assert.equal((await request(`/api/timesheets/${header}/status`,{method:'PATCH',body:{status:'Approved'}})).status,200);assert.deepEqual((await pool.query('select * from work_submission_evidence where id=$1',[snapshot.id])).rows[0],snapshot);assert.equal((await post({...body,status:'Submitted'})).status,409,'identity does not waive retained-state immutability');
  {
    await pool.query(`insert into role_permissions(role_name,permission_key,enabled)
      values('Admin','integrations.identity',true) on conflict(role_name,permission_key) do update set enabled=true`);
    const workerById = await worker(), workerByCode = await worker();
    const uniqueWorkerId = await worker();
    const workerCode = 'SYNTHETIC-IMPORT-MAPPING-CODE';
    await pool.query('update employees set employee_id=$2 where id=$1',[workerById,workerCode]);
    await pool.query('update employees set employee_id=$2 where id=$1',[workerByCode,workerById]);
    const projectById = f.projectId;
    const projectByCode = 'p-synthetic-worklog-map';
    await pool.query(`insert into projects(id,project_code,name,client_id,client,manager_id,manager_name,
      start_date,end_date,status,organization_id,legal_entity_id)
      values($1,$2,'Synthetic mapped project',$3,'Synthetic client',$4,'Synthetic commercial owner',
        $5,$5,'Active',$6,$7)`,[projectByCode,projectById,f.clientId,f.ownerId,today,f.organizationId,f.legalEntityId]);
    const row = {employeeId:workerById,weekEnding:today,workType:'Client Misc Task',
      clientName:'Synthetic import context',date:today,hours:1,billable:false,status:'Draft'};
    const importWork = (rows,{versioned=true,dryRun=false,requestKey=randomUUID(),clientErrors}={}) =>
      request((versioned ? '/api/v1' : '/api')+'/imports/timesheets/apply',{
        method:'POST',headers:versioned ? {'Idempotency-Key':requestKey} : {},
        body:{fileName:'synthetic-private-mapping.csv',rows,...(clientErrors && {clientErrors}),
          ...(versioned && {schemaVersion:'timesheet-import/1',dryRun})},
      });
    const logBefore = await workSnapshot(pool);
    await pool.query(`insert into role_permissions(role_name,permission_key,enabled)
      values('TeamLead','imports.manage',true) on conflict(role_name,permission_key) do update set enabled=true`);
    await pool.query('update users set employee_record_id=$2,employee_id=$2 where id=$1',[identities.denied.id,uniqueWorkerId]);
    await pool.query('update employees set reporting_manager_id=$2 where id=$1',[workerById,uniqueWorkerId]);
    const restricted = await request('/api/imports/timesheets/apply',{
      method:'POST',identity:identities.denied,
      body:{fileName:'synthetic-restricted-mapping.csv',rows:[row]},
    });
    assert.equal(restricted.status,200,JSON.stringify(restricted.body));
    assert.equal(restricted.body.validRows,0);
    assert.deepEqual(restricted.body.errors,[{rowNumber:2,field:'employeeId',
      message:'Timesheet must reference an active employee.',sourceIdentifier:null}]);
    assert.deepEqual(await workSnapshot(pool),logBefore);
    const legacy = await importWork([row],{versioned:false});
    assert.equal(legacy.status,200,JSON.stringify(legacy.body));
    assert.equal(legacy.body.validRows,0,'a legacy request must never pick either ambiguous worker');
    assert.deepEqual(legacy.body.errors.map(error=>[error.field,error.code]),[['employeeId','WORKLOG_WORKER_MAPPING_AMBIGUOUS']]);
    assert.deepEqual(await workSnapshot(pool),logBefore);
    const ambiguousProject = {...row,employeeId:uniqueWorkerId,workType:'Project Work',projectId:projectById};
    const guardedRows = [row,{...row,employeeId:workerCode},{...row,employeeId:workerByCode},ambiguousProject];
    const preview = await importWork(guardedRows,{dryRun:true});
    const guardCodes = ['WORKLOG_WORKER_MAPPING_AMBIGUOUS','WORKLOG_PROJECT_MAPPING_AMBIGUOUS',
      'WORK_IMPORT_WEEK_INVALID','WORK_IMPORT_WEEK_INVALID'];
    assert.equal(preview.status,200,JSON.stringify(preview.body));
    assert.equal(preview.body.validRows,0,'a possible match must not be replaced by a partial worksheet');
    assert.deepEqual(preview.body.errors.map(error=>error.code),guardCodes);
    const healthBefore = (await request('/api/integrations/health')).body.latestWorklogApply;
    assert.equal(healthBefore.mappingGaps,undefined,'preview and legacy requests do not replace versioned applied health');
    const clientErrors=[{rowNumber:6,field:'projectId',code:'WORKLOG_PROJECT_MAPPING_AMBIGUOUS',message:'Synthetic untrusted note'}];
    const options={requestKey:randomUUID(),clientErrors};
    const applied = await importWork(guardedRows,options);
    assert.equal(applied.status,200,JSON.stringify(applied.body));
    assert.equal(applied.body.validRows,0);
    assert.deepEqual(applied.body.errors.map(error=>error.code),[undefined,...guardCodes]);
    assert.deepEqual(await workSnapshot(pool),logBefore);
    assert.deepEqual((await importWork(guardedRows,options)).body,applied.body);
    const health = await request('/api/integrations/health');
    assert.equal(health.status,200);
    assert.deepEqual(health.body.latestWorklogApply.mappingGaps,{worker:1,project:1});
    assert.equal(health.body.latestWorklogApply.errors,5);
    const scopedHealth = JSON.stringify(health.body.latestWorklogApply);
    for (const value of [workerById,workerByCode,projectByCode,'synthetic-private-mapping.csv','Synthetic untrusted note']) {
      assert(!scopedHealth.includes(value));
    }
    assert.equal((await request('/api/integrations/health',{identity:identities.reader})).status,403);
    assert.equal((await request('/api/integrations/health',{scope:{organizationId:f.organizationId,legalEntityId:f.otherLegalEntityId}})).status,403);

    const lookup = await importWork([{...row,employeeId:workerCode}]);
    assert.equal(lookup.body.validRows,1,'a corrected unambiguous reference is accepted under a new request');
    assert.equal((await pool.query('select employee_id from timesheets where employee_id=$1 and week_ending=$2',
      [workerById,today])).rowCount,1);
    assert.equal((await pool.query('select employee_id from timesheets where employee_id=$1 and week_ending=$2',
      [workerByCode,today])).rowCount,0);
    const otherWorker = await worker(f.otherLegalEntityId);
    await pool.query('update employees set employee_id=$2 where id=$1',[otherWorker,workerByCode]);
    const distinct = await importWork([{...row,employeeId:workerByCode},{...row,employeeId:uniqueWorkerId}]);
    assert.equal(distinct.body.validRows,2,'out-of-entity matches and two matching fields on one record do not create ambiguity');
    assert.equal((await pool.query('select employee_id from timesheets where employee_id=$1',[otherWorker])).rowCount,0);
    const cleanHealth = await request('/api/integrations/health');
    assert.equal(cleanHealth.body.latestWorklogApply.errors,0);
    assert.equal(cleanHealth.body.latestWorklogApply.mappingGaps,undefined);
  }
 });
});
console.log('Work source identity real PostgreSQL/API fresh/052 upgrade/replay, exact claims/decimals, omission/history, create-conflict/SQL/concurrency, both imports/CSV aliases/staged preview/replay, scoped mapping refusals and retained decisions passed.');
