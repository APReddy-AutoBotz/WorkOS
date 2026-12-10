import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

import {addUtcDays, createAmendmentHierarchy} from './commercial-amendments-test.mjs';
import {commercialFixture as f} from './commercial-drafting-test.mjs';

export async function verifyMilestoneEarned({pool, request, identities, engagement, milestone}) {
  const account = async worker => {
    await pool.query("insert into employees(id,employee_id,name,email,designation,department,country,primary_country_director_id,status,organization_id,legal_entity_id) values($1,$1,$1,$2,'Consultant','Delivery','US','director-commercial','Active',$3,$4)",
      [worker, worker + '@example.test', f.organizationId, f.legalEntityId]);
    const id = randomUUID();
    await pool.query("insert into users(id,username,email,status,employee_id,employee_record_id) values($1,$2,$3,'Active',$2,$2)",
      [id, worker, worker + '@example.test']);
    await pool.query("insert into user_roles(user_id,role_id) select $1,id from roles where name='Admin'", [id]);
    await pool.query('insert into user_organization_scopes(user_id,organization_id,legal_entity_id,active) values($1,$2,$3,true)',
      [id, f.organizationId, f.legalEntityId]);
    return {id, username:worker, employeeId:worker, employeeRecordId:worker, role:'Admin'};
  };
  const requester = await account('synthetic-earned-preparer');
  const second = await account('synthetic-earned-reviewer');
  const {first} = identities;
  const path = '/engagements/' + engagement.id + '/milestone-earned';
  const get = (identity) => request(path + '?milestoneId=' + milestone.id, {identity});
  const post = (route, body, identity = requester) => request(path + '/' + route, {method:'POST', body, identity});
  const ok = (result, status = 201) => {
    assert.equal(result.status, status, JSON.stringify(result.body));
    return result.body;
  };
  const changed = async (r, status = 409, code = 'MILESTONE_EARNED_CHANGED') => assert.equal(ok(await r, status).error.code, code);
  const command = (reason) => ({requestId: randomUUID(), reason});
  const initial = ok(await get(requester), 200);
  const today = initial.serverDate;
  const review = {mode:'native', evidenceKind:'client_attested', precision:1, rounding:'HALF_EVEN', reviewerId:second.id, reviewerRole:'Admin'};
  const configure = {previousId:null, effectiveOn:today, config:review, ...command('Synthetic valuation profile')};
  const submit = {milestoneId:milestone.id, policyId:randomUUID(), evidenceKind:'client_attested',
    evidenceReference:'SYNTHETIC-MILESTONE-EVIDENCE', ...command('Synthetic acceptance submission')};
  assert.equal(initial.effectivePolicyId, null);
  assert.equal((await get(first)).status, 403);
  assert.ok(initial.reviewers.some(user => user.id === second.id));
  await changed(post('acceptances', submit));
  await changed(post('policies', {...configure, effectiveOn:addUtcDays(today,-1)}));
  const policy = ok(await post('policies', configure)).record;
  assert.equal(ok(await post('policies', configure)).replayed, true);
  await changed(post('acceptances', {...submit, policyId:policy.id, evidenceKind:'internal'}));
  await changed(post('acceptances', {...submit, policyId:policy.id}, second), 403, 'MILESTONE_EARNED_DENIED');
  const candidate = ok(await post('acceptances', {...submit, policyId:policy.id})).record;
  assert.equal(candidate.source.amount, '125.15');
  const approve = {acceptanceId:candidate.id, decision:'Approved', ...command('Synthetic independent approval')};
  await changed(post('decisions', approve), 403, 'MILESTONE_EARNED_DENIED');
  await pool.query("insert into reporting_periods(id,organization_id,legal_entity_id,code,name,starts_on,ends_on,status,frequency) values('synthetic-earned-lock',$1,$2,'SYN-EARNED','Synthetic earned valuation lock',$3,$3,'Planned','Fiscal')", [f.organizationId,f.legalEntityId,today]);
  try {
    await changed(post('decisions', approve, second), 409, 'MILESTONE_EARNED_PERIOD_CLOSED');
  } finally {
    await pool.query("delete from reporting_periods where id='synthetic-earned-lock'");
  }
  const approved = (await Promise.all([post('decisions', approve, second), post('decisions', approve, second)])).map(result => ok(result));
  assert.equal(approved[0].record.id, approved[1].record.id);
  assert.equal(approved.filter(receipt => receipt.replayed).length, 1);
  assert.equal(approved[0].record.acceptedOn, today);
  assert.deepEqual(approved[0].record.result, {version:'milestone-earned/1', policyId:policy.id, currency:'USD', amount:'125.2',
    precision:1, rounding:'HALF_EVEN', fx:null});
  const saved = ok(await get(second), 200);
  assert.deepEqual(saved.totals, [{currency:'USD', amount:'125.2', milestones:1}]);
  assert.equal(saved.history[0].decision.id, approved[0].record.id);
  assert.equal((await pool.query('select count(*)::int n from billing_eligibility_events')).rows[0].n, 0);
  assert.equal((await pool.query('select count(*)::int n from milestone_billing_instances')).rows[0].n, 0);
  const audits = (await pool.query("select new_value from audit_logs where entity_type='Milestone Earned Management'")).rows;
  assert.equal(audits.length, 3);
  assert.ok(audits.every(row => !JSON.stringify(row).includes(submit.evidenceReference)));
  await assert.rejects(pool.query('update commercial_milestone_earned_decisions set result=null where id=$1', [approved[0].record.id]));
  await changed(post('acceptances', {...submit, policyId:policy.id, ...command('Duplicate approved value')}));
  return {requester, reviewer:second, today, configure};
}

export async function verifyMilestoneEarnedBrowser({browser, fixture, tokenFor, earned, engagement, milestone}) {
  const open = async identity => {
    const page = await browser.newPage();
    await page.addInitScript(({user, scope, token}) => {
      sessionStorage.setItem('workos_session', JSON.stringify(user));
      sessionStorage.setItem('workos_organization_scope', JSON.stringify(scope));
      sessionStorage.setItem('workos_api_token', token);
    }, {user:{id:identity.id, employeeId:identity.employeeId, role:'Admin', permissionRole:'Admin', userName:identity.username,
      name:identity.username, permissions:['commercial.contracts.view','commercial.contracts.manage',
        'commercial.milestone_earned.view','commercial.milestone_earned.decide']},
      scope:{organizationId:f.organizationId,legalEntityId:f.legalEntityId},token:tokenFor(identity)});
    await page.goto(fixture.url + '/tests/fixtures/commercial-drafting.html?live=1');
    const panel = page.getByRole('region', {name:'Milestone earned value'});
    await panel.getByLabel('Valuation engagement').selectOption(engagement.id);
    await panel.getByLabel('Delivery milestone').selectOption(milestone.id);
    return {page, panel};
  };
  const applicant = await open(earned.requester);
  try {
    await applicant.panel.getByLabel('Acceptance evidence reference').fill('SYNTHETIC-BROWSER-ACCEPTANCE');
    await applicant.panel.getByLabel('Submission reason').fill('Synthetic browser submission');
    await applicant.panel.getByRole('button', {name:'Submit milestone acceptance'}).click();
    await applicant.panel.getByText('Pending review', {exact:true}).waitFor();
    assert.equal(await applicant.panel.getByRole('button', {name:'Approve valuation'}).count(), 0);
  } finally {
    await applicant.page.close();
  }
  const reviewer = await open(earned.reviewer);
  try {
    await reviewer.panel.getByLabel('Decision reason').fill('Synthetic browser acceptance approved');
    await reviewer.panel.getByRole('button', {name:'Approve valuation'}).click();
    await reviewer.panel.getByText('USD 25.6', {exact:true}).waitFor();
    await reviewer.panel.getByText('USD 150.8', {exact:true}).waitFor();
  } finally {
    await reviewer.page.close();
  }
}


export async function verifyMilestoneEarnedFx({pool, request, earned}) {
  const {requester, reviewer, today} = earned;
  const end = addUtcDays(today,30);
  const {engagement} = await createAmendmentHierarchy(request, 'SYN-MILESTONE-FX', {
    contract:{model:'milestone',startsOn:today,endsOn:end,effectiveFrom:today,currency:'GBP'},
    engagement:{startsOn:today,endsOn:end,currency:'GBP'},
    project:{startsOn:today,endsOn:end,billable:false},
  });
  const command = reason => ({requestId:randomUUID(),reason});
  const send = (path, method, body, identity) => request(path,{method,body,identity});
  const expect = async (task,status=201,code) => {
    const result = await task;
    assert.equal(result.status,status,JSON.stringify(result.body));
    if(code) assert.equal(result.body.error.code,code);
    return result.body;
  };
  const milestone = await expect(send('/milestones','POST',{engagementId:engagement.id,code:'SYN-EARNED-FX-1',
    name:'Synthetic GBP delivery',dueOn:today,amount:'80.0100',currency:'GBP',reason:'Synthetic FX milestone'}));
  const path = '/engagements/' + engagement.id + '/milestone-earned';
  const publish = {...command('Synthetic base valuation profile'),previousId:null,effectiveOn:today,
    config:{...earned.configure.config,mode:'base',evidenceKind:'internal',precision:2}};
  const policy = (await expect(send(path+'/policies','POST',publish,requester))).record;
  const submit = {...command('Synthetic milestone conversion evidence'),milestoneId:milestone.id,policyId:policy.id,
    evidenceKind:'internal',evidenceReference:'SYNTHETIC-GBP-ACCEPTANCE'};
  const requestAcceptance = body => send(path+'/acceptances','POST',body,requester);
  const applyDecision = body => send(path+'/decisions','POST',body,reviewer);
  let acceptance = (await expect(requestAcceptance(submit))).record;
  const ratePath = '/api/organization-setup/exchange-rates';
  await pool.query("insert into role_permissions(role_name,permission_key,enabled) values('Admin','settings.manage',true) on conflict(role_name,permission_key) do update set enabled=true");
  const rate = (rateOn,expectedId,rate) => expect(send(ratePath,'PUT',{fromCurrency:'GBP',rateOn,expectedId,rate,
    sourceReference:'Synthetic milestone exchange-rate bulletin',...command('Synthetic approved date currency rate')}));
  await rate(addUtcDays(today,-1),null,'0.9000');
  const approval = () => ({...command('Synthetic exact-date FX approval'),acceptanceId:acceptance.id,decision:'Approved'});
  await expect(applyDecision(approval()),409,'MILESTONE_EARNED_CHANGED');
  const rejecting = {...command('Synthetic incomplete evidence'),acceptanceId:acceptance.id,decision:'Rejected'};
  assert.equal((await expect(applyDecision(rejecting))).record.result,null);
  acceptance = (await expect(requestAcceptance({...submit,...command('Synthetic corrected acceptance evidence')}))).record;
  const firstRate = (await rate(today,null,'1.2500')).rate;
  const approve = approval();
  await pool.query("create function omit_milestone_earned_audit() returns trigger language plpgsql as $$begin return null;end$$;"
    +"create trigger omit_milestone_earned_audit before insert on audit_logs for each row when (new.entity_type='Milestone Earned Management' and new.action='Decide Milestone Acceptance') execute function omit_milestone_earned_audit()");
  try {
    await expect(applyDecision(approve),409,'MILESTONE_EARNED_AUDIT_UNAVAILABLE');
    assert.equal((await pool.query('select count(*)::int n from commercial_milestone_earned_decisions where source_id=$1',[acceptance.id])).rows[0].n,0);
  } finally {
    await pool.query('drop trigger omit_milestone_earned_audit on audit_logs; drop function omit_milestone_earned_audit()');
  }
  const recorded = (await expect(applyDecision(approve))).record;
  assert.equal(recorded.result.amount,'100.01');
  assert.equal(recorded.result.currency,'USD');
  assert.equal(recorded.result.fx.id,firstRate.id);
  assert.equal(recorded.result.fx.rateOn,today);
  await rate(today,firstRate.id,'1.5000');
  const history = await expect(request(path+'?milestoneId='+milestone.id,{identity:reviewer}),200);
  assert.deepEqual(history.history.find(item=>item.record.id===acceptance.id).decision,recorded);
  assert.deepEqual(history.totals,[{currency:'USD',amount:'100.01',milestones:1}]);
}
