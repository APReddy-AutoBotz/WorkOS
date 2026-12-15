import {verifyFixedFeeBaseForecast} from './support/fixed-fee-base-forecast-test.mjs';
import {expectedMigrationsFrom} from './support/expected-migrations.mjs';
import {verifyProjectCostJourney} from './support/project-cost-journey.mjs';
import {verifyRiskDelivery} from './support/fixed-fee-risk-delivery-journey.mjs';
import {verifyRiskNoticePolicy} from './support/fixed-fee-risk-policy-journey.mjs';
import {assertRiskNoticePolicyAudit} from './support/risk-notice-policy-audit-test.mjs';
import {budgetWarningStatus} from '../server/modules/commercial-drafting/fixed-fee-risk.mjs';
import {readClosureFixedFeeExpenses} from '../server/modules/commercial-drafting/closure-fixed-fee-expenses.mjs';
import {lockCommercialLifecycle} from '../server/modules/commercial-drafting/project-mutation.mjs';
import {verifyFeeStatement} from './support/fixed-fee-statement-journey.mjs';
import {withLockedFeeDate,assertFeePeriodConflict} from './support/fixed-fee-period-authority.mjs';
import {verifyFixedFeeProgress} from './support/fixed-fee-progress-journey.mjs';
import {checkElapsedHistory} from './support/fixed-fee-revenue-history.mjs';
import {adoptHourlyRate} from './support/adopt-hourly-rate.mjs';
import {runMigrations} from '../server/migrate.mjs';
import {recordAuditEvent} from '../server/modules/audit/audit-record.mjs';
import {startFixtureServer} from './support/compiled-fixture-server.mjs';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {commercialFixture, withCommercialDatabase, withCommercialMigrationsThrough, migrateCommercialDatabase, withCommercialApi} from './support/commercial-drafting-test.mjs';
import {seedWorkApproval, adoptStagedPolicy, submitStagedWork, readApprovalOwner, WORK_APPROVAL_BASE} from './support/work-approval-test.mjs';
import {actualCatalog} from './support/actual-work-test.mjs';
import {amendmentTransition,createAmendmentHierarchy, grantAmendmentPermissions, addUtcDays, seedApplicableAmendmentVersion, amendmentWorkspace, amendmentInput, amendmentPreview, amendmentApply} from './support/commercial-amendments-test.mjs';
// Threshold decisions compare exact quantities before any presentation rounding.
assert.equal(budgetWarningStatus('0.008','0.01','80',true),'reached');
assert.equal(budgetWarningStatus('0.007999','0.01','80',false),'incomplete');
assert.equal(budgetWarningStatus('0.007999','0.01','80',true),'below');
assert.equal(budgetWarningStatus('0.0001','0','100',false),'reached');
assert.equal(budgetWarningStatus('0','0','100',true),'below');
assert.equal(budgetWarningStatus('0',null,'75',false),'unbudgeted');
const runFixedFeeJourney=profile=>withCommercialDatabase(async ({pool,databaseUrl})=>{
  await withCommercialMigrationsThrough(98,rootDir=>runMigrations({pool,rootDir,logger:{log(){}}}));
  const {today,identities}=await seedWorkApproval(pool);
  await grantAmendmentPermissions(pool);
  for (const role of ['Admin','Employee']) await pool.query(
    `insert into role_permissions(role_name,permission_key,enabled) select $1,k,true from unnest($2::text[]) k
     on conflict(role_name,permission_key) do update set enabled=true`,
    [role,['employees.view','reports.view_utilization','commercial.contracts.view']]);
  await withCommercialApi({databaseUrl,identities},async ({request,baseUrl,tokenFor})=>{
    const post=async(path,body,status=201,identity=identities.manager)=>{
      const r=await request(path,{method:'POST',body,identity});
      assert.equal(r.status,status,JSON.stringify(r.body)); return r.body;
    };
    const end=addUtcDays(today,30);
    const {project,engagement,contract}=await createAmendmentHierarchy(request,'SYN-FIXED-EFFORT',{
      contract:{model:'fixed_fee',startsOn:addUtcDays(today,-30),endsOn:end,effectiveFrom:addUtcDays(today,-30)},
      engagement:{startsOn:today,endsOn:end,budget:'50'},project:{startsOn:today,endsOn:end,budgetAllocation:'40'}});
    const monthStart=today.slice(0,7)+'-01';
    const path='/engagements/'+engagement.id+'/fixed-fee-effort?monthStart='+monthStart;
    const read=async(identity=identities.manager)=>{
      const r=await request(path,{identity});assert.equal(r.status,200,JSON.stringify(r.body));return r.body;
    };
    const empty={engagementId:engagement.id,monthStart,verifiedEntries:0,unresolvedEntries:0,billableHours:'0',nonBillableHours:'0'};
    await post('/api/v1/work-categories/catalogs',{expectedLatestId:null,effectiveFrom:today,definition:actualCatalog,reason:'Synthetic categories'});
    await adoptStagedPolicy(request,identities,today);
    await post('/api/allocations',{employee_id:commercialFixture.ownerId,project_id:project.id,percentage:20,
      start_date:today,end_date:today,billable:true,status:'Active'},200);
    const {instance}=await submitStagedWork(request,identities.reader,today,{entries:['1.25','2.5','0.75'].map(hours=>({
      project_id:project.id,work_type:'Project Work',category_code:hours==='0.75'?'NONBILL':'BILL',work_date:today,hours,billable:hours!=='0.75',remark:'Synthetic work'}))});
    const decide=async(identity)=>{
      const current=await request(WORK_APPROVAL_BASE+'/instances/'+instance.id);
      assert.equal(current.status,200);
      const v=current.body.instance;
      return post(WORK_APPROVAL_BASE+'/instances/'+instance.id+'/decisions',{expectedOwnerKey:await readApprovalOwner(request,identity),
        expectedSourceToken:v.sourceToken,expectedSequence:v.state.sequence,requestId:randomUUID(),decision:'Approved',
        reason:'Synthetic fixed-fee stage approval'},201,identity);
    };
    await decide(identities.manager);
    assert.deepEqual(await read(),empty);
    await decide(identities.second);
    assert.deepEqual(await read(),{...empty,verifiedEntries:3,billableHours:'3.75',nonBillableHours:'0.75'});
    assert.deepEqual(await read(identities.first),empty);
    assert.equal((await request(path.replace(monthStart,monthStart.slice(0,8)+'02'))).status,400);
    const previousRelease='241_wos06_managed_service_base_margin';
    const priorUpgrade=await withCommercialMigrationsThrough(previousRelease,rootDir=>runMigrations({pool,rootDir,logger:{log(){}}}));
    assert.deepEqual(priorUpgrade.applied,expectedMigrationsFrom('099_wos06_fixed_fee_work_costs',previousRelease));
    assert.deepEqual(await read(),{...empty,verifiedEntries:3,billableHours:'3.75',nonBillableHours:'0.75'});
    const costPath='/engagements/'+engagement.id+'/fixed-fee-costs';
    const inspect=()=>request(costPath+'?monthStart='+monthStart);
    assert.equal((await inspect()).status,403);
    const grants=['commercial.fixed_fee_cost.view','commercial.fixed_fee_cost.record','commercial.cost_candidates.manage',
      'commercial.cost_candidates.view','commercial.cost_approvals.decide','employees.view','approvals.view'];
    await pool.query(`insert into role_permissions(role_name,permission_key,enabled) select 'Admin',k,true from unnest($1::text[]) k
      on conflict(role_name,permission_key) do update set enabled=true`,[grants]);
    const correction=async()=>{
      const summary=await request(WORK_APPROVAL_BASE+'/instances/'+instance.id+'/correction-evidence');
      assert.equal(summary.status,200,JSON.stringify(summary.body));
      return summary.body.correctionEvidence;
    };
    if (profile!=='elapsed') {
      await verifyFixedFeeProgress({reduction:profile==='reduction',databaseUrl,pool,request,post,baseUrl,tokenFor,identities,contract,engagement,project,today,end,grants});
      if (profile==='progress') assert.deepEqual((await correction()).retainedReferences,
        ['fixedFeeProgress','fixedFeeForecast','fixedFeeTransition','fixedFeeStatement']);
      return;
    }
    await verifyRiskNoticePolicy({pool,request,identities,engagement,today});
    const riskPath='/engagements/'+engagement.id+'/fixed-fee-risk?through=';
    const warnings=()=>request(riskPath+today+'&view=budget_warnings');
    assert.equal((await warnings()).body.budgetWarning,null);
    const expenseRisk=()=>request(riskPath+today+'&view=expense_budget');
    assert.equal((await expenseRisk()).body.expenseBudget,null);
    const risk=async()=>{
      const response=await request(riskPath+today);
      assert.equal(response.status,200,JSON.stringify(response.body));return response.body;
    };
    assert.equal((await risk()).status,'incomplete');
    assert.equal((await risk()).laborCostBudget,null);
    assert.equal((await risk()).effortBudget,null);
    assert.equal((await request(riskPath+addUtcDays(today,1))).status,404);
    await pool.query(`insert into role_permissions(role_name,permission_key,enabled) select 'Employee',k,true from unnest($1::text[]) k
      on conflict(role_name,permission_key) do update set enabled=true`,[['commercial.fixed_fee_cost.view','commercial.cost_candidates.view']]);
    assert.equal((await request(riskPath+today,{identity:identities.reader})).status,403);
    await pool.query("update role_permissions set enabled=false where role_name='Employee' and permission_key='commercial.fixed_fee_cost.view'");
    const forecastPath='/engagements/'+engagement.id+'/fixed-fee-forecast';
    const forecast=async(version)=>{
      const r=await request(forecastPath+'?through='+today+(version?'&version='+version:''));
      assert.equal(r.status,200,JSON.stringify(r.body));return r.body;
    };
    const original=await forecast();
    const makeCommand=(source)=>({through:today,expectedVersion:source.latestVersion,expectedToken:source.token,
      remainingHours:'6.25',remainingCost:'30.1725',requestId:randomUUID(),reason:'Synthetic remaining delivery estimate'});
    const firstCmd=makeCommand(original);
    const record=body=>request(forecastPath,{method:'POST',body});
    assert.equal((await record(firstCmd)).status,403);
    assert.equal((await request(forecastPath+'?through='+today,{identity:identities.reader})).status,403);
    const comparisonPath=forecastPath+'?through='+today+'&view=margin_reconciliation';
    assert.equal((await request(comparisonPath)).status,403);
    grants.push('commercial.fixed_fee_forecast.record','commercial.fixed_fee_margin.view');
    await pool.query("insert into role_permissions(role_name,permission_key,enabled) values('Admin','commercial.fixed_fee_margin.view',true) on conflict(role_name,permission_key) do update set enabled=true");
    await pool.query("insert into role_permissions(role_name,permission_key,enabled) values('Admin','commercial.fixed_fee_forecast.record',true) on conflict(role_name,permission_key) do update set enabled=true");
    const costs=async()=>{
      const r=await inspect();assert.equal(r.status,200,JSON.stringify(r.body));return r.body.entries;
    };
    assert((await costs()).every(r=>r.amount===null));
    const adopt=(amount,priority,currency='GBP')=>adoptHourlyRate({request,ids:identities,workerId:commercialFixture.ownerId,today,end,currency},'cost',amount,priority);
    await adopt('99',9,'EUR');
    assert((await costs()).every(r=>r.amount===null));
    const rate=await adopt('12.3456',1);
    const entry=(await costs()).find(r=>r.hours==='2.5');
    assert.deepEqual([entry.hourlyRate,entry.amount,entry.adoptionId,entry.snapshotId],['12.3456','30.864',rate.id,null]);
    const command={entryId:entry.entryId,decisionId:entry.decisionId,adoptionId:rate.id,monthStart};
    assert.equal((await request(costPath,{method:'POST',body:{...command,amount:'1'}})).status,400);
    assert.equal((await request(costPath,{method:'POST',body:{...command,adoptionId:randomUUID()}})).status,409);
    const period=(await pool.query(`select id,status from reporting_periods where organization_id=$1 and legal_entity_id=$2
      and frequency='Weekly' and $3::date between starts_on and ends_on`,[commercialFixture.organizationId,commercialFixture.legalEntityId,today])).rows[0];
    assert(period);
    await pool.query("update reporting_periods set status='Financially Locked' where id=$1",[period.id]);
    assert.equal((await request(costPath,{method:'POST',body:command})).status,409);
    await pool.query("insert into role_permissions(role_name,permission_key,enabled) select 'Admin',k,true from unnest($1::text[]) k on conflict(role_name,permission_key) do update set enabled=true",[['settings.manage','periods.financial_reopen']]);
    const periodPath='/api/v1/organization-setup/financial-periods';
    const observed=await request(periodPath+'?date='+today);
    assert.equal(observed.status,200);
    await post(periodPath+'/'+period.id+'/transitions',{expectedOwnerKey:observed.body.ownerKey,
      expectedRevision:observed.body.periods.find(p=>p.id===period.id).revision,action:'reopen',reason:'Synthetic finance review'},200);
    await pool.query(`create function reject_test_fixed_cost_audit() returns trigger language plpgsql as $$begin
      raise exception 'Synthetic cost audit failure';end $$;
      create trigger reject_test_fixed_cost before insert on audit_logs for each row when(new.entity_type='Fixed Fee Work Cost')
      execute function reject_test_fixed_cost_audit()`);
    assert.equal((await request(costPath,{method:'POST',body:command})).status,503);
    assert.equal((await pool.query('select count(*)::int n from commercial_fixed_fee_work_costs')).rows[0].n,0);
    await pool.query('drop trigger reject_test_fixed_cost on audit_logs');
    const fixture=await startFixtureServer({root:fileURLToPath(new URL('../',import.meta.url)),fixtures:['commercial-drafting'],apiUrl:baseUrl});
    let browser;
    try {
      const {chromium}=await import(process.env.WORKOS_PLAYWRIGHT_MODULE || 'playwright');
      browser=await chromium.launch({headless:true,...(process.env.WORKOS_CHROMIUM_PATH?{executablePath:process.env.WORKOS_CHROMIUM_PATH}:{})});
      const page=await browser.newPage();
      const {organizationId,legalEntityId}=commercialFixture;
      await page.addInitScript(({session,scope,token})=>{
        sessionStorage.setItem('workos_session',JSON.stringify(session));
        sessionStorage.setItem('workos_organization_scope',JSON.stringify(scope));
        sessionStorage.setItem('workos_api_token',token);
      },{session:{id:identities.manager.id,userName:identities.manager.username,name:'Synthetic effort reviewer',role:'Admin',permissionRole:'Admin',
        permissions:['commercial.contracts.view','employees.view','reports.view_utilization','commercial.fixed_fee_risk.configure',...grants]},scope:{organizationId,legalEntityId},token:tokenFor(identities.manager)});
      await page.goto(fixture.url+'/tests/fixtures/commercial-drafting.html?live=1');
      const report=page.getByRole('listitem').filter({has:page.getByRole('heading',{name:new RegExp(engagement.code)})}).getByRole('region',{name:'Fixed-fee approved effort'});
      await report.getByLabel('Effort month').fill(today.slice(0,7));
      await report.getByRole('button',{name:'Inspect approved effort'}).click();
      await report.getByText('3.75 billable hours · 0.75 non-billable hours · 3 verified entries · 0 unresolved entries').waitFor();
      await report.getByRole('button',{name:'Inspect worker costs'}).click();
      const costRow=report.getByText('Cost preview GBP 30.864 · Hourly rate 12.3456').locator('..');
      await costRow.getByRole('button',{name:'Retain worker cost'}).click();
      await report.getByText('Retained cost GBP 30.864 · Hourly rate 12.3456').waitFor();
      const exposure=report.getByRole('region',{name:'Fixed-fee allocation risk'});
      const policyDesk=exposure.getByRole('region',{name:'Budget warning recipients'});
      await policyDesk.getByRole('button',{name:'Review budget warning recipients'}).click();
      await policyDesk.getByText('Notice policy version 1 · Effective '+today).waitFor();
      const policyPath='/engagements/'+engagement.id+'/fixed-fee-risk-notice-policy';
      const priorRiskPolicy=(await request(policyPath)).body.latest;
      await policyDesk.getByLabel('Reason for change').fill('Synthetic template revision');
      await policyDesk.getByLabel('Notification title').fill('Check budget usage');
      const policySave=policyDesk.getByRole('button',{name:'Save notice policy'});
      const policyWrites=[];
      page.on('request',r=>{if(r.url().endsWith(policyPath) && r.method()==='POST') policyWrites.push(r.postDataJSON());});
      // Commit once, then corrupt only the returned recipient. The real version stays available by GET.
      await page.route('**'+policyPath, async route=>{
        const response=await route.fetch();
        assert.equal(response.status(),201);
        const json=await response.json();
        json.latest.finance.role='Different synthetic role';
        await route.fulfill({response,json});
      },{times:1});
      await policySave.click();
      const status=policyDesk.getByRole('status');
      await status.waitFor();
      assert.equal(await policyDesk.getByText('Notice policy saved.').count(),0,'a different recipient cannot confirm the save');
      assert.match(await status.innerText(),/could not be verified/);
      assert.equal(await policySave.isDisabled(),true);
      assert.equal(await policyDesk.getByLabel('Reason for change').inputValue(),'Synthetic template revision');
      assert.equal(policyWrites.length,1);
      const checkPolicy=policyDesk.getByRole('button',{name:'Check latest notice policy'});
      await page.route('**'+policyPath,route=>route.abort('failed'),{times:1});
      await checkPolicy.click();
      await policyDesk.getByText(/Could not check the latest policy/).waitFor();
      assert.equal(await policySave.isDisabled(),true);
      await page.route('**'+policyPath,route=>route.fulfill({json:{engagementId:engagement.id,latest:priorRiskPolicy}}),{times:1});
      await checkPolicy.click();
      await policyDesk.getByText(/current policy differs/).waitFor();
      assert.equal(await policySave.isDisabled(),true);
      await policyDesk.getByRole('button',{name:'Discard draft and reload'}).waitFor();
      const previousSize=page.viewportSize();
      for (const width of [375,1280]) {
        await page.setViewportSize({width,height:920});
        const form=policyDesk.locator('form');
        assert.ok(await form.evaluate(node=>node.scrollWidth<=node.clientWidth+1),'notice settings fit the panel');
        if (process.env.WORKOS_BROWSER_SCREENSHOT)
          await policyDesk.screenshot({path:process.env.WORKOS_BROWSER_SCREENSHOT.replace(/\.png$/, '-policy-'+width+'.png')});
      }
      await page.setViewportSize(previousSize);
      await checkPolicy.click();
      await policyDesk.getByText('Notice policy version 2 · Effective '+today).waitFor();
      await policyDesk.getByText(/match the submitted version/).waitFor();
      assert.equal(await policyDesk.getByLabel('Reason for change').inputValue(),'');
      assert.equal(await policyDesk.getByLabel('Finance or billing owner role').inputValue(),priorRiskPolicy.finance.role);
      await page.route('**'+policyPath,route=>route.fulfill({status:403,json:{}}),{times:1});
      await policyDesk.getByRole('button',{name:'Review budget warning recipients'}).click();
      await policyDesk.getByText(/Notice access could not be verified/).waitFor();
      assert.equal(await policyDesk.locator('form').count(),0,'a denied review clears recipient fields');
      assert.equal(policyWrites.length,1,'checking the saved policy never replays a write');
      await assertRiskNoticePolicyAudit({pool,scope:commercialFixture,actor:identities.manager,sourceId:engagement.id,
        action:'Configure Fixed Fee Risk Notices',entityType:'Fixed Fee Risk Policy',prior:priorRiskPolicy,
        policy:(await request(policyPath)).body.latest,changes:{managerChanged:false,financeChanged:false,templateChanged:true}});
      const checkDelivery=policyDesk.getByRole('button',{name:'Check warning deliveries'});
      await checkDelivery.click();
      await policyDesk.getByText('No budget evaluation recorded yet.').waitFor();
      await page.route('**/engagements/'+engagement.id+'/fixed-fee-risk-deliveries',route=>route.fulfill({
        json:{engagementId:engagement.id,scan:{scanDate:today,scanFailure:'EVALUATION_UNAVAILABLE'},events:[]},
      }),{times:1});
      await checkDelivery.click();
      await policyDesk.getByText('Budget evaluation needs a retry. The latest scan failed for '+today+'.').waitFor();
      assert.equal(await policyDesk.getByText('No recorded alerts.').count(),0);
      await exposure.getByLabel('Include work through').fill(today);
      await exposure.getByRole('button',{name:'Check allocation risk'}).click();
      await exposure.getByText('Engagement allocation GBP 50 · Retained labor cost 30.864 · Allocation less retained cost 19.136').waitFor();
      await exposure.getByText('Some approved work still needs a verified cost.').waitFor();
      assert.equal((await record(firstCmd)).status,409);
      const elapsedDesk=exposure.getByRole('region',{name:'Fixed-fee operational earned-management value'});
      await elapsedDesk.getByRole('button',{name:'Inspect elapsed service day'}).click();
      await elapsedDesk.getByText('No effective approved elapsed-time policy for this service day.').waitFor();
      const periodDesk=elapsedDesk.getByRole('region',{name:'Elapsed-time period reconciliation'});
      await periodDesk.getByLabel('Period starts on').fill(today);
      await periodDesk.getByRole('button',{name:'Reconcile period'}).click();
      await periodDesk.getByText('0 matched · 0 missing · 0 stale · 1 outside policy').waitFor();
      await periodDesk.getByText('Reconciled elapsed-time value: Unavailable').waitFor();
      const disabledRevenue=await request(forecastPath+'?through='+today+'&view=revenue_reconciliation');
      assert.equal(disabledRevenue.status,200,JSON.stringify(disabledRevenue.body));
      assert.deepEqual(disabledRevenue.body.revenue,{applicableDays:0,missingDays:0,staleDays:0,earnedAmount:null,remainingRevenue:null});
      const desk=exposure.getByRole('region',{name:'Fixed-fee completion forecast'});
      await desk.getByRole('button',{name:'Inspect completion forecast'}).click();
      await desk.getByRole('button',{name:'Inspect cost entries for '+today}).click();
      await desk.getByText('No cost entries for this date.').waitFor();
      await desk.getByText('Reconciled elapsed-time revenue through '+today+': Unavailable').waitFor();
      await desk.getByLabel('Remaining forecast hours').fill('6.25');
      await desk.getByLabel('Remaining labor cost (GBP)').fill('30.1725');
      await desk.getByLabel('Expected total revenue at completion (GBP, optional)').fill('130.1234');
      await desk.getByLabel('Forecast assumptions').fill('Synthetic remaining delivery work');
      await desk.getByRole('button',{name:'Record completion forecast'}).click();
      await desk.getByText('Forecast hours versus budget: Unavailable').waitFor();
      await desk.getByText('Forecast labor cost versus budget: Unavailable').waitFor();
      await desk.getByText('Actual margin after labor cost: Unavailable').waitFor();
      await desk.getByText('Remaining margin after labor cost: Unavailable').waitFor();
      await desk.getByText('Forecast margin after labor cost: Unavailable').waitFor();
      await desk.getByText('Expected total revenue at completion: GBP 130.1234').waitFor();
      await desk.getByText('Estimate at completion: 10.75 hours · Labor cost Unavailable GBP').waitFor();
    } finally {try {if (browser) await browser.close();} finally {await fixture.close();}}
    const saved=(await costs()).find(r=>r.entryId===entry.entryId);
    assert(saved.snapshotId);
    assert.deepEqual((await post(costPath,command)).entries,[saved]);
    assert.deepEqual((await correction()).retainedReferences,['fixedFeeCost','fixedFeeForecast']);
    await adopt('20',2);
    assert.deepEqual((await costs()).find(r=>r.entryId===entry.entryId),saved);
    await adopt('25',2);
    assert((await costs()).filter(r=>r.entryId!==entry.entryId).every(r=>r.amount===null));
    assert.equal((await pool.query("select count(*)::int n from audit_logs where entity_type='Fixed Fee Work Cost' and entity_id=$1",[saved.snapshotId])).rows[0].n,1);
    await assert.rejects(pool.query('update commercial_fixed_fee_work_costs set amount=1 where id=$1',[saved.snapshotId]));
    assert.equal((await request(costPath+'?monthStart='+monthStart,{identity:identities.reader})).status,403);
    const partial=(await inspect()).body;
    assert.equal(partial.complete,false);
    assert.deepEqual(partial.retainedTotals,[{currency:'GBP',amount:'30.864'}]);
    await adopt('20',3);
    for (const pending of (await costs()).filter(r=>!r.snapshotId)) await post(costPath,{monthStart,entryId:pending.entryId,adoptionId:pending.adoptionId,decisionId:pending.decisionId});
    const complete=(await inspect()).body;
    assert.equal(complete.complete,true);
    assert.deepEqual(complete.retainedTotals,[{currency:'GBP',amount:'70.864'}]);
    const exceeded=await risk();
    assert.deepEqual([exceeded.status,exceeded.complete,exceeded.remainingAllocation,exceeded.retainedCost,exceeded.approvedEntries,exceeded.costedEntries],
      ['exceeded',true,'-20.864','70.864',3,3]);
    const revision=await seedApplicableAmendmentVersion(pool,identities.manager,contract,today);
    const invalidBudget=amendmentInput(await amendmentWorkspace(request,'Contract',contract.id),revision,{laborCostBudget:'55'});
    assert.equal((await request('/amendments/Contract/'+contract.id+'/preview',{method:'POST',body:invalidBudget})).status,422);
    const contractTerms=amendmentInput(await amendmentWorkspace(request,'Contract',contract.id),revision);
    assert.equal((await request('/amendments/Contract/'+contract.id+'/preview',{method:'POST',body:{...contractTerms,expenseBudget:'9.1234'}})).status,422);
    await amendmentApply(request,'Contract',contract.id,contractTerms);
    const expenseTerms=amendmentInput(await amendmentWorkspace(request,'Engagement',engagement.id),revision,{endsOn:end});
    for (const invalid of ['0','101','80.5']) assert.equal((await request('/amendments/Engagement/'+engagement.id+'/preview',
      {method:'POST',body:{...expenseTerms,budgetWarningPercent:invalid}})).status,400);
    assert.equal((await request('/amendments/Engagement/'+engagement.id+'/preview',{method:'POST',body:{...expenseTerms,budgetWarningPercent:'75'}})).status,422);
    for (const invalid of ['-1','1.00001']) assert.equal((await request('/amendments/Engagement/'+engagement.id+'/preview',
      {method:'POST',body:{...expenseTerms,expenseBudget:invalid}})).status,400);
    assert.equal((await risk()).allocation,'50');
    const event=await amendmentApply(request,'Engagement',engagement.id,amendmentInput(await amendmentWorkspace(request,'Engagement',engagement.id),revision,{endsOn:end,budget:'70.864',expenseBudget:'9.1234',budgetWarningPercent:'80',laborCostBudget:'60.5',budgetHours:'5.25',elapsedTimePolicy:'2'}));
    const {rows:[fractions]}=await pool.query(`select array(select fixed_fee_elapsed_amount(1,2,i,3)::text from generate_series(1,3) i) thirds,
      fixed_fee_elapsed_amount(0.01,2,1,2)::text tie, fixed_fee_elapsed_amount(0.01,2,2,2)::text residual,
      fixed_fee_elapsed_amount(123.4567,3,1,1)::text single_day,
      (select sum(fixed_fee_elapsed_amount(99999999999999.9999,4,i,366))::text from generate_series(1,366) i) leap_year,
      fixed_fee_elapsed_amount(1,2,0,7) before_start,fixed_fee_elapsed_amount(1,2,8,7) after_end`);
    assert.deepEqual(fractions,{thirds:['0.33','0.34','0.33'],tie:'0.01',residual:'0',single_day:'123.457',
      leap_year:'99999999999999.9999',before_start:null,after_end:null});
    const elapsedPath='/engagements/'+engagement.id+'/fixed-fee-elapsed';
    const rangePath=(from,through)=>elapsedPath+'-period?'+new URLSearchParams({from,through});
    const range=rangePath(addUtcDays(today,-1),today);
    const revenue=async(version=1)=>(await request(forecastPath+'?through='+today+'&view=revenue_reconciliation&version='+version)).body.revenue;
    assert.deepEqual(await revenue(),{applicableDays:1,missingDays:1,staleDays:0,earnedAmount:null,remainingRevenue:null});
    const beforeRetain=(await request(range)).body;
    assert.deepEqual([beforeRetain.amount,beforeRetain.missing,beforeRetain.inapplicable],[null,1,1]);
    assert.equal((await request(rangePath(addUtcDays(today,-366),today))).status,400);
    assert.equal((await request(rangePath(today,addUtcDays(today,1)))).status,404);
    assert.equal((await request(range,{identity:identities.reader})).status,403);
    const daily=await request(elapsedPath+'?serviceDay='+today);
    assert.equal(daily.status,200,JSON.stringify(daily.body));
    assert.deepEqual([daily.body.report.dayNumber,daily.body.report.serviceDays,daily.body.report.allocation,daily.body.report.amount,
      daily.body.report.policyVersion,daily.body.saved],[1,31,'70.864','2.29',event.id,null]);
    const retainDay={serviceDay:today,policyVersion:event.id,lifecycleId:daily.body.report.lifecycleId,parentLifecycleId:daily.body.report.parentLifecycleId,expectedVersion:0};
    assert.equal((await request(elapsedPath,{method:'POST',body:retainDay})).status,403);
    await pool.query("insert into role_permissions(role_name,permission_key,enabled) values('Admin','commercial.fixed_fee_elapsed.record',true) on conflict(role_name,permission_key) do update set enabled=true");
    assert.equal((await request(elapsedPath,{method:'POST',body:{...retainDay,amount:'1'}})).status,400);
    assert.equal((await request(elapsedPath,{method:'POST',body:{...retainDay,policyVersion:'stale'}})).status,409);
    await withLockedFeeDate({pool,request,post,date:today,whileCreating:()=>request(elapsedPath,{method:'POST',body:retainDay}),check:async()=>{
      assertFeePeriodConflict(await request(elapsedPath,{method:'POST',body:retainDay}));
      assert.equal((await request(elapsedPath+'?serviceDay='+today)).body.latestVersion,0);
    }});
    await pool.query(`create function reject_test_elapsed_audit() returns trigger language plpgsql as $$begin
      raise exception 'Synthetic elapsed audit failure';end $$;
      create trigger reject_test_elapsed before insert on audit_logs for each row when(new.entity_type='Fixed Fee Elapsed Value')
      execute function reject_test_elapsed_audit()`);
    try {
      assert.equal((await request(elapsedPath,{method:'POST',body:retainDay})).status,503);
      assert.equal((await request(elapsedPath+'?serviceDay='+today)).body.latestVersion,0);
    } finally {
      await pool.query('drop trigger reject_test_elapsed on audit_logs;drop function reject_test_elapsed_audit()');
    }
    const [firstDay,retryDay]=await Promise.all([post(elapsedPath,retainDay),post(elapsedPath,retainDay)]);
    assert.deepEqual(firstDay.saved,retryDay.saved);
    assert.equal(firstDay.saved.version,1);
    await verifyFeeStatement({pool,request,post,today,engagement,identities,profile:'elapsed',snapshotId:firstDay.saved.id,amount:'2.29'});
    await checkElapsedHistory(pool,commercialFixture.organizationId,commercialFixture.legalEntityId,engagement.id,today);
    const reconciled=(await request(range)).body;
    assert.deepEqual([reconciled.matched,reconciled.missing,reconciled.stale,reconciled.inapplicable,reconciled.amount,reconciled.currency],[1,0,0,1,'2.29','GBP']);
    assert.deepEqual(reconciled.days[1],{serviceDay:today,status:'matched',snapshotId:firstDay.saved.id,version:1,retainedAmount:'2.29',applicableAmount:'2.29'});
    assert.equal((await request(elapsedPath+'?serviceDay='+today+'&version=1')).body.saved.id,firstDay.saved.id);
    assert.equal((await request(elapsedPath+'?serviceDay='+today,{identity:identities.reader})).status,403);
    assert.equal((await request(elapsedPath+'?serviceDay='+addUtcDays(today,-1))).body.report,null);
    assert.equal((await request(elapsedPath+'?serviceDay='+addUtcDays(today,1))).body.report,null);
    await assert.rejects(pool.query('update commercial_fixed_fee_elapsed_values set version=2 where id=$1',[firstDay.saved.id]));
    assert.deepEqual((await request(riskPath+today+'&view=budget_warning_sources')).body.budgetWarning.sourceAmendments,{effort:event.id,laborCost:event.id});
    assert.deepEqual((await warnings()).body.budgetWarning,{percent:'80',effectiveOn:today,amendmentId:event.id,effort:'reached',laborCost:'reached'});
    assert.equal((await request(riskPath+today+'&view=budget_warnings',{identity:identities.reader})).status,403);
    assert.equal((await request(riskPath+today+'&view=budget_warning_sources',{identity:identities.reader})).status,403);
    await verifyRiskDelivery({pool,request,identities,engagement,today,baseUrl,tokenFor,databaseUrl});
    const exhausted=await risk();
    assert.deepEqual(exhausted.effortBudget,{budgetHours:'5.25',verifiedHours:'4.5',remainingHours:'0.75',unresolvedEntries:0,status:'remaining'});
    assert.deepEqual([exhausted.laborCostBudget,exhausted.remainingLaborBudget,exhausted.laborBudgetStatus],['60.5','-10.364','exceeded']);
    assert.deepEqual([exhausted.status,exhausted.allocation,exhausted.remainingAllocation,exhausted.contractVersionId,exhausted.amendmentId],
      ['exhausted','70.864','0',revision.id,event.id]);
    const inspected=await forecast();
    const revised={...makeCommand(inspected),expectedTotalRevenue:'0'};
    assert.equal((await record({...revised,expectedTotalRevenue:'-1'})).status,400);
    assert.equal((await record({...revised,estimatedCost:'0'})).status,400);
    await pool.query(`create function omit_test_forecast_source() returns trigger language plpgsql as $$begin
      new.work_lineage:=jsonb_set(new.work_lineage,'{work}',(new.work_lineage->'work')-0);
      return new;end $$;
      create trigger omit_test_forecast_source before insert on commercial_fixed_fee_forecasts
      for each row execute function omit_test_forecast_source()`);
    try {
      const rejected=await record(revised);
      assert.equal(rejected.status,409,JSON.stringify(rejected.body));
      assert.equal(rejected.body.error.code,'FORECAST_SOURCE_CHANGED');
      assert.equal((await forecast()).latestVersion,1);
    } finally {
      await pool.query('drop trigger omit_test_forecast_source on commercial_fixed_fee_forecasts; drop function omit_test_forecast_source()');
    }
    await pool.query(`create function reject_test_forecast_audit() returns trigger language plpgsql as $$begin
      raise exception 'Synthetic forecast audit failure';end $$;
      create trigger reject_test_forecast before insert on audit_logs for each row when(new.entity_type='Fixed Fee Completion Forecast')
      execute function reject_test_forecast_audit()`);
    assert.equal((await record(revised)).status,503);
    assert.equal((await forecast()).latestVersion,1);
    await pool.query('drop trigger reject_test_forecast on audit_logs');
    const [one,two]=await Promise.all([record(revised),record(revised)]);
    for (const r of [one,two]) assert.equal(r.status,201,JSON.stringify(r.body));
    assert.deepEqual(one.body.saved,two.body.saved);
    assert.equal(one.body.saved.report.expectedTotalRevenue,'0');
    const correctionWithForecast=await correction();
    assert.deepEqual(correctionWithForecast.retainedReferences,['fixedFeeCost','fixedFeeForecast']);
    assert.deepEqual(correctionWithForecast.overlappingAggregates,[]);
    assert.equal(one.body.saved.work_lineage,undefined);
    assert.equal(one.body.saved.hasWorkLineage,undefined);
    const {rows:[forecastLineage]}=await pool.query(`select f.work_lineage,
      fixed_fee_forecast_work_lineage_sha(f.work_lineage) as sha,a.new_value
      from commercial_fixed_fee_forecasts f join audit_logs a
        on a.entity_id=f.id::text and a.operation_id=f.operation_id and a.entity_type='Fixed Fee Completion Forecast'
      where f.id=$1`,[one.body.saved.id]);
    const {rows:expectedWork}=await pool.query(`select e.id as "entryId",s.id as "submissionId",d.id as "decisionId",true verified
      from timesheet_entries e join work_submission_evidence s on s.timesheet_id=e.timesheet_id
      join work_submission_decisions d on d.submission_id=s.id and d.status='Approved'
      where s.id=$1 order by e.id`,[instance.submissionId]);
    const {rows:expectedCosts}=await pool.query(`select id as "costId",entry_id as "entryId",submission_id as "submissionId",
      decision_id as "decisionId" from commercial_fixed_fee_work_costs where engagement_id=$1 order by id`,[engagement.id]);
    assert.equal(expectedWork.length,3);
    assert.equal(expectedCosts.length,3);
    assert.deepEqual(forecastLineage.work_lineage,{work:expectedWork,costs:expectedCosts});
    assert.deepEqual(forecastLineage.new_value,{engagementId:engagement.id,through:today,version:2,workLineageSha:forecastLineage.sha});
    const comparison=async version=>{
      const r=await request(forecastPath+'?through='+today+'&view=budget_comparison&version='+version);
      assert.equal(r.status,200); return r.body.budgetVariance;
    };
    assert.deepEqual(await comparison(1),{hours:null,laborCost:null});
    assert.deepEqual(await comparison(2),{hours:'5.5',laborCost:'40.5365'});
    const marginAt=async version=>(await request(forecastPath+'?through='+today+'&view=labor_margin&version='+version)).body.laborMargin;
    assert.equal((await forecast(2)).laborMargin,undefined);
    assert.deepEqual(await marginAt(2),{amount:'-101.0365',percent:null});
    assert.equal(await marginAt(1),null);
    assert.equal((await request(forecastPath+'?through='+today+'&view=labor_margin',{identity:identities.reader})).status,403);
    assert.equal((await record({...revised,expectedTotalRevenue:'1'})).status,409);
    assert.deepEqual([one.body.saved.version,one.body.saved.report.estimatedCost,one.body.saved.report.estimatedHours,
      one.body.saved.report.budgetCost,one.body.saved.report.budgetHours],[2,'101.0365','10.75','60.5','5.25']);
    assert.equal((await record({...revised,remainingCost:'0'})).status,409);
    assert.equal((await record({...revised,requestId:randomUUID()})).status,409);
    assert.equal((await pool.query("select count(*)::int n from audit_logs where entity_type='Fixed Fee Completion Forecast'")).rows[0].n,2);
    assert.deepEqual(await revenue(2),{applicableDays:1,missingDays:0,staleDays:0,earnedAmount:'2.29',remainingRevenue:'-2.29'});
    const positive=await record({...makeCommand(await forecast()),view:'labor_margin',expectedTotalRevenue:'130.1234'});
    assert.equal(positive.status,201);
    assert.deepEqual(positive.body.laborMargin,{amount:'29.0869',percent:'22.35'});
    assert.deepEqual(await marginAt(3),positive.body.laborMargin);
    await verifyFixedFeeBaseForecast({pool,request,forecastPath,source:positive.body.saved,zero:one.body.saved,
      missing:(await forecast(1)).saved,reader:identities.reader});
    const split=async version=>(await request(comparisonPath+'&version='+version)).body.marginComparison;
    const aligned=await split(3);
    assert.equal(aligned.forecastCurrent,true);
    assert.deepEqual(aligned.actual,{amount:'-68.574',percent:'-2994.50'});
    assert.deepEqual(aligned.remaining,{amount:'97.6609',percent:'76.40'});
    assert.deepEqual((await split(2)).remaining,{amount:'-32.4625',percent:null});
    const priorBasis=await split(1);
    assert.deepEqual(priorBasis,{actual:aligned.actual,remaining:null,forecastCurrent:false});
    const expensePath='/engagements/'+engagement.id+'/project-costs';
    const projectOn=async day=>{
      const response=await request(expensePath+'?day='+day);
      assert.equal(response.status,200,JSON.stringify(response.body));
      return response.body.projects.find(candidate=>candidate.id===project.id);
    };
    assert.equal((await projectOn(today)).inTerm,true,'project is selectable on its start date');
    assert.equal((await projectOn(addUtcDays(today,-1))).inTerm,false,'before the approved project starts');
    assert.equal((await projectOn(addUtcDays(today,1))).inTerm,false,'actual costs cannot be entered in the future');
    const expense={id:randomUUID(),projectId:project.id,day:today,amount:'12.3456',reference:'SYN-FIXED-TRAVEL'};
    const decision={id:expense.id,decision:'Approved',reason:'Synthetic finance verification'};
    const writeCost=(suffix,body,identity)=>request(expensePath+suffix,{method:'POST',body,identity});
    const expenseClosure=(identity,projectId=null,client=pool)=>readClosureFixedFeeExpenses(client,
      {organizationScope:commercialFixture,user:{sub:identity.id,activeRole:identity.role}},
      {engagementIds:[engagement.id],projectId,checkedOn:today});
    assert.equal((await writeCost('',expense,identities.requester)).status,403);
    for(const account of [identities.requester,identities.second]){
      const worker='cost-worker-'+account.id;
      await pool.query("insert into employees(id,employee_id,name,email,designation,department,country,primary_country_director_id,status,organization_id,legal_entity_id) values($1,$1,'Synthetic cost reviewer',$2,'Analyst','Finance','US','director-commercial','Active',$3,$4)",[worker,worker+'@example.test',commercialFixture.organizationId,commercialFixture.legalEntityId]);
      await pool.query('update users set employee_record_id=$1,employee_id=$1 where id=$2',[worker,account.id]);
    }
    await pool.query("insert into role_permissions(role_name,permission_key,enabled) select 'Admin',p,true from unnest($1::text[])p on conflict(role_name,permission_key)do update set enabled=true",[['commercial.project_costs.prepare','commercial.project_costs.decide']]);
    assert.equal((await writeCost('',{...expense,id:randomUUID(),projectId:commercialFixture.foreignProjectId??'other-scoped-project'},identities.requester)).status,404);
    const costAudit=async(reply,actor,action,oldStatus,status)=>{
      const {rows:[state]}=await pool.query('select binding_id,currency from commercial_project_cost_entries where id=$1',[expense.id]);
      const snapshot={id:expense.id,bindingId:state.binding_id,incurredOn:expense.day,currency:state.currency,status};
      const {rows} = await pool.query(`select organization_id,legal_entity_id,user_id,active_role,source,operation_id,
        correlation_id,reason,details,old_value,new_value from audit_logs where entity_id=$1 and entity_type='Project Cost' and action=$2`,[expense.id,action]);
      assert.deepEqual(rows,[{organization_id:commercialFixture.organizationId,legal_entity_id:commercialFixture.legalEntityId,
        user_id:actor.id,active_role:actor.role,source:'Web',operation_id:reply.response.headers.get('x-operation-id'),
        correlation_id:reply.response.headers.get('x-correlation-id'),reason:null,
        details:'Project cost evidence retained in the scoped ledger.',
        old_value:oldStatus?{...snapshot,status:oldStatus}:null,new_value:snapshot}]);
    };
    await pool.query(`create function reject_test_project_cost_audit() returns trigger language plpgsql as $$begin
      new.new_value:=new.new_value-'status';return new;end $$`);
    const refuseCostAudit=async(suffix,body,actor)=>{
      await pool.query(`create trigger reject_test_project_cost before insert on audit_logs for each row
        when(new.entity_type='Project Cost') execute function reject_test_project_cost_audit()`);
      try {
        const denied=await writeCost(suffix,body,actor);
        assert.equal(denied.status,409,JSON.stringify(denied.body));
        assert.equal(denied.body.error.code,'PROJECT_COST_INVALID');
        assert.equal((await pool.query('select id from audit_logs where operation_id=$1',
          [denied.response.headers.get('x-operation-id')])).rowCount,0);
      } finally {await pool.query('drop trigger reject_test_project_cost on audit_logs');}
    };
    await refuseCostAudit('',expense,identities.requester);
    assert.equal((await pool.query('select id from commercial_project_cost_entries where id=$1',[expense.id])).rowCount,0);
    const prepared=await writeCost('',expense,identities.requester);
    assert.equal(prepared.status,201,JSON.stringify(prepared.body));
    await costAudit(prepared,identities.requester,'Prepared',null,'Pending');
    assert.deepEqual(await expenseClosure(identities.second),{approvalBlockers:['projectCostsAwaitingDecision'],budgetFindings:['unusedExpenseBudget']});
    assert.deepEqual(await expenseClosure(identities.second,project.id),{approvalBlockers:['projectCostsAwaitingDecision'],budgetFindings:[]});
    assert.deepEqual(await expenseClosure(identities.second,'other-scoped-project'),{approvalBlockers:[],budgetFindings:[]});
    assert.deepEqual(await expenseClosure(identities.reader),{approvalBlockers:null,budgetFindings:null});
    await pool.query("update role_permissions set enabled=false where role_name='Admin' and permission_key='commercial.project_costs.decide'");
    assert.deepEqual(await expenseClosure(identities.second),{approvalBlockers:null,budgetFindings:['unusedExpenseBudget']});
    await pool.query("update role_permissions set enabled=true where role_name='Admin' and permission_key='commercial.project_costs.decide'");
    const closureLock=await pool.connect();
    try {
      await closureLock.query('begin');
      await lockCommercialLifecycle(closureLock,commercialFixture);
      await assert.rejects(pool.query(`insert into commercial_project_cost_entries(organization_id,legal_entity_id) values($1,$2)`,
        [commercialFixture.organizationId,commercialFixture.legalEntityId]),{code:'40001'});
      await assert.rejects(pool.query('update commercial_project_cost_entries set decision=$2 where id=$1',[expense.id,'Approved']),{code:'40001'});
    } finally {await closureLock.query('rollback');closureLock.release();}
    assert.equal((await writeCost('',{...expense,id:randomUUID()},identities.requester)).status,409);
    assert.equal((await writeCost('',expense,identities.requester)).status,201);
    assert.equal((await writeCost('/decisions',decision,identities.requester)).status,403);
    assert.equal((await request(comparisonPath)).body.projectCosts.amount,'0');
    await refuseCostAudit('/decisions',decision,identities.second);
    assert.equal((await pool.query('select decision from commercial_project_cost_entries where id=$1',[expense.id])).rows[0].decision,null);
    const approved=await writeCost('/decisions',decision,identities.second);
    assert.equal(approved.status,201,JSON.stringify(approved.body));
    await costAudit(approved,identities.second,'Approved','Pending','Approved');
    assert.deepEqual((await pool.query(`select reference,amount::text,decision_reason
      from commercial_project_cost_entries where id=$1`,[expense.id])).rows[0],
      {reference:expense.reference,amount:expense.amount,decision_reason:decision.reason});
    await pool.query(`insert into user_permission_grants(user_id,permission_key)
      select $1,unnest($2::text[]) on conflict do nothing`,[identities.reader.id,['audit.view','reports.export']]);
    const legacyReceipt=await pool.query(`insert into audit_logs
      (user_id,user_name,user_role,active_role,source,module,action,entity_type,entity_id,new_value,details,organization_id,legal_entity_id)
      select $2,'synthetic-finance-reviewer','Admin','Admin','Web','Commercial Drafting','Approved','Project Cost',
        e.id::text,to_jsonb(e),e.decision_reason,e.organization_id,e.legal_entity_id
      from commercial_project_cost_entries e where e.id=$1 returning id`,[expense.id,identities.second.id]);
    const readerAudit=await request('/api/v1/audit-logs',{identity:identities.reader});
    assert.equal(readerAudit.status,200,JSON.stringify(readerAudit.body));
    const costRows=readerAudit.body.filter(row=>row.entity_type==='Project Cost' && row.entity_id===expense.id);
    assert.equal(costRows.length,3);
    assert.ok(costRows.some(row=>row.id===legacyReceipt.rows[0].id && row.new_value.status==='Approved'));
    const assertAuditConfidentiality=content=>{
      assert(!content.includes(expense.amount));
      assert(!content.includes(expense.reference));
      assert(!content.includes(decision.reason));
    };
    assertAuditConfidentiality(JSON.stringify(costRows));
    const csv=await request('/api/v1/audit-logs/export',{identity:identities.reader,method:'POST',
      body:{rowIds:costRows.map(row=>row.id)}});
    assert.equal(csv.status,200,JSON.stringify(csv.body));
    assert.equal(csv.body.recordCount,3);
    assert.ok(csv.body.csv.includes(expense.id));
    assertAuditConfidentiality(csv.body.csv);

    assert.deepEqual(await expenseClosure(identities.second),{approvalBlockers:[],budgetFindings:['approvedExpenseWithoutBudget','expenseBudgetExceeded']});
    assert.deepEqual(await expenseClosure(identities.second,project.id),{approvalBlockers:[],budgetFindings:['approvedExpenseWithoutBudget']});
    await pool.query(`insert into user_permission_grants(user_id,permission_key) select $1,unnest($2::text[]) on conflict do nothing`,
      [identities.second.id,['projects.view','allocations.view','timesheets.submit','approvals.view','employees.view']]);
    const closure=await request(`/lifecycle/Contract/${contract.id}/preflight`,{identity:identities.second});
    assert.equal(closure.status,200,JSON.stringify(closure.body));
    assert.deepEqual(closure.body.fixedFeeExpenses,{approvalBlockers:[],budgetFindings:['approvedExpenseWithoutBudget','expenseBudgetExceeded']});
    const mismatchedCost=await pool.connect();
    try {
      await mismatchedCost.query('begin');
      await mismatchedCost.query(`create temporary table commercial_project_cost_entries on commit drop as
        select * from public.commercial_project_cost_entries`);
      await mismatchedCost.query("update commercial_project_cost_entries set currency='USD' where id=$1",[expense.id]);
      assert.deepEqual(await expenseClosure(identities.second,null,mismatchedCost),
        {approvalBlockers:[],budgetFindings:['expenseBalancesNeedReconciliation']});
    } finally {await mismatchedCost.query('rollback');mismatchedCost.release();}
    assert.equal((await writeCost('/decisions',decision,identities.second)).status,201);
    const total=(await request(comparisonPath)).body.projectCosts;
    assert.equal(total.entries,1);
    assert.equal(total.amount,'12.3456');
    assert.equal(total.grossMargin.amount,'-80.9196');
    const currentCosts=(await request(comparisonPath)).body;
    const retained=await record({...makeCommand(currentCosts),view:'margin_reconciliation',expectedTotalRevenue:'130.1234'});
    assert.equal(retained.status,201,JSON.stringify(retained.body));
    assert.deepEqual(retained.body.retainedProjectCosts.grossMargin,total.grossMargin);
    const baseProjectPath=forecastPath+'/'+retained.body.saved.id+'/base-currency';
    const projectRate=(await request(baseProjectPath)).body.offer.rate;
    const saveProjectBase=(body)=>request(baseProjectPath,{method:'POST',body});
    const legacyCommand={rateId:projectRate.id,previousId:null,requestId:randomUUID(),precision:2,rounding:'HALF_EVEN',
      reason:'Retain forecast before approved project-cost conversion'};
    const legacyResponse=await saveProjectBase(legacyCommand);
    assert.equal(legacyResponse.status,201,JSON.stringify(legacyResponse.body));
    const legacy=legacyResponse.body.saved;
    assert.equal(legacy.result.version,'fixed-fee-base-forecast/1');
    assert.deepEqual((await migrateCommercialDatabase(pool)).applied,expectedMigrationsFrom('242_wos06_fixed_fee_base_project_costs'));
    assert.deepEqual((await request(baseProjectPath+'?revision=1')).body.saved,legacy);
    const baseProjectCommand={...legacyCommand,previousId:legacy.id,requestId:randomUUID(),
      reason:'Retain forecast with approved project costs'};
    const projectBaseResponse=await saveProjectBase(baseProjectCommand);
    assert.equal(projectBaseResponse.status,201,JSON.stringify(projectBaseResponse.body));
    const projectBase=projectBaseResponse.body.saved;
    assert.deepEqual(projectBase.result,{version:'fixed-fee-base-forecast/2',currency:'USD',expectedRevenue:'162.65',
      estimatedLaborCost:'126.30',laborMargin:'36.35',marginPercent:'22.35',
      projectCosts:{amount:'15.43',entries:1,sourceHash:retained.body.retainedProjectCosts.sourceHash,
        totalCost:'141.73',grossMargin:'20.92',marginPercent:'12.86'}});
    assert.equal((await request(baseProjectPath,{identity:identities.reader})).status,403);
    await verifyProjectCostJourney({baseUrl,tokenFor,identities,grants,engagement,project,today});
    assert.deepEqual((await request(baseProjectPath)).body.saved,projectBase);
    assert.deepEqual((await saveProjectBase(baseProjectCommand)).body.saved,projectBase);
    const laterProjectBase=await saveProjectBase({...baseProjectCommand,previousId:projectBase.id,requestId:randomUUID()});
    assert.equal(laterProjectBase.status,201,JSON.stringify(laterProjectBase.body));
    assert.deepEqual(laterProjectBase.body.saved.result,projectBase.result);
    assert.deepEqual((await request(baseProjectPath+'?revision=2')).body.saved,projectBase);
    assert.deepEqual((await saveProjectBase(legacyCommand)).body.saved,legacy);
    const restricted=(await request(forecastPath+'?through='+today+'&view=budget_comparison')).body;
    assert.equal(restricted.retainedProjectCosts,undefined);
    assert.equal(restricted.saved.report.retainedProjectCosts,undefined);
    await pool.query("update role_permissions set enabled=false where role_name='Admin' and permission_key='commercial.fixed_fee_margin.view'");
    assert.equal((await request(comparisonPath)).status,403);
    assert.equal(await marginAt(3),null);
    assert.equal((await revenue(3)).remainingRevenue,'127.8334');
    await pool.query("update role_permissions set enabled=true where role_name='Admin' and permission_key='commercial.fixed_fee_margin.view'");
    assert.equal((await revenue(3)).remainingRevenue,'127.8334');
    const lower=await record({...makeCommand(await forecast()),view:'budget_comparison',remainingHours:'0',remainingCost:'0'});
    assert.equal(lower.status,201);
    const financeHandoff=(await request(comparisonPath)).body;
    assert.equal(financeHandoff.token,lower.body.token);
    assert.equal(financeHandoff.marginComparison.forecastCurrent,true);
    assert.equal(lower.body.projectCosts,undefined);
    assert.deepEqual(lower.body.budgetVariance,{hours:'-0.75',laborCost:'10.364'});
    assert.equal((await request(forecastPath+'?through='+today+'&view=budget_comparison',{identity:identities.reader})).status,403);
    const futureVersion=await seedApplicableAmendmentVersion(pool,identities.manager,{...contract,latestVersion:2},addUtcDays(today,1));
    await amendmentApply(request,'Contract',contract.id,amendmentInput(await amendmentWorkspace(request,'Contract',contract.id),futureVersion));
    const next=amendmentInput(await amendmentWorkspace(request,'Engagement',engagement.id),futureVersion,{elapsedTimePolicy:'disabled'});
    const {elapsedTimePolicy,...unchecked}=next;
    assert.equal((await request('/amendments/Engagement/'+engagement.id+'/preview',{method:'POST',body:unchecked})).status,422);
    const inherited=await amendmentPreview(request,'Engagement',engagement.id,next);
    assert.deepEqual([inherited.before.budgetHours,inherited.after.budgetHours],['5.25','5.25']);
    assert.deepEqual([inherited.before.expenseBudget,inherited.after.expenseBudget],['9.1234','9.1234']);
    assert.equal((await request('/amendments/Engagement/'+engagement.id,{method:'POST',body:{...next,expenseBudget:'1',previewToken:inherited.previewToken}})).status,409);
    assert.deepEqual([inherited.before.laborCostBudget,inherited.after.laborCostBudget],['60.5','60.5']);
    const tampered=await request('/amendments/Engagement/'+engagement.id,{method:'POST',body:{...next,budgetHours:'0',previewToken:inherited.previewToken}});
    assert.equal(tampered.status,409);
    const futureBudget=await amendmentApply(request,'Engagement',engagement.id,{...next,budgetWarningPercent:'disabled',expenseBudget:'0',laborCostBudget:'0',budgetHours:'0'});
    assert.equal(futureBudget.budgetWarningPercent,'disabled');
    assert.equal((await warnings()).body.budgetWarning.percent,'80');
    assert.equal(futureBudget.expenseBudget,'0');
    assert.deepEqual((await expenseRisk()).body.expenseBudget,{amount:'9.1234',amendmentId:event.id,effectiveOn:today});
    assert.deepEqual((await expenseClosure(identities.second)).budgetFindings,['approvedExpenseWithoutBudget','expenseBudgetExceeded']);
    assert.equal((await request(riskPath+today+'&view=expense_budget',{identity:identities.reader})).status,403);
    assert.equal(futureBudget.laborCostBudget,'0');
    assert.equal(futureBudget.budgetHours,'0');
    assert.equal((await risk()).laborCostBudget,'60.5');
    await assert.rejects(pool.query("update timesheet_entries set remark='Synthetic changed evidence' where project_id=$1 and hours=2.5",[project.id]),e=>e.code==='WWP01');
    const historicalSheet=randomUUID();
    await pool.query(`insert into timesheets(id,employee_id,week_ending,status,total_hours,billable_hours,organization_id,legal_entity_id)
      values($1,$2,$3,'Approved',1,1,$4,$5)`,[historicalSheet,commercialFixture.ownerId,addUtcDays(today,7),commercialFixture.organizationId,commercialFixture.legalEntityId]);
    await pool.query(`insert into timesheet_entries(timesheet_id,project_id,work_type,work_date,hours,category_code,billable)
      values($1,$2,'Project Work',$3,1,'BILL',true)`,[historicalSheet,project.id,today]);
    assert.deepEqual(await read(),{...empty,verifiedEntries:3,unresolvedEntries:1,billableHours:'3.75',nonBillableHours:'0.75'});
    assert.equal((await inspect()).body.complete,false);
    const oldForecast=(await forecast(1)).saved;
    assert.equal(oldForecast.report.expectedTotalRevenue,'130.1234');
    assert.equal(oldForecast.report.estimatedCost,null);
    assert.equal(oldForecast.report.actualHours,'4.5');
    const missing=await forecast();
    const incompleteForecast=await record({...makeCommand(missing),remainingHours:'0',remainingCost:'0'});
    assert.equal(incompleteForecast.status,201,JSON.stringify(incompleteForecast.body));
    const {rows:[incompleteLineage]}=await pool.query('select work_lineage from commercial_fixed_fee_forecasts where id=$1',
      [incompleteForecast.body.saved.id]);
    const {rows:[unresolvedEntry]}=await pool.query('select id from timesheet_entries where timesheet_id=$1',[historicalSheet]);
    assert.deepEqual(incompleteLineage.work_lineage.work.filter(source=>!source.verified),
      [{entryId:unresolvedEntry.id,submissionId:null,decisionId:null,verified:false}]);
    assert.deepEqual(incompleteLineage.work_lineage.costs,expectedCosts);
    assert.deepEqual(await comparison(incompleteForecast.body.saved.version),{hours:null,laborCost:null});
    assert.equal(incompleteForecast.body.saved.report.expectedTotalRevenue,undefined);
    assert.deepEqual([incompleteForecast.body.saved.report.estimatedHours,incompleteForecast.body.saved.report.estimatedCost],[null,null]);
    assert.equal((await forecast(2)).saved.report.estimatedCost,'101.0365');
    await assert.rejects(pool.query("update commercial_fixed_fee_forecasts set reason='Synthetic history edit' where id=$1",[oldForecast.id]));
    const incomplete=await risk();
    assert.deepEqual(incomplete.effortBudget,{budgetHours:'5.25',verifiedHours:'4.5',remainingHours:'0.75',unresolvedEntries:1,status:'incomplete'});
    assert.deepEqual([incomplete.status,incomplete.complete,incomplete.laborBudgetStatus],['incomplete',false,'exceeded']);
    await amendmentTransition(request,'Project',project.id,1,contract.versions[0].id,'On Hold');
    await amendmentTransition(request,'Engagement',engagement.id,1,contract.versions[0].id,'On Hold');
    assert.equal((await revenue(3)).remainingRevenue,null);
    const incompleteSplit=await split(3);
    assert.deepEqual([incompleteSplit.actual,incompleteSplit.remaining],[null,null]);
    const held=(await request(range)).body;
    assert.deepEqual([held.stale,held.amount,held.days[1].applicableAmount,held.days[1].retainedAmount],[1,null,null,'2.29']);
    await amendmentTransition(request,'Engagement',engagement.id,2,contract.versions[0].id);
    const resumed=(await request(elapsedPath+'?serviceDay='+today)).body;
    const changed=(await request(range)).body;
    assert.deepEqual([changed.stale,changed.amount,changed.days[1].applicableAmount],[1,null,'2.29']);
    const elapsedResponse=await request(elapsedPath,{method:'POST',body:{...retainDay,expectedVersion:1,lifecycleId:resumed.report.lifecycleId}});
    assert.equal(elapsedResponse.status,201,JSON.stringify(elapsedResponse.body));
    const replacement=elapsedResponse.body;
    const {rows:elapsedAudits}=await pool.query(`select user_id,active_role,organization_id,legal_entity_id,source,operation_id,
      correlation_id,old_value,new_value from audit_logs where entity_id=$1 and entity_type='Fixed Fee Elapsed Value' and action='Recorded'`,[replacement.saved.id]);
    assert.deepEqual(elapsedAudits,[{user_id:identities.manager.id,active_role:identities.manager.role,
      organization_id:commercialFixture.organizationId,legal_entity_id:commercialFixture.legalEntityId,source:'Web',
      operation_id:elapsedResponse.response.headers.get('x-operation-id'),
      correlation_id:elapsedResponse.response.headers.get('x-correlation-id'),
      old_value:{id:firstDay.saved.id,version:firstDay.saved.version},
      new_value:{engagementId:engagement.id,serviceDay:today,policyVersion:replacement.saved.report.policyVersion}}]);
    assert.equal((await revenue(3)).remainingRevenue,'127.8334');
    assert.equal((await revenue(incompleteForecast.body.saved.version)).remainingRevenue,null);
    const restored=(await request(range)).body;
    assert.deepEqual([restored.matched,restored.amount,restored.days[1].version,restored.days[1].snapshotId],[1,'2.29',2,replacement.saved.id]);
    await pool.query("update role_permissions set enabled=false where role_name='Admin' and permission_key='reports.view_utilization'");
    assert.equal((await request(range)).status,403);
    assert.equal((await request(path)).status,403);
  });
});
await withCommercialDatabase(async({pool,databaseUrl})=>{
  await withCommercialMigrationsThrough(225,rootDir=>runMigrations({pool,rootDir,logger:{log(){}}}));
  const {today,identities}=await seedWorkApproval(pool);
  await grantAmendmentPermissions(pool);
  const {organizationId,legalEntityId}=commercialFixture;
  const manager=identities.manager;
  await pool.query(`insert into role_permissions(role_name,permission_key,enabled) select $1,k,true from unnest($2::text[]) k
    on conflict(role_name,permission_key) do update set enabled=true`,[manager.role,['employees.view','reports.view_utilization',
    'commercial.contracts.view','commercial.fixed_fee_forecast.record','commercial.cost_candidates.view','commercial.fixed_fee_cost.view','approvals.view']]);
  await withCommercialApi({databaseUrl,identities},async({request})=>{
    const end=addUtcDays(today,30),contractStart=addUtcDays(today,-30);
    const {engagement,project}=await createAmendmentHierarchy(request,'SYN-FIXED-OLD',{
      contract:{model:'fixed_fee',startsOn:contractStart,endsOn:end,effectiveFrom:contractStart},
      engagement:{startsOn:today,endsOn:end,budget:'50'},project:{startsOn:today,endsOn:end,budgetAllocation:'40'}});
    const categories=await request('/api/v1/work-categories/catalogs',{method:'POST',body:{
      expectedLatestId:null,effectiveFrom:today,definition:actualCatalog,reason:'Synthetic categories'}});
    assert.equal(categories.status,201,JSON.stringify(categories.body));
    await adoptStagedPolicy(request,identities,today);
    const allocation=await request('/api/allocations',{method:'POST',body:{employee_id:commercialFixture.ownerId,
      project_id:project.id,percentage:20,start_date:today,end_date:today,billable:true,status:'Active'}});
    assert.equal(allocation.status,200,JSON.stringify(allocation.body));
    const {instance}=await submitStagedWork(request,identities.reader,today,{entries:[{
      project_id:project.id,work_type:'Project Work',category_code:'BILL',work_date:today,hours:'1.25',billable:true,remark:'Synthetic historical work'}]});
    const approvalPath=WORK_APPROVAL_BASE+'/instances/'+instance.id;
    for (const identity of [manager,identities.second]) {
      const {body:{instance:current}}=await request(approvalPath);
      const decision=await request(approvalPath+'/decisions',{method:'POST',identity,body:{
        expectedOwnerKey:await readApprovalOwner(request,identity),expectedSourceToken:current.sourceToken,
        expectedSequence:current.state.sequence,requestId:randomUUID(),decision:'Approved',reason:'Synthetic historical stage approval'}});
      assert.equal(decision.status,201,JSON.stringify(decision.body));
    }
    const id=randomUUID(),operationId=randomUUID(),requestId=randomUUID();
    const expectedToken=createHash('sha256').update(JSON.stringify([engagement.id,today,'Synthetic legacy actuals'])).digest('hex');
    const reason='Synthetic forecast retained before source membership';
    const report={engagementId:engagement.id,through:today,currency:'GBP',actualHours:'1.25',actualCost:'0',
      hoursComplete:true,costComplete:false,remainingHours:'1',remainingCost:'2',estimatedHours:'2.25',estimatedCost:null};
    const client=await pool.connect();
    try {
      await client.query('begin');
      await client.query(`insert into commercial_fixed_fee_forecasts(organization_id,legal_entity_id,engagement_id,
        through_date,id,version,request_id,evidence_token,report,reason,actor_id,active_role,operation_id)
        values($1,$2,$3,$4,$5,1,$6,$7,$8,$9,$10,$11,$12)`,
        [organizationId,legalEntityId,engagement.id,today,id,requestId,expectedToken,report,reason,manager.id,manager.role,operationId]);
      await recordAuditEvent(client,{user:{sub:manager.id,activeRole:manager.role},organizationScope:{organizationId,legalEntityId},operationId},
        {module:'Commercial Drafting',action:'Recorded',entityType:'Fixed Fee Completion Forecast',entityId:id,
          details:'Synthetic historical forecast',newValue:{engagementId:engagement.id,through:today,version:1}});
      await client.query('commit');
    } finally {
      await client.query('rollback');
      client.release();
    }
    const receipt=async()=>(await pool.query(`select to_jsonb(f)-'work_lineage' forecast,to_jsonb(a) audit
      from commercial_fixed_fee_forecasts f join audit_logs a on a.operation_id=f.operation_id
      where f.id=$1`,[id])).rows[0];
    const before=await receipt();
    assert(before);
    assert.deepEqual((await migrateCommercialDatabase(pool)).applied,expectedMigrationsFrom('226_wos06_fixed_fee_forecast_work_lineage'));
    const path='/engagements/'+engagement.id+'/fixed-fee-forecast';
    const historical=await request(path+'?through='+today+'&version=1');
    assert.equal(historical.status,200,JSON.stringify(historical.body));
    assert.deepEqual(historical.body.saved.report,report);
    const evidence=await request(approvalPath+'/correction-evidence');
    assert.equal(evidence.status,200,JSON.stringify(evidence.body));
    assert.deepEqual(evidence.body.correctionEvidence.retainedReferences,[]);
    assert.deepEqual(evidence.body.correctionEvidence.overlappingAggregates,['fixedFeeForecast']);
    const replay=await request(path,{method:'POST',body:{through:today,expectedVersion:0,expectedToken,requestId,
      remainingHours:report.remainingHours,remainingCost:report.remainingCost,reason}});
    assert.equal(replay.status,201,JSON.stringify(replay.body));
    assert.equal(replay.body.saved.id,id);
    assert.deepEqual(await receipt(),before);
    assert.deepEqual((await pool.query('select version,work_lineage from commercial_fixed_fee_forecasts')).rows,
      [{version:1,work_lineage:null}]);
  });
});

await runFixedFeeJourney('elapsed');
await runFixedFeeJourney('progress');
await runFixedFeeJourney('reduction');
console.log('Fixed-fee elapsed and cumulative progress journeys passed.');
