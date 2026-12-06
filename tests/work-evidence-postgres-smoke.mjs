import {expectedMigrationsFrom, includeReleaseGrant} from './support/expected-migrations.mjs';
import assert from 'node:assert/strict';
import {syntheticCredential} from './support/synthetic-values.mjs';
import {copyFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {runMigrations} from '../server/migrate.mjs';
import {commercialFixture as f,commercialServerDir,withCommercialDatabase,withPreCommercialMigrations,migrateCommercialDatabase,
 seedCommercialReferences,seedCommercialLegacyWork,seedCommercialIdentities,withCommercialApi} from './support/commercial-drafting-test.mjs';
import {amendmentToday} from './support/commercial-amendments-test.mjs';
import {grantWorkPermissions,workSnapshot,seedWorkPeriods} from './support/work-assignment-test.mjs';
import {verifyTimesheetEntryAudit} from './support/timesheet-entry-audit.mjs';
const migration='047_wos04_work_entry_evidence',link='https://example.test/work/42?revision=1#note',nextLink='https://example.test/work/43';
await withCommercialDatabase(async({pool,databaseUrl})=>{
 await withPreCommercialMigrations(async rootDir=>{
  for(const file of (await readdir(join(commercialServerDir,'migrations'))).filter(file=>/^04[0-6]_/.test(file)))await copyFile(join(commercialServerDir,'migrations',file),join(rootDir,'migrations',file));
  await runMigrations({pool,rootDir,logger:{log(){}}});await seedCommercialReferences(pool);await seedCommercialLegacyWork(pool);
  const identities=await seedCommercialIdentities(pool);
  await pool.query("update timesheets set status='Submitted' where id=$1",[f.timesheetId]);
  await pool.query(`insert into work_submission_evidence(id,organization_id,legal_entity_id,timesheet_id,sequence,policy_version,entries,period_references,actor_id,active_role,source,correlation_id,operation_id)
   select 'synthetic-pre047-submission',$1,$2,$3,1,'assignment-work-date/1',jsonb_build_array(jsonb_build_object(
    'entryId',e.id,'projectId',e.project_id,'workType',e.work_type,'workDate',e.work_date::text,'hours',e.hours::text,'billable',e.billable,'clientName',e.client_name,'category',e.category,'remark',e.remark)),
    '[]'::jsonb,$4,'Admin','Web','synthetic-pre047-correlation','synthetic-pre047-operation' from timesheet_entries e where e.timesheet_id=$3`,[f.organizationId,f.legalEntityId,f.timesheetId,identities.manager.id]);
  const oldHistory=(await pool.query('select to_jsonb(w) value from work_submission_evidence w')).rows;
  for(const row of oldHistory){row.value.duplicate_entry_check=null;row.value.submission_timing=null;} // additive 050; no historical diagnostic is inferred
  assert.equal(Object.hasOwn(oldHistory[0].value.entries[0],'evidenceUrl'),false);

  const before=(await pool.query('select to_jsonb(e) value from timesheet_entries e order by id')).rows;
  const grants=(await pool.query('select to_jsonb(r) value from role_permissions r order by to_jsonb(r)::text')).rows;
  assert.deepEqual((await migrateCommercialDatabase(pool)).applied,expectedMigrationsFrom(migration));
  await includeReleaseGrant(pool, grants);
  assert.deepEqual((await pool.query("select to_jsonb(e)-array['evidence_url','work_reference','source_identity','category_code','category_reference'] value from timesheet_entries e order by id")).rows,before);
  assert.equal((await pool.query('select count(*)::int n from timesheet_entries where evidence_url is not null')).rows[0].n,0);
  assert.deepEqual((await pool.query('select to_jsonb(r) value from role_permissions r order by to_jsonb(r)::text')).rows,grants);
  assert.deepEqual((await migrateCommercialDatabase(pool)).applied,[]);
  assert.deepEqual((await pool.query('select to_jsonb(w) value from work_submission_evidence w')).rows,oldHistory,'upgrade and replay leave pre047 immutable JSON byte-equivalent');
  await grantWorkPermissions(pool);
  await pool.query(`insert into reporting_periods(id,organization_id,legal_entity_id,code,name,starts_on,ends_on,status,frequency)
   values('evidence-legacy-first',$1,$2,'SYN-EVIDENCE-LEGACY-1','Synthetic legacy first','2020-03-08','2020-03-14','Open','Weekly'),
   ('evidence-legacy-second',$1,$2,'SYN-EVIDENCE-LEGACY-2','Synthetic legacy second','2020-03-15','2020-03-21','Open','Weekly')`,[f.organizationId,f.legalEntityId]);
  await withCommercialApi({databaseUrl,identities},async({request})=>{
   const approved=await request(`/api/timesheets/${f.timesheetId}/status`,{method:'PATCH',body:{status:'Approved'}});assert.equal(approved.status,200,JSON.stringify(approved.body));
   assert.deepEqual((await pool.query('select to_jsonb(w) value from work_submission_evidence w')).rows,oldHistory,'ordinary approval accepts old missing/null evidence without rewriting its snapshot');
  });

 });
});
await withCommercialDatabase(async({pool,databaseUrl})=>{
 assert((await migrateCommercialDatabase(pool)).applied.includes(migration));
 await seedCommercialReferences(pool);await seedCommercialLegacyWork(pool);const identities=await seedCommercialIdentities(pool);await grantWorkPermissions(pool);
 const today=await amendmentToday(pool);await seedWorkPeriods(pool,today);
 const worker=async()=>{const id=`worker-evidence-${randomUUID()}`;await pool.query(`insert into employees(id,employee_id,name,email,designation,department,country,primary_country_director_id,status,organization_id,legal_entity_id)
  values($1,$1,'Synthetic evidence worker',$2,'Consultant','Delivery','US','director-commercial','Active',$3,$4)`,[id,`${id}@example.test`,f.organizationId,f.legalEntityId]);return id;};
 const entry={work_type:'Client Misc Task',client_name:'Synthetic evidence context',category:'Synthetic evidence category',work_date:today,hours:'0.25',remark:'Synthetic evidence comment',billable:false,evidence_url:link};
 const input=(employeeId,entries=[entry])=>({employee_id:employeeId,week_ending:today,status:'Draft',entries});
 await withCommercialApi({databaseUrl,identities},async({request})=>{
  await verifyTimesheetEntryAudit({pool,request,worker,today,identities,scope:f});
  const post=body=>request('/api/timesheets',{method:'POST',body});
  const id=await worker();let saved=await post(input(id));assert.equal(saved.status,200,JSON.stringify(saved.body));
  const read=async()=>(await request('/api/timesheets')).body.find(row=>row.id===saved.body.id);
  let raw=await read();assert.equal(raw.entries[0].evidence_url,link);
  const audit=(await pool.query("select new_value from audit_logs where module='Timesheets' and entity_id=$1 order by created_at desc limit 1",[saved.body.id])).rows[0];assert.equal(audit.new_value.entryEvidence[0].evidence_url,link);
  const {evidence_url:_omitted,...legacyEntry}=entry;
  saved=await post({...input(id,[{...legacyEntry,hours:'0.5'}]),expected_write_token:saved.body.write_token});assert.equal(saved.status,200);assert.equal((await read()).entries[0].evidence_url,link,'legacy omission preserves the matching link');
  const before=await workSnapshot(pool);
  const ambiguous=await post(input(id,[{...legacyEntry,category:'Changed context'}]));assert.equal(ambiguous.status,409);assert.equal(ambiguous.body.code,'WORK_EVIDENCE_REPLACEMENT_CONFLICT');assert.deepEqual(await workSnapshot(pool),before);
  // Evidence-only SQL change is part of the complete physical write revision.
  const oldToken=saved.body.write_token;await pool.query('update timesheet_entries set evidence_url=$2 where timesheet_id=$1',[saved.body.id,nextLink]);
  const afterEvidence=await workSnapshot(pool);assert.notEqual((await read()).write_token,oldToken);
  const stale=await post({...input(id),expected_write_token:oldToken});assert.equal(stale.status,409);assert.equal(stale.body.code,'WORK_CAPTURE_WRITE_CONFLICT');assert.deepEqual(await workSnapshot(pool),afterEvidence);
  saved=await post({...input(id,[{...entry,evidence_url:null}]),expected_write_token:(await read()).write_token});assert.equal(saved.status,200);assert.equal((await read()).entries[0].evidence_url,null);
  saved=await post(input(id,[{...entry,evidence_url:''}]));assert.equal(saved.status,200);assert.equal((await read()).entries[0].evidence_url,null);
  const credentialUrl = new URL('https://example.test/work');
  credentialUrl.username = 'synthetic-user';
  credentialUrl.password = syntheticCredential();
  for(const evidence_url of ['javascript:alert(1)','//example.test/work',credentialUrl.href,'https://example.test/'+ 'x'.repeat(2048)]){
   const snapshot=await workSnapshot(pool);assert.equal((await post(input(id,[{...entry,evidence_url}]))).status,400);assert.deepEqual(await workSnapshot(pool),snapshot);
  }
  await assert.rejects(pool.query("update timesheet_entries set evidence_url='javascript:synthetic' where timesheet_id=$1",[saved.body.id]),error=>error.code==='23514');
  const scopeBefore=await workSnapshot(pool);assert.equal((await request('/api/timesheets',{method:'POST',scope:{organizationId:f.organizationId,legalEntityId:f.otherLegalEntityId},body:input(id)})).status,403);assert.deepEqual(await workSnapshot(pool),scopeBefore);

  // Existing Submitted -> Rejected -> correction -> Submitted history retains
  // each evidence URL independently. No change to the approval state machine.
  saved=await post({...input(id),status:'Submitted'});assert.equal(saved.status,200,JSON.stringify(saved.body));
  const snapshots=async()=>(await pool.query('select id,entries from work_submission_evidence where timesheet_id=$1 order by sequence',[saved.body.id])).rows;
  const original=(await snapshots())[0];assert.equal(original.entries[0].evidenceUrl,link);
  await assert.rejects(pool.query('update timesheet_entries set evidence_url=$2 where timesheet_id=$1',[saved.body.id,nextLink]),error=>error.code==='WWP01');
  assert.equal((await post(input(id,[{...entry,evidence_url:nextLink}]))).body.code,'WORK_HISTORY_IMMUTABLE');
  let decision=await request(`/api/timesheets/${saved.body.id}/status`,{method:'PATCH',body:{status:'Rejected',reason:'Synthetic evidence correction'}});assert.equal(decision.status,200,JSON.stringify(decision.body));
  const currentApproval = async () => {
    const response = await request('/api/approvals');
    assert.equal(response.status, 200);
    return response.body.find(row => row.entity_type === 'Timesheet' && row.entity_id === saved.body.id);
  };
  const rejectedApproval = await currentApproval();
  assert.equal(rejectedApproval.status, 'Rejected');
  assert.ok(rejectedApproval.decided_at && rejectedApproval.approver_name);
  const beforeCorrection = await workSnapshot(pool);
  await pool.query(`create function refuse_correction_audit() returns trigger language plpgsql as $$
    begin raise exception 'Synthetic resubmission audit unavailable'; end $$;
    create trigger refuse_correction_audit before insert on audit_logs for each row
      when (new.action='Resubmit Timesheet Approval') execute function refuse_correction_audit()`);
  try {
    assert.equal((await post({...input(id,[{...entry,evidence_url:nextLink}]),status:'Submitted'})).status, 500);
    assert.deepEqual(await workSnapshot(pool), beforeCorrection);
    assert.deepEqual(await currentApproval(), rejectedApproval);
  } finally {
    await pool.query('drop trigger refuse_correction_audit on audit_logs; drop function refuse_correction_audit()');
  }
  saved=await post({...input(id,[{...entry,evidence_url:nextLink}]),status:'Submitted'});assert.equal(saved.status,200,JSON.stringify(saved.body));
  const pendingApproval = await currentApproval();
  assert.equal(pendingApproval.id, rejectedApproval.id);
  assert.equal(pendingApproval.created_at, rejectedApproval.created_at, 'the original delegation boundary is retained');
  assert.equal(pendingApproval.status, 'Pending');
  for (const field of ['decided_at', 'approver_id', 'approver_name', 'approver_role', 'comments']) {
    assert.equal(pendingApproval[field], null, 'a corrected submission has no prior decision in ' + field);
  }
  const {rows: [resubmission]} = await pool.query(`select * from audit_logs where action='Resubmit Timesheet Approval'
    and entity_id=$1`, [pendingApproval.id]);
  assert.equal(resubmission.user_id, identities.manager.id);
  assert.equal(resubmission.legal_entity_id, f.legalEntityId);
  assert.equal(resubmission.old_value.status, 'Rejected');
  assert.equal(resubmission.old_value.decided_at, rejectedApproval.decided_at);
  assert.equal(resubmission.old_value.comments, 'Synthetic evidence correction');
  assert.equal(resubmission.new_value.status, 'Pending');
  assert.equal(resubmission.new_value.approver_id, null);
  const storedReview = async () => (await pool.query('select * from approval_records where id=$1', [pendingApproval.id])).rows[0];
  assert.equal((await storedReview()).decided_at, null);
  // An earlier application could already have written the prior decision into a pending row.
  await pool.query(`update approval_records set decided_at=$2,approver_id=$3,approver_name=$4,approver_role=$5
    where id=$1`, [pendingApproval.id,rejectedApproval.decided_at,rejectedApproval.approver_id,
    rejectedApproval.approver_name,rejectedApproval.approver_role]);
  const historicalRow = await storedReview();
  assert.ok(historicalRow.decided_at);
  assert.deepEqual(await currentApproval(), pendingApproval);
  const sla = await request('/api/reports/approval-sla');
  assert.equal(sla.status, 200);
  assert.deepEqual(sla.body.rows.find(row => row.id === pendingApproval.id), pendingApproval);
  assert.deepEqual(await storedReview(), historicalRow, 'reading historical state does not change it');
  const retained=await snapshots();assert.equal(retained.length,2);assert.deepEqual(retained[0],original);assert.equal(retained[1].entries[0].evidenceUrl,nextLink);
  decision=await request(`/api/timesheets/${saved.body.id}/status`,{method:'PATCH',body:{status:'Approved'}});assert.equal(decision.status,200,JSON.stringify(decision.body));
  assert.equal((await pool.query('select count(*)::int n from work_submission_decisions where submission_id=any($1::text[])',[retained.map(row=>row.id)])).rows[0].n,2);
  await assert.rejects(pool.query("update work_submission_evidence set entries='[]'::jsonb where id=$1",[original.id]),error=>Boolean(error.code));

  for(const versioned of [false,true]){
   const employeeId=await worker(),path=versioned?'/api/v1/imports/timesheets/apply':'/api/imports/timesheets/apply';
   const row={employeeId,weekEnding:today,workType:entry.work_type,clientName:entry.client_name,category:entry.category,date:today,hours:'0.25',remark:entry.remark,billable:false,status:'Draft',evidenceUrl:link};
   const imported=(rows,dryRun=false,key=randomUUID())=>request(path,{method:'POST',headers:versioned?{'Idempotency-Key':key}:{},body:{fileName:'synthetic-evidence.csv',rows,...(versioned?{schemaVersion:'timesheet-import/1',dryRun}:{})}});
   const stored=async()=>(await pool.query('select e.evidence_url from timesheet_entries e join timesheets t on t.id=e.timesheet_id where t.employee_id=$1',[employeeId])).rows;
   if(versioned){const previewBefore=await workSnapshot(pool);assert.equal((await imported([row],true)).body.validRows,1);assert.deepEqual(await workSnapshot(pool),previewBefore);}
   const key=randomUUID();assert.equal((await imported([row],false,key)).body.status,'Success');assert.deepEqual(await stored(),[{evidence_url:link}]);
   if(versioned){const replayBefore=await workSnapshot(pool);assert.equal((await imported([row],false,key)).body.status,'Success');assert.deepEqual(await workSnapshot(pool),replayBefore);}
   const {evidenceUrl:_field,...legacyRow}=row;assert.equal((await imported([{...legacyRow,hours:'0.5'}])).body.status,'Success');assert.deepEqual(await stored(),[{evidence_url:link}]);
   const replacementBefore=await workSnapshot(pool);
   const rejected=await imported([{...legacyRow,category:'Changed category'}],versioned);assert.equal(rejected.body.validRows,0);assert.equal(rejected.body.errors[0].code,'WORK_EVIDENCE_REPLACEMENT_CONFLICT');assert.deepEqual(await workSnapshot(pool),replacementBefore);
   assert.equal((await imported([{...row,evidenceUrl:null}])).body.status,'Success');assert.deepEqual(await stored(),[{evidence_url:null}]);
   assert.equal((await imported([{...row,category:'Explicit replacement',evidenceUrl:nextLink}])).body.status,'Success');assert.deepEqual(await stored(),[{evidence_url:nextLink}]);
   assert.equal((await imported([{...row,evidenceUrl:'javascript:synthetic'}])).status,400);
   assert.equal((await imported([{...row,status:'Submitted'}])).body.status,'Success');
   assert.equal((await pool.query('select w.entries from work_submission_evidence w join timesheets t on t.id=w.timesheet_id where t.employee_id=$1',[employeeId])).rows[0].entries[0].evidenceUrl,link);
   const importedHeader = (await pool.query('select id from timesheets where employee_id=$1', [employeeId])).rows[0].id;
   assert.equal((await request('/api/timesheets/' + importedHeader + '/status', {method:'PATCH',
     body:{status:'Rejected',reason:'Synthetic CSV correction'}})).status,200);
   const correctionKey = randomUUID();
   const correction = [{...row,status:'Submitted',hours:'0.75'}];
   const accepted = await imported(correction,false,correctionKey);
   assert.equal(accepted.body.status,'Success',JSON.stringify(accepted.body));
   if (versioned) assert.equal((await imported(correction,false,correctionKey)).body.log.id,accepted.body.log.id);
   const {rows: audit} = await pool.query(`select a.import_batch_id,a.source,a.old_value,a.new_value,
       ar.status,ar.approver_id,ar.decided_at from approval_records ar join audit_logs a on a.entity_id=ar.id
       where ar.entity_type='Timesheet' and ar.entity_id=$1 and a.action='Resubmit Timesheet Approval'`, [importedHeader]);
   assert.equal(audit.length,1);
   assert.equal(audit[0].import_batch_id,accepted.body.log.id);
   assert.equal(audit[0].source,'Timesheet Import CSV');
   assert.equal(audit[0].old_value.comments,'Synthetic CSV correction');
   assert.equal(audit[0].new_value.status,'Pending');
   assert.equal(audit[0].status,'Pending');
   assert.equal(audit[0].approver_id,null);
   assert.equal(audit[0].decided_at,null);
  }

 });
});
console.log('Work evidence PostgreSQL/API fresh/046 upgrade/replay, manual save/read/clear, legacy preservation/conflict, evidence-only CAS, scope, immutable correction history and both import aliases passed.');
