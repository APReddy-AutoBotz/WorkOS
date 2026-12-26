import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {commercialFixture} from './commercial-drafting-test.mjs';

export async function verifyFeeStatement({pool,request,post,today,engagement,identities,exposure,profile,snapshotId,amount}) {
  const path='/engagements/'+engagement.id+'/fixed-fee-statement';
  const get=async(version)=>{const r=await request(path+'?through='+today+'&frequency=Weekly'+(version?'&version='+version:''));assert.equal(r.status,200);return r.body;};
  const selection={through:today,frequency:'Weekly'};
  const reason='Verified retained balances for the synthetic reporting period';
  assert.equal((await get()).status,'period_open');
  assert.equal((await request(path+'?through='+today+'&frequency=Weekly',{identity:identities.reader})).status,403);
  await pool.query("update reporting_periods set status='Financially Locked' where id='synthetic-category-current'");
  const view=await get();
  assert.equal(view.status,'ready',JSON.stringify(view));
  assert.deepEqual([view.report.opening.amount,view.report.opening.profile,view.report.closing.amount,view.report.closing.profile,
    view.report.closing.sources,view.report.movement],['0','before_service',amount,profile,[snapshotId],amount]);
  const cmd={...selection,expectedToken:view.token,reason};
  assert.equal((await request(path,{method:'POST',body:cmd})).status,403);
  await pool.query("insert into role_permissions(role_name,permission_key,enabled) values('Admin','commercial.fixed_fee_statement.sign',true)");
  assert.equal((await request(path,{method:'POST',body:{...cmd,movement:'100'}})).status,400);
  assert.equal((await request(path,{method:'POST',body:{...cmd,expectedToken:createHash('sha256').update(today).digest('hex')}})).status,409);
  await pool.query(`create function reject_test_statement_audit() returns trigger language plpgsql as $$begin new.new_value:=new.new_value-'token';return new;end $$;
    create trigger reject_test_statement before insert on audit_logs for each row when(new.entity_type='Fixed Fee Period Statement') execute function reject_test_statement_audit()`);
  const refused=await request(path,{method:'POST',body:cmd});
  assert.equal(refused.status,409,JSON.stringify(refused.body));
  assert.equal(refused.body.error.code,'STATEMENT_CHANGED');
  assert.equal((await get()).saved,null);
  await pool.query('drop trigger reject_test_statement on audit_logs;drop function reject_test_statement_audit()');
  if (exposure) {
    const desk=exposure.getByRole('region',{name:'Fixed-fee period statement'});
    await desk.getByRole('button',{name:'Inspect period statement'}).click();
    await desk.getByText('GBP · Opening 0 · Closing '+amount+' · Period movement '+amount).waitFor();
    await desk.getByLabel('Statement sign-off reason').fill(reason);
    const signing=desk.page().waitForResponse(r=>r.url().endsWith('/fixed-fee-statement') && r.request().method()==='POST');
    await desk.getByRole('button',{name:'Sign period statement'}).click();
    const response=await signing;
    assert.equal(response.status(),201,await response.text());
    await desk.getByText('Signed version 1 · GBP '+amount+' · '+reason).waitFor();
  }
  const [one,two]=await Promise.all([post(path,cmd),post(path,cmd)]);
  assert.deepEqual(one.saved,two.saved);
  assert.equal(one.saved.version,1);
  assert.equal((await request(path,{method:'POST',body:{...cmd,reason:'Another sign-off'}})).status,409);
  assert.equal((await pool.query("select count(*)::int n from audit_logs where entity_type='Fixed Fee Period Statement'")).rows[0].n,1);
  await assert.rejects(pool.query("update commercial_fixed_fee_statements set reason='Changed' where id=$1",[one.saved.id]));
  const {organizationId,legalEntityId}=commercialFixture;
  const periodPath='/api/v1/organization-setup/financial-periods';
  async function reopen() {
    await pool.query("insert into role_permissions(role_name,permission_key,enabled) select 'Admin',k,true from unnest($1::text[]) k on conflict(role_name,permission_key) do update set enabled=true",
      [['settings.manage','periods.financial_reopen']]);
    const observed=(await request(periodPath+'?date='+today)).body;
    await post(periodPath+'/synthetic-category-current/transitions',{expectedOwnerKey:observed.ownerKey,
      expectedRevision:observed.periods.find(p=>p.id==='synthetic-category-current').revision,action:'reopen',reason:'Synthetic statement review'},200);
  }
  await reopen();
  const reopened=await get();
  assert.deepEqual([reopened.status,reopened.saved.id],['period_open',one.saved.id]);
  await pool.query("update reporting_periods set status='Financially Locked' where organization_id=$1 and legal_entity_id=$2 and id='synthetic-category-current'",[organizationId,legalEntityId]);
  const next=await get();
  assert.notEqual(next.token,view.token);
  const signedResponse=await request(path,{method:'POST',body:{...cmd,expectedToken:next.token,reason:'Reverified balances after formal reopening'}});
  assert.equal(signedResponse.status,201,JSON.stringify(signedResponse.body));
  const signed=signedResponse.body;
  assert.equal(signed.saved.version,2);
  const statementState=saved=>({id:saved.id,engagementId:engagement.id,periodId:saved.report.period.id,
    revision:saved.report.period.revision,version:saved.version,token:saved.token,reductionExplained:false});
  const {rows} = await pool.query(`select user_id,active_role,organization_id,legal_entity_id,source,
    correlation_id,operation_id,old_value,new_value from audit_logs where entity_id=$1 and action='Signed'`,[signed.saved.id]);
  assert.deepEqual(rows,[{user_id:identities.manager.id,active_role:identities.manager.role,
    organization_id:organizationId,legal_entity_id:legalEntityId,source:'Web',
    operation_id:signedResponse.response.headers.get('x-operation-id'),
    correlation_id:signedResponse.response.headers.get('x-correlation-id'),
    old_value:statementState(one.saved),new_value:statementState(signed.saved)}]);
  assert.deepEqual((await get(1)).saved,one.saved);
  if (exposure) {
    const desk=exposure.getByRole('region',{name:'Fixed-fee period statement'});
    const sign=desk.getByRole('button',{name:'Sign period statement'});
    const current=desk.getByText('Signed version 2 · GBP '+amount+' · '+signed.saved.reason);
    await desk.getByRole('button',{name:'Inspect period statement'}).click();
    await current.waitFor();
    assert.equal(await sign.count(),0);
    await desk.getByRole('button',{name:'Previous signed statement'}).press('Enter');
    await desk.getByText('Signed version 1 · GBP '+amount+' · '+one.saved.reason).waitFor();
    assert.equal(await sign.count(),0,'History must not offer another signature for the current revision');
    assert.equal(await desk.getByLabel('Statement sign-off reason').count(),0);
    assert.equal(await desk.getByText(/Period movement/).count(),0,'Live balances must not appear as historical evidence');
    await desk.getByText('Signed balances and source records').click();
    await desk.getByText(new RegExp('Revision '+one.saved.report.period.revision+'$')).waitFor();
    await desk.getByRole('button',{name:'Return to current period'}).press('Enter');
    await current.waitFor();
    assert.equal(await sign.count(),0);
  }
  await reopen();
}
