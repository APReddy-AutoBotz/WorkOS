import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {recordAuditEvent} from '../../server/modules/audit/audit-record.mjs';

import {addUtcDays, amendmentTransition, createAmendmentHierarchy} from './commercial-amendments-test.mjs';
import {commercialFixture as f} from './commercial-drafting-test.mjs';
import {expectedMigrationsFrom} from './expected-migrations.mjs';

async function createEarnedAccount(pool, worker) {
  await pool.query("insert into employees(id,employee_id,name,email,designation,department,country,primary_country_director_id,status,organization_id,legal_entity_id) values($1,$1,$1,$2,'Consultant','Delivery','US','director-commercial','Active',$3,$4)",
    [worker, worker + '@example.test', f.organizationId, f.legalEntityId]);
  const id = randomUUID();
  await pool.query("insert into users(id,username,email,status,employee_id,employee_record_id) values($1,$2,$3,'Active',$2,$2)",
    [id, worker, worker + '@example.test']);
  await pool.query("insert into user_roles(user_id,role_id) select $1,id from roles where name='Admin'", [id]);
  await pool.query('insert into user_organization_scopes(user_id,organization_id,legal_entity_id,active) values($1,$2,$3,true)',
    [id, f.organizationId, f.legalEntityId]);
  return {id, username:worker, employeeId:worker, employeeRecordId:worker, role:'Admin'};
}

export async function verifyMilestoneEarned({pool, request, identities, engagement, milestone}) {
  const requester = await createEarnedAccount(pool, 'synthetic-earned-preparer');
  const second = await createEarnedAccount(pool, 'synthetic-earned-reviewer');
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
  const audits = (await pool.query("select new_value from audit_logs where entity_type='Milestone Earned Management' and new_value->>'engagementId'=$1",[engagement.id])).rows;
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

  const preparer = await open(earned.requester);
  try {
    await preparer.panel.getByLabel('Valuation correction').selectOption('reverse');
    await preparer.panel.getByLabel('Correction evidence reference').fill('SYNTHETIC-BROWSER-REVERSAL');
    await preparer.panel.getByLabel('Correction reason').fill('Synthetic acceptance withdrawal evidence');
    await preparer.panel.getByRole('button', {name:'Submit valuation correction'}).click();
    await preparer.panel.getByText('Pending review', {exact:true}).waitFor();
    assert.equal(await preparer.panel.getByRole('button', {name:'Approve correction'}).count(),0);
  } finally {
    await preparer.page.close();
  }
  const correctionReviewer = await open(earned.reviewer);
  try {
    await correctionReviewer.panel.getByLabel('Decision reason').fill('Synthetic withdrawal verified');
    await correctionReviewer.panel.getByRole('button', {name:'Approve correction'}).click();
    await correctionReviewer.panel.getByText('Current valuation reversed', {exact:true}).waitFor();
    await correctionReviewer.panel.getByText('USD 125.2', {exact:true}).waitFor();
    await correctionReviewer.panel.getByText('USD 25.6', {exact:true}).waitFor();
    assert.equal(await correctionReviewer.panel.getByRole('option', {name:'Reverse valuation'}).count(),0);
    await correctionReviewer.panel.getByRole('option', {name:'Replace valuation'}).waitFor({state:'attached'});
  } finally {
    await correctionReviewer.page.close();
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
  const revisedRate = (await rate(today,firstRate.id,'1.5000')).rate;
  const read = () => expect(request(path+'?milestoneId='+milestone.id,{identity:reviewer}),200);
  const history = await read();
  assert.deepEqual(history.history.find(item=>item.record.id===acceptance.id).decision,recorded);
  assert.deepEqual(history.totals,[{currency:'USD',amount:'100.01',milestones:1}]);

  const correction = {...submit,...command('Synthetic FX correction'),
    correction:{kind:'replace',decisionId:recorded.id}};
  await expect(requestAcceptance({...correction,correction:{kind:'replace',decisionId:randomUUID()}}),409,'MILESTONE_EARNED_CHANGED');
  const correctionRequest = (await expect(requestAcceptance(correction))).record;
  assert.equal(correctionRequest.correctsId,recorded.id);
  assert.equal((await expect(requestAcceptance(correction))).replayed,true);
  await expect(requestAcceptance({...correction,...command('Another pending correction')}),409,'MILESTONE_EARNED_CHANGED');
  const replacing = {...command('Synthetic replacement approved'),acceptanceId:correctionRequest.id,decision:'Approved'};
  await expect(send(path+'/decisions','POST',replacing,requester),403,'MILESTONE_EARNED_DENIED');

  await pool.query("insert into reporting_periods(id,organization_id,legal_entity_id,code,name,starts_on,ends_on,status,frequency) values('synthetic-correction-lock',$1,$2,'SYN-CORRECT','Synthetic correction lock',$3,$3,'Planned','Fiscal')",[f.organizationId,f.legalEntityId,today]);
  try {
    await expect(applyDecision(replacing),409,'MILESTONE_EARNED_PERIOD_CLOSED');
    assert.equal((await read()).head.id,recorded.id);
  } finally {
    await pool.query("delete from reporting_periods where id='synthetic-correction-lock'");
  }
  const replies = await Promise.all([applyDecision(replacing),applyDecision(replacing)].map(result=>expect(result)));
  assert.equal(replies.filter(receipt=>receipt.replayed).length,1);
  const replacement = replies[0].record;
  assert.deepEqual(replies[1].record,replacement);
  assert.equal(replacement.correctsId,recorded.id);
  assert.equal(replacement.result.amount,'120.02');
  assert.equal(replacement.result.fx.id,revisedRate.id);
  await expect(requestAcceptance({...correction,...command('Stale valuation correction')}),409,'MILESTONE_EARNED_CHANGED');

  const reverseCommand = {...correction,...command('Synthetic withdrawal rejected'),
    correction:{kind:'reverse',decisionId:replacement.id}};
  const rejection = (await expect(requestAcceptance(reverseCommand))).record;
  await expect(applyDecision({...command('Synthetic rejected correction'),acceptanceId:rejection.id,decision:'Rejected'}));
  assert.equal((await read()).head.id,replacement.id);
  const intendedReversal = (await expect(requestAcceptance({...reverseCommand,...command('Synthetic authorized withdrawal')}))).record;
  const reversing = {...command('Synthetic reversal independently confirmed'),acceptanceId:intendedReversal.id,decision:'Approved'};
  await pool.query("create function omit_milestone_correction_audit() returns trigger language plpgsql as $$begin return null;end$$;"
    +"create trigger omit_milestone_correction_audit before insert on audit_logs for each row when (new.entity_type='Milestone Earned Management' and new.new_value->>'correctionKind'='reverse') execute function omit_milestone_correction_audit()");
  try {
    await expect(applyDecision(reversing),409,'MILESTONE_EARNED_AUDIT_UNAVAILABLE');
    assert.equal((await read()).head.id,replacement.id);
  } finally {
    await pool.query('drop trigger omit_milestone_correction_audit on audit_logs; drop function omit_milestone_correction_audit()');
  }
  const reversal = (await expect(applyDecision(reversing))).record;
  assert.equal(reversal.correctsId,replacement.id);
  assert.equal(reversal.result.amount,'0.00');
  assert.equal(reversal.result.currency,'USD');
  assert.equal(reversal.result.fx,null);
  const after = await read();
  assert.equal(after.head.id,reversal.id);
  assert.deepEqual(after.totals,[]);
  assert.deepEqual(after.history.find(item=>item.decision?.id===recorded.id).decision,recorded);
  assert.deepEqual(after.history.find(item=>item.decision?.id===replacement.id).decision,replacement);
  const ledger = (await pool.query('select old_value,new_value from audit_logs where entity_id=$1',[reversal.id])).rows[0];
  assert.deepEqual(ledger.old_value,{id:intendedReversal.id});
  assert.equal(ledger.new_value.correctsId,replacement.id);
  assert.equal(ledger.new_value.correctionKind,'reverse');
  await expect(requestAcceptance({...reverseCommand,...command('Duplicate reversal'),
    correction:{kind:'reverse',decisionId:reversal.id}}),409,'MILESTONE_EARNED_CHANGED');
  const restoring = (await expect(requestAcceptance({...correction,...command('Synthetic corrected delivery restored'),
    correction:{kind:'replace',decisionId:reversal.id}}))).record;
  await expect(applyDecision({...command('Synthetic restored delivery approved'),acceptanceId:restoring.id,decision:'Approved'}));
  assert.deepEqual((await read()).totals,[{currency:'USD',amount:'120.02',milestones:1}]);
  assert.equal((await pool.query('select count(*)::int n from billing_eligibility_events')).rows[0].n,0);
}

export async function verifyPopulatedMilestoneCorrectionUpgrade({pool, request, today, migrate}) {
  const requester = await createEarnedAccount(pool,'synthetic-original-preparer');
  const reviewer = await createEarnedAccount(pool,'synthetic-original-reviewer');
  const endsOn = addUtcDays(today,30);
  const {engagement, project, pin} = await createAmendmentHierarchy(request,'SYN-EARNED-LEGACY', {
    contract:{model:'milestone',startsOn:today,endsOn,effectiveFrom:today,currency:'USD'},
    engagement:{startsOn:today,endsOn,currency:'USD'}, project:{startsOn:today,endsOn},
  });
  const created = await request('/milestones',{method:'POST',body:{engagementId:engagement.id,code:'SYN-ORIGINAL-1',
    name:'Synthetic pre-correction delivery',dueOn:today,amount:'99.25',currency:'USD',reason:'Synthetic migration evidence'}});
  assert.equal(created.status,201,JSON.stringify(created.body));
  const milestoneId = created.body.id, policyId = randomUUID(), acceptanceId = randomUUID(), decisionId = randomUUID();
  const scope = [f.organizationId,f.legalEntityId,engagement.id];
  const approve = {requestId:randomUUID(),reason:'Synthetic pre-correction approval',acceptanceId,decision:'Approved'};
  const legacy = await pool.connect();
  try {
    await legacy.query('begin');
    const insert = async (table, fields, values, actor, id, action, prior, evidence, command) => {
      const operationId = randomUUID();
      const input = command ?? {requestId:randomUUID(),reason:'Synthetic original milestone evidence'};
      const fp = createHash('sha256').update(JSON.stringify(input)).digest('hex');
      const params = [...scope,id,actor.id,actor.role,input.requestId,input.reason,operationId,fp,...values];
      await legacy.query('insert into '+table+' (organization_id,legal_entity_id,engagement_id,id,actor_id,active_role,'
        +'request_id,reason,operation_id,fingerprint,'+fields+') values ('+params.map((_,index)=>'$'+(index+1)).join(',')+')',params);
      await recordAuditEvent(legacy,{user:{sub:actor.id,activeRole:actor.role,username:actor.username},operationId,correlationId:randomUUID(),
        organizationScope:{organizationId:f.organizationId,legalEntityId:f.legalEntityId}},{
        module:'Commercial Drafting',entityType:'Milestone Earned Management',entityId:id,action,oldValue:prior ? {id:prior} : null,
        newValue:{id,engagementId:engagement.id,...evidence},reason:'Synthetic pre-correction audit evidence',details:'Synthetic populated migration fixture'});
    };
    await insert('commercial_milestone_earned_policies','effective_on,mode,evidence_kind,precision,rounding,reviewer_id,reviewer_role',
      [today,'native','internal',2,'HALF_EVEN',reviewer.id,reviewer.role],requester,policyId,'Publish Milestone Earned Policy',null,
      {sequence:1,effectiveOn:today,mode:'native'});
    await insert('commercial_milestone_earned_requests','milestone_id,policy_id,evidence_kind,evidence_reference',
      [milestoneId,policyId,'internal','SYNTHETIC-PRE-CORRECTION'],requester,acceptanceId,'Submit Milestone Acceptance',null,{policyId,milestoneId});
    await insert('commercial_milestone_earned_decisions','source_id,decision',[acceptanceId,'Approved'],reviewer,decisionId,'Decide Milestone Acceptance',
      acceptanceId,{milestoneId,decision:'Approved',acceptedOn:today,rateId:null},approve);
    await legacy.query('commit');
  } catch(error) {
    await legacy.query('rollback');
    throw error;
  } finally {
    legacy.release();
  }
  const {rows:[before]} = await pool.query('select result,created_at,reason from commercial_milestone_earned_decisions where id=$1',[decisionId]);
  assert.deepEqual((await migrate(pool)).applied,expectedMigrationsFrom('239_wos06_milestone_earned_corrections'));
  assert.deepEqual((await migrate(pool)).applied,[]);
  const path = '/engagements/'+engagement.id+'/milestone-earned';
  const replay = await request(path+'/decisions',{method:'POST',body:approve,identity:reviewer});
  assert.equal(replay.status,201,JSON.stringify(replay.body));
  assert.equal(replay.body.replayed,true);
  assert.equal(replay.body.record.correctsId,null);
  const initial = await request(path+'?milestoneId='+milestoneId,{identity:reviewer});
  assert.equal(initial.status,200,JSON.stringify(initial.body));
  assert.equal(initial.body.head.id,decisionId);
  await amendmentTransition(request,'Project',project.id,1,pin,'On Hold');
  await amendmentTransition(request,'Engagement',engagement.id,1,pin,'On Hold');
  const input = {requestId:randomUUID(),reason:'Synthetic original receipt reversal',milestoneId,policyId,
    evidenceKind:'internal',evidenceReference:'SYNTHETIC-REVERSAL-AFTER-UPGRADE'};
  const unavailable = await request(path+'/acceptances',{method:'POST',identity:requester,body:{...input,correction:{kind:'replace',decisionId}}});
  assert.equal(unavailable.status,409,JSON.stringify(unavailable.body));
  const candidate = await request(path+'/acceptances',{method:'POST',identity:requester,body:{...input,correction:{kind:'reverse',decisionId}}});
  assert.equal(candidate.status,201,JSON.stringify(candidate.body));
  const correction = await request(path+'/decisions',{method:'POST',identity:reviewer,body:{requestId:randomUUID(),reason:'Synthetic correction approved after upgrade',
    acceptanceId:candidate.body.record.id,decision:'Approved'}});
  assert.equal(correction.status,201,JSON.stringify(correction.body));
  assert.equal(correction.body.record.correctsId,decisionId);
  assert.deepEqual((await pool.query('select result,created_at,reason from commercial_milestone_earned_decisions where id=$1',[decisionId])).rows[0],before);
}
