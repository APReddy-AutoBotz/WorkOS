import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {runMigrations} from '../server/migration-runner.mjs';
import {retentionCategories,retentionReview} from '../shared/retention-policy.mjs';
import {assertReleaseGrantUpgrade,expectedMigrationsFrom,retentionPermissionDefinitions,retentionPermissionKeys,workReopenPermissionDefinition,chargeReportPermissionDefinitions,chargeReportPermissionKeys,milestoneEarnedPermissionDefinitions,milestoneEarnedPermissionKeys} from './support/expected-migrations.mjs';
import {startFixtureServer} from './support/compiled-fixture-server.mjs';
import {commercialFixture as f,migrateCommercialDatabase,seedCommercialIdentities,seedCommercialReferences,
  withCommercialApi,withCommercialDatabase,withCommercialMigrationsThrough} from './support/commercial-drafting-test.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const endpoint='/api/v1/retention-policies';
const blank=(days=null)=>Object.fromEntries(retentionCategories.map(key=>[key,{days,holdReference:null}]));
const body=(expectedRevision,rules,reason='Synthetic buyer policy decision')=>({requestId:randomUUID(),expectedRevision,rules,reason});
const expect=(response,status)=>{assert.equal(response.status,status,JSON.stringify(response.body));return response.body;};

assert.equal(retentionReview('2028-03-01',blank(1),null).audit.olderThan,'2028-02-29');
assert.equal(retentionReview('2028-03-01',null,null).audit.status,'Unconfigured');

await withCommercialDatabase(async({pool,databaseUrl})=>{
  await withCommercialMigrationsThrough(224,rootDir=>runMigrations({pool,rootDir,logger:{log(){}}}));
  await seedCommercialReferences(pool);
  const identities=await seedCommercialIdentities(pool);
  const {manager,reader,denied}=identities;
  const legacyId=randomUUID();
  await pool.query("insert into audit_logs(id,user_id,user_name,user_role,source,module,action,details) values($1,'system','system','system','System','Platform','Synthetic retained audit','Retained before retention migration')",[legacyId]);
  await pool.query('insert into user_organization_scopes(user_id,organization_id,legal_entity_id,active) values($1,$2,$3,true)',
    [manager.id,f.organizationId,f.otherLegalEntityId]);
  const snapshot = async table => (await pool.query('select to_jsonb(t) as row from '+table+' t order by to_jsonb(t)::text'))
    .rows.map(({row}) => row);
  const beforeGrants = await snapshot('role_permissions');
  const beforeDefinitions = await snapshot('permission_definitions');
  assert.deepEqual((await migrateCommercialDatabase(pool)).applied,expectedMigrationsFrom('225_wos03_retention_policy_versions'));
  assert.deepEqual((await migrateCommercialDatabase(pool)).applied,[]);
  assertReleaseGrantUpgrade(beforeGrants,await snapshot('role_permissions'),retentionPermissionKeys);
  const definitions = await snapshot('permission_definitions');
  const isRetention = row => retentionPermissionKeys.includes(row.permission_key);
  const otherDefinitions = [workReopenPermissionDefinition, ...chargeReportPermissionDefinitions, ...milestoneEarnedPermissionDefinitions];
  for (const expected of otherDefinitions) {
    const {created_at, ...definition} = definitions.find(row => row.permission_key === expected.permission_key);
    assert.ok(Number.isFinite(Date.parse(created_at)));
    assert.deepEqual(definition, expected);
  }
  assert.deepEqual(definitions.filter(row => !isRetention(row) &&
    !otherDefinitions.some(definition => definition.permission_key === row.permission_key)), beforeDefinitions);
  assert.equal((await pool.query('select 1 from user_permission_grants where permission_key=any($1::text[])',
    [[...chargeReportPermissionKeys, ...milestoneEarnedPermissionKeys]])).rowCount, 0);
  assert.deepEqual(definitions.filter(isRetention).map(({created_at,...definition}) => {
    assert.ok(Number.isFinite(Date.parse(created_at)));
    return definition;
  }).sort((a,b) => a.permission_key.localeCompare(b.permission_key)),
  [...retentionPermissionDefinitions].sort((a,b) => a.permission_key.localeCompare(b.permission_key)));
  await pool.query("insert into user_permission_grants(user_id,permission_key) values($1,'retention.manage')",[reader.id]);
  const entityB={organizationId:f.organizationId,legalEntityId:f.otherLegalEntityId};
  await withCommercialApi({databaseUrl,identities,timeZone:'America/Los_Angeles',onServerError:s=>process.stderr.write(s)},async({request,baseUrl,tokenFor})=>{
    const get=(level,options)=>request(endpoint+'/'+level,options);
    const put=(level,input,options)=>request(endpoint+'/'+level,{method:'PUT',body:input,...options});
    expect(await get('deployment',{identity:denied}),403);
    expect(await get('entity',{identity:denied}),403);
    expect(await get('entity',{identity:reader,scope:entityB}),403);
    expect(await get('deployment',{identity:reader}),403);
    expect(await get('entity',{identity:reader,scope:{organizationId:f.otherOrganizationId,legalEntityId:f.foreignLegalEntityId}}),403);
    expect(await put('deployment',body(0,blank(90)),{identity:reader}),403);
    expect(await get('bad-level'),404);
    const initial=expect(await get('entity'),200);
    assert.equal(initial.policy,null);
    assert.equal(initial.review.audit.status,'Unconfigured');

    const baselineRules=blank(30);
    baselineRules.audit.days=null;
    baselineRules.integrations={days:45,holdReference:'Synthetic record hold D-001'};
    const baselineInput=body(0,baselineRules);
    const baseline=expect(await put('deployment',baselineInput),201);
    assert.equal(baseline.revision,1);
    assert.deepEqual(expect(await put('deployment',baselineInput),200),baseline);
    assert.equal((expect(await get('entity',{identity:reader}),200)).review.integrations.status,'Held');
    assert.equal(JSON.stringify((await get('entity',{identity:reader})).body).includes('D-001'),false);

    const entityRules=blank(10);
    entityRules.work.days=100;
    entityRules.notifications.holdReference='Synthetic record hold E-002';
    const entityInput=body(0,entityRules);
    expect(await put('entity',{...entityInput,rules:{...entityRules,exports:{days:0,holdReference:null}}},{identity:reader}),400);
    expect(await put('entity',{...entityInput,organizationId:'borrowed-scope'},{identity:reader}),400);
    expect(await put('entity',entityInput,{identity:reader,scope:entityB}),403);
    const local=expect(await put('entity',entityInput,{identity:reader}),201);
    assert.equal(local.actorId,reader.id);
    const {review,asOf,inheritedRevision}=expect(await get('entity',{identity:reader}),200);
    assert.equal(inheritedRevision,1);
    assert.equal(review.work.days,100);
    assert.equal(review.exports.days,30);
    assert.equal(review.audit.status,'Indefinite');
    assert.equal(review.integrations.status,'Held');
    assert.equal(review.notifications.status,'Held');
    assert.equal(asOf,new Date().toISOString().slice(0,10));
    assert.match(review.work.olderThan,/^\d{4}-\d{2}-\d{2}$/);
    assert.equal((expect(await get('entity',{scope:entityB}),200)).policy,null);
    expect(await put('entity',{...entityInput,reason:'Changed replay evidence'},{identity:reader}),409);

    const proposals=[body(1,{...entityRules,work:{days:101,holdReference:null}},'Synthetic competing policy A'),
      body(1,{...entityRules,work:{days:102,holdReference:null}},'Synthetic competing policy B')];
    const results=await Promise.all(proposals.map(proposal=>put('entity',proposal,{identity:reader})));
    assert.deepEqual(results.map(result=>result.status).sort(),[201,409]);
    const latest=results.find(result=>result.status===201).body;
    assert.equal(latest.revision,2);
    assert.deepEqual(expect(await put('entity',entityInput,{identity:reader}),200),local);
    expect(await put('deployment',body(1,{...baselineRules,integrations:{days:45,holdReference:null}},'Synthetic buyer release of D-001')),201);
    const relaxed=expect(await get('entity'),200).review;
    assert.equal(relaxed.integrations.status,'Review');
    assert.equal(relaxed.notifications.status,'Held');

    await pool.query("create function synthetic_remove_retention_audit_rules() returns trigger language plpgsql as $$ begin new.new_value:=new.new_value - 'rules'; return new; end $$");
    await pool.query("create trigger synthetic_refuse_retention_audit before insert on audit_logs for each row when (new.module='Retention Policy') execute function synthetic_remove_retention_audit_rules()");
    try {
      assert.equal(expect(await put('entity',body(2,entityRules),{identity:reader}),409).error.code,'RETENTION_AUDIT_UNAVAILABLE');
    } finally {
      await pool.query('drop trigger synthetic_refuse_retention_audit on audit_logs');
      await pool.query('drop function synthetic_remove_retention_audit_rules()');
    }
    const current=expect(await get('entity'),200);
    assert.equal(current.policy.id,latest.id);
    assert.deepEqual(current.history.map(revision=>revision.revision),[2,1]);
    assert.equal((await pool.query('select count(*)::int n from retention_policy_versions')).rows[0].n,4);
    assert.equal((await pool.query('select count(*)::int n from audit_logs where id=$1',[legacyId])).rows[0].n,1);
    const {rows:audit}=await pool.query("select entity_id,user_id,organization_id,legal_entity_id,old_value,new_value,reason,operation_id from audit_logs where module='Retention Policy'");
    assert.equal(audit.length,4);
    const scopedAudit=audit.find(row=>row.entity_id===latest.id);
    assert.deepEqual([scopedAudit.user_id,scopedAudit.organization_id,scopedAudit.legal_entity_id],[reader.id,f.organizationId,f.legalEntityId]);
    assert.deepEqual(scopedAudit.old_value,{revision:1,rules:entityRules});
    assert.deepEqual(scopedAudit.new_value,{revision:2,rules:latest.rules});
    assert.equal(scopedAudit.reason,latest.reason);
    assert(scopedAudit.operation_id);
    assert.equal(audit.find(row=>row.entity_id===baseline.id).organization_id,null);
    await assert.rejects(pool.query('delete from retention_policy_versions where id=$1',[local.id]),/immutable/);

    await pool.query("delete from user_permission_grants where user_id=$1 and permission_key='retention.manage'",[reader.id]);
    expect(await get('entity',{identity:reader}),403);
    expect(await put('entity',entityInput,{identity:reader}),403);

    const fixture=await startFixtureServer({root,fixtures:['retention-policy'],apiUrl:baseUrl});
    let browser;
    try {
      browser=await chromium.launch({headless:true,...(process.env.WORKOS_CHROMIUM_PATH?{executablePath:process.env.WORKOS_CHROMIUM_PATH}:{})});
      const page=await browser.newPage();
      page.setDefaultTimeout(25_000);
      await page.addInitScript(({user,scope,token})=>{
        sessionStorage.setItem('workos_session',JSON.stringify(user));
        sessionStorage.setItem('workos_organization_scope',JSON.stringify(scope));
        sessionStorage.setItem('workos_api_token',token);
      },{scope:entityB,token:tokenFor(manager),user:{id:manager.id,userName:manager.username,name:'Synthetic retention administrator',
        role:'Admin',permissionRole:'Admin',availableRoles:['Admin'],permissions:['retention.manage','retention.deployment.manage']}});
      await page.goto(fixture.url+'/tests/fixtures/retention-policy.html');
      await page.getByText('This scope has no published retention policy.',{exact:true}).waitFor();
      await page.getByLabel('Work records minimum days').fill('125');
      await page.getByLabel('Buyer decision reference and reason').fill('Synthetic browser publication');
      await page.route('**/api/v1/retention-policies/entity',async route=>{
        if (route.request().method()!=='PUT') return route.continue();
        const response=await route.fetch();
        assert.equal(response.status(),201,await response.text());
        await route.abort();
      },{times:1});
      await page.getByRole('button',{name:'Publish retention policy',exact:true}).click();
      await page.getByRole('button',{name:'Retry the same publication',exact:true}).click();
      await page.getByText('Retention policy revision 1 published.',{exact:true}).waitFor();
      await page.getByText('Published revision 1',{exact:true}).waitFor();
      await page.getByLabel('Policy scope').selectOption('deployment');
      await page.getByText('Published revision 2',{exact:true}).waitFor();
      assert.equal(await page.getByLabel('Work records minimum days').inputValue(),'30');
      const unscopedRead=page.waitForResponse(response=>response.request().method()==='GET'
        && response.url().endsWith('/retention-policies/deployment') && !response.request().headers()['x-legal-entity-id']);
      await page.evaluate(()=>{
        sessionStorage.removeItem('workos_organization_scope');
        window.dispatchEvent(new Event('workos:organization-scope-changed'));
      });
      const unscopedResponse=await unscopedRead;
      assert.equal(unscopedResponse.status(),200,await unscopedResponse.text());
      await page.getByText('Published revision 2',{exact:true}).waitFor();
      const browserReceipt=expect(await get('entity',{scope:entityB}),200);
      assert.equal(browserReceipt.history.length,1);
      assert.equal(browserReceipt.review.work.days,125);
    } finally {
      await browser?.close();
      await fixture.close();
    }
  });
});
console.log('Retention policy passed populated upgrade, scope and access, UTC cutoffs, legal holds, audit rollback, concurrent publication and Chromium receipt recovery.');
