import assert from 'node:assert/strict';
import { commercialFixture as scope } from './commercial-drafting-test.mjs';

export async function exerciseOwnerDirectory(pool, request, identities, engagementId) {
  // Last three accounts lack the owner role, account status or entity scope.
  await pool.query(`insert into employees(id,employee_id,name,email,designation,department,country,
    primary_country_director_id,status,organization_id,legal_entity_id)
    select 'owner-test-'||n,'FO-'||n,'Finance owner '||n,'owner-'||n||'@example.test',
      'Analyst','Operations','US','director-commercial','Active',$1,$2 from generate_series(1,29) n`,
    [scope.organizationId,scope.legalEntityId]);
  await pool.query(`insert into users(username,email,status,employee_record_id,employee_id)
    select id,email,case when employee_id='FO-28' then 'Inactive' else 'Active' end,id,employee_id
    from employees where id like 'owner-test-%'`);
  await pool.query(`insert into user_roles(user_id,role_id)
    select u.id,r.id from users u join roles r on r.name=case when u.employee_id='FO-27' then 'Employee' else 'Admin' end
    where u.username like 'owner-test-%'`);
  await pool.query(`insert into user_organization_scopes(user_id,organization_id,legal_entity_id,active)
    select id,$1,$2,true from users where username like 'owner-test-%' and employee_id<>'FO-29'`,
    [scope.organizationId,scope.legalEntityId]);
  const url = '/api/v1/invoice-drafts/owner-choices?' + new URLSearchParams({
    engagementId,period:'false',search:'finance OWNER',
  });
  assert.equal((await request(url,{authenticated:false})).status,401);
  assert.equal((await request(url,{identity:identities.denied})).status,403);
  assert.equal((await request(url+'&role=Admin')).status,400);
  assert.equal((await request(url+'&after=invalid')).status,400);
  assert.equal((await request(url.replace('period=false','period=true'))).status,404);
  const first=await request(url);
  assert.equal(first.status,200);
  assert.match(first.response.headers.get('cache-control'),/no-store/);
  assert.equal(first.body.users.length,25);
  assert.equal(first.body.nextAfter,first.body.users.at(-1).id);
  const second=await request(url+'&after='+first.body.nextAfter);
  assert.equal(second.status,200);
  assert.equal(second.body.nextAfter,null);
  assert.equal(second.body.users.length,1);
  const users=[...first.body.users,...second.body.users];
  assert.deepEqual(new Set(users.map(row=>row.code)),new Set(Array.from({length:26},(_,i)=>'FO-'+(i+1))));
  for (const row of users) {
    assert.deepEqual(Object.keys(row).sort(),['code','id','name','roles']);
    assert.deepEqual(row.roles,['Admin']);
  }
  return second.body.users[0];
}

export async function chooseInvoiceOwner(ui, person) {
  const group=ui.getByRole('group',{name:'Batch owner',exact:true});
  const search=group.getByRole('searchbox',{name:'Batch owner'});
  await search.fill('No matching name');
  await search.press('Enter');
  await group.getByText('No matching owners in your workforce scope.').waitFor();
  await search.fill('finance owner');
  await group.getByRole('button',{name:'Find owners'}).click();
  await group.getByRole('button',{name:'Next owners'}).press('Enter');
  const pick=group.getByRole('button',{name:'Select Administrator · '+person.name+' · '+person.code,exact:true});
  await pick.waitFor();
  assert.equal(await group.getByRole('listitem').count(),1);
  await group.getByRole('button',{name:'Previous owners'}).press('Enter');
  await group.getByText(/Page 1$/).waitFor();
  assert.equal(await group.getByRole('listitem').count(),25);
  await group.getByRole('button',{name:'Next owners'}).press('Enter');
  await pick.press('Enter');
  await group.getByRole('button',{name:'Change owner'}).press('Enter');
  await search.fill(person.code);
  await search.press('Enter');
  await pick.press('Enter');
  assert.equal(await group.getByLabel('Invoice owner user ID').count(),0);
  await group.getByText(person.name+' · '+person.code+' · Administrator',{exact:true}).waitFor();
}
