import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {get} from 'node:http';
import {withCommercialDatabase,migrateCommercialDatabase,withCommercialApi} from './support/commercial-drafting-test.mjs';

const callbackResponse = (api, headers = {}) => new Promise((resolve, reject) => {
  get(api.baseUrl + '/api/auth/entra/callback?state=probe-state', {headers:{
    'Sec-Fetch-Mode':'navigate','Sec-Fetch-Dest':'document',Accept:'text/html',...headers,
  }}, res => {
    let text = '';
    res.setEncoding('utf8').on('data',part => { text += part; }).on('error',reject)
      .on('end',()=>resolve({status:res.statusCode,headers:res.headers,text}));
  }).on('error',reject);
});

await withCommercialDatabase(async({pool,databaseUrl})=>{
  await migrateCommercialDatabase(pool);
  const login=api=>api.request('/api/auth/login',{authenticated:false,method:'POST',body:{username:'synthetic-throttle-probe',password:randomUUID()}});
  await withCommercialApi({databaseUrl,identities:{}},async first=>{
    for(let i=0;i<8;i++) assert.equal((await login(first)).status,401);
    assert.equal((await login(first)).status,429,'First API enforces the default account budget');
    await withCommercialApi({databaseUrl,identities:{}},async second=>{
      assert.equal((await login(second)).status,429,'A second actual API process must share exhausted budget');
      const callback = api => fetch(`${api.baseUrl}/api/auth/entra/callback`,{redirect:'manual'});
      for (let i=0;i<8;i++) assert.equal((await callback(first)).status,302);
      assert.equal((await callback(second)).status,429,'Callback budget is independent of local input and shared across replicas');
      for (const headers of [{Accept:'*/*'},{Accept:'application/json, text/html;q=0.1'},
        {'Sec-Fetch-Mode':'cors'},{'Sec-Fetch-Dest':'iframe'}]) {
        const denied = await callbackResponse(second,headers);
        assert.equal(denied.status,429);
        assert.match(denied.headers['content-type'],/^application\/json/);
        assert.deepEqual(JSON.parse(denied.text),{error:'Too many login attempts. Please try again later.'});
      }
      const browser = await callbackResponse(second);
      assert.equal(browser.status,429);
      assert.match(browser.headers['content-type'],/^text\/html/);
      assert.ok(Number(browser.headers['retry-after']) > 0);
      assert.match(browser.text,/<h1>Sign-in paused<\/h1>/);
      assert.doesNotMatch(browser.text,/probe-state/);
    });
  });
  await withCommercialApi({databaseUrl,identities:{}},async restarted=>{
    assert.equal((await login(restarted)).status,429,'Restarting the actual API must preserve active budget');
    await pool.query("update authentication_rate_buckets set reset_at=clock_timestamp()-interval '1 second'");
    const results = await Promise.all(Array.from({length:12}, () => login(restarted)));
    assert.equal(results.filter(r => r.status === 401).length,8);
    assert.equal(results.filter(r => r.status === 429 && Number(r.response.headers.get('retry-after')) > 0).length,4);
    const stored = await pool.query('select bucket_key,attempts from authentication_rate_buckets order by attempts');
    assert.deepEqual(stored.rows.map(row => Number(row.attempts)),[8,12]);
    for (const row of stored.rows) assert.match(row.bucket_key,/^[a-f0-9]{64}$/);
    await pool.query('alter table authentication_rate_buckets rename to unavailable_fixture');
    const outage = await login(restarted);
    assert.equal(outage.status,503);
    assert.equal(outage.response.headers.has('set-cookie'),false);
    assert.doesNotMatch(JSON.stringify(outage.body),/relation|postgres|authentication_rate_buckets/i);
    const unavailable = await callbackResponse(restarted);
    assert.equal(unavailable.status,503);
    assert.equal(unavailable.headers['retry-after'],'1');
    assert.equal(unavailable.headers['cache-control'],'no-store');
    assert.equal(unavailable.headers['set-cookie'],undefined);
    assert.equal(unavailable.headers.location,undefined);
    assert.match(unavailable.text,/<h1>Sign-in temporarily unavailable<\/h1>/);
    assert.match(unavailable.text,/<strong>1 second<\/strong>/);
    assert.doesNotMatch(unavailable.text,/probe-state|postgres|authentication_rate_buckets/i);
    const api = await callbackResponse(restarted,{Accept:'application/json'});
    assert.equal(api.status,503);
    assert.deepEqual(JSON.parse(api.text),{error:'Authentication protection is temporarily unavailable. Please try again later.'});
    await pool.query('alter table unavailable_fixture rename to authentication_rate_buckets');
    assert.equal((await login(restarted)).status,429,'Restoring storage preserves the budget');
  });
});
console.log('Actual API replica and restart throttle enforcement passed.');
