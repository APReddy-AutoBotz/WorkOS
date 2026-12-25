import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {startFixtureServer} from './compiled-fixture-server.mjs';
import {withCommercialDraftingApi} from './commercial-drafting-test.mjs';

const {chromium} = await import(process.env.WORKOS_PLAYWRIGHT_MODULE || 'playwright');
const root = fileURLToPath(new URL('../../', import.meta.url));
const endpoint = '/draft-choices?kind=owners';

await withCommercialDraftingApi(async ({pool, request, identities, scope, ownerId, tokenFor, baseUrl:apiUrl}) => {
  const params = [scope.organizationId, scope.legalEntityId];
  await pool.query(`insert into employees(id,employee_id,name,email,designation,department,country,
      primary_country_director_id,status,organization_id,legal_entity_id)
    select 'person-'||n,'STAFF-'||n,case when n in (250,251) then 'Zulu Delivery' else 'Delivery '||n end,
      'choice-'||n||'@example.test','Manager','Delivery','US','director-commercial','Active',$1,$2
    from generate_series(1,251) n`,params);
  await pool.query(`insert into clients(id,name,account_owner_id,status,organization_id,legal_entity_id)
    select 'buyer-'||n,case when n=250 then 'Zulu & Co' else 'Buyer '||n end,$3,'Active',$1,$2
    from generate_series(1,250) n`,[...params,ownerId]);
  const workspace = (await request('/workspace')).body;
  assert.equal(workspace.limits.truncated.owners, true);
  assert.equal(workspace.limits.truncated.clients, true);
  assert.ok(!workspace.choices.owners.some(row => row.id==='person-251'));
  assert.ok(!workspace.choices.clients.some(row => row.id==='buyer-250'));
  assert.equal((await request(endpoint,{authenticated:false})).status,401);
  assert.equal((await request(endpoint,{identity:identities.reader})).status,403);
  assert.equal((await request(endpoint,{identity:identities.denied})).status,403);
  assert.equal((await request(endpoint,{headers:{'x-legal-entity-id':'wrong-scope'}})).status,403);
  for (const query of ['&organizationId=wrong','&q='+ 'x'.repeat(201),'&q=%00','&after=','&kind=clients']) {
    assert.equal((await request(endpoint+query)).status,400);
  }
  assert.equal((await request(endpoint+'&after='+scope.foreignOwnerId)).status,409);
  assert.deepEqual((await request(endpoint+'&q=%25')).body.items,[]);
  for (const [kind,count] of [['owners',252],['clients',251]]) {
    const seen = new Set();
    let cursor;
    do {
      const page = await request('/draft-choices?kind='+kind+(cursor?'&after='+encodeURIComponent(cursor):''));
      assert.equal(page.status,200);
      assert.ok(page.body.items.length<=25);
      for (const item of page.body.items) {
        assert.deepEqual(Object.keys(item).sort(),['code','id','name']);
        assert.ok(!seen.has(item.id));
        seen.add(item.id);
      }
      cursor=page.body.next;
    } while(cursor);
    assert.equal(seen.size,count);
    assert.ok(!seen.has(kind==='owners'?scope.foreignOwnerId:scope.foreignClientId));
  }

  const setView = enabled => pool.query(`insert into role_permissions(role_name,permission_key,enabled)
    values ('Admin','employees.view',$1) on conflict(role_name,permission_key) do update set enabled=excluded.enabled`,[enabled]);
  await setView(false);
  assert.deepEqual((await request(endpoint+'&q=staff-251')).body.items,[]);
  assert.deepEqual((await request(endpoint+'&q=zulu')).body.items.map(x=>x.code),[null,null]);
  await setView(true);
  assert.deepEqual((await request(endpoint+'&q=staff-251')).body.items,
    [{id:'person-251',name:'Zulu Delivery',code:'STAFF-251'}]);
  // A commercial editor with a personal workforce scope can see only their own personnel code.
  await pool.query("update users set employee_record_id='person-250',employee_id='STAFF-250' where id=$1",[identities.reader.id]);
  await pool.query(`insert into role_permissions(role_name,permission_key,enabled)
    values ('Employee','commercial.contracts.manage',true),('Employee','employees.view',true)
    on conflict(role_name,permission_key) do update set enabled=true`);
  const personal = q => request(endpoint+'&q='+q,{identity:identities.reader});
  assert.deepEqual((await personal('zulu')).body.items.map(x=>x.code),['STAFF-250',null]);
  assert.deepEqual((await personal('staff-251')).body.items,[]);
  await pool.query("update role_permissions set enabled=false where role_name='Employee' and permission_key='commercial.contracts.manage'");
  assert.equal((await personal('zulu')).status,403);

  const server = await startFixtureServer({root,fixtures:['commercial-drafting'],apiUrl});
  let browser;
  try {
    browser = await chromium.launch({headless:true, ...(process.env.WORKOS_CHROMIUM_PATH ? {executablePath:process.env.WORKOS_CHROMIUM_PATH} : {})});
    const page = await browser.newPage({viewport:{width:1100,height:900}});
    page.setDefaultTimeout(15000);
    const errors=[];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(({scope,token,manager,ownerId}) => {
      sessionStorage.setItem('workos_session',JSON.stringify({id:manager.id,userName:manager.username,employeeId:ownerId,
        name:'Synthetic Manager',role:manager.role,permissionRole:manager.role,permissions:['commercial.contracts.view','commercial.contracts.manage','employees.view']}));
      sessionStorage.setItem('workos_organization_scope',JSON.stringify(scope));
      sessionStorage.setItem('workos_api_token',token);
    },{scope,token:tokenFor(identities.manager),manager:identities.manager,ownerId});
    await page.goto(server.url+'/tests/fixtures/commercial-drafting.html?live=1');
    const button = name => page.getByRole('button',{name,exact:true});
    const field = name => page.getByLabel(name,{exact:true});
    const fill = async values => {
      for (const [name,value] of Object.entries(values)) await field(name).fill(value);
    };
    const save = async path => {
      const response = page.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/commercial-drafting/'+path) && r.request().method()==='POST');
      await button('Save draft').click();
      const result=await response;
      assert.equal(result.status(),201);
      await page.getByText('Draft saved. Server records refreshed.',{exact:true}).waitFor();
      return result.json();
    };
    await button('New contract / SOW').click();
    await field('Contract / SOW number').fill('SYN-LONG-LIST');
    await pool.query("update role_permissions set enabled=false where role_name='Admin' and permission_key='commercial.contracts.manage'");
    await button('Find client').click();
    await button('Retry search').waitFor();
    assert.equal(await field('Contract / SOW number').inputValue(),'SYN-LONG-LIST');
    await pool.query("update role_permissions set enabled=true where role_name='Admin' and permission_key='commercial.contracts.manage'");
    await button('Retry search').click();
    await button('Next results').click();
    await page.getByText('Page 2 · 25 choices',{exact:true}).waitFor();
    await button('Previous results').click();
    await page.getByText('Page 1 · 25 choices',{exact:true}).waitFor();
    await field('Search for client').fill('Zulu &');
    await field('Search for client').press('Enter');
    await button('Zulu & Co buyer-250').press('Enter');
    assert.equal(await field('Client').inputValue(),'buyer-250');
    assert.equal(await field('Contract / SOW number').inputValue(),'SYN-LONG-LIST');
    await button('Find client').click();
    await field('Search for client').fill('Nobody here');
    await page.getByText('No matches. Try a different search.').waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await field('Client').inputValue(),'buyer-250');
    await fill({'Contract name':'Synthetic large directory','Starts on':'2020-01-01','Ends on':'2099-12-31',
      'Terms effective from':'2020-01-01','Currency (ISO code)':'USD','Contract value (decimal)':'3000',
      'Billing terms':'Synthetic terms','Reason for creation / revision':'Verify client selection'});
    await field('Commercial model').selectOption('time_and_materials');
    const contract = await save('contracts');
    assert.equal(contract.clientId,'buyer-250');
    await button('New engagement').click();
    await page.setViewportSize({width:375,height:850});
    await button('Find engagement owner').click();
    const query = field('Search for engagement owner');
    await query.fill('zulu');
    await button('Zulu Delivery STAFF-250').waitFor();
    await button('Zulu Delivery STAFF-251').waitFor();
    assert.ok(await query.evaluate(input => input.getBoundingClientRect().right <= window.innerWidth));
    await query.fill('staff-251');
    await page.getByText('Page 1 · 1 choice',{exact:true}).waitFor();
    assert.equal(await button('Zulu Delivery STAFF-250').count(),0);
    await button('Zulu Delivery STAFF-251').click();
    assert.equal(await field('Engagement owner').inputValue(),'person-251');
    await field('Contract / SOW').selectOption(contract.id);
    await page.getByRole('heading',{name:'SYN-LONG-LIST',exact:true}).waitFor();
    await fill({'Engagement code':'SYN-OWNER','Engagement name':'Synthetic project','Budget (decimal)':'1000',
      'Reason for creation / revision':'Verify owner selection'});
    const saved=await save('engagements');
    assert.equal(saved.ownerId,'person-251');
    const refreshed = (await request('/workspace')).body;
    assert.equal(refreshed.contracts.find(x=>x.id===contract.id).clientId,'buyer-250');
    assert.equal(refreshed.engagements.find(x=>x.id===saved.id).ownerId,'person-251');
    assert.deepEqual(errors,[]);
    console.log('Draft choices passed for 252 people and 251 clients, scope, duplicate names, paging, keyboard, mobile and saved drafts.');
  } finally {
    try {await browser?.close();} finally {await server.close();}
  }
});
