import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright';
import {
  commercialFixture as scope, migrateCommercialDatabase, seedCommercialIdentities,
  seedCommercialReferences, withCommercialApi, withCommercialDatabase,
} from './support/commercial-drafting-test.mjs';
import {verifyCurrentAccess} from './support/current-access-journey.mjs';

async function checkContractGuidance(page) {
  const requests=[];
  const record=req=>{
    if(req.url().includes('/api/permissions/')) requests.push(req.method());
  };
  const search=page.getByPlaceholder('Search user');
  const panel=page.getByRole('region',{name:'Access Preview'});
  const note=panel.getByText('Contract access needs a direct role',{exact:true});
  const grant=page.getByLabel('Extra permission to grant');
  const key='commercial.contracts.view';
  const review=page.getByRole('dialog');
  await page.setViewportSize({width:375,height:812});
  await search.fill('synthetic-unassigned-existing');
  await note.waitFor();
  assert.equal(await panel.getByLabel('Active role to preview').count(),0);
  page.on('request',record);
  await search.fill('synthetic-unassigned-new');
  await panel.getByText(/synthetic-unassigned-new/).waitFor();
  assert.equal(await note.count(),0);
  await grant.selectOption(key);
  await note.waitFor();
  assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth));
  await page.getByRole('button',{name:'Grant',exact:true}).click();
  await review.getByText(/active role must be directly assigned/).waitFor();
  await review.getByText(/Check report downloads/).waitFor();
  await review.getByRole('button',{name:'Keep unchanged'}).click();
  await review.waitFor({state:'hidden'});
  await grant.selectOption('dashboard.view');
  assert.equal(await note.count(),0);
  page.off('request',record);
  assert.deepEqual(requests,[]);
  await page.setViewportSize({width:1280,height:900});
}

async function verifyCommercialPermissionReview(page, target, panel) {
  const key = 'commercial.invoice_export.deliver';
  const label = 'Deliver approved invoices';
  const matrix = page.getByRole('region',{name:'Role permission matrix'});
  const grant = page.getByLabel('Extra permission to grant');
  const toggle = matrix.getByRole('button',{name:'TeamLead: '+key,exact:true});
  const review = page.getByRole('dialog');
  const search = page.getByRole('searchbox',{name:'Search permissions'});
  const absent = 'commercial.fixed_fee_cost.view';
  assert.equal(await matrix.getByText(absent,{exact:true}).count(),0);
  assert.equal(await grant.locator('option[value="'+absent+'"]').count(),0);
  const writes = [];
  const record = req => {
    if (req.url().includes('/api/permissions/') && ['PATCH','POST','DELETE'].includes(req.method())) writes.push(req.method());
  };
  page.on('request',record);
  const inspect = async principal => {
    assert.equal(await review.getByText(/active role must be directly assigned/).count(),0);
    await review.getByText(label,{exact:true}).waitFor();
    await review.getByText(key,{exact:true}).waitFor();
    await review.getByText(principal,{exact:true}).waitFor();
    await review.getByText('Send an approved invoice payload to the configured finance provider.',{exact:true}).waitFor();
    assert.equal(await review.getByText(/Check report downloads/).count(),0);
    assert.ok((await review.innerText()).includes('across the deployment'));
    assert.ok(await review.evaluate(el => el.scrollWidth <= el.clientWidth));
  };
  const confirm = async (principal,method) => {
    await inspect(principal);
    const response = page.waitForResponse(res => res.url().includes('/api/permissions/') && res.request().method() === method);
    await review.getByRole('button',{name:'Confirm change'}).click();
    assert.equal((await response).status(),200);
    await review.waitFor({state:'hidden'});
  };
  await page.setViewportSize({width:375,height:812});
  await page.getByLabel('Role to review').selectOption('TeamLead');
  await search.fill(key);
  await toggle.waitFor({timeout:5000});
  assert.equal(await toggle.getAttribute('aria-pressed'),'false');
  assert.ok(await matrix.evaluate(el => el.scrollWidth <= el.clientWidth));
  await toggle.click();
  await inspect('TeamLead');
  await review.getByRole('button',{name:'Keep unchanged'}).click();
  await review.waitFor({state:'hidden'});
  assert.deepEqual(writes,[]);
  for (const pressed of [true,false]) {
    await toggle.click();
    await confirm('TeamLead','PATCH');
    await matrix.getByRole('button',{name:'TeamLead: '+key,pressed}).waitFor();
  }
  await search.clear();
  await page.setViewportSize({width:1280,height:860});
  await grant.selectOption(key);
  await page.getByRole('button',{name:'Grant',exact:true}).click();
  await confirm(target.id,'POST');
  await panel.getByText(key,{exact:true}).waitFor();
  const grantRow = page.getByRole('group',{name:'Extra grant '+key,exact:true});
  await grantRow.getByRole('button',{name:'Remove',exact:true}).click();
  await confirm(target.id,'DELETE');
  await panel.getByText('permissions.manage',{exact:true}).waitFor();
  assert.equal(await panel.getByText(key,{exact:true}).count(),0);
  page.off('request',record);
  assert.deepEqual(writes,['PATCH','PATCH','POST','DELETE']);
  console.log('Commercial permission review verified on mobile and desktop, including cancellation, defaults, extra access, removal and an unavailable opt-in.');
}

async function verifyReconciliationPreview(page, pool, target, panel, role, report) {
  const review=page.getByRole('dialog');
  const writes=[];
  const record=req=>{
    if(req.url().includes('/api/permissions/') && ['PATCH','POST','DELETE'].includes(req.method())) writes.push(req.method());
  };
  page.on('request',record);
  await role.selectOption('ProjectManager');
  await report.getByText('Included',{exact:true}).waitFor();
  await report.getByText('2 of 6',{exact:true}).waitFor();
  await report.getByText(/Adding the remaining views/).waitFor();
  await page.setViewportSize({width:375,height:812});
  await report.getByText('Missing view permissions').press('Enter');
  await report.getByText('Missing · commercial.invoice_export.view').waitFor();
  assert.ok(await report.evaluate(el=>el.scrollWidth<=el.clientWidth && el.getBoundingClientRect().right<=innerWidth));
  const dismiss=async()=>{
    await review.getByText(/Check report downloads/).waitFor();
    assert.ok(await review.evaluate(el=>el.scrollWidth<=el.clientWidth));
    await page.keyboard.press('Escape');
    await review.waitFor({state:'hidden'});
  };
  await page.getByLabel('Extra permission to grant').selectOption('commercial.invoice_export.view');
  await page.getByRole('button',{name:'Grant',exact:true}).click();
  await dismiss();
  await page.getByLabel('Role to review').selectOption('ProjectManager');
  await page.getByRole('button',{name:'ProjectManager: reports.export',exact:true}).click();
  await dismiss();
  await page.getByLabel('Role to review').selectOption('TeamLead');
  assert.deepEqual(writes,[]);
  // Only the disposable account receives these views. Export still depends on the selected role.
  const {rows}=await pool.query(
    'insert into user_permission_grants(user_id,permission_key) select $1,unnest($2::text[]) returning id',
    [target.id,['commercial.contracts.view','commercial.tm_billing.view','commercial.invoice_drafts.view','commercial.invoice_export.view']],
  );
  try {
    await panel.getByRole('button',{name:'Refresh preview'}).click();
    await report.getByText('6 of 6',{exact:true}).waitFor();
    await report.getByText(/together have the permissions for CSV downloads/).waitFor();
    assert.equal(await report.getByText('Missing view permissions').count(),0);
    await role.selectOption('Employee');
    await report.getByText('Absent',{exact:true}).waitFor();
    await report.getByText('6 of 6',{exact:true}).waitFor();
    await report.getByText(/CSV downloads require report export/).waitFor();
  } finally {
    await pool.query('delete from user_permission_grants where user_id=$1 and id=any($2::text[])',[target.id,rows.map(row=>row.id)]);
  }
  await page.setViewportSize({width:1280,height:860});
  await role.selectOption('Admin');
  await panel.getByText('permissions.manage',{exact:true}).waitFor();
  page.off('request',record);
  assert.deepEqual(writes,[]);
  console.log('Reconciliation preview verified role and individual permission combinations, mobile disclosure and cancellation without writes.');
}

await withCommercialDatabase(async({pool,databaseUrl})=>{
  await migrateCommercialDatabase(pool);
  await seedCommercialReferences(pool);
  const identities=await seedCommercialIdentities(pool);
  for(const suffix of ['existing','new']){
    const id=randomUUID();
    await pool.query("insert into users(id,username,email,status) values($1,$2,$3,'Active')",
      [id,'synthetic-unassigned-'+suffix,'unassigned-'+suffix+'@example.test']);
    await pool.query("insert into user_organization_scopes(user_id,organization_id,legal_entity_id,active) values($1,$2,$3,true)",
      [id,scope.organizationId,scope.legalEntityId]);
    if(suffix==='existing') await pool.query("insert into user_permission_grants(user_id,permission_key) values($1,'commercial.contracts.view')",[id]);
  }
  const target={id:randomUUID(),name:'synthetic-role-preview-target'};
  await pool.query("insert into users(id,username,email,status) values($1,$2,'role-preview@example.test','Active')",[target.id,target.name]);
  await pool.query("insert into user_roles(user_id,role_id) select $1,id from roles where name in ('Admin','Employee','ProjectManager')",[target.id]);
  await pool.query("insert into user_organization_scopes(user_id,organization_id,legal_entity_id,active) values($1,$2,$3,true)",[target.id,scope.organizationId,scope.legalEntityId]);
  const {rows:[grant]}=await pool.query(
    "insert into user_permission_grants(user_id,permission_key) values ($1,'commercial.clients.view') returning id",[target.id],
  );
  await pool.query("delete from role_permissions where role_name='TeamLead' and permission_key='commercial.clients.view'");
  await pool.query("insert into role_permissions(role_name,permission_key,enabled) values('Employee','commercial.fixed_fee_cost.view',true) on conflict(role_name,permission_key) do update set enabled=true");
  // The preview still reports an effective registered key if the registry stops allowing edits.
  await pool.query("update permission_definitions set protected=true where permission_key='commercial.fixed_fee_cost.view'");
  await withCommercialApi({databaseUrl,identities,serveStatic:true},async({baseUrl,request,tokenFor})=>{
    const who=await request('/api/auth/me');
    assert.equal(who.status,200);
    const browser=await chromium.launch({headless:true});
    const context=await browser.newContext();
    try {
      const user={...who.body,id:who.body.employeeRecordId||who.body.id,userName:who.body.username,role:who.body.activeRole,
        permissionRole:who.body.permissionRole||who.body.activeRole,name:who.body.name||who.body.username,availableRoles:who.body.roles};
      await context.addInitScript(({user,token,scope})=>{
        if(location.pathname==='/login') return;
        sessionStorage.setItem('workos_session',JSON.stringify(user));
        sessionStorage.setItem('workos_organization_scope',JSON.stringify(scope));
        sessionStorage.setItem('workos_api_token',token);
      },{user,token:tokenFor(identities.manager),scope});
      await verifyCurrentAccess({context, baseUrl, request, user:who.body});
      // Exercise native history with two actual application routes and the browser's own history index.
      const historyPage = await context.newPage();
      let ruleSaves = 0;
      historyPage.on('request', req => {
        if (new URL(req.url()).pathname === '/api/settings' && req.method() === 'POST') ruleSaves++;
      });
      try {
        await historyPage.goto(baseUrl + '/admin/organization-profile', {waitUntil:'domcontentloaded'});
        const primary = historyPage.getByRole('navigation',{name:'Primary'});
        await primary.getByRole('link',{name:'Governance Settings',exact:true}).click();
        const rule = historyPage.getByLabel('Over-allocation Trigger (%)',{exact:true});
        const review = historyPage.getByRole('dialog',{name:'Leave business rules?'});
        await rule.waitFor();
        const baseline = await rule.inputValue();
        await rule.fill('119');
        const previous = () => historyPage.evaluate(() => window.history.back());
        const forward = () => historyPage.evaluate(() => window.history.forward());
        await previous();
        await review.getByRole('button',{name:'Keep editing'}).click();
        await historyPage.waitForURL(baseUrl + '/admin');
        assert.equal(await rule.inputValue(),'119');
        await previous();
        await review.getByRole('button',{name:'Discard edits and leave'}).click();
        await historyPage.waitForURL(baseUrl + '/admin/organization-profile');
        await forward();
        await historyPage.waitForURL(baseUrl + '/admin');
        await rule.waitFor();
        assert.equal(await rule.inputValue(),baseline);
        await rule.fill('120');
        await historyPage.getByRole('link',{name:'Customize branding'}).click();
        await review.getByRole('button',{name:'Discard edits and leave'}).click();
        await historyPage.waitForURL(baseUrl + '/admin/organization-profile#branding');
        await previous();
        await historyPage.waitForURL(baseUrl + '/admin');
        await rule.waitFor();
        assert.equal(await rule.inputValue(),baseline);
        await rule.fill('121');
        await forward();
        await review.getByRole('button',{name:'Keep editing'}).click();
        await historyPage.waitForURL(baseUrl + '/admin');
        assert.equal(await rule.inputValue(),'121');
        await rule.fill(baseline);
        await forward();
        await historyPage.waitForURL(baseUrl + '/admin/organization-profile#branding');
        // Switch between both guarded workspaces through the actual application shell.
        let commercialWrites = 0;
        historyPage.on('request', req => {
          if (new URL(req.url()).pathname.startsWith('/api/v1/commercial-drafting/') && req.method() === 'POST') commercialWrites++;
        });
        await primary.getByRole('link',{name:'Commercial Drafting',exact:true}).click();
        await historyPage.getByRole('button',{name:'New purchase order',exact:true}).click();
        const localOrder = historyPage.getByLabel('Purchase order number', {exact:true});
        const commercialReview = historyPage.getByRole('dialog',{name:'Leave commercial drafting?'});
        await localOrder.fill('SYN-SHELL-ORDER');
        await primary.getByRole('link',{name:'Governance Settings',exact:true}).press('Enter');
        await commercialReview.getByRole('button',{name:'Keep editing'}).click();
        assert.equal(await localOrder.inputValue(),'SYN-SHELL-ORDER');
        await primary.getByRole('link',{name:'Governance Settings',exact:true}).click();
        await commercialReview.getByRole('button',{name:'Discard edits and leave'}).click();
        await rule.waitFor();
        await rule.fill('123');
        await previous();
        await review.getByRole('button',{name:'Discard edits and leave'}).click();
        await historyPage.getByRole('button',{name:'New purchase order',exact:true}).waitFor();
        assert.equal(await localOrder.count(),0);
        assert.equal(commercialWrites,0);
        assert.equal(ruleSaves,0,'leaving or cancelling navigation must not submit the rule form');
      } finally {
        await historyPage.close();
      }
      const page=await context.newPage();
      const pageErrors=[];
      page.on('pageerror',error=>pageErrors.push(error.message));
      // A workspace can finish loading before its configurable labels arrive.
      const labels=Promise.withResolvers();
      await page.route('**/api/organization-setup/terminology?includeBrand=1&includeReleases=1',async route=>{
        const response=await route.fetch();
        const current=await response.json();
        await labels.promise;
        await route.fulfill({response,json:{...current,terms:{...current.terms,regionalOwner:'area coordinator'}}});
      },{times:1});
      let refuseConfig=true;
      let configReads=0;
      await page.route('**/api/permissions/config',async route=>{
        configReads++;
        if (!refuseConfig) return route.continue();
        refuseConfig=false;
        await route.fulfill({status:503,json:{error:'Synthetic permission settings read unavailable.'}});
      });
      const targetPath='/api/permissions/users/'+target.id+'/preview';
      const started=Promise.withResolvers();
      const release=Promise.withResolvers();
      let held=false;
      await page.route('**/api/permissions/users/*/preview?*',async route=>{
        const url=new URL(route.request().url());
        if(url.pathname===targetPath&&url.searchParams.get('role')==='Admin'&&!held){
          held=true;started.resolve();await release.promise;
        }
        await route.continue();
      });
      try {
        await page.goto(baseUrl+'/admin',{waitUntil:'domcontentloaded'});
        const reload=page.getByRole('button',{name:'Reload Permission Settings',exact:true});
        await reload.waitFor();
        const threshold=page.getByLabel('Over-allocation Trigger (%)',{exact:true});
        await threshold.fill('117');
        labels.resolve();
        await page.getByRole('group',{name:'Choose catalog'}).getByRole('button',{name:/area coordinators/i}).waitFor();
        assert.equal(await threshold.inputValue(),'117','A late label update must preserve the business rule draft');
        assert.equal(configReads,1,'A label update must not silently retry a refused permissions read');
        const tools = page.getByRole('navigation',{name:'Administration tools'});
        const profile = tools.getByRole('link',{name:'Edit organization profile'});
        await profile.focus();
        await page.keyboard.press('Enter');
        const leaving = page.getByRole('dialog',{name:'Leave business rules?'});
        await leaving.waitFor();
        assert.equal(new URL(page.url()).pathname,'/admin','following a tool link must not silently discard unsaved rules');
        await page.keyboard.press('Escape');
        await leaving.waitFor({state:'hidden'});
        assert.equal(await threshold.inputValue(),'117');
        assert(await profile.evaluate(el => el === document.activeElement));
        const stay = leaving.getByRole('button',{name:'Keep editing'});
        const navigation = page.getByRole('navigation',{name:'Primary'});
        await navigation.getByRole('link',{name:'Organization Profile',exact:true}).click();
        await stay.click();
        const searchBox = page.getByRole('textbox',{name:'Search workspace'});
        await searchBox.fill('Planned Utilization');
        await searchBox.press('Enter');
        await stay.click();
        assert.equal(await threshold.inputValue(),'117');
        await page.setViewportSize({width:375,height:812});
        await page.getByRole('button',{name:'Open navigation'}).click();
        const drawer = page.getByRole('dialog',{name:'Workspace navigation'});
        await drawer.getByRole('link',{name:'Working Calendars'}).click();
        await leaving.waitFor();
        assert(await leaving.evaluate(el=>el.scrollWidth<=el.clientWidth && el.getBoundingClientRect().right<=innerWidth));
        await page.keyboard.press('Escape');
        await leaving.waitFor({state:'hidden'});
        await drawer.getByRole('button',{name:'Close navigation'}).click();
        await page.setViewportSize({width:1280,height:900});
        assert.equal(await threshold.inputValue(),'117');
        await reload.click();
        await page.getByRole('heading',{name:'Permission Settings',exact:true}).waitFor();
        await checkContractGuidance(page);
        await page.getByPlaceholder('Search user').fill(target.name);
        await page.getByRole('button',{name:new RegExp(target.name)}).click();
        await Promise.race([started.promise,new Promise((_,reject)=>setTimeout(()=>reject(new Error('Admin preview was not issued.')),8000).unref())]);
        const panel=page.getByRole('region',{name:'Access Preview'});
        const role=panel.getByLabel('Active role to preview');
        const report=panel.getByRole('region',{name:'T&M reconciliation permissions'});
        await role.selectOption('Employee');
        const adminOnly=panel.getByText('permissions.manage',{exact:true});
        await panel.getByText('commercial.clients.view',{exact:true}).waitFor({timeout:8000});
        await panel.getByText('commercial.fixed_fee_cost.view',{exact:true}).waitFor();
        await panel.getByText('View fixed-fee worker costs',{exact:true}).waitFor();
        assert.equal(await adminOnly.count(),0);
        const stale=page.waitForResponse(response=>{
          const url=new URL(response.url());
          return url.pathname===targetPath&&url.searchParams.get('role')==='Admin';
        });
        release.resolve();
        assert.equal((await stale).status(),200);
        await page.waitForLoadState('networkidle');
        assert.equal(await role.inputValue(),'Employee');
        await report.getByText('Absent',{exact:true}).waitFor();
        assert.equal(await adminOnly.count(),0);
        // A valid result for another account, role or scope must never appear
        // under the currently selected heading, even after a successful read.
        const retryPreview=panel.getByRole('button',{name:'Retry preview'});
        const previewPath='**'+targetPath+'?role=Admin';
        for (const [index,patch] of [
          {userId:randomUUID()}, {role:'Employee'}, {organizationId:'another-org'},
          {legalEntityId:'another-entity'}, {legalEntityId:undefined},
          {permissions:['permissions.manage','permissions.manage']},
          {permissions:['permissions.manage','unknown.permission']},
          {permissions:['permissions.manage',false]}, {permissions:'permissions.manage'},
        ].entries()){
          await page.route(previewPath,async route=>{
            const response=await route.fetch();
            assert.equal(response.status(),200);
            const actual=await response.json();
            await route.fulfill({response,json:{...actual,...patch}});
          },{times:1});
          if(!index) await role.selectOption('Admin');
          else await retryPreview.click();
          await adminOnly.or(retryPreview).first().waitFor();
          assert.equal(await adminOnly.count(),0,'Access preview must reject inconsistent result '+index);
          assert.equal(await report.count(),0);
          assert.equal(await panel.getByRole('listitem').count(),0);
          await panel.getByRole('alert').waitFor();
        }
        await retryPreview.click();
        await adminOnly.waitFor({timeout:8000});
        for(const value of [scope.organizationId,scope.legalEntityId,target.name])
          assert.ok((await panel.innerText()).includes(value),'Missing preview account or scope');
        const refreshPreview=panel.getByRole('button',{name:'Refresh preview'});
        const previewStarted=Promise.withResolvers(),finishPreview=Promise.withResolvers();
        await page.route(previewPath,async route=>{
          previewStarted.resolve();
          await finishPreview.promise;
          await route.abort('failed');
        },{times:1});
        try {
          await refreshPreview.click();
          await Promise.race([previewStarted.promise,new Promise((_,reject)=>setTimeout(()=>reject(new Error('Preview refresh missing')),8000).unref())]);
          assert.equal(await panel.getByRole('listitem').count(),0);
          await panel.getByText('Loading effective permissions…').waitFor();
          assert.equal(await report.count(),0);
        } finally {finishPreview.resolve();}
        await retryPreview.waitFor();
        assert.equal(await adminOnly.count(),0);
        assert.equal(await report.count(),0);
        await retryPreview.click();
        await adminOnly.waitFor();
        assert.equal(await threshold.inputValue(),'117');
        console.log('Access preview rejected wrong account, role, organization, legal entity and invalid keys. Interrupted refresh hid prior access and recovered by read only.');

        await verifyCommercialPermissionReview(page,target,panel);
        await verifyReconciliationPreview(page,pool,target,panel,role,report);
        const roleToggle=page.getByRole('button',{name:'TeamLead: commercial.clients.view',exact:true});
        assert.equal(await roleToggle.getAttribute('aria-pressed'),'false');
        let writes=0;
        page.on('request',req=>{
          if(req.url().includes('/api/permissions/') && ['PATCH','POST','DELETE'].includes(req.method())) writes++;
        });
        const review=page.getByRole('dialog');
        const confirm=async (action,account=false,organization=false)=>{
          await review.getByRole('heading',{name:action,exact:true}).waitFor();
          await review.getByText(organization?'audit.organization.view':'commercial.clients.view',{exact:true}).waitFor();
          await review.getByText(account?target.id:'TeamLead',{exact:true}).waitFor();
          if(account) await review.getByText(target.name,{exact:true}).waitFor();
          const description=await review.innerText();
          assert.ok(description.includes(scope.organizationId) && description.includes(scope.legalEntityId));
          assert.ok(description.includes(user.userName) && description.includes(user.role));
          assert.ok(description.includes(organization?'Legal entity access stays unchanged':'across the deployment'));
          await review.getByRole('button',{name:'Confirm change'}).click();
          await review.waitFor({state:'hidden'});
        };
        for (const permission of ['Admin: permissions.manage','TeamLead: permissions.manage','Admin: audit.organization.view','Admin: audit.deployment.view']) {
          assert.equal(await page.getByRole('button',{name:permission,exact:true}).isDisabled(),true);
        }
        await roleToggle.click();
        await review.waitFor();
        await page.keyboard.press('Escape');
        await review.waitFor({state:'hidden'});
        assert.equal(await roleToggle.evaluate(el=>el===document.activeElement),true);
        await page.setViewportSize({width:375,height:812});
        await page.getByRole('combobox',{name:'Module',exact:true}).selectOption('Commercial');
        await page.getByLabel('Role to review').selectOption('TeamLead');
        const search=page.getByRole('searchbox',{name:'Search permissions'});
        await search.fill('permission-with-no-matches');
        await page.getByText('No permissions match this module and search.').waitFor();
        await search.fill('commercial.clients.view');
        const matrix=page.getByRole('region',{name:'Role permission matrix'});
        assert.equal(await matrix.getByRole('button').count(),1);
        assert.ok(await matrix.evaluate(el=>el.scrollWidth<=el.clientWidth));
        const checkWidth=()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth &&
          [...document.querySelectorAll('dialog[open]')].every(d=>d.scrollWidth<=d.clientWidth));
        await roleToggle.click();
        await review.waitFor();
        assert.equal(await checkWidth(),true);
        await review.getByRole('button',{name:'Keep unchanged'}).click();
        await review.waitFor({state:'hidden'});
        assert.equal(writes,0);
        await page.getByRole('combobox',{name:'Module',exact:true}).selectOption('All');
        await page.setViewportSize({width:1280,height:860});
        await search.clear();
        const roleUpdated=page.waitForResponse(response =>
          response.url().endsWith('/api/permissions/roles/TeamLead') && response.request().method()==='PATCH');
        await roleToggle.click();
        await confirm('Enable role permission');
        assert.equal((await roleUpdated).status(),200);
        await page.getByRole('button',{name:'TeamLead: commercial.clients.view',pressed:true}).waitFor();
        const roleHistory=async ()=> (await pool.query(
          "select (new_value->>'enabled')::boolean enabled from permission_change_history where role_name='TeamLead' and permission_key='commercial.clients.view' order by created_at,id",
        )).rows;
        assert.deepEqual(await roleHistory(),[{enabled:true}]);
        let roleWrites=0;
        await page.route('**/api/permissions/roles/TeamLead',async route=>{
          if(route.request().method()!=='PATCH') return route.continue();
          roleWrites++;
          assert.equal((await route.fetch()).status(),200);
          await route.abort('connectionreset');
        });
        await roleToggle.click();
        await confirm('Disable role permission');
        await page.getByRole('button',{name:'TeamLead: commercial.clients.view',pressed:false}).waitFor();
        assert.deepEqual(await roleHistory(),[{enabled:true},{enabled:false}]);
        assert.equal(roleWrites,1);

        const grantPath='**/api/permissions/user-grants/'+grant.id;
        let revokes=0;
        await page.route(grantPath,async route=>{
          if(route.request().method()!=='DELETE') return route.continue();
          revokes++;
          if(revokes===1) {
            await route.fulfill({status:403,json:{error:'Synthetic permission removal refused.'}});
          } else {
            assert.equal((await route.fetch()).status(),200);
            refuseConfig=true;
            await route.abort('connectionreset');
          }
        });
        await page.getByPlaceholder('Search user').fill(target.name);
        await page.getByRole('button',{name:new RegExp(target.name)}).click();
        const remove=page.getByRole('button',{name:'Remove',exact:true});
        const refusal=page.waitForResponse(response=>response.url().endsWith('/user-grants/'+grant.id));
        await remove.click();
        await confirm('Remove extra permission',true);
        assert.equal((await refusal).status(),403);
        await page.getByRole('button',{name:'Remove',exact:true,disabled:false}).waitFor();
        assert.equal((await pool.query('select id from user_permission_grants where id=$1',[grant.id])).rowCount,1);

        await remove.click();
        await confirm('Remove extra permission',true);
        await reload.waitFor();
        assert.equal(await remove.count(),0);
        assert.equal((await pool.query('select id from user_permission_grants where id=$1',[grant.id])).rowCount,0);
        await reload.click();
        await page.getByText('No user-specific grants.',{exact:true}).waitFor();
        assert.equal(revokes,2);
        assert.equal((await pool.query(
          "select count(*)::int n from permission_change_history where change_type='UserGrantRevoked' and user_id=$1 and permission_key='commercial.clients.view'",[target.id],
        )).rows[0].n,1);
        await page.getByLabel('Extra permission to grant').selectOption('commercial.clients.view');
        const granted=page.waitForResponse(response =>
          response.url().endsWith('/api/permissions/user-grants') && response.request().method()==='POST');
        await page.getByRole('button',{name:'Grant',exact:true}).click();
        await confirm('Grant extra permission',true);
        const grantedReply=await granted;
        assert.equal(grantedReply.status(),200);
        assert.notEqual((await grantedReply.json()).id,grant.id);
        await remove.waitFor();
        const auditors=page.getByRole('region',{name:'Organization audit access'});
        const selectAuditor=auditors.getByLabel('Select user for organization audit access');
        await selectAuditor.selectOption(target.id);
        await page.setViewportSize({width:375,height:812});
        await auditors.getByRole('button',{name:'Designate auditor'}).click();
        await review.waitFor();
        assert.equal(await checkWidth(),true);
        await confirm('Designate organization auditor',true,true);
        const revoke=auditors.getByRole('button',{name:'Revoke',exact:true});
        await revoke.waitFor();
        const readAudit=async()=> (await pool.query(
          'select id from organization_audit_grants where user_id=$1 and organization_id=$2',[target.id,scope.organizationId],
        )).rows;
        const [designation]=await readAudit();
        assert.ok(designation?.id);
        let rejectRead=false;
        await page.route('**/api/permissions/organization-audit-grants',async route=>{
          if(!rejectRead) return route.continue();
          rejectRead=false;
          await route.fulfill({status:200,json:{organizationId:randomUUID(),eligibleUsers:[],grants:[]}});
        });
        await page.route('**/api/permissions/organization-audit-grants/'+designation.id,async route=>{
          assert.equal(route.request().method(),'DELETE');
          assert.equal((await route.fetch()).status(),200);
          rejectRead=true;
          await route.abort('connectionreset');
        });
        await revoke.click();
        await confirm('Revoke organization auditor',true,true);
        await auditors.getByRole('alert').filter({hasText:'could not be verified for this scope'}).waitFor();
        assert.equal(await selectAuditor.count(),0);
        assert.deepEqual(await readAudit(),[]);
        await auditors.getByRole('button',{name:'Reload organization auditors'}).click();
        await auditors.getByText('No users are designated for this organization.').waitFor();
        assert.equal(writes,7);

        await page.setViewportSize({width:1280,height:860});
        await roleToggle.click();
        await review.waitFor();
        await page.evaluate(()=>window.dispatchEvent(new Event('workos:organization-scope-switch-requested')));
        await review.waitFor({state:'hidden'});
        assert.equal(writes,7);
        await page.reload({waitUntil:'domcontentloaded'});
        await roleToggle.click();
        await review.waitFor();
        await page.evaluate(()=>{
          const session=JSON.parse(sessionStorage.getItem('workos_session'));
          sessionStorage.setItem('workos_session',JSON.stringify({...session,role:'Employee'}));
        });
        await review.getByRole('button',{name:'Confirm change'}).click();
        await page.getByText(/Your session or scope changed/).waitFor();
        assert.equal(writes,7);
        assert.deepEqual(await roleHistory(),[{enabled:true},{enabled:false}]);

        await page.reload({waitUntil:'domcontentloaded'});
        const replaced=randomUUID();
        await page.route('**/api/permissions/roles/TeamLead',async route=>{
          await page.evaluate(value=>sessionStorage.setItem('workos_api_token',value),replaced);
          await route.fulfill({status:401,json:{error:'Synthetic previous session expired.'}});
        });
        await roleToggle.click();
        await confirm('Enable role permission');
        await page.getByText(/Your session or scope changed/).waitFor();
        assert.equal(await page.evaluate(()=>sessionStorage.getItem('workos_api_token')),replaced);
        assert.equal(writes,8);
        assert.equal(await page.getByText('Synthetic previous session expired.').count(),0);

        await page.reload({waitUntil:'domcontentloaded'});
        await page.route('**/login',route=>route.fulfill({status:200,contentType:'text/html',body:'Synthetic sign-in'}));
        await page.route('**/api/permissions/roles/TeamLead',route=>
          route.fulfill({status:401,json:{error:'Synthetic current session expired.'}}));
        await roleToggle.click();
        await review.getByRole('button',{name:'Confirm change'}).click();
        await page.waitForURL(baseUrl+'/login');
        assert.equal(await page.evaluate(()=>sessionStorage.getItem('workos_api_token')),null);
        assert.equal(await page.evaluate(()=>sessionStorage.getItem('workos_organization_scope')),null);
        assert.equal(writes,9);
        assert.deepEqual(await roleHistory(),[{enabled:true},{enabled:false}]);
        assert.deepEqual(pageErrors,[]);
        console.log('Permission preview roles, delayed responses, sparse role saves, interrupted acknowledgements, grant recovery, reviewed organization auditors, dismissal, stale sessions and current session expiry passed.');
      } finally {
        labels.resolve();
        release.resolve();
      }
    } finally {
      await browser.close();
    }
  });
});
