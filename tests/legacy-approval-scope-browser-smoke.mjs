import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {startFixtureServer} from './support/compiled-fixture-server.mjs';
import {chromium} from 'playwright';
import {withCommercialDatabase,migrateCommercialDatabase,withCommercialApi,commercialFixture as f} from './support/commercial-drafting-test.mjs';
import {insertLegacyCapacityLeave,seedCapacity} from './support/worker-capacity-test.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
await withCommercialDatabase(async({pool,databaseUrl})=>{
 await migrateCommercialDatabase(pool);const {identities:ids,monday}=await seedCapacity(pool);
 const recipient='synthetic-browser-delegate';
 await pool.query(`insert into employees(id,employee_id,name,email,designation,department,country,primary_country_director_id,status,organization_id,legal_entity_id)
 values($1,$1,'Synthetic browser delegate','browser-delegate@example.test','Lead','Delivery','US','director-commercial','Active','org-default','legal-default')`,[recipient]);
 await pool.query('update users set employee_record_id=$1,employee_id=$1 where id=$2',[recipient,ids.denied.id]);
 await pool.query("insert into user_roles(user_id,role_id)select $1,id from roles where name='TeamLead' on conflict do nothing",[ids.reader.id]);
 await pool.query("insert into role_permissions(role_name,permission_key,enabled)values('TeamLead','approvals.view',true) on conflict(role_name,permission_key)do update set enabled=true");
 await pool.query(`insert into approval_records(id,entity_type,entity_id,subject_employee_id,requester_name,status)
 values('synthetic-comment-review','AllocationChange','synthetic-comment-source',$1,'Synthetic requester','Pending')`,[recipient]);
 await pool.query(`insert into integration_event_logs(provider,event_type,entity_type,status,organization_id,legal_entity_id)
   values('finance','InvoiceDraftOccupancyConflict','InvoiceDraft','Failed',$1,$2),
         ('finance','BillingEligibilityConflict','BillingEligibility','Failed',$1,$2),
         ('finance','BillingReconciliationControlFailed','BillingReconciliation','Failed',$1,$2)`,[f.organizationId,f.legalEntityId]);
 await pool.query("insert into integration_event_logs(id,provider,event_type,status,organization_id,legal_entity_id,created_at) "
   + "select 'synthetic-health-success-'||lpad(n::text,2,'0'),'teams','SyntheticHealthEvent','Success',$1,$2,now()-interval '1 day' "
   + "from generate_series(1,23) n", [f.organizationId,f.legalEntityId]);
 await pool.query("insert into integration_event_logs(id,provider,event_type,status,organization_id,legal_entity_id,created_at) "
   + "values('synthetic-health-archived','teams','SyntheticHealthEvent','Failed',$1,$2,now()-interval '2 days'),"
   + "('synthetic-health-other-entity','teams','SyntheticHealthEvent','Failed',$1,$3,now())",
   [f.organizationId,f.legalEntityId,f.otherLegalEntityId]);
 await withCommercialApi({databaseUrl,identities:ids},async({request,tokenFor,baseUrl})=>{
  const [health, history] = await Promise.all([
    request('/api/integrations/health'), request('/api/integrations/events'),
  ]);
  assert.equal(health.status,200);
  assert.equal(history.status,200);
  assert.equal(health.body.recent_failures,4,'the retained API aggregate keeps the scoped archived failure');
  assert.equal(health.body.recentFailures,4);
  assert.equal(health.body.events.length,25);
  assert.equal(health.body.events.filter(event=>event.status==='Failed').length,3);
  assert.deepEqual(health.body.events.map(event=>event.id),history.body.slice(0,25).map(event=>event.id));
  assert.ok(health.body.events.some(event=>event.id==='synthetic-health-success-02'));
  assert.ok(!health.body.events.some(event=>event.id==='synthetic-health-success-01'));
  assert.ok(!health.body.events.some(event=>event.id==='synthetic-health-other-entity'));
  const identity=ids.manager,current=await request('/api/auth/me');assert.equal(current.status,200);
  const fixtureServer = await startFixtureServer({root, fixtures: ['legacy-approval'], application:true, apiUrl: baseUrl, publicEnv: {VITE_APP_MODE: 'production', VITE_ALLOW_TEST_FALLBACK: 'false'}});
  let browser;
  try{
   const origin = fixtureServer.url;
   browser=await chromium.launch({headless:true,
    ...(process.env.WORKOS_CHROMIUM_PATH ? {executablePath:process.env.WORKOS_CHROMIUM_PATH} : {})});
   const context=await browser.newContext({viewport:{width:1600,height:1200}});
   await context.addInitScript(({user,scope,token})=>{
    sessionStorage.setItem('workos_session',JSON.stringify(user));sessionStorage.setItem('workos_organization_scope',JSON.stringify(scope));sessionStorage.setItem('workos_api_token',token);
   },{user:{id:identity.id,userName:identity.username,name:'Synthetic administrator',role:identity.role,permissionRole:identity.role,permissions:current.body.permissions},scope:{organizationId:f.organizationId,legalEntityId:f.legalEntityId},token:tokenFor(identity)});
   const page=await context.newPage();page.setDefaultTimeout(30000);
   await page.route('**/*',route=>{const url=new URL(route.request().url());return /^https?:$/.test(url.protocol)&&url.origin!==origin?route.abort():route.continue();});
   await page.goto(origin+'/tests/fixtures/legacy-approval.html',{waitUntil:'domcontentloaded',timeout:60000});
   await page.getByLabel('Delegator',{exact:true}).waitFor({timeout:60000});
   const reject = page.getByRole('row').filter({hasText:'synthetic-comment-source'}).getByTitle('Reject');
   const review = page.getByRole('dialog',{name:'Reject approval'});
   const comment = review.getByLabel('Rejection reason');
   const confirm = review.getByRole('button',{name:'Confirm rejection'});
   const decisionPath = '/api/approvals/synthetic-comment-review/status';
   let writes = 0;
   page.on('request',request=>{
     if (new URL(request.url()).pathname===decisionPath && request.method()==='PATCH') writes++;
   });
   await reject.click();
   await review.getByText(/synthetic-comment-source/).waitFor();
   assert.equal(await comment.evaluate(el=>document.activeElement===el),true);
   assert.equal(await confirm.isDisabled(),true);
   await comment.fill('   ');
   await review.getByRole('alert').filter({hasText:'Enter a rejection reason'}).waitFor();
   assert.equal(await confirm.isDisabled(),true);
   await page.keyboard.press('Escape');
   await review.waitFor({state:'detached'});
   assert.equal(await reject.evaluate(el=>document.activeElement===el),true);
   await reject.click();
   await comment.fill('Do not reuse after scope change');
   await page.evaluate(()=>window.dispatchEvent(new Event('workos:organization-scope-switch-requested')));
   await review.waitFor({state:'detached'});
   await reject.click();
   assert.equal(await review.count(),0);
   assert.equal(writes,0);
   assert.equal((await pool.query("select status from approval_records where id='synthetic-comment-review'")).rows[0].status,'Pending');
   const reason = 'The requested allocation overlaps an approved assignment.';
   await page.reload();
   await reject.click();
   assert.equal(await comment.inputValue(),'');
   await comment.fill(reason);
   await page.route('**'+decisionPath,route=>route.fulfill({status:422,json:{error:'Only pending approvals can be decided'}}),{times:1});
   await confirm.click();
   await review.getByRole('alert').filter({hasText:'Only pending approvals can be decided'}).waitFor();
   assert.equal(await confirm.count(),0);
   assert.equal(writes,1);
   await review.getByRole('button',{name:'Close'}).click();
   const held = Promise.withResolvers();
   const sent = Promise.withResolvers();
   await page.route('**'+decisionPath,async route=>{
     sent.resolve();
     await held.promise;
     await route.fulfill({status:401,json:{error:'Synthetic previous session expired'}});
   },{times:1});
   await reject.click();
   await comment.fill(reason);
   const late = page.waitForResponse(response=>response.url().endsWith(decisionPath));
   try {
     await confirm.click();
     await sent.promise;
     assert.equal(await confirm.isDisabled(),true);
     await page.keyboard.press('Escape');
     assert.equal(await review.isVisible(),true);
     await page.evaluate(()=>window.dispatchEvent(new Event('workos:organization-scope-changed')));
     await review.waitFor({state:'detached'});
   } finally {
     held.resolve();
   }
   assert.equal((await late).status(),401);
   await page.getByText(/Reload the page before making a decision/).waitFor();
   assert.equal(await page.evaluate(()=>Boolean(sessionStorage.getItem('workos_api_token'))),true);
   assert.equal(await page.getByText('Synthetic previous session expired').count(),0);
   await page.reload();
   await reject.click();
   await comment.fill('  '+reason+'  ');
   const decision = page.waitForResponse(response => response.url().endsWith('/api/approvals/synthetic-comment-review/status') && response.request().method() === 'PATCH');
   await confirm.click();
   assert.equal((await decision).status(),200);
   await review.waitFor({state:'detached'});
   assert.equal(writes,3);
   assert.deepEqual((await pool.query("select status,comments from approval_records where id='synthetic-comment-review'")).rows[0],{status:'Rejected',comments:reason});
   await page.getByRole('row').filter({hasText:'synthetic-comment-source'}).getByText(reason,{exact:true}).waitFor();
   await page.getByLabel('Delegator',{exact:true}).selectOption(f.ownerId);
   await page.getByLabel('Delegate',{exact:true}).selectOption(recipient);
   await page.getByLabel('Delegation role',{exact:true}).selectOption('Admin');
   const denied=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/approval-delegations'&&r.request().method()==='POST');
   await page.getByRole('button',{name:'Create Delegation',exact:true}).click();assert.equal((await denied).status(),422);
   await page.getByRole('status').filter({hasText:'Active delegation requires both participants'}).waitFor();
   assert.equal((await pool.query('select count(*)::int n from approval_delegations')).rows[0].n,0);
   await page.getByLabel('Delegation role',{exact:true}).selectOption('TeamLead');
   const saved=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/approval-delegations'&&r.request().method()==='POST');
   await page.getByRole('button',{name:'Create Delegation',exact:true}).click();assert.equal((await saved).status(),200);
   await page.getByRole('status').filter({hasText:'Created approval delegation to Synthetic browser delegate.'}).waitFor();
   assert.equal((await pool.query('select count(*)::int n from approval_delegations')).rows[0].n,1);
   await page.goto(origin+'/admin/module-releases');
   const evidence = page.getByLabel('Release evidence');
   await evidence.fill('Synthetic approved Teams handover');
   await page.getByRole('button',{name:'Enable Teams',exact:true}).click();
   await page.getByRole('status').filter({hasText:'Release decision saved.'}).waitFor();
   const healthRoute = '**/api/integrations/health';
   let healthStatus = 200;
   const healthFixture = route => healthStatus === 200 ? route.continue() : route.fulfill({
    status:healthStatus, contentType:'application/json', body:JSON.stringify({code:'SYNTHETIC_HEALTH_UNAVAILABLE'}),
   });
   await page.route(healthRoute,healthFixture);
   const expectUnavailable = async (mapping, message) => {
    await page.getByRole('heading',{name:mapping,exact:true}).waitFor();
    await page.getByRole('alert').filter({hasText:message}).waitFor();
    assert.equal(await page.getByText('Invoice reservation conflicts',{exact:true}).count(),0);
    assert.equal(await page.getByText('Billing eligibility conflicts',{exact:true}).count(),0);
    assert.equal(await page.getByText('Billing reconciliation control failures',{exact:true}).count(),0);
    assert.equal(await page.getByText('Recent failures',{exact:true}).count(),0);
    assert.equal(await page.getByText('No integration events recorded.',{exact:true}).count(),0);
   };
   const retryHealth = async () => {
    healthStatus = 200;
    const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/integrations/health');
    await page.getByRole('button',{name:'Retry integration health',exact:true}).click();
    assert.equal((await response).status(),200);
   };
   healthStatus = 503;
   await page.getByRole('link',{name:'Open Teams mapping'}).click();
   await page.getByRole('heading',{name:'Teams Mapping',exact:true}).waitFor();
   const checkConflict = async () => {
    const count = page.getByText('Invoice reservation conflicts',{exact:true}).locator('..');
    await count.getByText('1',{exact:true}).waitFor();
    await page.getByText('Invoice reservation conflict',{exact:true}).waitFor();
    const billing = page.getByText('Billing eligibility conflicts',{exact:true}).locator('..');
    await billing.getByText('1',{exact:true}).waitFor();
    await page.getByText('Billing eligibility conflict',{exact:true}).waitFor();

    const reconciliation = page.getByText('Billing reconciliation control failures',{exact:true}).locator('..');
    await reconciliation.getByText('1',{exact:true}).waitFor();
    await page.getByText('Billing reconciliation control failed',{exact:true}).waitFor();
   };
   await expectUnavailable('Teams User Mapping','Integration health is unavailable. Try again.');
   await page.getByText('Invoice reservation conflict',{exact:true}).waitFor();
   await retryHealth();
   await page.getByText('CSV only',{exact:true}).waitFor();
   await checkConflict();
   const failures = page.getByText('Recent failures',{exact:true}).locator('xpath=../..');
   await failures.getByText('Latest 25 events',{exact:true}).waitFor();
   await failures.getByText('3',{exact:true}).waitFor();
   console.log('Teams Mapping counts three failures in the latest 25 scoped events while the retained API total remains four.');
   const eventsRoute = '**/api/integrations/events';
   const eventsUnavailable = route => route.fulfill({status:503, contentType:'application/json', body:'{}'});
   await page.route(eventsRoute,eventsUnavailable);
   await page.getByRole('button',{name:'Refresh Health',exact:true}).click();
   await page.getByRole('alert').filter({hasText:'Integration event history is unavailable. Try again.'}).waitFor();
   await page.getByText('Invoice reservation conflicts',{exact:true}).locator('..').getByText('1',{exact:true}).waitFor();
   assert.equal(await page.getByText('No integration events recorded.',{exact:true}).count(),0);
   await page.unroute(eventsRoute,eventsUnavailable);
   await page.getByRole('button',{name:'Retry integration event history',exact:true}).click();
   await checkConflict();
   const financePreview = async route => {
    const response = await route.fetch();
    await route.fulfill({response,json:{...await response.json(),financeExportMode:'https',
      latestFinanceDelivery:{status:'unconfirmed',recordedAt:'2026-06-01T10:20:30.000Z'}}});
   };
   await page.route(healthRoute,financePreview);
   await page.getByRole('button',{name:'Refresh Health',exact:true}).click();
   await page.getByText('Latest HTTPS delivery attempt',{exact:true}).waitFor();
   await page.getByText(/^Receipt unconfirmed/).waitFor();
   await page.unroute(healthRoute,financePreview);
   await pool.query(`insert into approval_records(id,entity_type,entity_id,subject_employee_id,requester_name,status)
     values('synthetic-teams-review','AllocationChange','synthetic-teams-source',$1,'Synthetic requester','Pending')`,[recipient]);
   const issued = await request('/api/integrations/teams-action-tokens',{method:'POST',body:{
     entity_type:'ApprovalRecord',entity_id:'synthetic-teams-review',action:'reject',expires_at:new Date(Date.now()+3600000).toISOString(),
   }});
   assert.equal(issued.status,200);
   const executePath='/api/integrations/teams-action-tokens/'+issued.body.token+'/execute';
   const refused=async(identity,label)=>{
    const snapshot=async()=>Promise.all(['approval_records','teams_action_tokens','audit_logs','notification_events'].map(async table=>
      (await pool.query(`select to_jsonb(t) value from ${table} t order by to_jsonb(t)::text`)).rows));
    const before=await snapshot();
    const result=await request(executePath,{identity,method:'POST',body:{comments:reason}});
    assert.equal(result.status,403,label);
    assert.match(JSON.stringify(result.body),/Independent approval authority/);
    assert.deepEqual(await snapshot(),before);
   };
   await pool.query("insert into role_permissions(role_name,permission_key,enabled) values('Admin','approvals.view',false) on conflict(role_name,permission_key) do update set enabled=false");
   try {await refused(ids.manager,'missing approval grant');} finally {
    await pool.query("update role_permissions set enabled=true where role_name='Admin' and permission_key='approvals.view'");
   }
   await pool.query("update approval_records set requester_id=$1 where id='synthetic-teams-review'",[ids.manager.id]);
   try {await refused(ids.manager,'requester cannot decide');} finally {
    await pool.query("update approval_records set requester_id=null where id='synthetic-teams-review'");
   }
   await page.goto(origin+'/teams/actions/'+issued.body.token);
   const execute = page.getByRole('button',{name:'Execute Action',exact:true});
   await execute.click();
   await page.getByRole('alert').getByText('Enter a rejection reason',{exact:false}).waitFor();
   await page.getByLabel('Decision comment (required for rejection)').fill(reason);
   const executedResponse = page.waitForResponse(r => new URL(r.url()).pathname === executePath && r.status() === 200);
   await execute.click();
   await page.getByText('Teams action completed: reject').waitFor();
   assert.deepEqual((await pool.query("select status,comments from approval_records where id='synthetic-teams-review'")).rows[0],{status:'Rejected',comments:reason});
   const operation = (await executedResponse).headers()['x-operation-id'];
   assert.ok(operation);
   const actionAudits = await pool.query(`select old_value,new_value,reason,source,organization_id,legal_entity_id from audit_logs
     where operation_id=$1 and action='Execute Teams Action Token'`, [operation]);
   assert.equal(actionAudits.rowCount, 1);
   const [receipt] = actionAudits.rows;
   assert.equal(receipt.old_value.actionReference, issued.body.id);
   assert.equal(receipt.old_value.approval.status, 'Pending');
   assert.equal(receipt.new_value.approval.status, 'Rejected');
   assert.equal(receipt.reason, reason);
   assert.deepEqual([receipt.source,receipt.organization_id,receipt.legal_entity_id], ['Teams',f.organizationId,f.legalEntityId]);
   await page.goto(origin+'/admin/module-releases');
   await evidence.fill('Synthetic disable after review');
   await page.getByRole('button',{name:'Disable Teams',exact:true}).click();
   await page.getByRole('status').filter({hasText:'Release decision saved.'}).waitFor();
   await page.goto(origin+'/integrations/teams');
   await page.waitForURL('**/governance/brd-traceability');
   for (const [module,label,link,heading,path] of [
     ['entra','Entra administration','Open identity mapping','Identity Mapping','/integrations/identity'],
     ['planning','Planning workspace','Open planning workspace','Planning Workspace','/planning'],
     ['notifications','Notification center','Open notification center','Notifications','/notifications'],
     ['leave','Leave','Open leave administration','Leave Administration','/leave/admin'],
   ]) {
     await page.goto(origin+'/admin/module-releases');
     await page.getByLabel('Module',{exact:true}).selectOption(module);
     await evidence.fill('Synthetic activation of '+label);
     await page.getByRole('button',{name:'Enable '+label,exact:true}).click();
     if (module === 'entra') healthStatus = 403;
     await page.getByRole('link',{name:link,exact:true}).click();
     await page.getByRole('heading',{name:heading,level:1,exact:true}).waitFor();
     if (module === 'leave') {
       await verifyInboxLeaveAccess({pool,request,browser,origin,token:tokenFor(identity),identity,monday});
     }
     if (module === 'entra') {
       await expectUnavailable('Identity Provider Links','Access to integration health could not be confirmed.');
       await retryHealth();
       await page.getByText('CSV ready', {exact:true}).waitFor();
       await page.getByText('No applied batch recorded', {exact:true}).waitFor();
       await page.getByText('CSV only',{exact:true}).waitFor();
       await checkConflict();
     }
     await page.goto(origin+'/admin/module-releases');
     await page.getByLabel('Module',{exact:true}).selectOption(module);
     await evidence.fill('Synthetic rollback of '+label);
     await page.getByRole('button',{name:'Disable '+label,exact:true}).click();
     await page.getByRole('status').filter({hasText:'Release decision saved.'}).waitFor();
     await page.goto(origin+path);
     await page.waitForURL('**/governance/brd-traceability');
   }
   await page.getByRole('link',{name:'Allocation Control',exact:true}).first().click();
   await page.waitForURL('**/allocations');
   await page.getByRole('heading',{name:'Allocation Control',level:1}).waitFor();
   const disabledReads=[];
   page.on('request',r=>{if(new URL(r.url()).pathname==='/api/leave/requests') disabledReads.push(r.method());});
   await page.goto(origin+'/approvals',{waitUntil:'networkidle'});
   await page.getByLabel('Delegator',{exact:true}).waitFor();
   const disabledRow=page.getByRole('row').filter({hasText:'LeaveRequest'});
   await disabledRow.waitFor();
   assert.deepEqual(disabledReads,[]);
   assert.equal(await disabledRow.getByText(monday+' to '+monday,{exact:true}).isVisible(),false);
   assert.equal(await disabledRow.getByRole('button').count(),0);
   console.log('Teams and Entra recover from unavailable health, denied health access and independent event history failures.');
   console.log('Real approval workspace: invalid participant role displays server refusal with zero writes; corrected delegation saves once and displays acknowledgement.');
  }finally{await browser?.close();await fixtureServer.close();}
 });
});

async function verifyInboxLeaveAccess({pool,request,browser,origin,token,identity,monday}) {
 const id='synthetic-inbox-leave';
 await insertLegacyCapacityLeave(pool,id,monday,monday,1,'Submitted');
 await pool.query(`insert into approval_records(id,entity_type,entity_id,subject_employee_id,requester_name,status)
   values('synthetic-inbox-record','LeaveRequest',$1,$2,'Synthetic requester','Pending')`,[id,f.ownerId]);
 for(const [read,approve] of [[false,false],[true,false],[false,true],[true,true]]) {
   await pool.query(`update role_permissions set enabled=case permission_key when 'leave.self_service' then $1::boolean else $2::boolean end
     where role_name='Admin' and permission_key in ('leave.self_service','leave.approve')`,[read,approve]);
   const me=await request('/api/auth/me');
   assert.equal(me.status,200);
   const {permissions}=me.body;
   assert.equal(permissions.includes('leave.self_service'),read);
   assert.equal(permissions.includes('leave.approve'),approve);
   const details=await request('/api/leave/requests');
   assert.equal(details.status,read?200:403);
   if(read)assert.ok(details.body.some(item=>item.id===id && item.start_date===monday && item.end_date===monday));
   const inbox=await browser.newPage();
   try {
     await inbox.addInitScript(({token,user,scope})=>{
       sessionStorage.setItem('workos_session',JSON.stringify(user));
       sessionStorage.setItem('workos_organization_scope',JSON.stringify(scope));
       sessionStorage.setItem('workos_api_token',token);
     },{token,user:{id:identity.id,userName:identity.username,name:'Synthetic administrator',role:identity.role,permissionRole:identity.role,permissions},
       scope:{organizationId:f.organizationId,legalEntityId:f.legalEntityId}});
     const reads=[],writes=[],refreshes=[];
     inbox.on('request',r=>{
       const path=new URL(r.url()).pathname;
       if(path==='/api/approval-delegations') refreshes.push(r.method());
       if(path==='/api/leave/requests') reads.push(r.method());
       if(path.includes('/approvals/') && r.method()==='PATCH') writes.push(path);
     });
     await inbox.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
     // Navigate after release settings load so every refresh uses the enabled Leave module.
     await inbox.goto(origin+'/admin/module-releases',{waitUntil:'networkidle',timeout:60000});
     await inbox.getByRole('link',{name:'Approvals Inbox',exact:true}).first().click();
     await inbox.waitForURL('**/approvals');
     await inbox.waitForLoadState('networkidle');
     const row=inbox.getByRole('row').filter({hasText:'LeaveRequest'});
     await row.waitFor();
     // The development fixture runs React StrictMode. Check one read per refresh, including remounts.
     assert.ok(refreshes.length>0 && refreshes.every(method=>method==='GET'));
     assert.deepEqual(reads,read?refreshes:[]);
     assert.equal(await row.getByText(monday+' to '+monday,{exact:true}).isVisible(),read,await row.innerText());
     for(const action of ['Approve','Reject'])assert.equal(await row.getByTitle(action,{exact:true}).count(),approve?1:0);
     assert.deepEqual(writes,[]);
   }finally{await inbox.close();}
 }
 console.log('Approval inbox verified all four leave read and decision permission combinations without a decision write.');
}
