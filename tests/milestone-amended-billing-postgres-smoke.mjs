import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {INVOICE_EXPORT_EVENT_KEYS} from '../shared/invoice-export-notification.mjs';
import {runMigrations} from '../server/migration-runner.mjs';
import {commercialFixture as f, migrateCommercialDatabase, withCommercialApi, withCommercialDatabase, withCommercialMigrationsThrough} from './support/commercial-drafting-test.mjs';
import {addUtcDays, amendmentApply, amendmentInput, amendmentWorkspace, createAmendmentHierarchy,
  grantAmendmentPermissions, seedApplicableAmendmentVersion} from './support/commercial-amendments-test.mjs';
import {readApprovalOwner, seedWorkApproval} from './support/work-approval-test.mjs';
import {startFixtureServer} from './support/compiled-fixture-server.mjs';
import {expectedMigrationsFrom} from './support/expected-migrations.mjs';
import {verifyMilestoneItemUpgrade} from './support/milestone-item-upgrade.mjs';

const route = '/api/v1/milestone-billing';
const drafts = '/api/v1/invoice-drafts';
const ok = (result, status = 200) => {
  assert.equal(result.status,status,JSON.stringify(result.body));
  return result.body;
};
const templates = ['approval.action_required','approval.rejected_or_correction_required','approval.completed']
  .map(key=>({key,subject:'Review {{sourceRef}}',body:'Stage {{stageNumber}}'}));
const writable = ['commercial.contracts.view','commercial.contracts.manage','commercial.milestone_billing.view',
  'commercial.milestone_billing.manage','commercial.milestone_billing.decide','employees.view','approvals.view',
  'notifications.view','commercial.tm_billing.view','commercial.invoice_drafts.view','commercial.invoice_drafts.prepare','commercial.invoice_drafts.own',
  'commercial.invoice_approval.manage','commercial.invoice_approval.decide','reports.export','commercial.invoice_export.view',
  'commercial.invoice_export.create','commercial.invoice_export.configure','integrations.invoice_alert_routes.manage'];

await withCommercialDatabase(async ({pool,databaseUrl}) => {
  await withCommercialMigrationsThrough(239,rootDir=>runMigrations({pool,rootDir,logger:{log(){}}}));
  const {today,identities} = await seedWorkApproval(pool);
  await grantAmendmentPermissions(pool);
  await pool.query("insert into role_permissions(role_name,permission_key,enabled) select 'Admin',p,true from unnest($1::text[]) p "
    +'on conflict(role_name,permission_key) do update set enabled=true',[writable]);

  await withCommercialApi({databaseUrl,identities,onServerError:message=>process.stderr.write(message)},async ({request,baseUrl,tokenFor}) => {
    const {manager,requester,second} = identities;
    const future = addUtcDays(today,1), end = addUtcDays(today,30);
    const roots = await createAmendmentHierarchy(request,'SYN-MILESTONE-AMENDED', {
      contract:{model:'milestone',startsOn:today,endsOn:end,effectiveFrom:today,currency:'USD'},
      engagement:{startsOn:today,endsOn:end,currency:'USD'},project:{startsOn:today,endsOn:end},
    });
    const post = async (path,body,identity) => request(path,{method:'POST',body:{requestId:randomUUID(),...body},identity});
    const create = async (code,dueOn,amount) => ok(await request('/milestones',{method:'POST',body:{engagementId:roots.engagement.id,
      code,name:code,dueOn,amount,currency:'USD',reason:'Synthetic amended milestone delivery'}}),201);
    const legacy = await create('SYN-TERMS-LEGACY',today,'31.25'), futureMilestone = await create('SYN-TERMS-AMENDED',future,'79.125');
    const loadSource = async id => ok(await request(route+'/sources/'+id)).source;
    const expectedOwnerKey = await readApprovalOwner(request,requester);
    const managerKey = await readApprovalOwner(request,manager);
    const reviewerKey = await readApprovalOwner(request,second);
    const policy = ok(await post(route+'/policies',{expectedOwnerKey:managerKey,engagementId:roots.engagement.id,expectedLatestId:null,
      effectiveFrom:today,definition:{entityType:'MilestoneBillingEligibility',engagementId:roots.engagement.id,
        evidenceKinds:['INTERNAL_ASSERTION'],stages:[{userId:second.id,role:'Admin'}],locale:'en-US',templates,completionInApp:false},
      reason:'Synthetic billing policy'},manager),201).policy;
    const submit = {expectedOwnerKey,milestoneId:legacy.id,expectedPolicyId:policy.id,ownerUserId:requester.id,ownerRole:'Admin',
      evidence:[{kind:'INTERNAL_ASSERTION',reference:'Synthetic milestone acceptance',url:'https://example.test/milestone'}],
      reason:'Synthetic milestone billing request'};
    const review = (id,extra={}) => post(route+'/requests',{...submit,milestoneId:id,...extra},requester);
    const approve = id => post(route+'/instances/'+id+'/decisions',{expectedOwnerKey:reviewerKey,expectedSequence:0,decision:'Approved',
      reason:'Synthetic independent milestone decision'},second);
    const legacyReview = ok(await review(legacy.id),201).approval;
    const legacyFinal = ok(await approve(legacyReview.id),201);
    const stale = ok(await review(futureMilestone.id),201).approval;
    const [oldEvent] = (await pool.query('select billing_evidence from billing_eligibility_events where id=$1',[legacyFinal.eventId])).rows;
    assert.equal(oldEvent.billing_evidence.sourceVersion,1);
    const through243 = rootDir => runMigrations({pool,rootDir,logger:{log(){}}});
    const upgrade = await withCommercialMigrationsThrough(243,through243);
    assert.deepEqual(upgrade.applied,expectedMigrationsFrom('240_wos06_amended_milestone_billing','243_wos07_personal_teams'));
    assert.deepEqual((await withCommercialMigrationsThrough(243,through243)).applied,[]);

    const version = await seedApplicableAmendmentVersion(pool,manager,roots.contract,future,{endsOn:end,currency:'USD',value:'28000'});
    const adopt = async (type,id) => amendmentApply(request,type,id,amendmentInput(await amendmentWorkspace(request,type,id),version));
    const contractAmendment = await adopt('Contract',roots.contract.id);
    assert.equal((await loadSource(futureMilestone.id)).current,false);
    const engagementAmendment = await adopt('Engagement',roots.engagement.id);
    const current = await loadSource(futureMilestone.id);
    const terms = {contractVersionId:version.id,contractAmendmentId:contractAmendment.id,engagementAmendmentId:engagementAmendment.id};
    assert.equal(current.current,true);
    assert.deepEqual(current.sourceTerms,terms);
    assert.equal(current.contractVersionId,version.id);
    const sourcePage = ok(await request(route+'/sources?engagementId='+roots.engagement.id)).sources;
    assert.deepEqual(sourcePage.find(item=>item.id===futureMilestone.id).sourceTerms,terms);
    const historical = await loadSource(legacy.id);
    assert.equal(historical.current,true);
    assert.equal(historical.contractVersionId,roots.pin);
    assert.equal(historical.sourceTerms,undefined);
    assert.equal((await approve(stale.id)).status,409);
    ok(await post(route+'/instances/'+stale.id+'/cancellations',{expectedOwnerKey,expectedSequence:0,reason:'Synthetic stale terms withdrawal'},requester),201);
    assert.equal((await review(futureMilestone.id)).status,409);
    assert.equal((await review(futureMilestone.id,{expectedSourceTerms:{...terms,contractVersionId:roots.pin}})).status,409);

    const ui = await startFixtureServer({root:fileURLToPath(new URL('../',import.meta.url)),fixtures:['milestone-review'],apiUrl:baseUrl});
    let browser, amendedReview;
    try {
      browser=await chromium.launch(process.env.WORKOS_CHROMIUM_PATH ? {executablePath:process.env.WORKOS_CHROMIUM_PATH} : {});
      const page=await browser.newPage();
      await page.addInitScript(({user,scope,token})=>{
        sessionStorage.setItem('workos_session',JSON.stringify(user));
        sessionStorage.setItem('workos_organization_scope',JSON.stringify(scope));
        sessionStorage.setItem('workos_api_token',token);
      },{user:{id:requester.id,employeeId:requester.id,userName:requester.username,name:'Synthetic milestone preparer',
        role:'Admin',permissionRole:'Admin',permissions:writable},scope:{organizationId:f.organizationId,legalEntityId:f.legalEntityId},token:tokenFor(requester)});
      await page.goto(ui.url+'/tests/fixtures/milestone-review.html?'+new URLSearchParams({engagement:roots.engagement.id}));
      await page.getByLabel('Milestone billing engagement').selectOption(roots.engagement.id);
      await page.getByRole('button',{name:'Load milestone billing reviews'}).click();
      await page.getByLabel('Billing milestone',{exact:true}).selectOption(futureMilestone.id);
      await page.getByText('Engagement amendment '+engagementAmendment.id,{exact:true}).waitFor();
      await page.getByLabel('Milestone review policy').selectOption(policy.id);
      await page.getByLabel('Milestone change owner user ID').fill(requester.id);
      await page.getByLabel('Milestone change owner role').fill('Admin');
      await page.getByLabel('INTERNAL_ASSERTION reference').fill(submit.evidence[0].reference);
      await page.getByLabel('INTERNAL_ASSERTION URL').fill(submit.evidence[0].url);
      await page.getByLabel('Milestone request reason').fill(submit.reason);
      const sent = page.waitForResponse(response=>response.url().endsWith(route+'/requests') && response.request().method()==='POST');
      await page.getByRole('button',{name:'Request milestone billing review'}).click();
      const response = await sent;
      const body = await response.json();
      assert.equal(response.status(),201,JSON.stringify(body));
      assert.deepEqual(response.request().postDataJSON().expectedSourceTerms,terms);
      amendedReview=body.approval;
    } finally {
      try {await browser?.close();} finally {await ui.close();}
    }


    assert.deepEqual(amendedReview.sourceTerms,terms);
    const final = ok(await approve(amendedReview.id),201);
    const register = ok(await request(route+'/register?engagementId='+roots.engagement.id));
    const registered = register.items.find(item=>item.id===final.itemId);
    assert.deepEqual(registered.evidence,{...oldEvent.billing_evidence,...terms,sourceVersion:2,milestoneId:futureMilestone.id,
      amount:'79.125',dueOn:future,decisionId:final.approval.transitions[0].id});
    const reconciliation = ok(await request(drafts+'/reconciliation?engagementId='+roots.engagement.id));
    assert.equal(reconciliation.exceptionCount,0);
    assert.deepEqual(reconciliation.items.map(item=>item.status),['AVAILABLE','AVAILABLE']);
    const draft = ok(await post(drafts+'/batches',{expectedOwnerKey:managerKey,
      definition:{clientId:roots.contract.clientId,contractId:roots.contract.id,engagementId:roots.engagement.id,currency:'USD',
        periodStart:today,periodEnd:today,periodBasis:'ELIGIBLE_DATE',ownerUserId:manager.id,ownerRole:'Admin'},
      reason:'Synthetic amended milestone draft'},manager),201);
    for (const [index,item] of [legacyFinal.itemId,final.itemId].entries()) {
      ok(await post(drafts+'/batches/'+draft.batch.id+'/lines',{expectedOwnerKey:draft.ownerKey,itemId:item,itemVersion:1,expectedLineCount:index,
        reason:'Synthetic milestone invoice reservation'},manager),201);
    }
    await verifyMilestoneItemUpgrade(pool, draft.batch.id, identities);
    const remaining = expectedMigrationsFrom('244_wos06_milestone_invoice_item_plan').slice(1);
    assert.deepEqual((await migrateCommercialDatabase(pool)).applied,remaining);
    assert.deepEqual((await migrateCommercialDatabase(pool)).applied,[]);
    const retained = ok(await request(drafts+'/batches/'+draft.batch.id));
    assert.deepEqual(retained.lines.map(line=>line.evidence),[oldEvent.billing_evidence,registered.evidence]);
    const persisted = (await pool.query('select billing_evidence from billing_eligibility_events where id=$1',[legacyFinal.eventId])).rows[0];
    assert.deepEqual(persisted,oldEvent);
    const approvals = '/api/v1/invoice-batch-approvals';
    const invoicePolicy = ok(await post(approvals+'/policies',{expectedOwnerKey,engagementId:roots.engagement.id,expectedLatestId:null,
      effectiveFrom:today,definition:{entityType:'InvoiceBatch',engagementId:roots.engagement.id,
        stages:[{userId:second.id,role:'Admin'}],locale:'en-US',templates,completionInApp:true},
      reason:'Synthetic invoice approval policy'},requester),201).policy;
    const approvalSource = ok(await request(approvals+'/sources/'+draft.batch.id,{identity:requester})).batch;
    const invoiceReview = ok(await post(approvals+'/requests',{expectedOwnerKey,batchId:draft.batch.id,expectedPolicyId:invoicePolicy.id,
      expectedLineCount:approvalSource.lineCount,expectedLineageHash:approvalSource.lineageHash,reason:'Synthetic mixed milestone invoice approval'},requester),201).approval;
    const invoiceApproved = ok(await post(approvals+'/instances/'+invoiceReview.id+'/decisions',{expectedOwnerKey:reviewerKey,
      expectedSequence:0,decision:'Approved',reason:'Synthetic exact invoice evidence approved'},second),201).approval;
    assert.equal(invoiceApproved.state.status,'Approved');

    const config='/api/v1/invoice-export-notice-config';
    const alert = ok(await post(config+'/routes',{expectedOwnerKey:managerKey,routeKey:randomUUID(),expectedLatestId:null,
      label:'Synthetic internal alert',active:true,reason:'Synthetic notice route'},manager),201).route;
    ok(await post(config+'/policies',{expectedOwnerKey:managerKey,requestId:randomUUID(),expectedLatestId:null,effectiveFrom:today,
      definition:{entityType:'InvoiceExport',engagementId:roots.engagement.id,financeOwner:{userId:manager.id,role:'Admin'},
        integrationAdmin:{userId:second.id,role:'Admin'},alertRouteId:alert.id,locale:'en-US',
        templates:INVOICE_EXPORT_EVENT_KEYS.map(key=>({key,subject:'Invoice {{sourceRef}}',body:'Synthetic status {{sourceRef}}'})),completionInApp:true},
      reason:'Synthetic export notice policy'},manager),201);
    const inspected=ok(await request('/api/v1/invoice-csv/batches/'+draft.batch.id,{identity:manager}));
    const exportable=inspected.batch;
    assert.equal(exportable.sourceCurrent,true);
    const artifact=ok(await post('/api/v1/invoice-csv/exports',{expectedOwnerKey:inspected.ownerKey,batchId:draft.batch.id,
      approvalId:exportable.approvalId,finalTransitionId:exportable.finalTransitionId,lineageHash:exportable.lineageHash,
      schemaVersion:'workos.invoice-milestone-csv/1',expectedLineCount:exportable.control.lineCount,expectedTotal:exportable.control.total,
      reason:'Synthetic mixed milestone invoice export'},manager),201).artifact;
    const csv = Buffer.from(artifact.payloadBase64,'base64');
    const sqlCsv = (await pool.query('select milestone_invoice_csv_bytes(b) bytes from invoice_draft_batches b where b.id=$1',[draft.batch.id])).rows[0].bytes;
    assert.deepEqual(csv,sqlCsv);
    const encodedEvidence = csv.toString().trim().split('\n').slice(1).map(row=>JSON.parse(Buffer.from(row.split(',')[9].replace(/^b64:/,''),'base64').toString()));
    assert.deepEqual(encodedEvidence,[oldEvent.billing_evidence,registered.evidence]);
  });
});
console.log('Milestone due-date amendments, stale review recovery, retained v1 and v2 invoice lines and CSV evidence, and Chromium inspection passed.');
