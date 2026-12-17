import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {startFixtureServer} from './support/compiled-fixture-server.mjs';
import {withCommercialDatabase,migrateCommercialDatabase,withCommercialApi,commercialFixture as f} from './support/commercial-drafting-test.mjs';
import {addUtcDays} from './support/commercial-amendments-test.mjs';
import {termReviewPermissions,seedContractTermReview,setupTermReviewContract} from './support/contract-term-review-test.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const button=(page,name)=>page.getByRole('button',{name,exact:true});
await withCommercialDatabase(async({pool,databaseUrl})=>{
  await migrateCommercialDatabase(pool);
  const {identities,today}=await seedContractTermReview(pool);
  await withCommercialApi({databaseUrl,identities},async({request,baseUrl:apiUrl,tokenFor})=>{
    const number='SYN-TERM-REVIEW-BROWSER';
    const {contract,revision}=await setupTermReviewContract(request,number,today);
    const base=`/contracts/${contract.id}`;
    const fixture=await startFixtureServer({root,fixtures:['commercial-drafting','commercial-approval-inbox','commercial-lifecycle'],apiUrl});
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
        },{session:{id:person.employeeRecordId??person.id,employeeId:f.ownerId,userName:person.username,name:'Synthetic contract operator',
          role:person.role,permissionRole:person.role,permissions:termReviewPermissions[name]},
        scope:{organizationId:f.organizationId,legalEntityId:f.legalEntityId},token:tokenFor(person)});
        const page=await context.newPage();
        page.setDefaultTimeout(20000);
        await page.goto(`${fixture.url}/tests/fixtures/${entry}.html?live=1`);
        if (entry==='commercial-drafting') {
          await button(page,`Inspect ${number}`).click();
          await button(page,'Load contract term reviews').click();
        }
        return page;
      };
      const manager=await pageFor('manager');
      await manager.getByLabel('Contract change owner account ID').fill(identities.reader.id);
      await manager.getByLabel('Contract change owner role').fill(identities.reader.role);
      await manager.getByLabel('Contract stage 1 reviewer account ID').fill(identities.denied.id);
      await manager.getByLabel('Contract stage 1 reviewer role').fill(identities.denied.role);
      await manager.getByLabel('Contract review policy reason').fill('Synthetic contract publication policy');
      await manager.getByLabel('Time allowed per stage (minutes, optional)').fill('30');
      await button(manager,'Save contract review policy').click();
      await manager.getByText('Staged review is required before publishing revisions.',{exact:true}).waitFor();
      await button(manager,'Append effective revision').click();
      await manager.getByLabel('Terms effective from').fill(revision.effectiveFrom);
      await manager.getByLabel('Contract value (decimal)').fill(revision.value);
      await manager.getByLabel('Reason for creation / revision').fill(revision.reason);
      await button(manager,'Save contract term proposal').click();
      await manager.getByText(/Contract term proposal saved/).waitFor();
      await button(manager,'Load contract term reviews').click();
      await button(manager,'Submit contract term proposal').waitFor();
      const reviewId=await manager.getByLabel('Contract term proposal',{exact:true}).inputValue();
      const inbox=await pageFor('reader','commercial-approval-inbox');
      await button(inbox,'Load my governed notifications').click();
      const card=inbox.getByRole('article').filter({hasText:reviewId});
      await card.getByText('Contract term review required',{exact:true}).waitFor();
      await card.getByRole('button',{name:/Mark governed notification read/}).click();
      await card.getByText(/In-app Required.*Read /).waitFor();
      await button(manager,'Submit contract term proposal').click();
      await manager.getByText('Pending · Stage 1',{exact:true}).waitFor();
      await manager.getByText(/^Stage 1 due /).waitFor();
      const closure=await pageFor('manager','commercial-lifecycle');
      const inspect=()=>button(closure,`Inspect closure dependencies for ${number}`).click();
      const row=closure.getByRole('table',{name:'Visible commercial reviews'}).getByRole('row').filter({hasText:'Contract terms'});
      await inspect();
      await row.getByRole('cell',{name:'1',exact:true}).waitFor();
      assert.deepEqual(await row.getByRole('cell').allTextContents(),['1','0']);

      const reviewer=await pageFor('denied');
      await reviewer.getByLabel('Contract term proposal',{exact:true}).selectOption(reviewId);
      const selected=reviewer.getByRole('region',{name:'Selected contract term proposal'});
      await selected.getByRole('region',{name:'Published source terms'}).getByText(/GBP 25000\.0001/).waitFor();
      await selected.getByRole('region',{name:'Proposed contract terms'}).getByText(/GBP 31500\.1201/).waitFor();
      await reviewer.getByLabel('Contract decision reason').fill('Synthetic independent terms approval');
      await button(reviewer,'Approve contract stage').click();
      await selected.getByText('Approved',{exact:true}).waitFor();
      await inspect();
      await row.getByRole('cell',{name:'1',exact:true}).waitFor();
      assert.deepEqual(await row.getByRole('cell').allTextContents(),['0','1']);
      assert.equal(await button(reviewer,'Publish reviewed contract revision').count(),0);
      assert.equal((await request(base)).body.latestVersion,1);
      await button(manager,'Load contract term reviews').click();
      await button(manager,'New purchase order').click();
      const localOrder = manager.getByLabel('Purchase order number', {exact:true});
      await localOrder.fill('SYN-LOCAL-ORDER');
      await manager.getByRole('link', {name:'Leave editor'}).click();
      await manager.getByRole('dialog', {name:'Leave commercial drafting?'}).getByRole('button', {name:'Keep editing'}).click();
      assert.equal(await localOrder.inputValue(), 'SYN-LOCAL-ORDER');
      const publication=manager.waitForResponse(response=>response.request().method()==='POST'
        && new URL(response.url()).pathname.endsWith(`${base}/term-reviews/${reviewId}/publish`));
      await button(manager,'Publish reviewed contract revision').click();
      const published=await publication;
      assert.equal(published.status(),201,await published.text());
      const {publishedVersionId}=await published.json();
      assert.ok(publishedVersionId);
      await manager.getByText('Contract revision published. Reload server records after finishing your draft.', {exact:true}).waitFor();
      assert.equal(await localOrder.inputValue(), 'SYN-LOCAL-ORDER');
      await button(manager,'Reload workspace').click();
      await button(manager,'Keep editing').click();
      assert.equal(await localOrder.inputValue(), 'SYN-LOCAL-ORDER');
      await button(manager,'Reload workspace').click();
      await button(manager,'Discard and reload').click();
      await localOrder.waitFor({state:'detached'});
      await inspect();
      await closure.getByText('No visible reviews are pending or awaiting application.',{exact:true}).waitFor();
      const contractRow=manager.getByRole('listitem').filter({has:manager.getByRole('heading',{name:new RegExp(`^${number} ·`)})});
      await contractRow.getByText(/^Latest saved version 2\./).waitFor();
      await button(contractRow,`Inspect ${number}`).click();
      await manager.getByRole('heading',{name:/Version 2/}).waitFor();
      await button(manager,'Load contract term reviews').click();
      await manager.getByLabel('Contract term proposal',{exact:true}).selectOption(reviewId);
      await manager.getByText('Published',{exact:true}).waitFor();
      const termReviews=`${base}/term-reviews`;
      const expectedPolicyId=(await request(base)).body.termReviewPolicyId;
      const saveProposal=async billingTerms=>{
        const proposed=await request(termReviews,{method:'POST',body:{draftId:randomUUID(),expectedPolicyId,
          revision:{...revision,expectedVersion:2,billingTerms,effectiveFrom:addUtcDays(revision.effectiveFrom,1)}}});
        assert.equal(proposed.status,201,JSON.stringify(proposed.body));
        return proposed.body.id;
      };
      const submitProposal=async id=>{
        const submitted=await request(`${termReviews}/${id}/submit`,{method:'POST',body:{requestId:randomUUID()}});
        assert.equal(submitted.status,201,JSON.stringify(submitted.body));
      };
      const withdrawId=await saveProposal('Synthetic older pending contract change');
      await submitProposal(withdrawId);
      const otherId=await saveProposal('Synthetic pending contract change to retain');
      await submitProposal(otherId);
      for(let i=0;i<20;i++) await saveProposal('Synthetic later contract proposal '+i);
      await button(manager,'Load contract term reviews').click();
      const older=button(manager,'Load older contract term reviews');
      await older.waitFor();
      const proposals=manager.getByLabel('Contract term proposal',{exact:true});
      assert.equal(await proposals.locator('option').count(),21);
      assert(!(await proposals.locator('option').evaluateAll(options=>options.map(option=>option.value))).includes(withdrawId));
      await older.click();
      await proposals.selectOption(withdrawId);
      await manager.getByText('Pending · Stage 1',{exact:true}).waitFor();
      await inspect();
      await row.getByRole('cell',{name:'2',exact:true}).waitFor();
      const reason='Synthetic withdrawn revision after inspection';
      await manager.getByLabel('Commercial withdrawal reason').fill(reason);
      let withdrawalStatus;
      await manager.route('**'+termReviews+'/'+withdrawId+'/withdrawals',async route=>{
        withdrawalStatus=(await route.fetch()).status();
        await route.abort();
      },{times:1});
      await button(manager,'Withdraw commercial proposal').click();
      await manager.getByRole('group',{name:'Contract term review',exact:true}).getByRole('alert').waitFor();
      assert.equal(withdrawalStatus,201);
      await button(manager,'Reload this contract term page').click();
      const receipt=manager.getByRole('region',{name:'Commercial proposal withdrawal receipt'});
      await receipt.getByText(reason,{exact:true}).waitFor();
      await manager.getByRole('region',{name:'Selected contract term proposal'}).getByText(/Submitted ·/).waitFor();
      await inspect();
      await row.getByRole('cell',{name:'1',exact:true}).waitFor();
      assert.deepEqual(await row.getByRole('cell').allTextContents(),['1','0']);
      await proposals.selectOption(otherId);
      await manager.getByText('Pending · Stage 1',{exact:true}).waitFor();
      await button(manager,'Load contract term reviews').click();
      await button(manager,'Load older contract term reviews').waitFor();
      assert(!(await proposals.locator('option').evaluateAll(options=>options.map(option=>option.value))).includes(withdrawId));
      const {versions}= (await request(base)).body;
      assert.equal(versions.find(version=>version.id===publishedVersionId)?.value,revision.value);
    } finally {
      await browser?.close();
      await fixture.close();
    }
  });
});
console.log('Contract policy, private owner acknowledgement, exact independent review and separate publication passed in Chromium.');
