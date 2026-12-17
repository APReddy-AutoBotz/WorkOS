import assert from 'node:assert/strict';
import {startFixtureServer} from './support/compiled-fixture-server.mjs';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {runMigrations} from '../server/migration-runner.mjs';
import {
  commercialFixture as fixture, migrateCommercialDatabase, seedCommercialIdentities, seedCommercialReferences,
  withCommercialApi, withCommercialDatabase, withCommercialMigrationsThrough,
} from './support/commercial-drafting-test.mjs';

const path = '/api/organization-setup/exchange-rates';
const on = '2026-04-15';
const query = '?fromCurrency=EUR&rateOn='+on;
const requestBody = {
  fromCurrency:'EUR',rateOn:on,expectedId:null,requestId:randomUUID(),rate:'1.005000000000',
  sourceReference:'Synthetic treasury rate bulletin',reason:'Configure the test rate',
};

await withCommercialDatabase(async ({pool,databaseUrl}) => {
  await migrateCommercialDatabase(pool);
  await seedCommercialReferences(pool);
  const identities = await seedCommercialIdentities(pool);
  await pool.query("insert into role_permissions(role_name,permission_key,enabled) values ('Admin','settings.manage',true) "
    +"on conflict(role_name,permission_key) do update set enabled=true");
  const another = {organizationId:fixture.organizationId,legalEntityId:fixture.otherLegalEntityId};
  await withCommercialApi({databaseUrl,identities},async ({request,baseUrl,tokenFor}) => {
    const put = (body,options) => request(path,{method:'PUT',body,...options});
    const preview = (expectedId,overrides={}) => request(path+'/preview',{method:'POST',body:{
      fromCurrency:'EUR',rateOn:on,expectedId,amount:'1',precision:2,rounding:'HALF_UP',...overrides,
    }});
    assert.equal((await request(path+query,{authenticated:false})).status,401);
    assert.equal((await request(path+query,{identity:identities.reader})).status,403);
    assert.equal((await put(requestBody,{identity:identities.reader})).status,403);
    assert.equal((await request(path+query,{scope:another})).status,403);
    assert.deepEqual((await request(path+query)).body,{baseCurrency:'USD',versions:[]});
    for (const body of [{...requestBody,rate:'0.000'}, {...requestBody,rate:1.005},
      {...requestBody,rate:'1.0000000000001'}, {...requestBody,rateOn:'2026-02-30'},
      {...requestBody,fromCurrency:'USD'}, {...requestBody,legalEntityId:fixture.otherLegalEntityId}]) {
      assert.equal((await put(body)).status,400,JSON.stringify(body));
    }
    const inspection=await request(path+query+'&view=inspection');
    assert.deepEqual(inspection.body,{
      organizationId:fixture.organizationId,legalEntityId:fixture.legalEntityId,
      fromCurrency:'EUR',rateOn:on,baseCurrency:'USD',versions:[],
    });
    assert.equal((await request(path+query+'&view=inspection',{scope:another})).status,403);
    assert.equal((await request(path+query+'&view=other')).status,400);
    assert.equal((await put({...requestBody,toCurrency:'USD'})).status,400);
    assert.equal((await put({...requestBody,expectedBaseCurrency:'GBP'})).status,409);
    assert.equal((await put({...requestBody,expectedBaseCurrency:'usd'})).status,400);
    assert.deepEqual((await request(path+query)).body.versions,[]);
    const created = await put({...requestBody,expectedBaseCurrency:inspection.body.baseCurrency});
    assert.equal(created.status,201,JSON.stringify(created.body));
    const first = created.body.rate;
    assert.equal(first.revision,1);
    assert.equal(first.fromCurrency,'EUR');
    assert.equal(first.toCurrency,'USD');
    assert.equal(first.rate,requestBody.rate);
    assert.equal(created.response.headers.get('cache-control'),'no-store');
    assert.equal((await put(requestBody)).status,200);
    assert.equal((await put({...requestBody,expectedBaseCurrency:'GBP'})).status,409);
    assert.deepEqual((await put({...requestBody,expectedBaseCurrency:'USD'})).body.rate,first);
    assert.equal((await put({...requestBody,requestId:randomUUID(),expectedBaseCurrency:'GBP',expectedId:first.id})).status,409);
    assert.equal((await put({...requestBody,reason:'Different command'})).status,409);
    assert.equal((await preview(first.id)).body.convertedAmount,'1.01');
    assert.equal((await preview(first.id,{rounding:'HALF_EVEN'})).body.convertedAmount,'1.00');
    assert.equal((await preview(first.id,{amount:'-1'})).body.convertedAmount,'-1.01');
    assert.equal((await preview(first.id,{amount:'1.5',precision:4,rounding:'DOWN'})).body.convertedAmount,'1.5075');
    assert.equal((await preview(first.id,{amount:'9007199254740993',precision:4})).body.convertedAmount,'9052235251014697.9650');
    assert.equal((await preview(first.id,{rateOn:'2026-04-16'})).status,409);
    assert.equal((await preview(first.id,{fromCurrency:'GBP'})).status,409);
    assert.equal((await preview(first.id,{precision:5})).status,400);

    const updates = ['1.111','1.222'].map(rate => ({
      ...requestBody,rate,expectedId:first.id,requestId:randomUUID(),reason:'Correct the test rate',
    }));
    const results = await Promise.all(updates.map(body => put(body)));
    assert.deepEqual(results.map(result => result.status).sort(),[201,409]);
    const index = results.findIndex(result => result.status===201);
    const second = results[index].body.rate;
    assert.equal(second.revision,2);
    assert.deepEqual((await put(updates[index])).body.rate,second);
    assert.equal((await preview(first.id)).status,409);

    await pool.query('insert into user_organization_scopes(user_id,organization_id,legal_entity_id,active) values ($1,$2,$3,true)',
      [identities.manager.id,another.organizationId,another.legalEntityId]);
    assert.deepEqual((await request(path+query,{scope:another})).body,{baseCurrency:'USD',versions:[]});
    const scoped = await request('/api/v1/organization-setup/exchange-rates'+query);
    assert.deepEqual(scoped.body.versions,[second,first]);
    const updated=await request(path+query+'&view=inspection');
    assert.deepEqual(updated.body.versions,[second,first]);
    assert.equal(updated.body.baseCurrency,'USD');
    assert.equal((await request(path+query+'&view=inspection',{scope:another})).body.legalEntityId,another.legalEntityId);
    assert.equal(scoped.response.headers.get('cache-control'),'no-store');

    const refused = {...requestBody,rateOn:'2026-04-16',requestId:randomUUID()};
    await pool.query("alter table audit_logs add constraint reject_synthetic_exchange_audit check (entity_type<>'Exchange Rate') not valid");
    try {
      assert.equal((await put(refused)).status,500);
      assert.equal((await pool.query('select id from commercial_exchange_rate_versions where request_id=$1',[refused.requestId])).rowCount,0);
    } finally {
      await pool.query('alter table audit_logs drop constraint reject_synthetic_exchange_audit');
    }
    const audit = await pool.query("select entity_id,active_role,new_value from audit_logs where entity_type='Exchange Rate' order by created_at");
    assert.deepEqual(audit.rows.map(row => row.entity_id),[first.id,second.id]);
    assert.ok(audit.rows.every(row => row.active_role==='Admin'));
    assert.deepEqual(audit.rows.map(row => row.new_value),[{rateVersionId:first.id},{rateVersionId:second.id}]);
    await assert.rejects(pool.query('update commercial_exchange_rate_versions set units_per_source=2 where id=$1',[first.id]),
      /immutable/);
    // Real Chromium, scoped API and database. A profile change must not redirect an inspected rate.
    const {chromium}=await import(process.env.WORKOS_PLAYWRIGHT_MODULE || 'playwright');
    const app=await startFixtureServer({root:fileURLToPath(new URL('../',import.meta.url)),fixtures:['organization-profile'],apiUrl:baseUrl});
    let browser;
    try {
      browser=await chromium.launch({headless:true,...(process.env.WORKOS_CHROMIUM_PATH?{executablePath:process.env.WORKOS_CHROMIUM_PATH}:{})});
      const page=await browser.newPage({viewport:{width:390,height:890}});
      page.setDefaultTimeout(12000);
      const errors=[],writes=[];
      page.on('pageerror',error=>errors.push(error.message));
      page.on('request',req=>{
        if (req.method()==='PUT' && req.url().endsWith(path)) writes.push(req.postDataJSON());
      });
      await page.addInitScript(({user,scope,token})=>{
        sessionStorage.setItem('workos_session',JSON.stringify({...user,role:'Admin',permissionRole:'Admin',permissions:['settings.manage']}));
        sessionStorage.setItem('workos_organization_scope',JSON.stringify(scope));
        sessionStorage.setItem('workos_api_token',token);
      },{user:identities.manager,scope:{organizationId:fixture.organizationId,legalEntityId:fixture.legalEntityId},token:tokenFor(identities.manager)});
      await page.goto(app.url+'/tests/fixtures/organization-profile.html?live=1');
      const desk=page.getByRole('region',{name:'Exchange rates'});
      const button=name=>desk.getByRole('button',{name,exact:true});
      const day='2026-04-17';
      await desk.getByLabel('Source currency').fill('CAD');
      await desk.getByLabel('Rate date').fill(day);
      await button('Inspect rate').click();
      await desk.getByText(/CAD to USD/).waitFor();
      const fill=async()=>{
        await desk.getByLabel('Rate',{exact:true}).fill('1.005000000000');
        await desk.getByLabel('Source reference').fill('Synthetic dated bulletin');
        await desk.getByLabel('Reason').fill('Verify the selected currency');
      };
      await fill();
      const profile=await request('/api/organization-setup/profile',{method:'PUT',body:{
        organizationId:fixture.organizationId,name:'Synthetic buyer',legalName:'Synthetic Buyer Limited',
        productDisplayName:'Synthetic workspace',supportContact:'support@example.invalid',defaultLocale:'en-GB',
        defaultTimeZone:'Europe/London',baseCurrency:'GBP',fiscalYearStart:'04-01',defaultWeekStart:1,effectiveFrom:day,
      }});
      assert.equal(profile.status,200,JSON.stringify(profile.body));
      const refused=page.waitForResponse(r=>r.request().method()==='PUT' && r.url().endsWith(path));
      await button('Save rate').click();
      assert.equal((await refused).status(),409);
      await button('Check saved rate').click();
      await button('Discard and inspect latest rate').click();
      await desk.getByText(/CAD to GBP/).waitFor();
      assert.equal((await pool.query('select from commercial_exchange_rate_versions where rate_on=$1',[day])).rowCount,0);
      await fill();
      await page.route('**'+path,async route=>{
        const response=await route.fetch();
        assert.equal(response.status(),201);
        await route.abort('failed');
      },{times:1});
      await button('Save rate').click();
      await button('Check saved rate').click();
      await desk.getByText(/A matching rate is on file/).waitFor();
      assert.deepEqual(writes.map(item=>item.expectedBaseCurrency),['USD','GBP']);
      await desk.getByLabel('Amount in CAD').fill('-3');
      await desk.getByLabel('Decimal places').selectOption('2');
      await desk.getByLabel('Rounding').selectOption('HALF_EVEN');
      await button('Preview conversion').click();
      await desk.getByText('-3.02 GBP',{exact:true}).waitFor();
      assert.equal((await pool.query('select from commercial_exchange_rate_versions where rate_on=$1',[day])).rowCount,1);
      assert.equal((await pool.query("select from audit_logs where entity_type='Exchange Rate'")).rowCount,3);
      assert.deepEqual(errors,[]);
    } finally {
      try {await browser?.close();} finally {await app.close();}
    }
    await pool.query("update role_permissions set enabled=false where role_name='Admin' and permission_key='settings.manage'");
    assert.equal((await request(path+query)).status,403);
    assert.equal((await preview(second.id)).status,403);
  });
});

await withCommercialMigrationsThrough(232,rootDir => withCommercialDatabase(async ({pool}) => {
  await runMigrations({pool,rootDir,logger:{log(){}}});
  const profile = () => pool.query("select to_jsonb(p) profile from organization_profile_versions p order by p.id");
  const before = await profile();
  assert.equal((await pool.query("select to_regclass('commercial_exchange_rate_versions') as id")).rows[0].id,null);
  await migrateCommercialDatabase(pool);
  assert.ok(before.rowCount > 0);
  assert.deepEqual((await profile()).rows,before.rows);
  assert.equal((await pool.query('select * from commercial_exchange_rate_versions')).rowCount,0);
}));
console.log('Configured exchange-rate Chromium and PostgreSQL API, changed base, interrupted write, immutability, isolation, precision and upgrade checks passed');
