import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright';
import {startFixtureServer} from './support/compiled-fixture-server.mjs';
import {withCommercialDatabase,migrateCommercialDatabase,withCommercialApi,seedElapsedCommercialReviewStage,
  commercialFixture as f} from './support/commercial-drafting-test.mjs';
import {processOverdueWork} from '../server/modules/approvals/overdue-work.mjs';
import {seedCommercialReviewDelegate} from './support/commercial-review-delegation-test.mjs';
import {seedCapacity} from './support/worker-capacity-test.mjs';
import {amendmentPermissions,amendmentScope,createAmendmentHierarchy,grantAmendmentPermissions,seedApplicableAmendmentVersion,
  amendmentWorkspace,amendmentInput,amendmentApply,addUtcDays} from './support/commercial-amendments-test.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const managerPermissions=[...amendmentPermissions,'commercial.budget_approvals.configure','notifications.view'];
const reviewerPermissions=['commercial.contracts.view','commercial.budget_approvals.decide','approvals.view','notifications.view'];
const ownerPermissions=['commercial.contracts.view','notifications.view'];

for(const threshold of [false,true]) await withCommercialDatabase(async({pool,databaseUrl})=>{
  await migrateCommercialDatabase(pool);
  const {identities,today}=await seedCapacity(pool);
  await grantAmendmentPermissions(pool);
  for (const [person,permissions] of [[identities.manager,managerPermissions],[identities.reader,ownerPermissions],[identities.denied,reviewerPermissions]]) {
    await pool.query('insert into user_permission_grants(user_id,permission_key) select $1,unnest($2::text[]) on conflict do nothing',[person.id,permissions]);
  }
  const delegate=threshold?null:await seedCommercialReviewDelegate(pool,identities.denied.role,reviewerPermissions);
  await withCommercialApi({databaseUrl,identities},async({request,baseUrl:apiUrl,tokenFor})=>{
    const {contract,engagement,project}=await createAmendmentHierarchy(request,'SYN-BUDGET-BROWSER');
    const version=await seedApplicableAmendmentVersion(pool,identities.manager,contract,today);
    const effectiveOn=addUtcDays(today,3);
    const current=await amendmentWorkspace(request,'Contract',contract.id);
    await amendmentApply(request,'Contract',contract.id,amendmentInput(current,version,{effectiveOn}));
    const fixture=await startFixtureServer({root,fixtures:['commercial-amendments','commercial-approval-inbox'],apiUrl});
    let browser;
    try {
      browser=await chromium.launch({headless:true,...(process.env.WORKOS_CHROMIUM_PATH?{executablePath:process.env.WORKOS_CHROMIUM_PATH}:{})});
      const pageFor=async(person,permissions,entry='commercial-amendments')=>{
        const context=await browser.newContext({viewport:{width:1500,height:1100}});
        await context.addInitScript(({session,scope,token})=>{
          sessionStorage.setItem('workos_session',JSON.stringify(session));
          sessionStorage.setItem('workos_organization_scope',JSON.stringify(scope));
          sessionStorage.setItem('workos_api_token',token);
        },{session:{id:person.employeeRecordId??person.id,employeeId:f.ownerId,userName:person.username,name:'Synthetic budget operator',role:person.role,
          permissionRole:person.role,permissions},scope:amendmentScope,token:tokenFor(person)});
        const page=await context.newPage();
        page.setDefaultTimeout(20000);
        await page.goto(`${fixture.url}/tests/fixtures/${entry}.html`);
        if (entry==='commercial-amendments') {
          await page.getByLabel('Record type',{exact:true}).selectOption('Engagement');
          await page.getByLabel('Record',{exact:true}).selectOption(engagement.id);
          await page.getByRole('button',{name:'Load budget approvals',exact:true}).click();
          await page.getByLabel('Review a saved budget proposal').waitFor();
        }
        return page;
      };
      const manager=await pageFor(identities.manager,managerPermissions);
      const button=(page,name)=>page.getByRole('button',{name,exact:true});
      const configure=async amount=>{
        await manager.getByText('Configure budget approval policy',{exact:true}).click();
        await manager.getByLabel('Source owner active role').fill(identities.reader.role);
        await manager.getByLabel('Reviewer account 1').fill(identities.denied.id);
        await manager.getByLabel('Reviewer active role 1').fill(identities.denied.role);
        await manager.getByLabel('Policy reason').fill('Synthetic approver assignment');
        await manager.getByLabel('Time allowed per stage (minutes, optional)').fill('30');
        if(!amount) {
          await manager.getByLabel('Send overdue notifications to the work inbox').check();
          await manager.getByLabel('Remind approver before the deadline (minutes, optional)').fill('10');
          await manager.getByLabel('Escalation account ID (optional)').fill(identities.denied.id);
          await manager.getByLabel('Escalation active role (optional)').fill(identities.denied.role);
          await manager.getByLabel('Overdue notification title').fill('Synthetic review deadline');
          await manager.getByLabel('Overdue notification body').fill('Review {{sourceRef}} at stage {{stageNumber}}.');
        }
        if(amount) await manager.getByLabel('Minimum resulting total budget for review (GBP)',{exact:true}).fill(amount);
        await button(manager,'Save budget policy').click();
        await manager.getByText('Budget approval policy recorded.',{exact:true}).waitFor();
      };
      await configure(threshold?'9200.0417':null);
      if (delegate) {
        const policy=(await request(`/amendments/Engagement/${engagement.id}/budget-approvals`)).body.currentPolicyId;
        await manager.getByText('Review policy ID '+policy,{exact:true}).waitFor();
        const delegator=await pageFor(identities.denied,reviewerPermissions,'commercial-approval-inbox');
        const controls=delegator.getByRole('region',{name:'Prospective canonical delegation'});
        await button(controls,'Load canonical delegation configuration').click();
        await controls.getByLabel('Delegation source kinds').selectOption('CommercialReview');
        await controls.getByLabel('Existing delegate account ID').fill(delegate.id);
        await controls.getByLabel('Delegated held role').selectOption(identities.denied.role);
        await controls.getByLabel('Commercial review policy IDs').fill(policy);
        await controls.getByLabel('Delegation clock').selectOption('UTC');
        await controls.getByLabel('Delegation cohort').selectOption('NewInstances');
        await controls.getByLabel('Delegation adoption reason').fill('Synthetic budget review cover');
        const starts=Date.now()+5000;
        await controls.getByLabel('Delegation starts UTC').fill(new Date(starts).toISOString());
        await controls.getByLabel('Delegation ends UTC').fill(new Date(starts+300000).toISOString());
        const adoption=delegator.waitForResponse(response=>response.request().method()==='POST'
          && new URL(response.url()).pathname==='/api/v1/work-approvals/delegations');
        await button(controls,'Review delegation').click();
        const reviewScope = controls.getByRole('dialog',{name:'Review delegation'});
        await reviewScope.getByText(policy,{exact:true}).waitFor();
        await reviewScope.getByRole('button',{name:'Confirm delegation'}).click();
        const response=await adoption;
        assert.equal(response.status(),201,await response.text());
        await controls.getByText(/Exact canonical delegation operation receipt confirmed/).waitFor();
        await delay(Math.max(0,starts-Date.now()+30));
      }
      await manager.getByLabel('Target contract version',{exact:true}).selectOption(version.id);
      await manager.getByLabel('Effective on (UTC)',{exact:true}).fill(effectiveOn);
      await manager.getByLabel('Amended budget (decimal)',{exact:true}).fill('9200.0417');
      await manager.getByLabel('Reason for amendment',{exact:true}).fill('Synthetic browser budget review');
      if(threshold) await manager.getByLabel('Approval reference',{exact:true}).fill('SYN-BROWSER-REFERENCE');
      await button(manager,'Preview amendment').click();
      await manager.getByRole('region',{name:'Amendment preview',exact:true}).waitFor();
      assert.equal(await button(manager,'Confirm and apply amendment').count(),0);
      await button(manager,'Save preview as budget proposal').click();
      await manager.getByText('Budget proposal saved. Submit it when ready.',{exact:true}).waitFor();
      const reviewId=await manager.getByLabel('Review a saved budget proposal').inputValue();
      const ownerInbox=await pageFor(identities.reader,ownerPermissions,'commercial-approval-inbox');
      await button(ownerInbox,'Load my governed notifications').click();
      const card=ownerInbox.getByRole('article').filter({hasText:reviewId});
      await card.getByText('Budget approval required',{exact:true}).waitFor();
      await card.getByRole('button',{name:/Mark governed notification read/}).click();
      await card.getByText(/In-app Required.*Read /).waitFor();
      await button(manager,'Submit budget proposal').click();
      await manager.getByText('Budget proposal submitted.',{exact:true}).waitFor();
      if(!threshold) {
        const recordsPage=await pageFor(identities.denied,reviewerPermissions,'commercial-approval-inbox');
        const recordPanel=recordsPage.getByRole('region',{name:'Commercial approval records',exact:true});
        await recordPanel.getByLabel('Commercial source reference',{exact:true}).fill(engagement.id);
        await button(recordPanel,'Load commercial approval records').click();
        const review=recordPanel.getByRole('article',{name:'Commercial approval record '+reviewId,exact:true});
        await review.getByRole('heading',{name:'Pending',exact:true}).waitFor();
        await review.getByText(/^Stage 1 of 1/).waitFor();
        await review.getByText('Approval history',{exact:true}).click();
        await review.getByText(/^Submitted · /).waitFor();
        assert.equal(await review.getByText('9200.0417',{exact:true}).count(),0);
        await recordsPage.evaluate(()=>window.dispatchEvent(new Event('workos:organization-scope-switch-requested')));
        await review.waitFor({state:'detached'});
        assert.equal(await recordPanel.getByLabel('Commercial source reference',{exact:true}).inputValue(),'');
        await recordsPage.context().close();
      }
      const reviewer=await pageFor(identities.denied,reviewerPermissions);
      const reviewOption=reviewer.getByLabel('Review a saved budget proposal').locator(`option[value="${reviewId}"]`);
      await reviewOption.waitFor({state:'attached'});
      const overdueResponse=reviewer.waitForResponse(response=>response.url().endsWith('/budget-approvals?overdueOnly=true')
        && response.request().method()==='GET');
      await button(reviewer,'Load overdue budget approvals').click();
      const overdue=await overdueResponse;
      assert.equal(overdue.status(),200);
      assert.deepEqual((await overdue.json()).drafts,[]);
      await reviewOption.waitFor({state:'detached'});
      await button(reviewer,'Reload budget approvals').click();
      await reviewer.getByLabel('Review a saved budget proposal').selectOption(reviewId);
      await reviewer.getByRole('cell',{name:'9200.0417',exact:true}).waitFor();
      await reviewer.getByText(/^Stage 1 due /).waitFor();
      if(!threshold) {
        const late=await seedElapsedCommercialReviewStage(pool,reviewId,identities.manager,31);
        const upcoming=await seedElapsedCommercialReviewStage(pool,reviewId,identities.manager,24);
        await processOverdueWork(pool,{});
        const inbox=await pageFor(identities.denied,reviewerPermissions,'commercial-approval-inbox');
        const receipt=inbox.waitForResponse(response=>response.url().endsWith('/api/v1/work-approvals/inbox'));
        await button(inbox,'Load my governed notifications').click();
        const response=await receipt;
        assert.equal(response.status(),200);
        const {notifications}=await response.json();
        const timed=notifications.find(notice=>notice.draftId===late&&notice.eventKey==='approval.overdue_or_escalated');
        assert.equal(timed?.title,'Synthetic review deadline');
        assert(notifications.some(notice=>notice.draftId===upcoming&&notice.reminder));
        const overdueCard=inbox.getByRole('article').filter({hasText:late});
        await overdueCard.getByRole('heading',{name:'Synthetic review deadline',exact:true}).waitFor();
        await overdueCard.getByText(`Review Engagement/${engagement.id} at stage 1.`,{exact:true}).waitFor();
        await overdueCard.getByText(/current_stage_approver, escalation_target/).waitFor();
        await overdueCard.getByRole('button',{name:/Mark governed notification read/}).click();
        await overdueCard.getByText(/In-app Required.*Read /).waitFor();
        await inbox.getByRole('article').filter({hasText:upcoming})
          .getByRole('heading',{name:'Reminder - Commercial review assigned',exact:true}).waitFor();
        await button(reviewer,'Load overdue budget approvals').click();
        await reviewer.getByLabel('Review a saved budget proposal').selectOption(late);
        await reviewer.getByRole('region',{name:'Stage notification history'})
          .getByText('Stage 1 · Overdue · Delivered · Attempts 1',{exact:true}).waitFor();
        await button(reviewer,'Reload budget approvals').click();
        await reviewer.getByLabel('Review a saved budget proposal').selectOption(reviewId);
      }
      const actingReviewer=delegate?await pageFor(delegate,reviewerPermissions):reviewer;
      if (delegate) {
        await actingReviewer.getByLabel('Review a saved budget proposal').selectOption(reviewId);
        await actingReviewer.getByRole('region',{name:'Retained canonical delegation evidence'})
          .getByText(/Currently eligible/).waitFor();
      }
      await actingReviewer.getByLabel('Budget decision reason').fill('Synthetic reviewed budget terms');
      await button(actingReviewer,'Approve budget stage').click();
      await actingReviewer.getByText('Decision recorded.',{exact:true}).waitFor();
      const before=(await request(`/amendments/Engagement/${engagement.id}`)).body;
      assert.deepEqual(before.history,[]);
      await button(manager,'Reload budget approvals').click();
      if (delegate) await manager.getByRole('region',{name:'Retained canonical delegation evidence'})
        .getByText(new RegExp('Actual actor '+delegate.id)).waitFor();
      await button(manager,'Adopt approved budget amendment').click();
      await manager.getByText(/Approved budget terms were adopted/).waitFor();
      const after=(await request(`/amendments/Engagement/${engagement.id}`)).body;
      assert.equal(after.history[0].approvalReference,reviewId);
      assert.equal(after.history[0].budget,'9200.0417');
      assert.equal(after.currentTerms.budget,before.currentTerms.budget);
      if(!threshold) {
        const stale=await createAmendmentHierarchy(request,'SYN-BUDGET-BROWSER-STALE');
        const reviewed=await seedApplicableAmendmentVersion(pool,identities.manager,stale.contract,today);
        const contractWorkspace=await amendmentWorkspace(request,'Contract',stale.contract.id);
        await amendmentApply(request,'Contract',stale.contract.id,amendmentInput(contractWorkspace,reviewed,{effectiveOn}));
        const budgetPath='/amendments/Engagement/'+stale.engagement.id;
        const post=(path,body,identity)=>request(path,{method:'POST',body,identity});
        const configured=await post(budgetPath+'/budget-policy',{expectedPolicyId:null,effectiveFrom:today,enabled:true,
          ownerRole:identities.reader.role,stages:[{userId:identities.denied.id,role:identities.denied.role}],reason:'Synthetic budget reviewer'});
        assert.equal(configured.status,201,JSON.stringify(configured.body));
        const workspace=await amendmentWorkspace(request,'Engagement',stale.engagement.id);
        const terms=amendmentInput(workspace,reviewed,{effectiveOn,budget:'9500.0004',approvalReference:'Staged budget review'});
        const preview=await post(budgetPath+'/preview',terms);
        assert.equal(preview.status,201,JSON.stringify(preview.body));
        const staleDraft=await post(budgetPath+'/budget-drafts',{draftId:crypto.randomUUID(),expectedPolicyId:configured.body.id,
          amendment:{...terms,previewToken:preview.body.previewToken}});
        assert.equal(staleDraft.status,201,JSON.stringify(staleDraft.body));
        const draftPath=budgetPath+'/budget-drafts/'+staleDraft.body.id;
        const submitted=await post(draftPath+'/submit',{requestId:crypto.randomUUID()});
        assert.equal(submitted.status,201,JSON.stringify(submitted.body));
        const approved=await post(draftPath+'/decide',{requestId:crypto.randomUUID(),expectedStage:0,outcome:'Approved',
          reason:'Synthetic independent approval'},identities.denied);
        assert.equal(approved.status,201,JSON.stringify(approved.body));
        const latest=await request('/contracts/'+stale.contract.id);
        assert.equal(latest.status,200,JSON.stringify(latest.body));
        await seedApplicableAmendmentVersion(pool,identities.manager,latest.body,addUtcDays(today,1));
        for (const page of [manager,reviewer]) {
          await page.reload();
          await page.getByLabel('Record type',{exact:true}).selectOption('Engagement');
          await page.getByLabel('Record',{exact:true}).selectOption(stale.engagement.id);
          await button(page,'Load budget approvals').click();
          await page.getByLabel('Review a saved budget proposal').selectOption(staleDraft.body.id);
          await page.getByText('A newer source revision prevents this approved amendment from being applied.',{exact:true}).waitFor();
        }
        assert.equal(await button(manager,'Adopt approved budget amendment').count(),0);
        assert.equal(await button(manager,'Resolve stale budget approval').count(),0);
        const resolutionReason='Synthetic resolution after the contract changed';
        await reviewer.getByLabel('Budget resolution reason').fill(resolutionReason);
        await reviewer.route('**/resolutions',async route=>{
          const response=await route.fetch();
          assert.equal(response.status(),201,await response.text());
          await route.abort();
        },{times:1});
        await button(reviewer,'Resolve stale budget approval').click();
        await button(reviewer,'Reload budget approvals').click();
        const receipt=reviewer.getByRole('region',{name:'Budget resolution receipt'});
        await receipt.getByText(resolutionReason,{exact:true}).waitFor();
        await reviewer.getByText('Approved · '+identities.denied.role+' · Synthetic independent approval',{exact:true}).waitFor();
        assert.equal(await button(reviewer,'Resolve stale budget approval').count(),0);
        await button(manager,'Reload budget approvals').click();
        await manager.getByRole('region',{name:'Budget resolution receipt'}).getByText(resolutionReason,{exact:true}).waitFor();
      }
      if(threshold) {
        await manager.getByLabel('Record type',{exact:true}).selectOption('Project');
        await manager.getByLabel('Record',{exact:true}).selectOption(project.id);
        await button(manager,'Load budget approvals').click();
        await configure('4000.0000');
        await manager.getByLabel('Target contract version',{exact:true}).selectOption(version.id);
        await manager.getByLabel('Effective on (UTC)',{exact:true}).fill(effectiveOn);
        await manager.getByLabel('Amended budget (decimal)',{exact:true}).fill('3999.9999');
        await manager.getByLabel('Reason for amendment',{exact:true}).fill('Synthetic below threshold amendment');
        await button(manager,'Preview amendment').click();
        await manager.getByText('Enter the direct approval reference and preview again.',{exact:true}).waitFor();
        assert.equal(await button(manager,'Confirm and apply amendment').count(),0);
        assert(await button(manager,'Save preview as budget proposal').isDisabled());
        await manager.getByLabel('Approval reference',{exact:true}).fill('SYN-PROJECT-BROWSER-DIRECT');
        await button(manager,'Preview amendment').click();
        await button(manager,'Confirm and apply amendment').click();
        await manager.getByText(/Amendment saved\./).waitFor();
        const direct=(await request(`/amendments/Project/${project.id}`)).body.history[0];
        assert.equal(direct.budget,'3999.9999');
        assert.equal(direct.approvalReference,'SYN-PROJECT-BROWSER-DIRECT');
      }
    } finally {
      await browser?.close();
      await fixture.close();
    }
  });
});
console.log('Budget policy, threshold routing, deadline notices, independent acknowledgement and approval passed in Chromium.');
