import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {startFixtureServer} from './support/compiled-fixture-server.mjs';
import {withCommercialDatabase,migrateCommercialDatabase,withCommercialApi,commercialFixture as f} from './support/commercial-drafting-test.mjs';
import {poReviewPermissions,seedPurchaseOrderReview,setupReviewOrders} from './support/purchase-order-review-test.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const button=(page,name)=>page.getByRole('button',{name,exact:true});
await withCommercialDatabase(async({pool,databaseUrl})=>{
  await migrateCommercialDatabase(pool);
  const {identities}=await seedPurchaseOrderReview(pool);
  await withCommercialApi({databaseUrl,identities},async({request,baseUrl:apiUrl,tokenFor})=>{
    const {create}=await setupReviewOrders(request,'SYN-PO-REVIEW-BROWSER');
    const po=await create('ORDER');
    const releasePath=`/purchase-orders/${po.id}/release`;
    const fixture=await startFixtureServer({root,fixtures:['commercial-drafting','commercial-approval-inbox'],apiUrl});
    let browser;
    try {
      browser=await chromium.launch({headless:true,...(process.env.WORKOS_CHROMIUM_PATH?{executablePath:process.env.WORKOS_CHROMIUM_PATH}:{})});
      const pageFor=async(name,entry='commercial-drafting')=>{
        const person=identities[name];
        const context=await browser.newContext({viewport:{width:1300,height:1000}});
        await context.addInitScript(({session,scope,token})=>{
          sessionStorage.setItem('workos_session',JSON.stringify(session));
          sessionStorage.setItem('workos_organization_scope',JSON.stringify(scope));
          sessionStorage.setItem('workos_api_token',token);
        },{session:{id:person.employeeRecordId??person.id,employeeId:f.ownerId,userName:person.username,name:'Synthetic purchase order operator',
          role:person.role,permissionRole:person.role,permissions:poReviewPermissions[name]},
        scope:{organizationId:f.organizationId,legalEntityId:f.legalEntityId},token:tokenFor(person)});
        const page=await context.newPage();
        page.setDefaultTimeout(20000);
        await page.goto(`${fixture.url}/tests/fixtures/${entry}.html?live=1`);
        if (entry==='commercial-drafting') {
          await button(page,'Inspect release').click();
          await button(page,'Load release reviews').click();
        }
        return page;
      };
      const manager=await pageFor('manager');
      await manager.getByLabel('Change owner account ID').fill(identities.reader.id);
      await manager.getByLabel('Change owner role').fill(identities.reader.role);
      await manager.getByLabel('Stage 1 reviewer account ID').fill(identities.denied.id);
      await manager.getByLabel('Stage 1 reviewer role').fill(identities.denied.role);
      await manager.getByLabel('Review policy reason').fill('Synthetic staged release policy');
      await manager.getByLabel('Time allowed per stage (minutes, optional)').fill('30');
      await button(manager,'Save review policy').click();
      await manager.getByText('Staged release review is required.',{exact:true}).waitFor();
      await manager.getByLabel('Release proposal reason').fill('Synthetic browser order terms');
      await button(manager,'Save release proposal').click();
      await button(manager,'Submit release proposal').waitFor();
      const reviewId=await manager.getByLabel('Release proposal',{exact:true}).inputValue();
      const inbox=await pageFor('reader','commercial-approval-inbox');
      await button(inbox,'Load my governed notifications').click();
      const card=inbox.getByRole('article').filter({hasText:reviewId});
      await card.getByText('Purchase order review required',{exact:true}).waitFor();
      await card.getByRole('button',{name:/Mark governed notification read/}).click();
      await card.getByText(/In-app Required.*Read /).waitFor();
      await button(manager,'Submit release proposal').click();
      await manager.getByText('Pending · Stage 1',{exact:true}).waitFor();
      await manager.getByText(/^Stage 1 due /).waitFor();

      const reviewer=await pageFor('denied');
      await reviewer.getByLabel('Release proposal',{exact:true}).selectOption(reviewId);
      assert.equal(await button(reviewer,'Release purchase order').count(),0);
      await reviewer.getByRole('region',{name:'Selected purchase order release proposal'}).getByText(/GBP 7500\.4500/).waitFor();
      await reviewer.getByLabel('Review action reason').fill('Synthetic independent approval');
      await button(reviewer,'Approve release stage').click();
      await button(reviewer,'Release reviewed purchase order').waitFor();
      assert.equal((await request(releasePath)).body.release,null);
      await reviewer.getByLabel('Review action reason').fill('Synthetic governed release');
      await button(reviewer,'Release reviewed purchase order').click();
      await reviewer.getByText(new RegExp(`Released .*${reviewId}`)).waitFor();
      const finalizedReviewer=await pageFor('denied');
      await finalizedReviewer.getByLabel('Release proposal',{exact:true}).selectOption(reviewId);
      const history=finalizedReviewer.getByRole('region',{name:'Selected purchase order release proposal'});
      await history.getByText('Applied',{exact:true}).waitFor();
      await history.getByText(/Approved .*Synthetic independent approval/).waitFor();
      assert.equal(await button(finalizedReviewer,'Release reviewed purchase order').count(),0);
      const retained=await request(releasePath);
      assert.equal(retained.status,200);
      assert.equal(retained.body.release.approvalReference,reviewId);
    } finally {
      await browser?.close();
      await fixture.close();
    }
  });
});
console.log('Purchase order policy, proposer and owner notice, independent review and separate release passed in Chromium.');
