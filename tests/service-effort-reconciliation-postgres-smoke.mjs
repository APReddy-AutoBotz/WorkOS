import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {parseCsv} from './support/csv-output-test.mjs';
import {commercialFixture, withCommercialDatabase, migrateCommercialDatabase, withCommercialApi} from './support/commercial-drafting-test.mjs';
import {seedWorkApproval, adoptStagedPolicy, submitStagedWork, readApprovalOwner, WORK_APPROVAL_BASE} from './support/work-approval-test.mjs';
import {actualCatalog} from './support/actual-work-test.mjs';
import {createAmendmentHierarchy, grantAmendmentPermissions, addUtcDays} from './support/commercial-amendments-test.mjs';
import {verifyMonthEndDelivery} from './support/month-end-margin-delivery.mjs';
import {assertRouting, checkRoster, coverageSummary} from './support/check-risk-routing.mjs';
import {verifyPeriodOnlyControls} from './support/period-only-service-controls.mjs';
import {verifyServiceMargin} from './support/service-margin-test.mjs';
import {assertManagedServiceAudit,refuseManagedServiceAudit} from './support/managed-service-audit-test.mjs';
for (const marginScenario of [false,true]) await withCommercialDatabase(async ({pool,databaseUrl})=>{
  await migrateCommercialDatabase(pool);
  const {today,identities}=await seedWorkApproval(pool);
  await grantAmendmentPermissions(pool);
  const grants=['commercial.contracts.view','employees.view','reports.view_utilization','commercial.service_units.decide'];
  for (const role of ['Admin','Employee']) await pool.query(
    `insert into role_permissions(role_name,permission_key,enabled) select $1,k,true from unnest($2::text[]) k
      on conflict(role_name,permission_key) do update set enabled=true`,[role,[...grants,'commercial.service_units.capture']]);
  await withCommercialApi({databaseUrl,identities},async ({request,baseUrl,tokenFor})=>{
    const post=async(path,body,status=201,identity=identities.manager)=>{
      const r=await request(path,{method:'POST',body,identity});
      assert.equal(r.status,status,JSON.stringify(r.body));return r.body;
    };
    const end=addUtcDays(today,30);
    const {project,engagement,pin}=await createAmendmentHierarchy(request,'SYN-RECON',{
      contract:{model:'managed_service',startsOn:today,endsOn:end,effectiveFrom:today,
        serviceDimensions:['CALL','TICKET'].map(code=>({code,label:code,precision:0,unitPrice:'50',billingPrecision:2}))},
      engagement:{startsOn:today,endsOn:end},project:{startsOn:today,endsOn:end}});
    const base='/engagements/'+engagement.id+'/service-unit-evidence';
    const captureBody=(dimensionCode,sourceReference,effortHours)=>({dimensionCode,sourceReference,effortHours,
      versionId:pin,serviceDate:today,quantity:'1'});
    const capture=(...input)=>post(base,captureBody(...input),201,identities.reader);
    if (marginScenario) {
      await refuseManagedServiceAudit(pool,'Managed Service Evidence','versionId',()=>request(base,{
        method:'POST',body:captureBody('CALL','OPS-42','3.75'),identity:identities.reader,
      }));
      assert.equal((await pool.query('select from commercial_service_unit_evidence')).rowCount,0);
      assert.equal((await pool.query("select from audit_logs where entity_type='Managed Service Evidence'")).rowCount,0);
    }
    const receipt=await capture('CALL','OPS-42','3.75');
    const retainedAudit=await assertManagedServiceAudit(pool,commercialFixture,identities.reader,'Managed Service Evidence',receipt.id,'Recorded',
      null,{engagementId:engagement.id,versionId:pin,dimensionCode:'CALL',serviceDate:today});
    const {rows:[evidence]}=await pool.query(`select source_reference,effort_hours::text,operation_id
      from commercial_service_unit_evidence where id=$1`,[receipt.id]);
    assert.deepEqual(evidence,{source_reference:'OPS-42',effort_hours:'3.75',operation_id:retainedAudit.operation_id});
    const path=base+'/'+receipt.id+'/reconciliation';
    const read=async()=>{const r=await request(path);assert.equal(r.status,200,JSON.stringify(r.body));return r.body;};
    assert.equal((await read()).status,'pending_review');
    const reviewPath=id=>base+'/'+id+'/review';
    const reviewBody=decision=>({decision,reason:'Synthetic delivery verification'});
    const review=(id,decision)=>post(reviewPath(id),reviewBody(decision),201,identities.first);
    if (marginScenario) {
      await refuseManagedServiceAudit(pool,'Managed Service Review','evidenceId',()=>request(reviewPath(receipt.id),{
        method:'POST',body:reviewBody('Accepted'),identity:identities.first,
      }));
      assert.equal((await pool.query('select from commercial_service_unit_reviews where evidence_id=$1',[receipt.id])).rowCount,0);
      assert.equal((await pool.query("select from audit_logs where entity_type='Managed Service Review'")).rowCount,0);
    }
    const accepted=await review(receipt.id,'Accepted');
    assert.deepEqual(await review(receipt.id,'Accepted'),accepted);
    const reviewAudit=await assertManagedServiceAudit(pool,commercialFixture,identities.first,'Managed Service Review',accepted.id,'Accepted',
      {status:'Pending'},{evidenceId:receipt.id,decision:'Accepted'});
    assert.deepEqual((await pool.query('select reason,operation_id from commercial_service_unit_reviews where id=$1',[accepted.id])).rows[0],
      {reason:reviewBody('Accepted').reason,operation_id:reviewAudit.operation_id});
    if (marginScenario) {
      const historical=await pool.query(`insert into audit_logs
        (user_id,user_name,user_role,active_role,source,module,action,entity_type,entity_id,new_value,details,organization_id,legal_entity_id,created_at)
        select actor_id::text,'synthetic-service-recorder',active_role,active_role,'Web','Commercial Drafting','Recorded','Managed Service Evidence',
          id::text,jsonb_build_object('versionId',version_id,'sourceReference',source_reference,'effortHours',effort_hours::text),
          source_reference,organization_id,legal_entity_id,date_trunc('minute',clock_timestamp()) - interval '1 minute' + interval '23.750 seconds'
        from commercial_service_unit_evidence where id=$1 returning id,created_at`,[receipt.id]);
      await pool.query(`insert into user_permission_grants(user_id,permission_key)
        select $1,unnest($2::text[]) on conflict do nothing`,[identities.second.id,['audit.view','reports.export']]);
      const activity=await request('/api/v1/audit-logs',{identity:identities.second});
      assert.equal(activity.status,200,JSON.stringify(activity.body));
      const rows=activity.body.filter(row=>row.entity_id===receipt.id || row.entity_id===accepted.id);
      assert.equal(rows.length,3);
      const historicalRow=rows.find(row=>row.id===historical.rows[0].id);
      assert.equal(historicalRow?.new_value.versionId,pin);
      assert.equal(historicalRow.created_at,historical.rows[0].created_at.toISOString());
      assert.match(historicalRow.created_at,/:23\.750Z$/);
      assert.ok(rows.some(row=>row.entity_id===accepted.id && row.new_value.decision==='Accepted'));
      const csv=await request('/api/v1/audit-logs/export',{method:'POST',identity:identities.second,body:{rowIds:rows.map(row=>row.id)}});
      assert.equal(csv.status,200,JSON.stringify(csv.body));
      assert.equal(csv.body.recordCount,3);
      assert.ok(csv.body.csv.includes(receipt.id));
      const [header,...exported]=parseCsv(csv.body.csv);
      assert.equal(header[0],'timestamp');
      assert.ok(exported.every(row=>row.length===header.length));
      assert.deepEqual(exported.map(([timestamp])=>timestamp).sort(),rows.map(row=>row.created_at).sort());
      const protectedValues=/OPS-42|3\.75|Synthetic delivery verification/;
      for (const {created_at,...fields} of rows) {
        assert.equal(new Date(created_at).toISOString(),created_at);
        assert.doesNotMatch(JSON.stringify(fields),protectedValues);
      }
      for (const [,...fields] of exported) {
        assert.doesNotMatch(JSON.stringify(fields),protectedValues);
      }
    }
    assert.equal((await read()).status,'no_approved_work');
    await post('/api/v1/work-categories/catalogs',{expectedLatestId:null,effectiveFrom:today,definition:actualCatalog,reason:'Synthetic categories'});
    await adoptStagedPolicy(request,identities,today);
    await post('/api/allocations',{employee_id:commercialFixture.ownerId,project_id:project.id,percentage:20,
      start_date:today,end_date:today,billable:true,status:'Active'},200);
    const {instance}=await submitStagedWork(request,identities.reader,today,{entries:[['1.25','OPS-42'],['2.5','OPS-42'],['0.75','OPS-43']].map(([hours,reference])=>({
      project_id:project.id,work_type:'Project Work',category_code:'BILL',work_date:today,hours,billable:true,remark:'Synthetic work',work_reference:reference}))});
    const decide=async(identity)=>{
      const current=await request(WORK_APPROVAL_BASE+'/instances/'+instance.id);
      assert.equal(current.status,200);
      const v=current.body.instance;
      return post(WORK_APPROVAL_BASE+'/instances/'+instance.id+'/decisions',{expectedOwnerKey:await readApprovalOwner(request,identity),
        expectedSourceToken:v.sourceToken,expectedSequence:v.state.sequence,requestId:randomUUID(),decision:'Approved',
        reason:'Synthetic work approval'},201,identity);
    };
    await decide(identities.manager);
    assert.equal((await read()).status,'no_approved_work');
    await decide(identities.second);
    assert.deepEqual(await read(),{evidenceId:receipt.id,status:'matched',approvedHours:'3.75',recordedHours:'3.75',entryCount:2});
    if (marginScenario) {
      await verifyServiceMargin({pool,request,post,capture,review,receipt,accepted,base,identities,today,end,engagement,workerId:commercialFixture.ownerId});
      const {rows:[stored]}=await pool.query('select report from commercial_service_margin_versions where engagement_id=$1 order by version desc limit 1',[engagement.id]);
      assert(stored.report.work.some(([,submissionId])=>submissionId===instance.submissionId));
      const correction=await request(WORK_APPROVAL_BASE+'/instances/'+instance.id+'/correction-evidence');
      assert.equal(correction.status,200,JSON.stringify(correction.body));
      assert.deepEqual(correction.body.correctionEvidence.retainedReferences,['managedServiceMargin']);
      assert.deepEqual(correction.body.correctionEvidence.overlappingAggregates,[]);
      await verifyMonthEndDelivery(databaseUrl,engagement.id,identities);
      assert.equal(coverageSummary(databaseUrl,commercialFixture).complete,true);
      const roster = [{kind:'serviceMargin',sourceId:engagement.id}];
      assert.equal(checkRoster(databaseUrl,commercialFixture,roster,true).serviceMargin.matched,1);
      const swapped = checkRoster(databaseUrl,commercialFixture,[{kind:'serviceMargin',sourceId:'SYN-SUBSTITUTED'}],false);
      assert.deepEqual(swapped.serviceMargin,{total:1,resolved:1,missingPolicy:0,unavailableRecipients:0,
        approved:1,matched:0,missingFromScope:1,missingFromRoster:1});
      const foreign = checkRoster(databaseUrl,{...commercialFixture,legalEntityId:'other-scope'},roster,false);
      assert.equal(foreign.serviceMargin.missingFromScope,1);
      assert.equal(foreign.serviceMargin.total,0);
      await createAmendmentHierarchy(request,'SYN-UNLISTED',{
        contract:{model:'managed_service',startsOn:today,endsOn:end,effectiveFrom:today,
          serviceDimensions:[{code:'CASE',label:'Case',precision:0,unitPrice:'50',billingPrecision:2}]},
        engagement:{startsOn:today,endsOn:end},project:{startsOn:today,endsOn:end}});
      // A selected check remains green for the original source. The full
      // inventory must now include the omitted engagement without a policy.
      assertRouting(databaseUrl,commercialFixture,'serviceMargin',engagement.id,'RESOLVED');
      const coverage=coverageSummary(databaseUrl,commercialFixture);
      assert.equal(coverage.complete,false);
      const omitted = checkRoster(databaseUrl,commercialFixture,roster,false);
      assert.equal(omitted.serviceMargin.missingFromRoster,1);
      assert.equal(omitted.serviceMargin.missingPolicy,1);
      assert.deepEqual(coverage.counts.serviceMargin,{total:2,resolved:1,missingPolicy:1,unavailableRecipients:0});
      return;
    }
    const mismatch=await capture('CALL','OPS-43','1');
    await review(mismatch.id,'Accepted');
    assert.deepEqual((await request(base+'/'+mismatch.id+'/reconciliation')).body,
      {evidenceId:mismatch.id,status:'hours_differ',approvedHours:'0.75',recordedHours:'1',entryCount:1});
    const other=await capture('TICKET','OPS-42','1');
    assert.equal((await read()).status,'ambiguous_reference');
    await review(other.id,'Rejected');
    assert.equal((await read()).status,'matched');
    assert.equal((await request(path,{identity:identities.first})).status,404);
    await pool.query("update role_permissions set enabled=false where role_name='Admin' and permission_key='reports.view_utilization'");
    assert.equal((await request(path)).status,403);
    await verifyPeriodOnlyControls({pool,request,baseUrl,tokenFor,identities,today,end});
  });
});
console.log('Managed-service approved effort reconciliation passed.');
