import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {amendmentScope, createAmendmentHierarchy} from './commercial-amendments-test.mjs';
import {startFixtureServer} from './compiled-fixture-server.mjs';

export async function verifyPeriodOnlyControls({pool,request,baseUrl,tokenFor,identities,today,end}) {
  const {contract,engagement}=await createAmendmentHierarchy(request,'SYN-PERIOD-ONLY',{
    contract:{model:'managed_service',startsOn:today,endsOn:end,effectiveFrom:today,
      servicePeriodCharges:[{startsOn:today,endsOn:end,amount:'120.25'}]},
    engagement:{name:'Monthly support',startsOn:today,endsOn:end},
    project:{startsOn:today,endsOn:end},
  });
  assert.equal(contract.versions[0].serviceDimensions,undefined);
  await pool.query("update role_permissions set enabled=false where role_name='Admin' and permission_key in ('commercial.service_units.capture','commercial.service_units.decide')");
  const path='/engagements/'+engagement.id;
  const policy=path+'/service-valuation-policy';
  const notice=path+'/service-margin-risk-notice-policy';
  const margin=path+'/service-period-margin?monthStart='+today.slice(0,7)+'-01';
  const policyGrant='commercial.service_units.policy';
  const noticeGrant='commercial.service_margin_risk.configure';
  const marginGrants=['commercial.service_margin.view','commercial.service_cost.view','commercial.cost_candidates.view','employees.view','reports.view_utilization'];
  const grants=[policyGrant,noticeGrant,...marginGrants];
  for (const url of [policy,notice,margin]) assert.equal((await request(url)).status,403,url);
  await pool.query(`insert into role_permissions(role_name,permission_key,enabled)
    select 'Admin',k,true from unnest($1::text[]) k on conflict(role_name,permission_key) do update set enabled=true`,[grants]);
  for (const url of [policy,notice,margin]) {
    assert.equal((await request(url,{scope:{...amendmentScope,legalEntityId:'other-entity'}})).status,403);
    assert.equal((await request(url)).status,200,url);
  }
  const fixture=await startFixtureServer({root:fileURLToPath(new URL('../../',import.meta.url)),fixtures:['commercial-drafting'],apiUrl:baseUrl});
  let browser;
  try {
    const {chromium}=await import(process.env.WORKOS_PLAYWRIGHT_MODULE || 'playwright');
    browser=await chromium.launch({headless:true,...(process.env.WORKOS_CHROMIUM_PATH?{executablePath:process.env.WORKOS_CHROMIUM_PATH}:{})});
    const manager=identities.manager;
    const reads=[],errors=[];
    const open=async permissions=>{
      const page=await browser.newPage();
      page.setDefaultTimeout(12000);
      page.on('pageerror',e=>errors.push(e.message));
      page.on('request',r=>{
        if(r.url().includes('/api/')) reads.push({method:r.method(),url:r.url()});
      });
      await page.addInitScript(({session,scope,token})=>{
        sessionStorage.setItem('workos_session',JSON.stringify(session));
        sessionStorage.setItem('workos_organization_scope',JSON.stringify(scope));
        sessionStorage.setItem('workos_api_token',token);
      },{session:{id:manager.id,userName:manager.username,name:'Synthetic service operator',role:'Admin',permissionRole:'Admin',
        permissions:['commercial.contracts.view',...permissions]},scope:amendmentScope,token:tokenFor(manager)});
      await page.goto(fixture.url+'/tests/fixtures/commercial-drafting.html?live=1');
      const row=page.getByRole('listitem').filter({has:page.getByRole('heading',{name:engagement.code+' · '+engagement.name})});
      await row.waitFor();
      return {page,row,toggle:row.locator('summary').filter({hasText:'Service controls'})};
    };
    const {page,row,toggle}=await open(grants);
    await page.getByRole('button',{name:'Inspect '+contract.number,exact:true}).click();
    await page.getByText('Fixed-period service charges').waitFor();
    assert.equal(await page.getByRole('form',{name:'Record delivered units'}).count(),0);
    assert.equal(await toggle.count(),1,'a period-only engagement must expose its own authorized controls');
    await toggle.press('Enter');
    await row.getByRole('button',{name:'Inspect month'}).click();
    await row.getByText(/Current evidence · GBP/).waitFor();
    await row.getByText(/Margin unavailable/).waitFor();
    await row.getByRole('button',{name:'Inspect valuation policy'}).click();
    await row.getByText('Current policy: Disabled').waitFor();
    await row.getByRole('button',{name:'Review monthly margin alert recipients'}).click();
    await row.getByLabel('Notification title').fill('Synthetic monthly alert');
    await row.getByRole('button',{name:'Check warning deliveries'}).click();
    await row.getByText('No recorded alerts.').waitFor();
    await toggle.click();
    const period=page.getByRole('region',{name:'Fixed-period operational valuation'});
    await period.getByLabel('Period valuation engagement').selectOption(engagement.id);
    await period.getByRole('button',{name:'Open service controls'}).click();
    assert.ok(await toggle.evaluate(node=>node===document.activeElement),'period shortcut focuses the correct disclosure');
    assert.equal(await page.getByRole('form',{name:'Schedule valuation policy'}).count(),1);
    assert.equal(await row.getByLabel('Notification title').inputValue(),'Synthetic monthly alert');
    for (const width of [375,768,1280]) {
      await page.setViewportSize({width,height:920});
      assert.ok(await row.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'controls fit at '+width);
      if (process.env.WORKOS_BROWSER_SCREENSHOT)
        await row.screenshot({path:process.env.WORKOS_BROWSER_SCREENSHOT.replace(/\.png$/,'-service-'+width+'.png')});
    }
    assert.ok(reads.every(r=>r.method==='GET' && !r.url.includes('service-unit-evidence')));
    for (const url of [margin,policy,notice,path+'/service-margin-risk-deliveries'])
      assert.ok(reads.some(r=>r.url.endsWith(url)),url);
    await page.close();
    for (const [available,visible] of [[[],[]],[[noticeGrant],['notice']],[[policyGrant],['policy']],[marginGrants,['margin']],[marginGrants.slice(1),[]]]) {
      const limited=await open(available);
      assert.equal(await limited.toggle.count(),visible.length);
      if (visible.length) {
        await limited.toggle.click();
        const buttons={notice:'Review monthly margin alert recipients',policy:'Inspect valuation policy',margin:'Inspect month'};
        await limited.row.getByRole('button',{name:buttons[visible[0]]}).waitFor();
        for (const [key,name] of Object.entries(buttons))
          assert.equal(await limited.row.getByRole('button',{name}).count(),Number(visible.includes(key)),key);
      }
      await limited.page.close();
    }
    assert.deepEqual(errors,[]);
    console.log('Period-only service controls passed real scoped reads, separate grants and three widths.');
  } finally {await browser?.close();await fixture.close();}
}
