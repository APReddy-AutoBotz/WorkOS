import {exerciseCatalogs, exerciseRemovalVersions} from './support/settings-catalogs-journey.mjs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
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
  const fixtureServer = await startFixtureServer({root, fixtures: ['settings-outcomes'], apiUrl: baseUrl, publicEnv: {VITE_TERM_REGIONAL_OWNER:'area coordinator', VITE_TERM_REGIONAL_OWNER_PLURAL:'area coordinators', VITE_APP_MODE: 'production', VITE_ALLOW_TEST_FALLBACK: 'false'}});
  let browser;
  try{
   const origin = fixtureServer.url;
   browser=await chromium.launch({headless:true});const context=await browser.newContext({viewport:{width:1600,height:1200}});
   await context.addInitScript(({user,scope,token})=>{
    if(location.pathname==='/login')return;
    sessionStorage.setItem('workos_session',JSON.stringify(user));sessionStorage.setItem('workos_organization_scope',JSON.stringify(scope));sessionStorage.setItem('workos_api_token',token);
   },{user:{id:identity.id,userName:identity.username,name:'Synthetic administrator',role:identity.role,permissionRole:identity.role,permissions:current.body.permissions},scope:{organizationId:f.organizationId,legalEntityId:f.legalEntityId},token:tokenFor(identity)});
   const page=await context.newPage();page.setDefaultTimeout(30000);
   await page.route('**/*',route=>{const url=new URL(route.request().url());return /^https?:$/.test(url.protocol)&&url.origin!==origin?route.abort():route.continue();});
   const baselineSave=process.argv.includes('--baseline-save');
   if (!baselineSave) {
     await exerciseCatalogs({context,origin,pool});
     await exerciseRemovalVersions({pool,request,identities:ids});
   }
   let rejectLoad=!baselineSave,held=null,holdSave=true,saveCount=0;
   let healthChecks=0, settingsReads=0;
   if (!baselineSave) await page.route('**/api/health', route => {
    if (++healthChecks === 1) return route.fulfill({status:503,json:{database:'unavailable'}});
    return route.continue();
   });
   await page.route('**/api/settings',async route=>{
    if(route.request().method()==='GET')settingsReads++;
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
   const loadFailure=page.getByRole('alert').filter({hasText:'Governance settings could not be loaded'});
   await loadFailure.waitFor();
   assert.deepEqual([healthChecks,settingsReads,saveCount],[1,0,0]);
   // The service recovers first. The settings read still fails and must remain retryable.
   const retrySettings=page.getByRole('button',{name:'Retry loading settings',exact:true});
   const failedRead=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/settings');
   await retrySettings.press('Enter');
   assert.equal((await failedRead).status(),503);
   await loadFailure.waitFor();
   assert.deepEqual([healthChecks,settingsReads,saveCount],[2,1,0]);
   assert.equal(await page.getByLabel('Over-allocation Trigger (%)',{exact:true}).count(),0);
   const setup=page.getByRole('region',{name:'Organization setup readiness'});
   const readiness=await request('/api/organization-setup/readiness');
   assert.equal(readiness.status,200);
   const path='**/api/organization-setup/readiness';
   const modesPath='**/api/v1/work-capture-modes/settings';
   const entry=setup.getByRole('region',{name:'Worklog entry'});
   let modeReads=0;
   await page.route(modesPath,route=>{
     assert.equal(route.request().method(),'GET');
     if (++modeReads===1) return route.fulfill({status:503,json:{error:'Synthetic unavailable'}});
     return route.continue();
   });
   const good=readiness.body;
   const incomplete={...good.checks};
   delete incomplete.reporting_period;
   const faulty=[
     {status:503,json:{error:'Synthetic unavailable'}},
     {json:{...good,legalEntityId:'other-entity'}},
     {json:{...good,authority:'unverified'}},
     {json:{...good,checks:incomplete}},
     {json:{...good,checks:{...good.checks,identity:'false'}}},
     {json:{...good,ready:!good.ready}},
   ];
   let reads=0;
   await page.route(path,route=>{
     assert.equal(route.request().method(),'GET');
     const failure=faulty[reads++];
     return failure ? route.fulfill(failure) : route.continue();
   });
   await retrySettings.click();
   const high=page.getByLabel('Over-allocation Trigger (%)',{exact:true});
   await high.waitFor();
   assert.deepEqual([healthChecks,settingsReads,saveCount],[3,2,0]);
   const guarded = () => page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', {cancelable:true})));
   assert.equal(await guarded(),false,'a clean business rules form must not block browser exit');
   const form = page.getByRole('region',{name:'Business rules', exact:true});
   const headerSave = form.getByRole('button',{name:'Save Changes', exact:true});
   const footerSave = form.getByRole('button',{name:'Save business rules', exact:true});
   for (const width of [320, 390, 720, 768, 1024, 1280]) {
     await page.setViewportSize({width, height:950});
     assert.ok(await form.evaluate(node => node.scrollWidth <= node.clientWidth &&
       node.getBoundingClientRect().right <= innerWidth + 1), 'rules fit at ' + width);
     const controls = form.locator('input[type=number],button');
     assert.equal(await controls.count(), 8);
     assert.ok(await controls.evaluateAll(nodes => nodes.every(node => {
       const rect = node.getBoundingClientRect();
       return rect.width >= 44 && rect.height >= 44 && rect.left >= 0 && rect.right <= innerWidth + 1;
     })), 'all six rules and both save buttons fit at ' + width);
     if (process.env.WORKOS_BROWSER_SCREENSHOT && [320,768,1280].includes(width))
       await form.screenshot({ path:process.env.WORKOS_BROWSER_SCREENSHOT.replace(/\.png$/, '-rules-'+width+'.png') });
   }
   await page.setViewportSize({width:320, height:800});
   for (const [label, max, minimum] of [
     ['Over-allocation Trigger (%)',300,0], ['Balanced Floor (%)',300,0],
     ['Bench Threshold (%)',100,0], ['Expected Weekly Hours',168,1],
   ]) {
     const field = form.getByLabel(label,{exact:true});
     const original = await field.inputValue();
     await field.clear();
     assert.equal(await field.inputValue(), '', label + ' must stay blank until a value is entered');
     assert.equal(await guarded(), true);
     assert.equal(await field.getAttribute('aria-invalid'), 'true');
     assert.ok(await headerSave.isDisabled() && await footerSave.isDisabled());
     const problem = form.getByRole('alert');
     assert.ok((await field.getAttribute('aria-describedby')).split(' ').includes(await problem.getAttribute('id')));
     assert.match(await problem.textContent(), new RegExp('Required. Enter '+minimum+'–'+max));
     assert.ok(await form.evaluate(node => node.scrollWidth <= node.clientWidth));
     await field.fill(String(max+1));
     assert.equal(await field.getAttribute('aria-invalid'), 'true');
     assert.ok(await headerSave.isDisabled() && await footerSave.isDisabled());
     await field.fill(String(minimum - 1));
     assert.ok(await headerSave.isDisabled() && await footerSave.isDisabled());
     for (const value of [minimum,minimum+0.25,max]) {
       await field.fill(String(value));
       assert.equal(await field.inputValue(), String(value));
       assert.ok(await headerSave.isEnabled() && await footerSave.isEnabled());
       assert.notEqual(await field.getAttribute('aria-invalid'), 'true');
     }
     await field.fill(original);
     assert.equal(await guarded(), false);
   }
   const originalHigh = await high.inputValue();
   await high.fill('0');
   await form.getByText(/Forecast bands will be unavailable/).waitFor();
   assert.ok(await headerSave.isEnabled(), 'forecast advice does not change the settings contract');
   await high.fill(originalHigh);
   assert.equal(await form.getByText(/Forecast bands will be unavailable/).count(), 0);
   assert.equal(saveCount,0);
   await page.setViewportSize({width:1600, height:1200});
   await high.fill('116');
   assert.equal(await guarded(),true,'protect an unsaved business rule during browser exit');
   const dismissExit = page.waitForEvent('dialog').then(async dialog => {
     await dialog.dismiss();
     assert.equal(dialog.type(),'beforeunload');
   });
   await Promise.all([dismissExit,page.evaluate(()=>location.reload())]);
   assert.equal(await high.inputValue(),'116');
   assert.equal(saveCount,0);
   await high.fill(originalHigh);
   assert.equal(await guarded(),false,'returning to the saved values clears the prompt');
   await high.fill('116');
   await page.setViewportSize({width:320,height:720});
   const retry=setup.getByRole('button',{name:'Retry setup checks'});
   const captureSetup=async label=>{
     if(process.env.WORKOS_BROWSER_SCREENSHOT) await setup.screenshot({
       path:process.env.WORKOS_BROWSER_SCREENSHOT.replace(/\.png$/, '-'+label+'.png'),
     });
   };
   for(let index=0;index<faulty.length;index++){
     await retry.waitFor();
     if(index===0) await captureSetup('unavailable');
     assert.equal(reads,index+1);
     assert.equal(modeReads,0,'wait for verified setup access before reading entry modes');
     assert.equal(await setup.getByRole('progressbar').count(),0);
     assert.equal(await setup.getByText(/other-entity|^Ready$|Action required/).count(),0);
     assert.equal(await high.inputValue(),'116');
     assert.equal(await retry.evaluate(button=>button.getBoundingClientRect().right<=innerWidth),true);
     const next=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/organization-setup/readiness');
     await retry.press('Enter');
     await next;
   }
   await page.unroute(path);
   await setup.getByRole('progressbar').waitFor();
   assert.equal(reads,faulty.length+1);
   const retryModes=entry.getByRole('button',{name:'Retry entry modes'});
   await retryModes.waitFor();
   assert.equal(await entry.getByRole('link').count(),0);
   await retryModes.press('Enter');
   const configure=entry.getByRole('link',{name:'Set up worklog entry'});
   await configure.waitFor();
   assert.equal(await configure.getAttribute('href'),'/admin/work-capture-modes');
   assert.equal(modeReads,2);
   assert.equal(reads,faulty.length+1);
   assert.ok(await entry.evaluate(node=>node.scrollWidth<=node.clientWidth));
   await configure.press('Enter');
   await page.getByRole('dialog',{name:'Leave business rules?'}).getByRole('button',{name:'Keep editing'}).click();
   assert.equal(await high.inputValue(),'116');
   assert.equal(saveCount,0);
   const checks=Object.values(readiness.body.checks);
   const progress=setup.getByRole('progressbar',{name:'Configured setup checks'});
   assert.equal(await progress.getAttribute('value'),String(checks.filter(Boolean).length));
   assert.equal(await progress.getAttribute('max'),String(checks.length));
   assert.equal(await setup.getByRole('listitem').count(),checks.length);
   const missing = checks.filter(value=>!value).length;
   assert.ok(missing>0 && missing<checks.length);
   await setup.getByRole('listitem').first().getByText('Required',{exact:true}).waitFor();
   const requiredOnly = setup.getByRole('checkbox',{name:'Show required only'});
   await requiredOnly.check();
   assert.equal(await setup.getByRole('listitem').count(),missing);
   assert.equal(await progress.getAttribute('max'),String(checks.length));
   assert.equal(await high.inputValue(),'116');
   await requiredOnly.uncheck();
   assert.equal(await setup.getByRole('listitem').count(),checks.length);
   assert.equal(saveCount,0);
   const verification=await context.newPage();
   try {
     const detail=verification.getByRole('region',{name:'Worklog entry'});
     const address=origin+'/tests/fixtures/settings-outcomes.html';
     await verification.route(modesPath,route=>route.fulfill({status:403,json:{error:'Synthetic denied'}}));
     await verification.goto(address);
     await detail.getByText(/could not be verified/).waitFor();
     assert.equal(await detail.getByRole('link').count(),0);
     assert.equal(await detail.getByRole('button').count(),0);
     await verification.unroute(modesPath);
     const enabled=await request('/api/v1/work-capture-modes/settings',{
       method:'POST',body:{expectedLatestId:null,enabledModes:['daily','weekly']},
     });
     assert.equal(enabled.status,201);
     const savedModes=await request('/api/v1/work-capture-modes/settings');
     assert.equal(savedModes.status,200);
     await verification.route(modesPath,route=>route.fulfill({json:{...savedModes.body,legalEntityId:'other-entity'}}));
     await verification.reload();
     await detail.getByText(/could not be verified/).waitFor();
     assert.equal(await detail.getByRole('link').count(),0);
     await verification.unroute(modesPath);
     await verification.reload();
     await detail.getByText('Daily and weekly entry enabled.').waitFor();
     assert.equal(await detail.getByRole('link',{name:'Review entry modes'}).count(),1);
     const pending=verification.waitForRequest(r=>new URL(r.url()).pathname==='/api/v1/work-capture-modes/settings');
     let resumeModes;
     const holdModes=new Promise(resolve=>{resumeModes=resolve;});
     await verification.route(modesPath,async route=>{
       await holdModes;
       await route.fulfill({json:savedModes.body});
     });
     await verification.reload({waitUntil:'domcontentloaded'});
     await pending;
     await detail.getByText('Checking entry modes…').waitFor();
     await verification.evaluate(()=>window.dispatchEvent(new Event('workos:organization-scope-switch-requested')));
     await verification.getByText(/Setup checks paused/).waitFor();
     const lateModes=verification.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1/work-capture-modes/settings');
     resumeModes();
     await lateModes;
     assert.equal(await detail.count(),0);
   } finally {
     await verification.close();
   }
   assert.equal(await page.getByRole('link',{name:'Edit organization profile'}).count(),1);
   assert.equal(await page.getByText(/99\.98%|Reset Demo Dataset|Shared Visibility|Push Notifications/).count(),0);
   const nav=page.getByRole('navigation',{name:'Administration sections'});
   for(const width of [1280,768,375]){
     await page.setViewportSize({width,height:900});
     assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Admin overflow at '+width);
     await captureSetup(width);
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
   await high.fill(originalHigh);
   assert.equal(await guarded(),true,'a pending save can still change the baseline');
   const profileTool=page.getByRole('link',{name:'Edit organization profile'});
   const departure=page.getByRole('dialog',{name:'Leave business rules?'});
   await profileTool.click();
   await departure.getByText(/A save is in progress/).waitFor();
   await departure.getByRole('button',{name:'Keep editing'}).click();
   assert.equal(saveCount,1);
   await high.fill('117');
   assert.equal(await page.getByRole('button',{name:'Saving...',exact:true}).isDisabled(),true);
   assert.equal(await page.getByRole('button',{name:'Save business rules',exact:true}).isDisabled(),true);
   assert.equal(await page.getByRole('button',{name:'Settings Saved',exact:true}).count(),0);
   assert.deepEqual((await request('/api/settings')).body,before.body);
   await held.fulfill({status:503,json:{error:'Synthetic refusal'}});held=null;
   await page.getByText('The saved rules are unchanged. Review your edits before trying again.',{exact:true}).waitFor();
   assert.equal(await high.inputValue(),'117');assert.deepEqual((await request('/api/settings')).body,before.body);
   holdSave=false;
   const saved=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/settings'&&r.request().method()==='POST');
   await page.getByRole('button',{name:'Save Changes',exact:true}).click();assert.equal((await saved).status(),200);
   await page.getByText('Settings were saved.',{exact:true}).waitFor();
   assert.equal(Number((await request('/api/settings')).body.find(row=>row.key==='utilizationThresholdHigh').value),117);
   assert.equal(await guarded(),false,'a confirmed save clears exit protection');
   await high.fill('128');holdSave=true;
   await page.getByRole('button',{name:'Save business rules',exact:true}).click();
   await page.getByRole('button',{name:'Saving...',exact:true}).waitFor();
   for(let i=0;!held&&i<100;i++)await new Promise(resolve=>setTimeout(resolve,20));assert.ok(held);
   await high.fill('129');await held.continue();held=null;
   await page.getByText('Submitted settings were saved. Your newer edits have not been saved.',{exact:true}).waitFor();
   assert.equal(await high.inputValue(),'129');
   assert.equal(Number((await request('/api/settings')).body.find(row=>row.key==='utilizationThresholdHigh').value),128);
   assert.equal(saveCount,3);
   assert.equal(await guarded(),true,'a receipt for an older draft cannot release newer edits');
   const detachedSave=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/settings'&&r.request().method()==='POST');
   await page.getByRole('button',{name:'Save Changes',exact:true}).click();
   for(let i=0;!held&&i<100;i++)await new Promise(resolve=>setTimeout(resolve,20));assert.ok(held);
   await page.getByRole('button',{name:'Hide settings',exact:true}).click();
   assert.equal(await guarded(),false,'unmount removes the listener');
   await held.continue();held=null;
   assert.equal((await detachedSave).status(),200);
   await page.getByRole('button',{name:'Show settings',exact:true}).click();
   await page.getByRole('button',{name:'Save Changes',exact:true}).waitFor();
   assert.equal(await high.inputValue(),'129');assert.equal(await page.getByText('Settings were saved.',{exact:true}).count(),0);
   const retained=(await request('/api/settings')).body;
   await pool.query("update role_permissions set enabled=false where role_name='Admin' and permission_key='settings.manage'");
   await high.fill('140');holdSave=false;
   const denied=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/settings'&&r.request().method()==='POST');
   await page.getByRole('button',{name:'Save Changes',exact:true}).click();assert.equal((await denied).status(),403);
   await page.getByText('Settings were refused. Your edits are retained. Check your access and values.',{exact:true}).waitFor();
   assert.equal(await high.inputValue(),'140');
   await pool.query("update role_permissions set enabled=true where role_name='Admin' and permission_key='settings.manage'");
   assert.deepEqual((await request('/api/settings')).body,retained);
   const save=page.getByRole('button',{name:'Save Changes',exact:true});
   const bench=page.getByLabel('Bench Threshold (%)',{exact:true});
   const comparison=page.getByRole('region',{name:'Business rules changed before this save'});
   const latest=async()=>Object.fromEntries((await request('/api/settings')).body.map(row=>[row.key,row.value]));
   const sibling=async(values)=>{
     const result=await request('/api/settings',{method:'POST',body:{...await latest(),...values}});
     assert.equal(result.status,200);
   };
   const attempt=async(status)=>{
     const result=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/settings'&&r.request().method()==='POST');
     await save.click();
     assert.equal((await result).status(),status);
   };
   await sibling({benchThreshold:25,currency:'EUR',timesheetPolicyMaxHours:35});
   const beforeConflict=await latest();
   await attempt(409);
   await comparison.waitFor();
   assert.equal(await high.inputValue(),'140');
   assert.equal(await save.isDisabled(),true);
   assert.equal(await comparison.getByRole('radio').count(),0);
   assert.deepEqual(await latest(),beforeConflict);
   const conflictCount=saveCount;
   await comparison.getByRole('button',{name:'Merge into draft'}).click();
   assert.equal(saveCount,conflictCount);
   assert.equal(await bench.inputValue(),'25');
   assert.equal(await high.inputValue(),'140');
   await attempt(200);
   await page.getByText('Settings were saved.',{exact:true}).waitFor();
   assert.deepEqual(await latest(),{...beforeConflict,utilizationThresholdHigh:140});

   await high.fill('142');
   await sibling({utilizationThresholdHigh:143});
   await page.setViewportSize({width:375,height:812});
   await attempt(409);
   await comparison.waitFor();
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   assert.equal(await comparison.getByRole('button',{name:'Merge into draft'}).isDisabled(),true);
   await comparison.getByRole('radio',{name:'Your draft · 142'}).press('Space');
   await comparison.getByRole('button',{name:'Merge into draft'}).click();
   assert.equal(await high.inputValue(),'142');
   assert.equal((await latest()).utilizationThresholdHigh,143);
   await sibling({utilizationThresholdHigh:144});
   await attempt(409);
   await comparison.getByRole('radio',{name:'Saved now · 144'}).click();
   await comparison.getByRole('button',{name:'Merge into draft'}).click();
   assert.equal(await high.inputValue(),'144');
   assert.equal(await guarded(),false,'merging the saved values leaves no outstanding changes');
   await page.setViewportSize({width:1280,height:900});
   const pendingSave=async()=>{
     held=null;holdSave=true;
     await save.click();
     for(let i=0;!held&&i<200;i++)await new Promise(resolve=>setTimeout(resolve,20));
     assert.ok(held);
     return held;
   };
   const unchanged=await latest();
   const uncertain=page.getByText('The saved rules are unchanged. Review your edits before trying again.',{exact:true});
   const payload=(await request('/api/settings')).body;
   await high.fill('148');
   const matching=payload.map(row=>row.key==='utilizationThresholdHigh'?{...row,value:148}:row);
   for(const invalid of [[],payload,[...matching,matching[0]],matching.filter(row=>row.key!=='demoSubmissionMode')]){
     const response=await pendingSave();
     const count=saveCount;
     await response.fulfill({status:200,json:invalid});
     await uncertain.waitFor();
     assert.equal(await high.inputValue(),'148');
     assert.equal(await page.getByRole('button',{name:'Settings Saved',exact:true}).count(),0);
     assert.deepEqual(await latest(),unchanged);
     assert.equal(saveCount,count);
   }
   const dropped=await pendingSave();
   const droppedCount=saveCount;
   assert.equal((await dropped.fetch()).status(),200);
   rejectLoad=true;
   await dropped.abort('connectionreset');
   const recovery=page.getByRole('region',{name:'The save could not be verified'});
   await recovery.getByRole('button',{name:'Reload current rules'}).waitFor();
   assert.equal(await guarded(),true,'an uncertain save still needs a decision');
   await profileTool.click();
   await departure.getByText(/last save still needs review/).waitFor();
   await page.keyboard.press('Escape');
   await departure.waitFor({state:'hidden'});
   assert.equal(saveCount,droppedCount);
   assert.equal(await save.isDisabled(),true);
   await recovery.getByRole('button',{name:'Reload current rules'}).click();
   await recovery.getByRole('button',{name:'Use verified rules'}).click();
   assert.equal(saveCount,droppedCount);
   assert.equal(await guarded(),false,'accepting verified rules clears exit protection');
   assert.equal((await latest()).utilizationThresholdHigh,148);
   assert.equal(await high.inputValue(),'148');

   // A cleared draft is still distinct from a submitted value during receipt recovery.
   await high.fill('148.5');
   await bench.fill('0');
   const cleared = await pendingSave();
   const sent = saveCount;
   await high.clear();
   assert.equal((await cleared.fetch()).status(),200);
   await cleared.abort('connectionreset');
   await recovery.getByRole('radio',{name:'Your draft · Not entered'}).click();
   await recovery.getByRole('button',{name:'Merge into draft'}).click();
   assert.equal(await high.inputValue(),'');
   assert.ok(await save.isDisabled() && await footerSave.isDisabled());
   assert.equal(await guarded(),true);
   const persisted = await latest();
   assert.equal(persisted.utilizationThresholdHigh,148.5);
   assert.equal(persisted.benchThreshold,0);
   assert.equal(saveCount,sent);
   await high.fill('149');
   const newEdit=await pendingSave();
   await high.fill('151');
   assert.equal((await newEdit.fetch()).status(),200);
   await newEdit.abort('connectionreset');
   await recovery.getByRole('radio',{name:'Your draft · 151'}).click();
   await recovery.getByRole('button',{name:'Merge into draft'}).click();
   assert.equal((await latest()).utilizationThresholdHigh,149);
   assert.equal(await high.inputValue(),'151');
   await high.fill('150');
   const stale=await pendingSave();
   const replacement=randomUUID();
   await page.evaluate(value=>sessionStorage.setItem('workos_api_token',value),replacement);
   assert.equal(await guarded(),false,'a replacement token immediately retires the old draft');
   await stale.fulfill({status:401,json:{error:'Old session expired'}});
   await page.getByText(/Your session or scope changed/).waitFor();
   assert.equal(await page.evaluate(()=>sessionStorage.getItem('workos_api_token')),replacement);
   assert.equal((await latest()).utilizationThresholdHigh,149);
   const invalidatedCount=saveCount;
   let resumeCheck;
   const pendingCheck=new Promise(resolve=>{resumeCheck=resolve;});
   const checkStarted=page.waitForRequest(r=>new URL(r.url()).pathname==='/api/organization-setup/readiness');
   await page.route(path,async route=>{
     await pendingCheck;
     await route.fulfill({json:good});
   });
   await page.reload({waitUntil:'domcontentloaded'});
   await checkStarted;
   await setup.getByText('Checking setup…',{exact:true}).waitFor();
   await high.fill('152');
   assert.equal(await guarded(),true);
   await profileTool.click();
   await departure.waitFor();
   await page.evaluate(()=>window.dispatchEvent(new Event('workos:organization-scope-switch-requested')));
   await page.getByText(/Business rules paused after a scope switch request/).waitFor();
   assert.equal(await guarded(),false,'a paused workspace can reload after an abandoned scope switch');
   await departure.waitFor({state:'hidden'});
   assert.equal(new URL(page.url()).pathname,'/tests/fixtures/settings-outcomes.html');
   const late=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/organization-setup/readiness');
   resumeCheck();
   await late;
   await setup.getByText(/Setup checks paused/).waitFor();
   assert.equal(await setup.getByRole('progressbar').count(),0);
   assert.equal(await retry.count(),0);
   assert.equal(await save.count(),0);
   await page.getByRole('region',{name:'Financial period controls'}).getByLabel('Reporting date').fill('2026-12-01');
   assert.equal(saveCount,invalidatedCount);
   await page.evaluate(()=>window.dispatchEvent(new Event('workos:organization-scope-changed')));
   await page.getByText(/Your session or scope changed/).waitFor();
   assert.equal(await page.getByRole('region',{name:'Financial period controls'}).count(),0);
   await page.reload({waitUntil:'domcontentloaded'});
   await high.fill('154');
   await profileTool.click();
   await departure.waitFor();
   const silentReplacement = randomUUID();
   await page.evaluate(value => sessionStorage.setItem('workos_api_token',value), silentReplacement);
   await departure.getByRole('button',{name:'Keep editing'}).click();
   await page.getByText(/Your session or scope changed/).waitFor();
   assert.equal(await high.count(),0);
   assert.equal(await page.evaluate(() => sessionStorage.getItem('workos_api_token')),silentReplacement);
   assert.equal(saveCount,invalidatedCount);
   console.log('Settings React/API/PostgreSQL passed load retry, held and refused saves, newer edits, unmount, permission loss, concurrent and overlapping changes, narrow keyboard merge, malformed acknowledgements, lost reply, failed recovery, replacement session and scope invalidation.');
  }finally{await browser?.close();await fixtureServer.close();}
 });
});
