import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {startFixtureServer} from './support/compiled-fixture-server.mjs';
import {chromium} from 'playwright';
import {withCommercialDatabase,migrateCommercialDatabase,withCommercialApi,commercialFixture as f} from './support/commercial-drafting-test.mjs';
import {seedCapacity} from './support/worker-capacity-test.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
await withCommercialDatabase(async({pool,databaseUrl})=>{
 await migrateCommercialDatabase(pool);const {identities:ids}=await seedCapacity(pool);
 await withCommercialApi({databaseUrl,identities:ids},async({request,tokenFor,baseUrl})=>{
  const identity=ids.manager,current=await request('/api/auth/me');assert.equal(current.status,200);
  const fixtureServer = await startFixtureServer({root, fixtures: ['settings-outcomes'], apiUrl: baseUrl, publicEnv: {VITE_APP_MODE: 'production', VITE_ALLOW_TEST_FALLBACK: 'false'}});
  let browser;
  try{
   const origin = fixtureServer.url;
   browser=await chromium.launch({headless:true});const context=await browser.newContext({viewport:{width:1600,height:1200}});
   await context.addInitScript(({user,scope,token})=>{
    sessionStorage.setItem('workos_session',JSON.stringify(user));sessionStorage.setItem('workos_organization_scope',JSON.stringify(scope));sessionStorage.setItem('workos_api_token',token);
   },{user:{id:identity.id,userName:identity.username,name:'Synthetic administrator',role:identity.role,permissionRole:identity.role,permissions:current.body.permissions},scope:{organizationId:f.organizationId,legalEntityId:f.legalEntityId},token:tokenFor(identity)});
   const page=await context.newPage();page.setDefaultTimeout(30000);
   await page.route('**/*',route=>{const url=new URL(route.request().url());return /^https?:$/.test(url.protocol)&&url.origin!==origin?route.abort():route.continue();});
   const baselineSave=process.argv.includes('--baseline-save');
   let rejectLoad=!baselineSave,held=null,holdSave=true,saveCount=0;
   await page.route('**/api/settings',async route=>{
    if(route.request().method()==='GET'&&rejectLoad){rejectLoad=false;return route.fulfill({status:503,json:{error:'Synthetic unavailable'}});}
    if(route.request().method()==='POST'){saveCount++;if(holdSave){held=route;return;}}
    return route.continue();
   });
   const before=await request('/api/settings');assert.equal(before.status,200);
   await page.goto(origin+'/tests/fixtures/settings-outcomes.html',{waitUntil:'domcontentloaded',timeout:60000});
   if (baselineSave) {
    await page.locator('input[type="number"]').first().fill('117');
    await page.getByRole('button',{name:'Save Changes',exact:true}).click();
    await page.getByRole('button',{name:'Settings Saved',exact:true}).waitFor();
    assert.deepEqual((await request('/api/settings')).body,before.body);
    assert.equal(await page.getByRole('button',{name:'Settings Saved',exact:true}).count(),0,'An unacknowledged held request must not display saved');
    return;
   }
   await page.getByRole('alert').filter({hasText:'Governance settings could not be loaded'}).waitFor();
   await page.getByRole('button',{name:'Retry loading settings',exact:true}).click();
   const high=page.getByLabel('Over-allocation Trigger (%)',{exact:true});
   await high.waitFor();
   const setup=page.getByRole('region',{name:'Organization setup readiness'});
   const readiness=await request('/api/organization-setup/readiness');
   assert.equal(readiness.status,200);
   const checks=Object.values(readiness.body.checks);
   const progress=setup.getByRole('progressbar',{name:'Configured setup checks'});
   assert.equal(await progress.getAttribute('value'),String(checks.filter(Boolean).length));
   assert.equal(await progress.getAttribute('max'),String(checks.length));
   assert.equal(await setup.getByRole('listitem').count(),checks.length);
   assert.equal(await page.getByRole('link',{name:'Edit organization profile'}).count(),1);
   assert.equal(await page.getByText(/99\.98%|Reset Demo Dataset|Shared Visibility|Push Notifications/).count(),0);
   const nav=page.getByRole('navigation',{name:'Administration sections'});
   for(const width of [1280,768,375]){
     await page.setViewportSize({width,height:900});
     assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Admin overflow at '+width);
   }
   await high.fill('117');
   const rule=page.getByRole('switch',{name:'Block Over-allocation'});
   const initial=await rule.isChecked();
   await rule.press('Space');
   assert.equal(await rule.isChecked(),!initial);
   await rule.press('Space');
   await nav.getByRole('link',{name:'Catalogs'}).press('Enter');
   assert.equal(await page.evaluate(()=>document.activeElement.id),'admin-catalogs');
   await nav.getByRole('link',{name:'Business rules'}).press('Enter');
   assert.equal(await high.inputValue(),'117');
   assert.equal(saveCount,0);
   await page.setViewportSize({width:1600,height:1200});
   await page.getByRole('button',{name:'Save Changes',exact:true}).click();
   await page.getByRole('button',{name:'Saving...',exact:true}).waitFor();
   for(let i=0;!held&&i<100;i++)await new Promise(resolve=>setTimeout(resolve,20));
   assert.ok(held);assert.equal(saveCount,1);
   assert.equal(await page.getByRole('button',{name:'Saving...',exact:true}).isDisabled(),true);
   assert.equal(await page.getByRole('button',{name:'Save business rules',exact:true}).isDisabled(),true);
   assert.equal(await page.getByRole('button',{name:'Settings Saved',exact:true}).count(),0);
   assert.deepEqual((await request('/api/settings')).body,before.body);
   await held.fulfill({status:503,json:{error:'Synthetic refusal'}});held=null;
   await page.getByText('Settings save could not be confirmed. Your edits are retained. Review the connection and retry.',{exact:true}).waitFor();
   assert.equal(await high.inputValue(),'117');assert.deepEqual((await request('/api/settings')).body,before.body);
   holdSave=false;
   const saved=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/settings'&&r.request().method()==='POST');
   await page.getByRole('button',{name:'Save Changes',exact:true}).click();assert.equal((await saved).status(),200);
   await page.getByText('Settings were saved.',{exact:true}).waitFor();
   assert.equal(Number((await request('/api/settings')).body.find(row=>row.key==='utilizationThresholdHigh').value),117);
   await high.fill('128');holdSave=true;
   await page.getByRole('button',{name:'Save business rules',exact:true}).click();
   await page.getByRole('button',{name:'Saving...',exact:true}).waitFor();
   for(let i=0;!held&&i<100;i++)await new Promise(resolve=>setTimeout(resolve,20));assert.ok(held);
   await high.fill('129');await held.continue();held=null;
   await page.getByText('Submitted settings were saved. Your newer edits have not been saved.',{exact:true}).waitFor();
   assert.equal(await high.inputValue(),'129');
   assert.equal(Number((await request('/api/settings')).body.find(row=>row.key==='utilizationThresholdHigh').value),128);
   assert.equal(saveCount,3);
   const detachedSave=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/settings'&&r.request().method()==='POST');
   await page.getByRole('button',{name:'Save Changes',exact:true}).click();
   for(let i=0;!held&&i<100;i++)await new Promise(resolve=>setTimeout(resolve,20));assert.ok(held);
   await page.getByRole('button',{name:'Hide settings',exact:true}).click();await held.continue();held=null;
   assert.equal((await detachedSave).status(),200);
   await page.getByRole('button',{name:'Show settings',exact:true}).click();
   await page.getByRole('button',{name:'Save Changes',exact:true}).waitFor();
   assert.equal(await high.inputValue(),'129');assert.equal(await page.getByText('Settings were saved.',{exact:true}).count(),0);
   const retained=(await request('/api/settings')).body;
   await pool.query("update role_permissions set enabled=false where role_name='Admin' and permission_key='settings.manage'");
   await high.fill('140');holdSave=false;
   const denied=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/settings'&&r.request().method()==='POST');
   await page.getByRole('button',{name:'Save Changes',exact:true}).click();assert.equal((await denied).status(),403);
   await page.getByText('Settings save could not be confirmed. Your edits are retained. Review the connection and retry.',{exact:true}).waitFor();
   assert.equal(await high.inputValue(),'140');
   await pool.query("update role_permissions set enabled=true where role_name='Admin' and permission_key='settings.manage'");
   assert.deepEqual((await request('/api/settings')).body,retained);
   console.log('Settings real React/API/PostgreSQL: failed load retry, no early acknowledgement, refused save retains edits, confirmed persistence and newer-edit distinction passed.');
  }finally{await browser?.close();await fixtureServer.close();}
 });
});
