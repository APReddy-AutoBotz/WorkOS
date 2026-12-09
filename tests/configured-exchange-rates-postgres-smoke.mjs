import assert from 'node:assert/strict';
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
  await withCommercialApi({databaseUrl,identities},async ({request}) => {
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
    const created = await put(requestBody);
    assert.equal(created.status,201,JSON.stringify(created.body));
    const first = created.body.rate;
    assert.equal(first.revision,1);
    assert.equal(first.fromCurrency,'EUR');
    assert.equal(first.toCurrency,'USD');
    assert.equal(first.rate,requestBody.rate);
    assert.equal(created.response.headers.get('cache-control'),'no-store');
    assert.equal((await put(requestBody)).status,200);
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
console.log('Configured exchange-rate PostgreSQL API, immutability, isolation, precision and upgrade checks passed');
