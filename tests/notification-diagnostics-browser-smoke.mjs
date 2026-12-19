import assert from 'node:assert/strict';
import {checkProtectedDeliveryHistory} from './support/protected-delivery-history-journey.mjs';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {startFixtureServer} from './support/compiled-fixture-server.mjs';
import {chromium} from 'playwright';
import {deliverToLinkedTeamsUser} from '../server/modules/notifications/linked-teams-delivery.mjs';
import {withCommercialDatabase,migrateCommercialDatabase,seedCommercialReferences,seedCommercialIdentities,withCommercialApi,commercialFixture as f} from './support/commercial-drafting-test.mjs';
import {linkInvoiceSuccessRecipient} from './support/invoice-success-channel-test.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
async function retainHeldReceipt(pool) {
  await pool.query(`insert into notification_events(id,recipient_employee_id,event_type,title,body)
    values('held-legacy-notice',$1,'ApprovalDecided','Synthetic decision','Synthetic message')`,[f.ownerId]);
  const {rows:[delivery]}=await pool.query(`insert into legacy_notification_channel_deliveries
    (notification_id,organization_id,legal_entity_id,employee_id,operation_id,channel,subject,body,status,next_attempt_at,attempt_count)
    values('held-legacy-notice',$1,$2,$3,'synthetic-held-operation','Teams','Synthetic decision','Synthetic message','Unconfirmed',null,1)
    returning id`,[f.organizationId,f.legalEntityId,f.ownerId]);
  const {rows:[attempt]}=await pool.query(`insert into legacy_notification_channel_attempts(delivery_id,attempt,provider)
    values($1,1,'mock') returning id`,[delivery.id]);
  await pool.query(`update legacy_notification_channel_attempts set outcome='Unconfirmed',code='ATTEMPT_EXPIRED',
    settled_at=now() where id=$1`,[attempt.id]);
  // An ordinary receipt in another entity cannot acquire the held operation's correlation ID.
  await pool.query(`update notification_delivery_attempts set status='Pending',response_metadata=$1 where id='other'`,
    [JSON.stringify({attemptId:attempt.id,outcome:'Unconfirmed',error:'synthetic-private-browser-diagnostic'})]);
  return attempt.id;
}
async function retainScheduledRetry(pool) {
  const {rows:[delivery]} = await pool.query(`insert into legacy_notification_channel_deliveries
    (notification_id,organization_id,legal_entity_id,employee_id,operation_id,channel,subject,body,next_attempt_at,attempt_count)
    values('held-legacy-notice',$1,$2,$3,'synthetic-held-operation','Email','Synthetic decision','Synthetic message',
      clock_timestamp()+interval '4 minutes',2) returning id,next_attempt_at`,[f.organizationId,f.legalEntityId,f.ownerId]);
  for (const number of [1,2]) {
    const {rows:[attempt]} = await pool.query(`insert into legacy_notification_channel_attempts(delivery_id,attempt,provider)
      values($1,$2,'mock') returning id`,[delivery.id,number]);
    await pool.query(`update legacy_notification_channel_attempts set outcome='NotDelivered',code='PROVIDER_REJECTED',
      status_code=429,settled_at=clock_timestamp() where id=$1`,[attempt.id]);
  }
  const {rows:[latest]} = await pool.query(`select receipt.id from notification_delivery_attempts receipt
    join legacy_notification_channel_attempts a on a.id::text=receipt.response_metadata->>'attemptId'
    where a.delivery_id=$1 and a.attempt=2`,[delivery.id]);
  return {receiptId:latest.id, scheduled:delivery.next_attempt_at.toISOString()};
}

async function checkTeamsRecipient(pool, employeeId) {
  const client = await pool.connect();
  const dispatches = [];
  const send = () => deliverToLinkedTeamsUser(client, employeeId, 'tenant-fixture', async userId => {
    dispatches.push(userId);
    return {statusCode:204};
  });
  try {
    await client.query('begin');
    await client.query("update employees set teams_user_id='synthetic-profile-cache' where id=$1",[employeeId]);
    await assert.rejects(send,/current Teams recipient link/);
    await client.query(`insert into teams_user_links(employee_id,teams_user_id,teams_tenant_id,status)
      values($1,'synthetic-linked-target','TENANT-FIXTURE','Pending')`,[employeeId]);
    await assert.rejects(send,/current Teams recipient link/);
    await client.query("update teams_user_links set status='Linked' where employee_id=$1",[employeeId]);
    assert.deepEqual(await send(),{statusCode:204});
    await client.query("update teams_user_links set teams_tenant_id='another-tenant' where employee_id=$1",[employeeId]);
    await assert.rejects(send,/current Teams recipient link/);
    await client.query("update teams_user_links set teams_tenant_id=null where employee_id=$1",[employeeId]);
    assert.deepEqual(await send(),{statusCode:204});
    await client.query("update teams_user_links set status='Disabled' where employee_id=$1",[employeeId]);
    await assert.rejects(send,/current Teams recipient link/);
    assert.deepEqual(dispatches,['synthetic-linked-target','synthetic-linked-target']);
  } finally {
    await client.query('rollback');
    client.release();
  }
}
const settingsHistory = async (pool, id) => (await pool.query(`select action,user_id,active_role,source,
  organization_id,legal_entity_id,created_at,old_value,new_value from audit_logs where entity_id=$1`,[id])).rows;

async function checkSettingsHistory(pool, request, identities) {
  const templatePath = '/api/notification-templates';
  const preferencePath = '/api/notification-preferences';
  const template = {event_type:'SyntheticAuditTemplate',channel:'InApp',subject:'Initial subject',body:'Synthetic template body'};
  const post = (path, body, options={}) => request(path,{method:'POST',body,...options});
  const created = await post(templatePath,template);
  assert.equal(created.status,200);
  const update = await post(templatePath,{...template,subject:'Updated without an ID',active:false});
  assert.equal(update.status,200);
  assert.equal(update.body.id,created.body.id);
  const templateAudit = await settingsHistory(pool,created.body.id);
  assert.equal(templateAudit.length,2);
  const templateChange = templateAudit.find(row=>row.new_value.subject===update.body.subject);
  assert.equal(templateChange.action,'Update Notification Template');
  assert.deepEqual(templateChange.old_value,created.body);
  assert.deepEqual(templateChange.new_value,update.body);
  assert.equal(templateChange.organization_id,null);
  assert.equal(templateChange.legal_entity_id,null);

  const preference = {employee_id:f.ownerId,event_type:'SyntheticAuditPreference'};
  const first = await post(preferencePath,preference);
  assert.equal(first.status,200);
  const concurrent = await Promise.all([
    post(preferencePath,{...preference,email:true}),
    post(preferencePath,{...preference,teams:true}),
    post(preferencePath,{...preference,in_app:false}),
  ]);
  assert(concurrent.every(r=>r.status===200 && r.body.id===first.body.id));
  const preferenceAudit = await settingsHistory(pool,first.body.id);
  assert.equal(preferenceAudit.length,4);
  const persisted = JSON.parse(JSON.stringify((await pool.query('select * from notification_preferences where id=$1',[first.body.id])).rows[0]));
  const changes = preferenceAudit.filter(row=>row.old_value!==null);
  const key = row => [row.in_app,row.email,row.teams].join(',');
  const byAfter = new Map(changes.map(row=>[key(row.new_value),row]));
  let after = persisted;
  for (let i=0;i<3;i++) {
    const event = byAfter.get(key(after));
    assert(event,'every edit must record the actual immediately preceding row');
    assert.deepEqual(event.new_value,after);
    byAfter.delete(key(after));
    after = event.old_value;
  }
  assert.deepEqual(after,preferenceAudit.find(row=>row.old_value===null).new_value);
  assert(preferenceAudit.every(row=>row.organization_id===f.organizationId && row.legal_entity_id===f.legalEntityId));
  assert([...templateAudit,...preferenceAudit].every(row=>row.user_id===identities.manager.id
    && row.active_role==='Admin' && row.source==='Web' && row.created_at));

  const wrongScope = await post(preferencePath,{...preference,employee_id:f.otherOwnerId});
  assert.equal(wrongScope.status,403);
  assert.equal((await post(templatePath,template,{authenticated:false})).status,401);
  await pool.query(`alter table audit_logs add constraint synthetic_reject_notification_setting_audit
    check (new_value->>'subject' is distinct from 'Reject synthetic template audit'
      and new_value->>'event_type' is distinct from 'SyntheticRejectPreferenceAudit')`);
  try {
    const failedTemplate = await post(templatePath,{...template,subject:'Reject synthetic template audit'});
    const failedPreference = await post(preferencePath,{...preference,event_type:'SyntheticRejectPreferenceAudit'});
    assert.deepEqual([failedTemplate.status,failedPreference.status],[500,500]);
    assert.deepEqual(failedTemplate.body,{error:'Notification template save failed'});
    assert.deepEqual(failedPreference.body,{error:'Notification preference save failed'});
    const storedTemplate = (await pool.query('select subject from notification_templates where id=$1',[created.body.id])).rows[0];
    assert.equal(storedTemplate.subject,update.body.subject);
    assert.equal((await settingsHistory(pool,created.body.id)).length,2);
    assert.equal((await pool.query("select id from notification_preferences where event_type='SyntheticRejectPreferenceAudit'")).rowCount,0);
  } finally {
    await pool.query('alter table audit_logs drop constraint synthetic_reject_notification_setting_audit');
  }
}

await withCommercialDatabase(async({pool,databaseUrl})=>{
 await migrateCommercialDatabase(pool);await seedCommercialReferences(pool);const identities=await seedCommercialIdentities(pool);
 const preferenceOwner = await linkInvoiceSuccessRecipient(pool,identities.manager);
 Object.assign(identities.manager,{employeeId:preferenceOwner,employeeRecordId:preferenceOwner});
 await pool.query(`insert into approval_completion_channel_enqueue_failures
   (organization_id,legal_entity_id,source_kind,operation_id,code)
   values($1,$2,'Work','synthetic-local-queue-failure','COMPLETION_CHANNEL_ENQUEUE_UNAVAILABLE'),
         ($1,$3,'Work','synthetic-other-queue-failure','COMPLETION_CHANNEL_ENQUEUE_UNAVAILABLE')`,
 [f.organizationId,f.legalEntityId,f.otherLegalEntityId]);
 await checkTeamsRecipient(pool,f.ownerId);
 const permissions=['notifications.view','notifications.manage','settings.manage','employees.view','allocations.view','projects.view',
   'integrations.teams','integrations.teams_actions','integrations.identity','imports.manage'];
 await pool.query("insert into role_permissions(role_name,permission_key,enabled) select 'Admin',key,true from unnest($1::text[])key on conflict(role_name,permission_key) do update set enabled=true",[permissions]);
 await pool.query('insert into user_organization_scopes(user_id,organization_id,legal_entity_id,active) values($1,$2,$3,true)',[identities.manager.id,f.organizationId,f.otherLegalEntityId]);
 for(const [id,worker,channel,status] of [['local',f.ownerId,'Email','Failed'],['other',f.otherOwnerId,'Teams','Delivered'],['foreign',f.foreignOwnerId,'InApp','Failed']]) {
  await pool.query("insert into notification_events(id,recipient_employee_id,event_type,title,body)values($1,$2,'SyntheticDiagnostic','Synthetic notice','Synthetic body')",[id,worker]);
  await pool.query("insert into notification_delivery_attempts(id,notification_id,channel,provider,status,response_metadata)values($1,$1,$2,'mock',$3,$4)",[id,channel,status,JSON.stringify({error:'synthetic-private-browser-diagnostic',statusCode:503})]);
 }
 await withCommercialApi({databaseUrl,identities,teamsProviderFixture:true,emailProvider:'graph'},async({baseUrl,tokenFor,request})=>{
  const release=await request('/api/organization-setup/module-releases/notifications',{method:'PUT',body:{enabled:true,expectedRevision:0,evidence:'Synthetic browser diagnostics'}});
  assert.ok([200,201].includes(release.status));
  const teams = await request('/api/organization-setup/module-releases/teams',{method:'PUT',
    body:{enabled:true,expectedRevision:0,evidence:'Synthetic Teams dispatch verification'}});
  assert.ok([200,201].includes(teams.status));
  await checkSettingsHistory(pool,request,identities);
  const health = await request('/api/integrations/health');
  assert.equal(health.status,200);
  assert.deepEqual([health.body.emailProvider,health.body.emailCredentialReady,health.body.teamsProvider,
    health.body.teamsCredentialReady], ['graph',true,'graph',true]);
  assert.equal(JSON.stringify(health.body).includes('sender@example.invalid'),false);
  const mapping = await request('/api/v1/imports/timesheets/apply',{method:'POST',
    headers:{'Idempotency-Key':randomUUID()},body:{schemaVersion:'timesheet-import/1',
      fileName:'synthetic-private-worklog.csv',rows:[{employeeId:'synthetic-unmapped-worker',weekEnding:'2024-01-07',
        workType:'Project Work',projectId:'synthetic-unmapped-project',date:'2024-01-06',hours:1,status:'Draft'}]}});
  assert.equal(mapping.status,200,JSON.stringify(mapping.body));
  assert.deepEqual(mapping.body.errors.map(error=>error.code),[
    'WORKLOG_WORKER_MAPPING_MISSING','WORKLOG_PROJECT_MAPPING_MISSING',
  ]);
  const fixtureServer = await startFixtureServer({root, fixtures: ['notification-diagnostics'], apiUrl: baseUrl, publicEnv: {VITE_APP_MODE: 'production', VITE_ALLOW_TEST_FALLBACK: 'false'}});
  let browser;
  try {
   browser=await chromium.launch({headless:true});const context=await browser.newContext();
   await context.addInitScript(({identity,token,permissions,scope})=>{
    sessionStorage.setItem('workos_session',JSON.stringify({id:identity.employeeRecordId,name:'Synthetic diagnostics operator',role:'Admin',permissionRole:'Admin',permissions}));
    sessionStorage.setItem('workos_api_token',token);
    if(!sessionStorage.getItem('workos_organization_scope'))sessionStorage.setItem('workos_organization_scope',JSON.stringify(scope));
   },{identity:identities.manager,token:tokenFor(identities.manager),permissions,scope:{organizationId:f.organizationId,legalEntityId:f.legalEntityId}});
   const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));page.on('console',message=>{if(message.type()==='error')console.error('Browser console:',message.text());});
   const table=()=>page.locator('table').filter({has:page.getByRole('columnheader',{name:'Provider',exact:true})});
   // A refresh triggered by a settings save can still be completing when the entity changes.
   const diagnosticsResponse = legalEntityId => page.waitForResponse(response => {
     const request = response.request();
     return request.method() === 'GET'
       && new URL(request.url()).pathname === '/api/notification-delivery-attempts'
       && request.headers()['x-organization-id'] === f.organizationId
       && request.headers()['x-legal-entity-id'] === legalEntityId;
   }, {timeout:60000});
   const fixtureUrl = fixtureServer.url + '/tests/fixtures/notification-diagnostics.html';
   const mutations = [];
   const recordMutation = req => {
     if (new URL(req.url()).pathname.startsWith('/api/') && req.method() !== 'GET') mutations.push(req.method());
   };
   page.on('request', recordMutation);
   let healthUnavailable = true;
   const failedHealth = route => healthUnavailable
     ? route.fulfill({status:503,headers:{'cache-control':'no-store'},json:{database:'connected'}})
     : route.continue();
   await page.route('**/api/health', failedHealth);
   await page.goto(fixtureUrl + '?scope');
   const retryScope = page.getByRole('button',{name:'Try again',exact:true});
   await retryScope.waitFor();
   assert.equal(await page.getByTestId('organization-scope-selected').count(),0);
   healthUnavailable = false;
   const ready = await page.request.get(fixtureServer.url + '/api/health');
   assert.equal(ready.status(),200,'The fixture proxy must reach the restored API');
   await retryScope.click();
   const selectedWorkspace = page.getByTestId('organization-scope-selected');
   await selectedWorkspace.getByRole('heading',{name:'Notifications',level:1,exact:true}).waitFor();
   assert.equal(await selectedWorkspace.getAttribute('data-legal-entity-id'),f.legalEntityId);

   healthUnavailable = true;
   await page.goto(fixtureUrl);
   const retryReads = page.getByRole('button',{name:'Retry notification reads',exact:true});
   await retryReads.waitFor();
   assert.equal(await page.getByText('No notifications in this scope.',{exact:true}).count(),0);
   healthUnavailable = false;
   const failHistory = route => route.fulfill({status:503,json:{error:'private-fixture-error'}});
   const denyPreferences = route => route.fulfill({status:403,json:{error:'private-fixture-error'}});
   await page.route('**/api/notification-delivery-attempts', failHistory);
   await page.route('**/api/notification-preferences', denyPreferences);
   await retryReads.click();
   await table().getByRole('alert').getByText('Delivery history is unavailable.').waitFor();
   await page.getByText('Access to delivery preference history could not be confirmed.').waitFor();
   await page.getByRole('button',{name:'Mark read',exact:true}).waitFor();
   assert.equal(await page.getByText('No delivery attempts recorded.',{exact:true}).count(),0);
   assert.equal(await page.getByLabel('Preference employee').count(),0);
   assert.equal(await page.getByText('private-fixture-error').count(),0);
   await page.unroute('**/api/notification-delivery-attempts', failHistory);
   await page.unroute('**/api/notification-preferences', denyPreferences);
   const [initialDiagnostics] = await Promise.all([
     diagnosticsResponse(f.legalEntityId),
     table().getByRole('button',{name:'Retry notification reads'}).click(),
   ]);
   assert.equal(initialDiagnostics.status(),200);
   const initialRows = await initialDiagnostics.json();
   assert.deepEqual(initialRows.map(row=>row.id),['local']);
   await table().getByText('Failed',{exact:true}).waitFor();
   await page.getByLabel('Preference employee').waitFor();
   for (const event of ['invoice_batch.export_failed', 'integration.delivery_failed_or_degraded']) {
     const alertPolicy = page.getByRole('group', {name:event, exact:true});
     await alertPolicy.getByText(/external alerts follow the configured alert route/i).waitFor();
     assert.equal(await alertPolicy.getByRole('button').count(), 0);
     assert.equal(await alertPolicy.getByRole('combobox').count(), 0);
   }
   assert.deepEqual(mutations,[]);
   page.off('request', recordMutation);
   const markRead = page.getByRole('button',{name:'Mark read',exact:true});
   const [readResponse] = await Promise.all([
     page.waitForResponse(response => response.request().method() === 'PATCH' &&
       new URL(response.url()).pathname === '/api/notifications/local/read'),
     markRead.click(),
   ]);
   assert.equal(readResponse.status(),200);
   const readAt = (await readResponse.json()).read_at;
   assert.ok(readAt);
   await markRead.waitFor({state:'hidden'});
   const [readAudit] = (await pool.query(`select user_id,active_role,organization_id,legal_entity_id,old_value,new_value
     from audit_logs where action='Mark Notification Read' and entity_id='local' and operation_id=$1`,
   [readResponse.headers()['x-operation-id']])).rows;
   assert.deepEqual(readAudit,{user_id:identities.manager.id,active_role:'Admin',
     organization_id:f.organizationId,legal_entity_id:f.legalEntityId,old_value:{read_at:null},new_value:{read_at:readAt}});
   await checkProtectedDeliveryHistory(page);
   const externalPolicy = page.getByRole('form',{name:'Email protected delivery policy',exact:true});
   await externalPolicy.getByLabel('Delivery mode').selectOption('Optional');
   await externalPolicy.getByLabel('Locale').fill('en-GB');
   await externalPolicy.getByLabel('External subject').fill('Synthetic correction channel');
   await externalPolicy.getByLabel('External message').fill('Review the signed-in workspace for details.');
   await externalPolicy.getByLabel('Reason for change').fill('Synthetic policy change evidence');
   const [policyResponse] = await Promise.all([
     page.waitForResponse(response => response.request().method() === 'PUT' &&
       new URL(response.url()).pathname === '/api/notifications/protected-approval-channels/Email'),
     externalPolicy.getByRole('button',{name:'Save Email policy'}).click(),
   ]);
   assert.equal(policyResponse.status(),201);
   await page.getByText('Email policy saved for new approval corrections.',{exact:true}).waitFor();
   const savedCorrection = await policyResponse.json();
   await externalPolicy.getByText('Revision '+savedCorrection.revision+' · Effective',{exact:false}).waitFor();
   assert.equal(await externalPolicy.locator('time').getAttribute('datetime'),savedCorrection.effectiveAt);
   await page.getByText('Organization '+f.organizationId+' · Legal entity '+f.legalEntityId,{exact:false}).waitFor();
   const channelAudit = await settingsHistory(pool,savedCorrection.id);
   assert.equal(channelAudit.length,1);
   assert.deepEqual([channelAudit[0].organization_id,channelAudit[0].legal_entity_id,channelAudit[0].active_role],
     [f.organizationId,f.legalEntityId,'Admin']);
   const deliveryEvent = page.getByLabel('External delivery event');
   const desktop = page.viewportSize();
   for (const width of [320, 390, 768]) {
     await page.setViewportSize({width, height: 820});
     assert(await deliveryEvent.evaluate(field => {
       const bounds = field.getBoundingClientRect();
       return bounds.width > 0 && bounds.left >= 0 && bounds.right <= innerWidth &&
         document.documentElement.scrollWidth <= innerWidth;
     }), 'delivery settings fit at ' + width);
   }
   await page.setViewportSize(desktop);
   await deliveryEvent.selectOption('work_period.submission_overdue');
   await page.getByRole('button',{name:'Refresh protected delivery status',exact:true}).click();
   await externalPolicy.getByLabel('Delivery mode').selectOption('Required');
   await externalPolicy.getByLabel('Locale').fill('en-GB');
   await externalPolicy.getByLabel('External subject').fill('Synthetic overdue reminder');
   await externalPolicy.getByLabel('External message').fill('Check your work-period notice in the signed-in workspace.');
   await externalPolicy.getByLabel('Reason for change').fill('Synthetic reminder policy change evidence');
   const [periodPolicyResponse] = await Promise.all([
     page.waitForResponse(response => response.request().method() === 'PUT' &&
       new URL(response.url()).pathname === '/api/notifications/work-period-channels/work_period.submission_overdue/Email'),
     externalPolicy.getByRole('button',{name:'Save Email policy'}).click(),
   ]);
   assert.equal(periodPolicyResponse.status(),201);
   await page.getByText('Email policy saved for new work-period notices.',{exact:true}).waitFor();
   await deliveryEvent.selectOption('approval.rejected_or_correction_required');
   await page.getByRole('button',{name:'Refresh protected delivery status',exact:true}).click();
   assert.equal(await externalPolicy.getByLabel('External subject').inputValue(),'Synthetic correction channel');
   await deliveryEvent.selectOption('approval.action_required');
   await page.getByRole('button',{name:'Refresh protected delivery status',exact:true}).click();
   await externalPolicy.getByLabel('Delivery mode').selectOption('Required');
   await externalPolicy.getByLabel('Locale').fill('en-GB');
   await externalPolicy.getByLabel('External subject').fill('Synthetic approval requested');
   await externalPolicy.getByLabel('External message').fill('Review the assigned approval in the signed-in workspace.');
   await externalPolicy.getByLabel('Reason for change').fill('Synthetic stage policy change evidence');
   const [stagePolicyResponse] = await Promise.all([
     page.waitForResponse(response => response.request().method() === 'PUT' &&
       new URL(response.url()).pathname === '/api/notifications/approval-stage-channels/approval.action_required/Email'),
     externalPolicy.getByRole('button',{name:'Save Email policy'}).click(),
   ]);
   assert.equal(stagePolicyResponse.status(),201);
   await page.getByText('Email policy saved for new approval stage notices.',{exact:true}).waitFor();
   await deliveryEvent.selectOption('assignment.created_or_materially_changed');
   await page.getByRole('button',{name:'Refresh protected delivery status',exact:true}).click();
   await externalPolicy.getByLabel('Delivery mode').selectOption('Required');
   await externalPolicy.getByLabel('Locale').fill('en-GB');
   await externalPolicy.getByLabel('External subject').fill('Synthetic assignment change');
   await externalPolicy.getByLabel('External message').fill('Review the effective assignment in the signed-in workspace.');
   await externalPolicy.getByLabel('Reason for change').fill('Synthetic assignment policy change evidence');
   const [assignmentPolicyResponse] = await Promise.all([
     page.waitForResponse(response => response.request().method() === 'PUT' &&
       new URL(response.url()).pathname === '/api/notifications/assignment-channels/assignment.created_or_materially_changed/Email'),
     externalPolicy.getByRole('button',{name:'Save Email policy'}).click(),
   ]);
   assert.equal(assignmentPolicyResponse.status(),201);
   await page.getByText('Email policy saved for new assignment notices.',{exact:true}).waitFor();
   await deliveryEvent.selectOption('commercial.approval_required');
   await page.getByRole('button',{name:'Refresh protected delivery status',exact:true}).click();
   await externalPolicy.getByLabel('Delivery mode').selectOption('Optional');
   await externalPolicy.getByLabel('Locale').fill('en-GB');
   await externalPolicy.getByLabel('External subject').fill('Synthetic commercial submission prompt');
   await externalPolicy.getByLabel('External message').fill('Complete the current request in the signed-in workspace.');
   await externalPolicy.getByLabel('Reason for change').fill('Synthetic commercial prompt policy evidence');
   const [commercialPolicyResponse] = await Promise.all([
     page.waitForResponse(response => response.request().method() === 'PUT' &&
       new URL(response.url()).pathname === '/api/notifications/commercial-prompt-channels/commercial.approval_required/Email'),
     externalPolicy.getByRole('button',{name:'Save Email policy'}).click(),
   ]);
   assert.equal(commercialPolicyResponse.status(),201);
   await page.getByText('Email policy saved for new commercial pre-submission prompts.',{exact:true}).waitFor();
   await deliveryEvent.selectOption('commercial.risk_threshold_breached');
   await page.getByRole('button',{name:'Refresh protected delivery status',exact:true}).click();
   await externalPolicy.getByLabel('Delivery mode').selectOption('Required');
   await externalPolicy.getByLabel('Locale').fill('en-GB');
   await externalPolicy.getByLabel('External subject').fill('Synthetic risk threshold notice');
   await externalPolicy.getByLabel('External message').fill('Review the scoped threshold receipt in the signed-in workspace.');
   await externalPolicy.getByLabel('Reason for change').fill('Synthetic commercial risk policy evidence');
   const [riskPolicyResponse] = await Promise.all([
     page.waitForResponse(response => response.request().method() === 'PUT' &&
       new URL(response.url()).pathname === '/api/notifications/commercial-risk-channels/commercial.risk_threshold_breached/Email'),
     externalPolicy.getByRole('button',{name:'Save Email policy'}).click(),
   ]);
   assert.equal(riskPolicyResponse.status(),201);
   await page.getByText('Email policy saved for new commercial risk notices.',{exact:true}).waitFor();
   await deliveryEvent.selectOption('invoice_batch.action_required');
   await page.getByRole('button',{name:'Refresh protected delivery status',exact:true}).click();
   await externalPolicy.getByLabel('Delivery mode').selectOption('Optional');
   await externalPolicy.getByLabel('Locale').fill('en-GB');
   await externalPolicy.getByLabel('External subject').fill('Synthetic invoice remediation notice');
   await externalPolicy.getByLabel('External message').fill('Check the invoice draft in the signed-in workspace.');
   await externalPolicy.getByLabel('Reason for change').fill('Synthetic invoice remediation policy evidence');
   const [invoicePolicyResponse] = await Promise.all([
     page.waitForResponse(response => response.request().method() === 'PUT' &&
       new URL(response.url()).pathname === '/api/notifications/invoice-action-channels/invoice_batch.action_required/Email'),
     externalPolicy.getByRole('button',{name:'Save Email policy'}).click(),
   ]);
   assert.equal(invoicePolicyResponse.status(),201);
   await page.getByText('Email policy saved for new invoice remediation notices.',{exact:true}).waitFor();
   await deliveryEvent.selectOption('approval.completed');
   await page.getByRole('button',{name:'Refresh protected delivery status',exact:true}).click();
   await page.getByText('Queue recovery · 1 pending · 0 recovered · 0 exhausted',{exact:true}).waitFor();
   await externalPolicy.getByLabel('Delivery mode').selectOption('Optional');
   assert.equal(await externalPolicy.getByLabel('Delivery mode').getByRole('option',{name:'Required',exact:true}).count(),0);
   await externalPolicy.getByLabel('Locale').fill('en-GB');
   await externalPolicy.getByLabel('External subject').fill('Approval completed');
   await externalPolicy.getByLabel('External message').fill('Review your approvals in the signed-in workspace.');
   await externalPolicy.getByLabel('Reason for change').fill('Synthetic approval completion policy evidence');
   const [completionPolicyResponse] = await Promise.all([
     page.waitForResponse(response => response.request().method() === 'PUT' &&
       new URL(response.url()).pathname === '/api/notifications/approval-completion-channels/approval.completed/Email'),
     externalPolicy.getByRole('button',{name:'Save Email policy'}).click(),
   ]);
   assert.equal(completionPolicyResponse.status(),201);
   await page.getByText('Email policy saved for new approval completion notices.',{exact:true}).waitFor();
   const invoiceSuccess = 'invoice_batch.exported_or_billed_confirmed';
   await deliveryEvent.selectOption(invoiceSuccess);
   await page.getByRole('button',{name:'Refresh protected delivery status',exact:true}).click();
   await externalPolicy.getByLabel('Delivery mode').selectOption('Optional');
   assert.equal(await externalPolicy.getByLabel('Delivery mode').getByRole('option',{name:'Required',exact:true}).count(),0);
   await externalPolicy.getByLabel('Locale').fill('en-GB');
   await externalPolicy.getByLabel('External subject').fill('Invoice result available');
   await externalPolicy.getByLabel('External message').fill('Review the invoice in the signed-in workspace.');
   await externalPolicy.getByLabel('Reason for change').fill('Synthetic invoice completion policy evidence');
   const [invoiceSuccessResponse] = await Promise.all([
     page.waitForResponse(response => response.request().method() === 'PUT' &&
       new URL(response.url()).pathname === '/api/notifications/invoice-success-channels/' + invoiceSuccess + '/Email'),
     externalPolicy.getByRole('button',{name:'Save Email policy'}).click(),
   ]);
   assert.equal(invoiceSuccessResponse.status(),201);
   await page.getByText('Email policy saved for new invoice completion notices.',{exact:true}).waitFor();
   assert.equal(JSON.stringify(initialRows).includes('synthetic-private-browser-diagnostic'),false);
   await table().getByRole('cell',{name:'Email',exact:true}).waitFor();assert.equal(await table().locator('tbody tr').count(),1);
   const templateTile = page.getByText('InApp | Approval requested',{exact:true}).locator('..');
   const [templateWrite] = await Promise.all([
     page.waitForResponse(r=>r.request().method()==='POST' && new URL(r.url()).pathname==='/api/notification-templates'),
     templateTile.getByRole('button',{name:'Disable',exact:true}).click(),
   ]);
   assert.equal(templateWrite.status(),200);
   const savedTemplate = await templateWrite.json();
   await page.getByText('ApprovalRequested template disabled.',{exact:true}).waitFor();
   await templateTile.getByRole('button',{name:'Enable',exact:true}).waitFor();
   const [templateAudit] = await settingsHistory(pool,savedTemplate.id);
   assert.deepEqual([templateAudit.old_value.active,templateAudit.new_value.active],[true,false]);

   const preferenceCard = page.locator('.dashboard-card').filter({has:page.getByRole('heading',{name:'Notification Preferences'})});
   await preferenceCard.getByLabel('Preference employee').selectOption(f.ownerId);
   for (const key of ['ApprovalRequested','ApprovalDecided','AllocationChangeApproved']) {
     const tile = preferenceCard.getByText(key,{exact:true}).locator('..');
     const receipt = tile.getByRole('button',{name:'In-app required',exact:true});
     assert.equal(await receipt.isDisabled(),true,key);
     assert.equal(await receipt.getAttribute('aria-pressed'),'true');
     assert.equal(await tile.getByRole('button',{name:'Email',exact:true}).isEnabled(),true);
     assert.equal(await tile.getByRole('button',{name:'Teams',exact:true}).isEnabled(),true);
   }
   const allocationTile = preferenceCard.getByText('AllocationChangeApproved',{exact:true}).locator('..');
   const [allocationWrite] = await Promise.all([
     page.waitForResponse(r=>r.request().method()==='POST' && new URL(r.url()).pathname==='/api/notification-preferences'),
     allocationTile.getByRole('button',{name:'Teams',exact:true}).click(),
   ]);
   assert.equal(allocationWrite.status(),200);
   const allocationChannels = await allocationWrite.json();
   assert.deepEqual([allocationChannels.employee_id,allocationChannels.event_type,allocationChannels.in_app,
     allocationChannels.email,allocationChannels.teams],[f.ownerId,'AllocationChangeApproved',true,false,true]);
   await page.getByText('AllocationChangeApproved teams preference updated.',{exact:true}).waitFor();
   const preferenceTile = preferenceCard.getByText('ApprovalRequested',{exact:true}).locator('..');
   const [preferenceWrite] = await Promise.all([
     page.waitForResponse(r=>r.request().method()==='POST' && new URL(r.url()).pathname==='/api/notification-preferences'),
     preferenceTile.getByRole('button',{name:'Email',exact:true}).click(),
   ]);
   assert.equal(preferenceWrite.status(),200);
   const savedPreference = await preferenceWrite.json();
   assert.equal(savedPreference.employee_id,f.ownerId);
   await page.getByText('ApprovalRequested email preference updated.',{exact:true}).waitFor();
   const [preferenceAudit] = await settingsHistory(pool,savedPreference.id);
   assert.equal(preferenceAudit.old_value,null);
   assert.equal(preferenceAudit.new_value.email,true);
   const completionPreference = preferenceCard.getByText('approval.completed',{exact:true}).locator('..');
   const [completionWrite] = await Promise.all([
     page.waitForResponse(r=>r.request().method()==='POST' && new URL(r.url()).pathname==='/api/notification-preferences'),
     completionPreference.getByRole('button',{name:'In-app',exact:true}).click(),
   ]);
   assert.equal(completionWrite.status(),200);
   const completionSaved = await completionWrite.json();
   assert.deepEqual([completionSaved.event_type,completionSaved.in_app],['approval.completed',false]);
   const invoiceSuccessPreference = preferenceCard.getByText(invoiceSuccess,{exact:true}).locator('..');
   const [invoiceSuccessWrite] = await Promise.all([
     page.waitForResponse(r=>r.request().method()==='POST' && new URL(r.url()).pathname==='/api/notification-preferences'),
     invoiceSuccessPreference.getByRole('button',{name:'In-app',exact:true}).click(),
   ]);
   assert.equal(invoiceSuccessWrite.status(),200);
   const savedInvoiceSuccessPreference = await invoiceSuccessWrite.json();
   assert.deepEqual([savedInvoiceSuccessPreference.event_type,savedInvoiceSuccessPreference.in_app],[invoiceSuccess,false]);
   assert.equal(await invoiceSuccessPreference.getByLabel('Email delivery frequency').count(),0);
   const dueKey = 'work_period.submission_due';
   const duePreference = preferenceCard.getByText(dueKey,{exact:true}).locator('..');
   assert.equal(await duePreference.getByRole('button',{name:'In-app required',exact:true}).isDisabled(),true);
   const [dueWrite] = await Promise.all([
     page.waitForResponse(r=>r.request().method()==='POST' && new URL(r.url()).pathname==='/api/notification-preferences'),
     duePreference.getByRole('button',{name:'Email',exact:true}).click(),
   ]);
   assert.equal(dueWrite.status(),200);
   const dueSaved = await dueWrite.json();
   assert.deepEqual([dueSaved.event_type,dueSaved.in_app,dueSaved.email],[dueKey,true,true]);
   const refusal = await request('/api/notification-preferences',{method:'POST', body:{
     employee_id:f.ownerId,event_type:dueKey,in_app:false,email:false,teams:false,
   }});
   assert.equal(refusal.status,200,JSON.stringify(refusal.body));
   assert.equal(refusal.body.in_app,true);

   await preferenceCard.getByLabel('Preference employee').selectOption(preferenceOwner);
   const saveDeliveryPreference = async action => {
     const [response] = await Promise.all([
       page.waitForResponse(r=>r.request().method()==='POST' && new URL(r.url()).pathname==='/api/notification-preferences'),
       action(),
     ]);
     assert.equal(response.status(),200);
     return response.json();
   };
   for (const channel of ['Email','Teams','In-app']) {
     await saveDeliveryPreference(()=>invoiceSuccessPreference.getByRole('button',{name:channel,exact:true}).click());
   }
   const emailSchedule = invoiceSuccessPreference.getByLabel('Email delivery frequency');
   const teamsSchedule = invoiceSuccessPreference.getByLabel('Teams delivery frequency');
   const daily = await saveDeliveryPreference(()=>emailSchedule.selectOption('Daily'));
   assert.deepEqual([daily.employee_id,daily.in_app,daily.email_frequency,daily.teams_frequency],
     [preferenceOwner,false,'Daily','Immediate']);
   await saveDeliveryPreference(()=>teamsSchedule.selectOption('Daily'));
   await saveDeliveryPreference(()=>emailSchedule.selectOption('Immediate'));
   const heldAttemptId=await retainHeldReceipt(pool);
   const retry = await retainScheduledRetry(pool);
   const heldDiagnostics=await request('/api/notification-delivery-attempts');
   assert.equal(heldDiagnostics.status,200);
   const heldRows=heldDiagnostics.body.filter(row=>row.reconciliationAttemptId);
   assert.deepEqual(heldRows.map(row=>[row.notification_id,row.reconciliationAttemptId]),[['held-legacy-notice',heldAttemptId]]);
   assert.deepEqual(heldDiagnostics.body.filter(row=>row.nextAttemptAt).map(row=>[row.id,row.status,row.nextAttemptAt]),
     [[retry.receiptId,'Failed',retry.scheduled]]);
   await page.reload({waitUntil:'domcontentloaded'});
   await table().getByText('Held for reconciliation',{exact:true}).waitFor();
   await table().getByText(heldAttemptId,{exact:true}).waitFor();
   const retryRow = table().getByRole('row').filter({hasText:'Automatic retry scheduled'});
   await retryRow.getByText('Failed',{exact:true}).waitFor();
   assert.equal(await retryRow.locator('time').getAttribute('datetime'),retry.scheduled);
   assert.equal(await emailSchedule.inputValue(),'Immediate');
   assert.equal(await teamsSchedule.inputValue(),'Daily');
   assert.equal(await invoiceSuccessPreference.getByRole('button',{name:'In-app',exact:true}).getAttribute('aria-pressed'),'false');
   assert.equal(await duePreference.getByLabel('Email delivery frequency').count(),0);

   const testPreferences = email => request('/api/notification-preferences',{method:'POST',
     body:{employee_id:f.ownerId,event_type:'TestDelivery',in_app:true,email,teams:false}});
   assert.equal((await testPreferences(true)).status,200);
   const recipient = page.getByLabel('Test notification recipient');
   await recipient.selectOption(f.ownerId);
   const controls = recipient.locator('..');
   await controls.getByRole('button',{name:'Teams',exact:true}).click();
   const testSend = controls.getByRole('button',{name:'Test Send',exact:true});
   const testPath = '/api/notifications/test-delivery';
   const [testReply] = await Promise.all([
     page.waitForResponse(r=>new URL(r.url()).pathname===testPath), testSend.click(),
   ]);
   assert.equal(testReply.status(),200);
   const testReceipt = await testReply.json();
   assert.deepEqual(testReceipt.deliveryResults,[
     {channel:'InApp',provider:'internal',status:'Delivered'},
     {channel:'Teams',provider:'graph',status:'Failed',errorCode:'NOTIFICATION_DELIVERY_FAILED'},
     {channel:'Email',provider:'graph',status:'Delivered'},
   ]);
   const recordedAttempts = await pool.query('select channel,status from notification_delivery_attempts where notification_id=$1 order by channel',[testReceipt.id]);
   assert.deepEqual(recordedAttempts.rows,[{channel:'Email',status:'Delivered'},{channel:'InApp',status:'Delivered'},{channel:'Teams',status:'Failed'}]);
   await page.getByText('In-app notice delivered. Teams attempt failed. Email accepted by provider.',{exact:true}).waitFor();
   assert.equal((await testPreferences(false)).status,200);

   // A lost reply is ambiguous even when the server has already committed its attempts.
   let forwarded = 0;
   const loseReply = async route => {
     forwarded++;
     assert.equal((await route.fetch()).status(),200);
     await route.abort('failed');
   };
   await page.route('**'+testPath,loseReply);
   await testSend.click();
   await page.getByText('Test outcome unconfirmed. Check delivery history before sending again.',{exact:true}).waitFor();
   await page.unroute('**'+testPath,loseReply);
   assert.equal(forwarded,1);

   const previousApi = async route => {
     const response = await route.fetch();
     const {deliveryResults, ...event} = await response.json();
     assert.ok(deliveryResults.length);
     await route.fulfill({response,json:event});
   };
   await page.route('**'+testPath,previousApi);
   await testSend.click();
   await page.getByText('Test recorded. Check delivery history for channel outcomes.',{exact:true}).waitFor();
   await page.unroute('**'+testPath,previousApi);

   const missingEvent = route => route.fulfill({status:200,json:{}});
   await page.route('**'+testPath,missingEvent);
   await testSend.click();
   await page.getByText('Test outcome unconfirmed. Check delivery history before sending again.',{exact:true}).waitFor();
   await page.unroute('**'+testPath,missingEvent);

   const [switchedDiagnostics] = await Promise.all([
     diagnosticsResponse(f.otherLegalEntityId),
     page.evaluate(scope=>{
       sessionStorage.setItem('workos_organization_scope',JSON.stringify(scope));
       window.dispatchEvent(new Event('workos:organization-scope-changed'));
     },{organizationId:f.organizationId,legalEntityId:f.otherLegalEntityId}),
   ]);
   assert.equal(switchedDiagnostics.status(),200);
   const switchedRows = await switchedDiagnostics.json();
   assert.deepEqual(switchedRows.map(row=>row.id),['other']);
   assert.equal(JSON.stringify(switchedRows).includes(heldAttemptId),false);
   await table().getByText('Pending',{exact:true}).waitFor();
   assert.equal(await table().getByText('Held for reconciliation',{exact:true}).count(),0);
   assert.equal(switchedRows.some(row=>row.nextAttemptAt),false);
   assert.equal(await table().getByText(/Automatic retry scheduled/).count(),0);
   assert.equal(JSON.stringify(switchedRows).includes('synthetic-private-browser-diagnostic'),false);
   await table().getByRole('cell',{name:'Teams',exact:true}).waitFor();assert.equal(await table().getByRole('cell',{name:'Email',exact:true}).count(),0);assert.equal(await table().locator('tbody tr').count(),1);
   assert.deepEqual(errors,[]);
   await page.evaluate(scope=>sessionStorage.setItem('workos_organization_scope',JSON.stringify(scope)),{organizationId:f.organizationId,legalEntityId:f.legalEntityId});
   await page.goto(fixtureServer.url+'/tests/fixtures/notification-diagnostics.html?teams');
   const worklog = page.locator('.dashboard-card').filter({has:page.getByText('Latest versioned import',{exact:true})});
   await worklog.getByText('Unresolved worker references',{exact:true}).waitFor();
   await worklog.getByText('Unresolved project references',{exact:true}).waitFor();
   assert.deepEqual(await worklog.locator('dd').allTextContents(),['1','1']);
   assert.doesNotMatch(await worklog.innerText(),/synthetic-unmapped|synthetic-private/);
   await page.getByRole('combobox').selectOption(f.ownerId);
   const sendAction = async (expected, button='Create & Send Link') => {
     const [reply] = await Promise.all([
       page.waitForResponse(response=>new URL(response.url()).pathname.endsWith('/send')),
       page.getByRole('button',{name:button}).click(),
     ]);
     assert.equal(reply.status(),200);
     const receipt = await reply.json();
     assert.equal(receipt.delivery_status,expected);
     await page.getByText(expected === 'Failed' ? 'Teams delivery failed. Check the recipient link and delivery history.' : /Teams accepted the action link for /).waitFor();
     const event = await pool.query("select status,response_payload from integration_event_logs where response_payload->>'deliveryAttemptId'=$1",[receipt.delivery_attempt_id]);
     assert.equal(event.rows[0].status,expected === 'Failed' ? 'Failed' : 'Success');
     assert.equal(event.rows[0].response_payload.deliveryStatus,expected);
     const audit = await pool.query("select new_value from audit_logs where action='Send Teams Action Notification' and new_value->>'deliveryAttemptId'=$1",[receipt.delivery_attempt_id]);
     assert.equal(audit.rows[0].new_value.deliveryStatus,expected);
     return receipt;
   };
   const failed = await sendAction('Failed');
   await pool.query("insert into teams_user_links(employee_id,teams_user_id,status) values($1,'synthetic-action-target','Linked')",[f.ownerId]);
   const retried = await sendAction('Delivered','Retry Teams delivery');
   assert.equal(retried.notification_id,failed.notification_id);
   assert.equal(retried.token,failed.token);
   await page.route('**/teams-action-tokens/*/send',async route=>{
     const original = await route.fetch();
     const legacy = await original.json();
     delete legacy.delivery_status;
     await route.fulfill({response:original,json:legacy});
   });
   const [legacySend] = await Promise.all([
     page.waitForResponse(response=>new URL(response.url()).pathname.endsWith('/send')),
     page.getByRole('button',{name:'Create & Send Link'}).click(),
   ]);
   const ambiguous = await legacySend.json();
   await page.getByText('Teams delivery is unconfirmed. Check delivery history.',{exact:true}).waitFor();
   assert.equal(await page.getByRole('button',{name:'Create & Send Link'}).isDisabled(),true);
   await page.unroute('**/teams-action-tokens/*/send');
   const [recoveredSend] = await Promise.all([
     page.waitForResponse(response=>new URL(response.url()).pathname.endsWith('/send')),
     page.getByRole('button',{name:'Recover original send'}).click(),
   ]);
   const recovered = await recoveredSend.json();
   assert.equal(recovered.token,ambiguous.token);
   assert.equal(recovered.notification_id,ambiguous.notification_id);
   assert.equal(recovered.delivery_attempt_id,ambiguous.delivery_attempt_id);
   assert.equal(recovered.delivery_status,'Delivered');
   await pool.query("delete from teams_user_links where employee_id=$1",[f.ownerId]);
  } finally {await browser?.close();await fixtureServer.close();}
  const checkAttempt = async expected => {
    const notice = await request('/api/notifications/test-delivery',{method:'POST',
      body:{employee_id:f.ownerId,channels:['InApp','Teams']}});
    assert.equal(notice.status,200);
    const attempts = await pool.query('select channel,status from notification_delivery_attempts where notification_id=$1 order by channel',[notice.body.id]);
    assert.deepEqual(attempts.rows,[{channel:'InApp',status:'Delivered'},{channel:'Teams',status:expected}]);
  };
  await checkAttempt('Failed');
  await pool.query("insert into teams_user_links(employee_id,teams_user_id,status) values($1,'synthetic-linked-target','Linked')",[f.ownerId]);
  await checkAttempt('Delivered');
  await pool.query("update teams_user_links set status='Disabled' where employee_id=$1",[f.ownerId]);
  await checkAttempt('Failed');

  for (const [title, status, metadata] of [
    ['Synthetic accepted mail','Delivered',{mode:'graph',deterministic:true,statusCode:202}],
    ['Synthetic rejected mail','Failed',{deterministic:true,errorCode:'NOTIFICATION_DELIVERY_FAILED'}],
  ]) {
    const notice = await request('/api/notifications/test-delivery',{method:'POST',
      body:{employee_id:f.ownerId,title,channels:['InApp','Email']}});
    assert.equal(notice.status,200);
    const attempts = await pool.query(`select channel, provider, status, response_metadata
      from notification_delivery_attempts where notification_id=$1 order by channel`, [notice.body.id]);
    assert.deepEqual(attempts.rows,[
      {channel:'Email',provider:'graph',status,response_metadata:metadata},
      {channel:'InApp',provider:'internal',status:'Delivered',response_metadata:{mode:'internal',deterministic:true}},
    ]);
  }
 });

 const unsupportedProvider = 'synthetic-unrecognized-mail-provider';
 await withCommercialApi({databaseUrl,identities,teamsProviderFixture:true,emailProvider:unsupportedProvider},async({request})=>{
  const health = await request('/api/integrations/health');
  assert.equal(health.status,200);
  assert.deepEqual([health.body.graphCredentialReady,health.body.emailProvider,health.body.email_provider,
    health.body.emailCredentialReady,health.body.teamsCredentialReady], [true,'unknown','unknown',false,true]);
  assert.equal(JSON.stringify(health.body).includes(unsupportedProvider),false);
 });
});
console.log('Real notification diagnostics browser/API: settings audit and rollback, scoped reload, Graph readiness, accepted and refused mail, and Teams delivery evidence passed.');
