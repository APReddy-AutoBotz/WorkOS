import {processRetainerRisks} from '../server/modules/commercial-drafting/retainer-risk-worker.mjs';
import {runMigrations} from '../server/migrate.mjs';
import {evidencePage} from '../server/modules/commercial-drafting/retainer-statement.mjs';
import {adoptHourlyRate} from './support/adopt-hourly-rate.mjs';
import assert from 'node:assert/strict';
import {startCommercialDay} from './support/commercial-utc-window.mjs';
import {priceRetainerOverage} from '../server/modules/commercial-drafting/retainer-overage.mjs';
import {retainerBalances} from '../server/modules/commercial-drafting/retainer-balances.mjs';
import {readClosureRetainerCapacity} from '../server/modules/commercial-drafting/closure-retainer-capacity.mjs';
import {readClosureServiceDecisions} from '../server/modules/commercial-drafting/closure-service-decisions.mjs';
import {readClosureWorkforceDependencies} from '../server/modules/commercial-drafting/closure-workforce.mjs';
import {randomUUID} from 'node:crypto';
import {commercialFixture, withCommercialDatabase, withCommercialMigrationsThrough, migrateCommercialDatabase, withCommercialApi} from './support/commercial-drafting-test.mjs';
import {seedWorkApproval, adoptStagedPolicy, submitStagedWork, readApprovalOwner, WORK_APPROVAL_BASE} from './support/work-approval-test.mjs';
import {actualCatalog} from './support/actual-work-test.mjs';
import {amendmentContractInput, amendmentTransition, createAmendmentHierarchy, grantAmendmentPermissions, addUtcDays} from './support/commercial-amendments-test.mjs';
import {assertCommercialRiskEmailDispatch,assertCommercialRiskIntent,seedCommercialRiskEmailPolicy} from './support/commercial-risk-channels-test.mjs';

const historyEntries=Array.from({length:103},(_,entryId)=>({entryId}));
const paged={periods:[{entries:historyEntries.slice(0,97)},{entries:historyEntries.slice(97)}]};
assert.deepEqual(evidencePage(paged).periods.flatMap(p=>p.entries),historyEntries.slice(0,100));
assert.deepEqual(evidencePage(paged,'100').periods.flatMap(p=>p.entries),historyEntries.slice(100));
assert.equal(evidencePage(paged,'100').nextOffset,null);
assert.throws(()=>evidencePage(paged,'103'),e=>e.code==='RETAINER_INVALID_PAGE');
const capacityInputs=['2026-01-01','2026-02-01'].map(day=>({startsOn:day,endsOn:day,includedHours:'2.1501'}));
const hours=capacityInputs.map((p,i)=>({...p,billableHours:i?'4.10':'1.1',nonBillableHours:'0.025'}));
for (const [policy,carried,expired,overage] of [
  ['billable_rollover','1.0501','0','0.8998'],['all_rollover','1.0251','0','0.9498'],
  ['billable_expire','0','1.0501','1.9499'],['all_expire','0','1.0251','1.9749']]) {
  const [a,b]=retainerBalances(capacityInputs,hours,policy,'2026-02-01');
  assert.equal(a.capacity.carriedOut,carried);assert.equal(a.capacity.expired,expired);
  assert.equal(b.capacity.carriedIn,carried);assert.equal(b.capacity.overage,overage);
}
const revisedBalances=retainerBalances(capacityInputs,hours,'all_rollover','2026-02-01','2026-01-20');
assert.equal(revisedBalances[0].capacity,undefined);
assert.equal(revisedBalances[1].capacity.carriedIn,'0');
assert.equal(retainerBalances(capacityInputs.slice(0,1),hours.slice(0,1),'all_rollover','2026-02-01')[0].capacity.expired,'1.0251');

await withCommercialDatabase(async ({pool,databaseUrl})=>{
  await withCommercialMigrationsThrough(112,rootDir=>runMigrations({pool,rootDir,logger:{log(){}}}));
  await startCommercialDay(pool);
  const {today,identities}=await seedWorkApproval(pool);
  const example={startsOn:today,endsOn:today,baseFee:'100.125'};
  const roundedFee=async rounding=>(await priceRetainerOverage(pool,commercialFixture,'synthetic-unused','USD','no_charge',
    [{...example,capacity:{overage:'2'}}],[example],rounding))[0].periodPrice;
  for (const [mode,wanted] of [['HALF_EVEN','100.12'],['HALF_UP','100.13'],['DOWN','100.12']])
    assert.deepEqual(await roundedFee({mode,precision:2}),{baseFee:wanted,overage:'0.00',total:wanted});
  assert.equal(await roundedFee(null),null);
  await grantAmendmentPermissions(pool);
  for (const role of ['Admin','Employee']) await pool.query(
    `insert into role_permissions(role_name,permission_key,enabled) select $1,k,true from unnest($2::text[]) k
     on conflict(role_name,permission_key) do update set enabled=true`,
    [role,['employees.view','reports.view_utilization','commercial.contracts.view']]);
  await withCommercialApi({databaseUrl,identities},async ({request})=>{
    const post=async(path,body,status=201,identity=identities.manager)=>{
      const r=await request(path,{method:'POST',body,identity});
      assert.equal(r.status,status,JSON.stringify(r.body)); return r.body;
    };
    const tomorrow=addUtcDays(today,1),end=addUtcDays(today,30);
    const periods=[today,tomorrow].map(day=>({startsOn:day,endsOn:day,includedHours:'1.0001',baseFee:'0'}));
    const {project,contract,engagement,pin}=await createAmendmentHierarchy(request,'SYN-RETAINER-HOURS',{
      contract:{model:'retainer',startsOn:today,endsOn:end,effectiveFrom:today,retainerPeriods:periods,retainerCapacityPolicy:'all_rollover',retainerOveragePolicy:'contract_hourly_at_period_end',retainerRounding:{mode:'HALF_EVEN',precision:2}},
      engagement:{startsOn:today,endsOn:end},project:{startsOn:today,endsOn:end}});
    const read=async(identity=identities.manager,version=pin)=>{
      const res=await request(`/contracts/${contract.id}/versions/${version}/retainer-consumption`,{identity});
      assert.equal(res.status,200,JSON.stringify(res.body));return res.body.periods.map(p=>[p.billableHours,p.nonBillableHours]);
    };
    await post('/api/v1/work-categories/catalogs',{expectedLatestId:null,effectiveFrom:today,definition:actualCatalog,reason:'Synthetic categories'});
    await adoptStagedPolicy(request,identities,today);
    await post('/api/allocations',{employee_id:commercialFixture.ownerId,project_id:project.id,percentage:20,
      start_date:today,end_date:today,billable:true,status:'Active'},200);
    const {instance}=await submitStagedWork(request,identities.reader,today,{entries:['1.25','2.5'].map(hours=>({
      project_id:project.id,work_type:'Project Work',category_code:'BILL',work_date:today,hours,billable:true,remark:'Synthetic work'}))});
    const empty=[['0','0'],['0','0']];
    const decide=async(identity)=>{
      const current=await request(WORK_APPROVAL_BASE+'/instances/'+instance.id);
      assert.equal(current.status,200);
      const v=current.body.instance;
      return post(WORK_APPROVAL_BASE+'/instances/'+instance.id+'/decisions',{expectedOwnerKey:await readApprovalOwner(request,identity),
        expectedSourceToken:v.sourceToken,expectedSequence:v.state.sequence,requestId:randomUUID(),decision:'Approved',
        reason:'Synthetic retainer stage approval'},201,identity);
    };
    await decide(identities.manager);
    assert.deepEqual(await read(),empty);
    await migrateCommercialDatabase(pool);
    const stagedOnly=await pool.connect();
    try {
      await stagedOnly.query('begin');
      await stagedOnly.query('create temporary table approval_records on commit drop as select * from public.approval_records where false');
      assert.equal((await readClosureWorkforceDependencies(stagedOnly,commercialFixture,[project.id])).pendingTimesheetApprovals,true,
        'retained project work with a remaining named stage blocks closure even without its compatibility approval record');
      assert.equal((await readClosureWorkforceDependencies(stagedOnly,commercialFixture,['unrelated-project'])).pendingTimesheetApprovals,false);
    } finally {
      await stagedOnly.query('rollback');
      stagedOnly.release();
    }
    await decide(identities.second);
    assert.equal((await readClosureWorkforceDependencies(pool,commercialFixture,[project.id])).pendingTimesheetApprovals,false);
    const approved=[['3.75','0'],['0','0']];
    assert.deepEqual(await read(),approved);
    assert.deepEqual(await read(identities.reader),approved);
    assert.deepEqual(await read(identities.first),empty);
    const path=`/contracts/${contract.id}/versions/${pin}/retainer-consumption`;
    const full=(await request(path)).body.periods;
    assert.deepEqual(full[0].capacity,{consumed:'3.75',carriedIn:'0',remaining:'0',overage:'2.7499',expired:'0',carriedOut:'0'});
    assert.equal(full[1].capacity,undefined);
    await pool.query(`insert into user_permission_grants(user_id,permission_key)
      select $1,unnest($2::text[]) on conflict do nothing`,[identities.manager.id,
      ['employees.view','projects.view','allocations.view','timesheets.submit','approvals.view']]);
    const readPreflight=async(type,id)=>{
      const result=await request(`/lifecycle/${type}/${id}/preflight`);
      assert.equal(result.status,200,JSON.stringify(result.body));
      return result.body;
    };
    for (const [type,id] of [['Contract',contract.id],['Engagement',engagement.id],['Project',project.id]])
      assert.deepEqual((await readPreflight(type,id)).retainerCapacityFindings,['hourlyOverage']);
    await pool.query("update role_permissions set enabled=false where role_name='Admin' and permission_key='reports.view_utilization'");
    try {
      const missing=await readPreflight('Contract',contract.id);
      assert.equal(missing.retainerCapacityFindings,null);
      assert.ok(missing.unresolvedChecks.includes('retainerCapacity'));
    } finally {
      await pool.query("update role_permissions set enabled=true where role_name='Admin' and permission_key='reports.view_utilization'");
    }
    const readMissingDecision=await pool.connect();
    try {
      await readMissingDecision.query('begin');
      await readMissingDecision.query(`create temporary table work_submission_decisions on commit drop as
        select * from public.work_submission_decisions where false`);
      const req={organizationScope:commercialFixture,user:{sub:identities.manager.id,activeRole:identities.manager.role}};
      assert.deepEqual(await readClosureRetainerCapacity(readMissingDecision,req,{contractId:contract.id,checkedOn:today}),
        {findings:['capacityNeedsReconciliation'],hourlyOveragePeriods:[]});
    } finally {
      await readMissingDecision.query('rollback');
      readMissingDecision.release();
    }
    await Promise.all([processRetainerRisks(pool),processRetainerRisks(pool)]);
    const observed=await pool.query(`select e.id,e.kind,e.hours::text,d.failure,d.attempts from retainer_risk_events e
      join retainer_risk_dispatch d on e.id=d.event_id where version_id=$1`,[pin]);
    assert.equal(observed.rowCount,1);
    const {id:eventId,...firstAttempt}=observed.rows[0];
    assert.deepEqual(firstAttempt,{kind:'overconsumption',hours:'2.7499',failure:'POLICY_UNAVAILABLE',attempts:1});
    await pool.query('update retainer_risk_scans set next_check=now() where version_id=$1',[pin]);
    await processRetainerRisks(pool);
    assert.equal((await pool.query('select from retainer_risk_events where version_id=$1',[pin])).rowCount,1);
    await assert.rejects(pool.query("update retainer_risk_events set hours=1 where version_id=$1",[pin]),e=>e.code==='55000');
    const register='/retainer-capacity-risks';
    const risk=await request(register);
    assert.equal(risk.status,200,JSON.stringify(risk.body));
    assert.deepEqual(risk.body.findings.filter(row=>row.versionId===pin),
      [{contractId:contract.id,number:contract.number,versionId:pin,version:1,kind:'overconsumption',startsOn:today,endsOn:today,hours:'2.7499'}]);
    assert(!(await request(register+'?after='+encodeURIComponent(pin))).body.findings.some(row=>row.versionId===pin));
    assert.equal((await request(register,{identity:identities.reader})).body.error.code,'RETAINER_SCOPE_REQUIRED');
    for (const identity of [identities.reader,identities.first])
      assert((await request(path,{identity})).body.periods.every(p=>p.capacity===undefined));
    const previewPath=path.replace('retainer-consumption','retainer-overage-preview');
    const preview=async()=>{const r=await request(previewPath);assert.equal(r.status,200,JSON.stringify(r.body));return r.body.periods[0];};
    await pool.query("update role_permissions set enabled=false where role_name='Admin' and permission_key='commercial.rate_candidates.view'");
    assert.equal((await request(previewPath)).status,403);
    for (const [role,grants] of [['Admin',['commercial.rate_candidates.view','commercial.rate_candidates.manage','commercial.rate_approvals.decide','commercial.retainer_statements.prepare','commercial.retainer_statements.decide']],
      ['Employee',['commercial.rate_candidates.view']]]) await pool.query(
      `insert into role_permissions(role_name,permission_key,enabled) select $1,k,true from unnest($2::text[]) k
       on conflict(role_name,permission_key) do update set enabled=true`,[role,grants]);
    assert.equal((await request(previewPath,{identity:identities.reader})).status,403);
    assert.equal((await preview()).status,'missing');
    assert.deepEqual((await readPreflight('Contract',contract.id)).serviceDecisionBlockers.retainer,[],
      'the inclusive end date is still open');
    const req={organizationScope:commercialFixture,user:{sub:identities.manager.id,activeRole:identities.manager.role}};
    const closedScope={contractId:contract.id,engagementIds:[engagement.id],checkedOn:addUtcDays(today,2)};
    const {hourlyOveragePeriods}=await readClosureRetainerCapacity(pool,req,closedScope);
    assert.deepEqual(hourlyOveragePeriods,[{versionId:pin,startsOn:today,endsOn:today,hours:'2.7499'}],
      'the second zero-base period has unused capacity and no chargeable excess');
    assert.deepEqual((await readClosureServiceDecisions(pool,req,{...closedScope,hourlyOveragePeriods})).retainer,
      ['retainerStatementsAwaitingPreparation'],'chargeable excess awaits evidence even while an adopted rate is missing');
    const limited={...req,user:{sub:identities.reader.id,activeRole:identities.reader.role}};
    assert.equal((await readClosureServiceDecisions(pool,limited,{...closedScope,hourlyOveragePeriods})).retainer,null);
    const opts={request,ids:identities,contractId:contract.id,today,end,currency:contract.versions[0].currency};
    await adoptHourlyRate({...opts,currency:'JPY'},'billing','999.00');
    assert.equal((await preview()).status,'missing');
    const adoption=await adoptHourlyRate(opts,'billing','12.3456');
    const priced=await preview();
    assert.deepEqual(priced.periodPrice,{baseFee:'0.00',overage:'33.95',total:'33.95'});
    assert.deepEqual([priced.status,priced.hours,priced.amount,priced.source.adoptionId,priced.source.effectiveFrom,priced.source.effectiveTo],
      ['priced','2.7499','33.94916544',adoption.id,today,end]);
    const statementPath=path.replace('retainer-consumption','retainer-statements/'+today);
    const inspected=await request(statementPath);
    assert.equal(inspected.status,200,JSON.stringify(inspected.body));
    const statement=inspected.body.evidence;
    assert.equal(statement.closed,false);assert.equal(statement.price.source.adoptionId,adoption.id);
    assert.deepEqual(statement.price.periodPrice,priced.periodPrice);
    assert.deepEqual(statement.periods[0].entries.map(e=>e.hours).sort(),['1.25','2.5']);
    assert(statement.periods[0].entries.every(e=>e.submissionId===instance.submissionId && e.decisionId && e.entryId && e.engagementId && e.projectId===project.id));
    const attempted=await request(statementPath,{method:'POST',body:{sourceHash:inspected.body.sourceHash,previousId:null,reason:'Synthetic open period'}});
    assert.equal(attempted.status,409);assert.equal(attempted.body.error.code,'RETAINER_PERIOD_OPEN');
    await adoptHourlyRate(opts,'billing','14.00');
    const conflict=await preview(); assert.equal(conflict.status,'conflict');assert.equal(conflict.amount,null);assert.equal(conflict.source,null);assert.equal(conflict.periodPrice,null);
    const {id,version,...terms}=contract.versions[0];
    const revised=await post('/contracts/'+contract.id+'/versions',{...terms,expectedVersion:version,effectiveFrom:tomorrow,
      reason:'Synthetic prospective revision',retainerOveragePolicy:null,retainerRounding:null});
    assert.equal((await request(previewPath.replace(pin,revised.versions[0].id))).status,409);
    assert.deepEqual(await read(identities.manager,revised.versions[0].id),empty);
    assert((await request(path.replace(pin,revised.versions[0].id))).body.periods.every(p=>!p.capacity));
    assert.deepEqual(await read(),approved);
    const futurePin=revised.versions[0].id;
    assert.deepEqual((await readPreflight('Contract',contract.id)).retainerCapacityFindings,['hourlyOverage'],
      'an unadopted prospective version cannot replace the retained overage terms');
    const gaps=(await request(register+'?view=routing')).body.findings;
    assert(gaps.some(f=>f.versionId===futurePin && f.kind==='missing_assignments'));
    await pool.query("insert into role_permissions(role_name,permission_key,enabled) values('Admin','commercial.retainer_risk.configure',true) on conflict(role_name,permission_key) do update set enabled=true");
    const pathFor=version=>'/retainer-versions/'+version+'/risk-assignments';
    const planned=await post(pathFor(futurePin),{expectedVersion:0,engagementIds:[engagement.id],reason:'Assign before the upcoming version is adopted'});
    assert.equal(planned.assignments[0].engagementId,engagement.id);
    assert.deepEqual((await request(pathFor(pin))).body.assignments,[]);

    await seedCommercialRiskEmailPolicy(pool,identities.manager.id);
    await post(pathFor(pin),{expectedVersion:0,engagementIds:[engagement.id],reason:'Assign the current overconsumption recipient'});
    const owner=identities.reader;
    const named={userId:owner.id,role:owner.role};
    await post(`/retainer-versions/${pin}/risk-policy`,{expectedVersion:0,effectiveFrom:today,manager:named,finance:named,
      locale:'en-GB',title:'Retainer capacity exceeded',body:'Review the retained approved work.',reason:'Configure required retainer recipients'});
    const makeDeliveryDue=()=>pool.query('update retainer_risk_dispatch set next_attempt=now() where event_id=$1',[eventId]);
    const readAttempts=async()=>(await pool.query(`select attempt,failure,delivered_at,policy_id,next_attempt
      from retainer_risk_delivery_attempts where event_id=$1 order by attempt`,[eventId])).rows;
    await pool.query(`create function refuse_test_retainer_channel() returns trigger language plpgsql as $$
      begin
        raise exception 'Synthetic retainer channel queue refusal';
      end $$;
      create trigger refuse_test_retainer_channel before insert on commercial_risk_channel_deliveries
      for each row when (new.source_kind='RetainerRisk') execute function refuse_test_retainer_channel()`);
    try {
      await makeDeliveryDue();
      await processRetainerRisks(pool);
      const {rows:[pending]}=await pool.query(`select attempts,failure,delivered_at,policy_id,next_attempt>now() as backing_off
        from retainer_risk_dispatch where event_id=$1`,[eventId]);
      assert.deepEqual(pending,{attempts:2,failure:'DELIVERY_UNAVAILABLE',delivered_at:null,policy_id:null,backing_off:true});
      assert.equal((await pool.query('select from retainer_risk_inbox where event_id=$1',[eventId])).rowCount,0);
      assert.equal((await pool.query('select from commercial_risk_channel_deliveries where event_id=$1',[eventId])).rowCount,0);
      assert.equal((await pool.query('select from retainer_risk_events where version_id=$1',[pin])).rowCount,1);
    } finally {
      await pool.query(`drop trigger refuse_test_retainer_channel on commercial_risk_channel_deliveries;
        drop function refuse_test_retainer_channel()`);
    }
    await processRetainerRisks(pool);
    assert.equal((await readAttempts()).length,2,'the failed delivery waits for its retry window');
    await makeDeliveryDue();
    await Promise.all([processRetainerRisks(pool),processRetainerRisks(pool)]);
    const attempts=await readAttempts();
    assert.deepEqual(attempts.map(({attempt,failure})=>[attempt,failure]),
      [[1,'POLICY_UNAVAILABLE'],[2,'DELIVERY_UNAVAILABLE'],[3,null]]);
    assert(attempts.slice(0,2).every(a=>a.delivered_at===null && a.policy_id===null && a.next_attempt instanceof Date));
    const {rows:[delivered]}=await pool.query('select delivered_at,policy_id from retainer_risk_dispatch where event_id=$1',[eventId]);
    assert(delivered.delivered_at instanceof Date && delivered.policy_id);
    assert.deepEqual(attempts[2],{...delivered,attempt:3,failure:null,next_attempt:null});
    const receipts=await pool.query('select id,user_id,reasons from retainer_risk_inbox where event_id=$1',[eventId]);
    assert.equal(receipts.rowCount,1);
    const [receipt]=receipts.rows;
    assert.equal(receipt.user_id,owner.id);
    assert.deepEqual(receipt.reasons,['commercial_manager','engagement_owner','finance_billing_owner']);
    await assertCommercialRiskIntent(pool,'RetainerRisk',receipt.id,owner.id,eventId,receipt.reasons);
    const acknowledge=async identity=>request(`${WORK_APPROVAL_BASE}/inbox/${receipt.id}/read`,{method:'POST',identity,
      body:{expectedOwnerKey:await readApprovalOwner(request,identity)}});
    assert.equal((await acknowledge(identities.first)).status,404);
    const readNotice=await acknowledge(owner);
    assert.equal(readNotice.status,200,JSON.stringify(readNotice.body));
    assert.deepEqual([readNotice.body.notification.eventId,readNotice.body.notification.metric],[eventId,'overconsumption']);
    await assertCommercialRiskEmailDispatch({pool,databaseUrl,identities,sourceKind:'RetainerRisk',eventId,
      expected:[[owner.id,'Accepted','Accepted',null]]});
    console.log('Retainer overconsumption sent one required Email for the original 2.7499-hour event.');

    await amendmentTransition(request,'Project',project.id,1,pin,'On Hold');
    await amendmentTransition(request,'Engagement',engagement.id,1,pin,'On Hold');
    await amendmentTransition(request,'Contract',contract.id,1,pin,'On Hold');
    assert.deepEqual((await readPreflight('Contract',contract.id)).retainerCapacityFindings,['capacityNeedsReconciliation']);
    const interrupted=await request(register);
    assert.equal(interrupted.status,200);
    assert.deepEqual(interrupted.body.findings.filter(row=>row.versionId===pin),
      [{contractId:contract.id,number:contract.number,versionId:pin,version:1,kind:'review_terms',startsOn:today,endsOn:today}]);
    await pool.query('update retainer_risk_scans set next_check=now() where version_id=$1',[pin]);
    await processRetainerRisks(pool);
    assert.equal((await pool.query('select from retainer_risk_resolutions where version_id=$1',[pin])).rowCount,0,
      'Interruption is not evidence of recovery');
    const missingPolicies=[];
    for (let i=0;i<10;i++) {
      const added=await post('/contracts',amendmentContractInput('SYN-RISK-PAGE-'+i,{model:'retainer',startsOn:today,
        endsOn:end,effectiveFrom:today,retainerPeriods:periods}));
      const versionId=added.versions[0].id;
      await amendmentTransition(request,'Contract',added.id,0,versionId);
      missingPolicies.push(versionId);
    }
    const firstPage=(await request(register)).body;
    assert.equal(firstPage.scannedVersions,10);
    assert(firstPage.nextAfter);
    const secondPage=(await request(register+'?after='+encodeURIComponent(firstPage.nextAfter))).body;
    assert.equal(secondPage.scannedVersions,1);
    assert.equal(secondPage.nextAfter,null);
    const all=[...firstPage.findings,...secondPage.findings];
    assert.deepEqual(all.filter(row=>row.kind==='missing_policy').map(row=>row.versionId).sort(),missingPolicies.sort());
    assert.equal(new Set(all.map(row=>row.versionId)).size,11);
    const missing=(await request(register)).body.findings.find(row=>row.kind==='missing_policy');
    assert.deepEqual((await readPreflight('Contract',missing.contractId)).retainerCapacityFindings,['capacityPolicyUnavailable']);
    const other=await createAmendmentHierarchy(request,'SYN-OTHER-RETAINER',{
      contract:{model:'retainer',startsOn:today,endsOn:end,effectiveFrom:today,retainerPeriods:periods,
        retainerCapacityPolicy:'all_rollover',retainerOveragePolicy:'no_charge',retainerRounding:{mode:'HALF_EVEN',precision:2}},
      engagement:{startsOn:today,endsOn:end},project:{startsOn:today,endsOn:end}});
    assert.deepEqual((await readPreflight('Contract',other.contract.id)).retainerCapacityFindings,['unusedCapacity']);
  });
});
console.log('Retainer consumption passed pending and final approval, decimal totals, period, version and worker scope.');
