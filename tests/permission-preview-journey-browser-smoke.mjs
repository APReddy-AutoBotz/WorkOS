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
  await pool.query("insert into user_permission_grants(user_id,permission_key) values ($1,'commercial.clients.view')",[target.id]);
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
        assert.deepEqual(pageErrors,[]);
        console.log('PASS: compiled Access Preview displayed Employee grants, discarded the delayed Admin response, then displayed Admin permissions only after selecting Admin.');
      } finally {
        release.resolve();
      }
    } finally {
      await browser.close();
    }
  });
});
