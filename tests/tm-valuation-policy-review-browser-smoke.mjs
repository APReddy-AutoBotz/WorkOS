import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {startFixtureServer} from './support/compiled-fixture-server.mjs';
import {addUtcDays} from './support/commercial-amendments-test.mjs';
import {withCommercialApi,withCommercialDatabase,migrateCommercialDatabase,commercialFixture as f} from './support/commercial-drafting-test.mjs';
import {seedTmPolicyReview,createTmReviewEngagement,tmPolicyReviewPermissions,valuationBase} from './support/tm-valuation-policy-review-test.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const button=(page,name)=>page.getByRole('button',{name,exact:true});
await withCommercialDatabase(async({pool,databaseUrl})=>{
  await migrateCommercialDatabase(pool);
  const {identities,today}=await seedTmPolicyReview(pool);
  await withCommercialApi({databaseUrl,identities},async({request,tokenFor,baseUrl:apiUrl})=>{
    const {engagement,initial}=await createTmReviewEngagement(request,today,'SYN-TM-POLICY-BROWSER');
    const fixture=await startFixtureServer({root,fixtures:['rate-candidates','commercial-approval-inbox'],apiUrl});
    let browser;
    try {
      browser=await chromium.launch({headless:true,...(process.env.WORKOS_CHROMIUM_PATH?{executablePath:process.env.WORKOS_CHROMIUM_PATH}:{})});
      const signIn=async(name,entry='rate-candidates')=>{
        const person=identities[name];
        const context=await browser.newContext({viewport:{width:1300,height:1000}});
        await context.addInitScript(({session,scope,token})=>{
          sessionStorage.setItem('workos_session',JSON.stringify(session));
          sessionStorage.setItem('workos_organization_scope',JSON.stringify(scope));
          sessionStorage.setItem('workos_api_token',token);
        },{session:{id:person.employeeRecordId??person.id,employeeId:f.ownerId,userName:person.username,name:'Synthetic valuation operator',
          role:person.role,permissionRole:person.role,permissions:tmPolicyReviewPermissions[name]},
        scope:{organizationId:f.organizationId,legalEntityId:f.legalEntityId},token:tokenFor(person)});
        const page=await context.newPage();
        page.setDefaultTimeout(22000);
        await page.goto(`${fixture.url}/tests/fixtures/${entry}.html?live=1`);
        if (entry==='rate-candidates') {
          const workspace=page.getByRole('region',{name:'Governed T&M valuation',exact:true});
          await workspace.getByLabel('T&M engagement',{exact:true}).selectOption(engagement.id);
          await button(workspace,'Load valuation policy reviews').click();
        }
        return page;
      };
      const manager=await signIn('manager');
      const browserErrors=[];
      manager.on('pageerror',error=>browserErrors.push(error.message));
      const tm=manager.getByRole('region',{name:'Governed T&M valuation',exact:true});
      await tm.getByLabel('Valuation change owner account ID').fill(identities.reader.id);
      await tm.getByLabel('Valuation change owner role').fill(identities.reader.role);
      await tm.getByLabel('Valuation stage 1 reviewer account ID').fill(identities.denied.id);
      await tm.getByLabel('Valuation stage 1 reviewer role').fill(identities.denied.role);
      await tm.getByLabel('Valuation review configuration reason').fill('Synthetic valuation policy controls');
      await tm.getByLabel('Time allowed per stage (minutes, optional)').fill('30');
      await button(tm,'Save valuation review configuration').click();
      await tm.getByText('Staged review is required before publishing valuation policies.',{exact:true}).waitFor();
      await button(tm,'Load T&M policy and approved work').click();
      const future=addUtcDays(today,3);
      await tm.getByLabel('T&M policy effective date UTC',{exact:true}).fill(future);
      await tm.getByLabel('T&M policy currency',{exact:true}).fill('GBP');
      await tm.getByLabel('T&M currency precision',{exact:true}).selectOption('2');
      await tm.getByLabel('T&M rounding mode',{exact:true}).selectOption('HALF_EVEN');
      await tm.getByLabel('T&M aggregation',{exact:true}).selectOption('PER_ENTRY');
      await tm.getByLabel('T&M cap treatment',{exact:true}).selectOption('NONE');
      await tm.getByLabel('T&M exclusions',{exact:true}).selectOption('NONE');
      await tm.getByLabel('T&M policy approval treatment',{exact:true}).selectOption('NONE');
      await tm.getByLabel('T&M work unit',{exact:true}).selectOption('HOUR');
      await tm.getByLabel('T&M policy reason',{exact:true}).fill('Synthetic prospective rounding change');
      const reviewPath=valuationBase+'/engagements/'+engagement.id+'/valuation-policy-reviews';
      const saveResponse=manager.waitForResponse(response=>new URL(response.url()).pathname===reviewPath&&response.request().method()==='POST');
      await button(tm,'Save valuation policy proposal').click();
      const save=await saveResponse.catch(async error=>{
        const diagnostic=[...(await tm.getByRole('status').allTextContents()),...browserErrors];
        throw new Error('The valuation policy proposal did not reach its API. '+diagnostic.join(' '),{cause:error});
      });
      const proposalReceipt=await save.json();
      assert.equal(save.status(),201,JSON.stringify({code:proposalReceipt.error?.code,message:proposalReceipt.error?.message}));
      await tm.getByText(/Valuation policy proposal saved/).waitFor().catch(async error=>{
        throw new Error('The valuation workspace did not accept the saved proposal receipt. '+(await tm.getByRole('status').allTextContents()).join(' '),{cause:error});
      });
      await button(tm,'Load valuation policy reviews').click();
      await button(tm,'Submit valuation policy proposal').waitFor();
      const proposal=await tm.getByLabel('Valuation policy proposal',{exact:true}).inputValue();
      assert.equal(proposal,proposalReceipt.id);
      const owner=await signIn('reader','commercial-approval-inbox');
      await button(owner,'Load my governed notifications').click();
      const card=owner.getByRole('article').filter({hasText:proposal});
      await card.getByText('Valuation policy review required',{exact:true}).waitFor();
      await card.getByRole('button',{name:/Mark governed notification read/}).click();
      await card.getByText(/In-app Required.*Read /).waitFor();

      await button(tm,'Submit valuation policy proposal').click();
      await tm.getByText('Pending · Stage 1',{exact:true}).waitFor();
      await tm.getByText(/^Stage 1 due /).waitFor();
      const reviewer=await signIn('denied');
      const selected=reviewer.getByRole('region',{name:'Selected valuation policy proposal'});
      await reviewer.getByLabel('Valuation policy proposal',{exact:true}).selectOption(proposal);
      await selected.getByRole('region',{name:'Published valuation policy'}).getByText(/HALF_UP/).waitFor();
      await selected.getByRole('region',{name:'Proposed valuation policy'}).getByText(/HALF_EVEN/).waitFor();
      await reviewer.getByLabel('Valuation review decision reason').fill('Synthetic independent approval');
      await button(reviewer,'Approve valuation policy stage').click();
      await selected.getByText('Approved',{exact:true}).waitFor();
      assert.equal(await button(reviewer,'Publish reviewed valuation policy').count(),0);
      const effective=()=>request(`${valuationBase}/effective-policy?engagementId=${engagement.id}&workDate=${future}`);
      assert.equal((await effective()).body.policy.id,initial.id);
      await button(tm,'Load valuation policy reviews').click();
      await manager.route('**/valuation-policy-reviews/*/publish',route=>route.fulfill({
        status:503,json:{error:{code:'POLICY_VALIDATION_UNAVAILABLE',message:'The request could not be completed.'}},
      }),{times:1});
      await button(tm,'Publish reviewed valuation policy').click();
      await tm.getByRole('status').filter({hasText:'Ask an administrator to check the setup'}).waitFor();
      assert.equal((await effective()).body.policy.id,initial.id);
      await button(tm,'Load valuation policy reviews').click();
      await button(tm,'Publish reviewed valuation policy').click();
      await tm.getByText(/Valuation policy .* published/).waitFor();
      await tm.getByRole('region',{name:'Selected valuation policy proposal'}).getByText('Published',{exact:true}).waitFor();
      assert.equal((await effective()).body.policy.definition.rounding,'HALF_EVEN');
    } finally {
      await browser?.close();
      await fixture.close();
    }
  });
});
console.log('Valuation policy review Chromium journey passed for configuration, proposer, owner acknowledgement, reviewer and publication.');
