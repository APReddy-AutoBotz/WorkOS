import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright';
import {
  commercialFixture as scope, migrateCommercialDatabase, seedCommercialIdentities,
  seedCommercialReferences, withCommercialApi, withCommercialDatabase,
} from './support/commercial-drafting-test.mjs';

await withCommercialDatabase(async({pool,databaseUrl})=>{
  await migrateCommercialDatabase(pool);
  await seedCommercialReferences(pool);
  const identities=await seedCommercialIdentities(pool);
  const target={id:randomUUID(),name:'synthetic-role-preview-target'};
  await pool.query("insert into users(id,username,email,status) values($1,$2,'role-preview@example.test','Active')",[target.id,target.name]);
  await pool.query("insert into user_roles(user_id,role_id) select $1,id from roles where name in ('Admin','Employee')",[target.id]);
  await pool.query("insert into user_organization_scopes(user_id,organization_id,legal_entity_id,active) values($1,$2,$3,true)",[target.id,scope.organizationId,scope.legalEntityId]);
  const {rows:[grant]}=await pool.query(
    "insert into user_permission_grants(user_id,permission_key) values ($1,'commercial.clients.view') returning id",[target.id],
  );
  await pool.query("delete from role_permissions where role_name='TeamLead' and permission_key='commercial.clients.view'");
  await withCommercialApi({databaseUrl,identities,serveStatic:true},async({baseUrl,request,tokenFor})=>{
    const who=await request('/api/auth/me');
    assert.equal(who.status,200);
    const browser=await chromium.launch({headless:true});
    const context=await browser.newContext();
    try {
      const user={...who.body,id:who.body.employeeRecordId||who.body.id,userName:who.body.username,role:who.body.activeRole,
        permissionRole:who.body.permissionRole||who.body.activeRole,name:who.body.name||who.body.username,availableRoles:who.body.roles};
      await context.addInitScript(({user,token,scope})=>{
        sessionStorage.setItem('workos_session',JSON.stringify(user));
        sessionStorage.setItem('workos_organization_scope',JSON.stringify(scope));
        sessionStorage.setItem('workos_api_token',token);
      },{user,token:tokenFor(identities.manager),scope});
      const page=await context.newPage();
      const pageErrors=[];
      page.on('pageerror',error=>pageErrors.push(error.message));
      let refuseConfig=true;
      await page.route('**/api/permissions/config',async route=>{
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
        await reload.click();
        await page.getByRole('heading',{name:'Permission Settings',exact:true}).waitFor();
        await page.getByPlaceholder('Search user').fill(target.name);
        await page.getByRole('button',{name:new RegExp(target.name)}).click();
        await Promise.race([started.promise,new Promise((_,reject)=>setTimeout(()=>reject(new Error('Admin preview was not issued.')),8000).unref())]);
        const panel=page.getByRole('region',{name:'Access Preview'});
        const role=panel.getByLabel('Active role to preview');
        await role.selectOption('Employee');
        const adminOnly=panel.getByText('permissions.manage',{exact:true});
        await panel.getByText('commercial.clients.view',{exact:true}).waitFor();
        assert.equal(await adminOnly.count(),0);
        const stale=page.waitForResponse(response=>{
          const url=new URL(response.url());
          return url.pathname===targetPath&&url.searchParams.get('role')==='Admin';
        });
        release.resolve();
        assert.equal((await stale).status(),200);
        await page.waitForLoadState('networkidle');
        assert.equal(await role.inputValue(),'Employee');
        assert.equal(await adminOnly.count(),0);
        await role.selectOption('Admin');
        await adminOnly.waitFor();

        const roleToggle=page.getByRole('button',{name:'TeamLead: commercial.clients.view',exact:true});
        assert.equal(await roleToggle.getAttribute('aria-pressed'),'false');
        const roleUpdated=page.waitForResponse(response =>
          response.url().endsWith('/api/permissions/roles/TeamLead') && response.request().method()==='PATCH');
        await roleToggle.click();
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
        assert.equal((await refusal).status(),403);
        await page.getByRole('button',{name:'Remove',exact:true,disabled:false}).waitFor();
        assert.equal((await pool.query('select id from user_permission_grants where id=$1',[grant.id])).rowCount,1);

        await remove.click();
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
        const grantedReply=await granted;
        assert.equal(grantedReply.status(),200);
        assert.notEqual((await grantedReply.json()).id,grant.id);
        await remove.waitFor();
        assert.deepEqual(pageErrors,[]);
        console.log('Permission preview roles, delayed responses, sparse role saves, interrupted acknowledgements and grant recovery passed.');
      } finally {
        release.resolve();
      }
    } finally {
      await browser.close();
    }
  });
});
