import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {commercialFixture as scope, withCommercialApi} from './commercial-drafting-test.mjs';

export const invoiceSuccessEventKey = 'invoice_batch.exported_or_billed_confirmed';
export const invoiceSuccessSettings = '/api/notifications/invoice-success-channels/' + invoiceSuccessEventKey;
const employeeId = 'synthetic-invoice-success-recipient';
const ok = (response, status = 200) => {
  assert.equal(response.status,status,JSON.stringify(response.body));
  return response.body;
};

export async function linkInvoiceSuccessRecipient(pool, actor) {
  await pool.query(`insert into employees(id,employee_id,name,email,designation,department,country,primary_country_director_id,
    status,organization_id,legal_entity_id)
    values($1,$1,'Synthetic invoice recipient','synthetic-invoice-success@example.test','Consultant','Delivery',
      'US','director-commercial','Active',$2,$3)`, [employeeId,scope.organizationId,scope.legalEntityId]);
  await pool.query('update users set employee_record_id=$1,employee_id=$1 where id=$2',[employeeId,actor.id]);
  await pool.query(`insert into teams_user_links(employee_id,teams_user_id,teams_tenant_id)
    values($1,$2,'tenant-fixture')`,[employeeId,randomUUID()]);
  return employeeId;
}

export async function configureInvoiceSuccessChannels(pool, request, manager, {optIn=false, denied=null}={}) {
  await pool.query(`insert into user_permission_grants(user_id,permission_key)
    values($1,'settings.manage') on conflict do nothing`,[manager.id]);
  for (const module of ['notifications','teams']) {
    ok(await request('/api/organization-setup/module-releases/' + module,{
      method:'PUT',identity:manager,body:{enabled:true,expectedRevision:0,evidence:'Synthetic invoice completion release'},
    }),201);
  }
  const policy = {
    expectedOrganizationId:scope.organizationId,expectedLegalEntityId:scope.legalEntityId,expectedRevision:0,
    mode:'Optional',locale:'en-GB',subject:'Invoice result available',body:'Review the invoice in the signed-in workspace.',
    reason:'Synthetic prospective invoice completion policy',
  };
  const publish = (channel, body, identity=manager) => request(invoiceSuccessSettings + '/' + channel,{
    method:'PUT',identity,body,
  });
  assert.equal((await publish('Email',{...policy,mode:'Required'})).status,400);
  assert.equal((await publish('Email',{...policy,expectedLegalEntityId:scope.otherLegalEntityId})).status,409);
  if (denied) assert.equal((await publish('Email',policy,denied)).status,403);
  for (const channel of ['Email','Teams']) ok(await publish(channel,policy),201);
  if (optIn) {
    const preferences = ok(await request('/api/notification-preferences',{
      method:'POST',identity:manager,
      body:{employee_id:employeeId,event_type:invoiceSuccessEventKey,in_app:false,email:true,teams:true},
    }));
    assert.equal(preferences.in_app,false);
  }
}

export async function invoiceSuccessProjection(pool, resultId) {
  return (await pool.query(`
    select d.id,d.account_id,d.channel,d.channel_decision,d.status,d.operation_id,d.event_id,d.canonical_template_id,
      d.canonical_locale,d.recipient_reasons,s.result_kind,s.user_id,s.reasons,s.operation_id as source_operation,
      s.template_id,s.locale,r.in_app,r.channel_decision as inbox_decision,a.outcome,a.code
    from invoice_success_channel_deliveries d join invoice_success_channel_sources s
      on (s.organization_id,s.legal_entity_id,s.source_kind,s.recipient_id)=
        (d.organization_id,d.legal_entity_id,d.source_kind,d.in_app_recipient_id)
    join invoice_export_notice_recipients r on r.id=s.recipient_id
    left join invoice_success_channel_attempts a on a.delivery_id=d.id
    where s.result_id=$1 order by d.channel,d.account_id`,[resultId])).rows;
}

export async function assertInvoiceSuccessProjection(pool, resultId, resultKind, actorId, optedIn=false, financeId=actorId) {
  const rows = await invoiceSuccessProjection(pool,resultId);
  const ownerRows = rows.filter(row=>row.account_id===actorId);
  assert.deepEqual(ownerRows.map(row=>[row.channel,row.channel_decision,row.status]),optedIn
    ? [['Email','Enabled','Pending'],['Teams','Enabled','Pending']]
    : [['Email','SuppressedPreference','Suppressed'],['Teams','SuppressedPreference','Suppressed']]);
  const distinctFinance = financeId !== actorId;
  assert.equal(rows.length,distinctFinance ? 4 : 2);
  if (distinctFinance) {
    const financeRows = rows.filter(row=>row.account_id===financeId);
    assert.deepEqual(financeRows.map(row=>[row.channel,row.channel_decision,row.status]),
      [['Email','SuppressedPreference','Suppressed'],['Teams','SuppressedPreference','Suppressed']]);
  }
  for (const row of rows) {
    assert.equal(row.result_kind,resultKind);
    assert.equal(row.account_id,row.user_id);
    assert.equal(row.operation_id,row.source_operation);
    assert.equal(row.canonical_template_id,row.template_id);
    assert.equal(row.canonical_locale,row.locale);
    assert.deepEqual(row.recipient_reasons,row.reasons);
    assert.deepEqual(row.reasons,distinctFinance
      ? [row.account_id===financeId ? 'finance_billing_owner' : 'invoice_batch_owner']
      : ['finance_billing_owner','invoice_batch_owner']);
    if (optedIn && row.account_id===actorId) {
      assert.deepEqual([row.in_app,row.inbox_decision],[false,'SuppressedPreference']);
    }
  }
  return rows;
}

export async function assertInvoiceSuccessDispatch(pool,databaseUrl,identities,resultId) {
  await withCommercialApi({databaseUrl,identities,runBackgroundWorkers:true},async({request})=>{
    const deadline = Date.now() + 65_000;
    let rows;
    do {
      rows = await invoiceSuccessProjection(pool,resultId);
      if (rows.length && rows.every(row=>!['Pending','Sending'].includes(row.status))) break;
      await delay(350);
    } while (Date.now() < deadline);
    assert.deepEqual(rows.filter(row=>row.account_id===identities.manager.id).map(row=>[row.channel,row.outcome,row.code]),[
      ['Email','Accepted',null],['Teams','Accepted',null],
    ]);
    assert(rows.filter(row=>row.account_id!==identities.manager.id).every(row=>
      row.status==='Suppressed' && !row.outcome));
    const {attempts} = ok(await request(invoiceSuccessSettings + '/attempts'));
    assert.equal(attempts.filter(row=>row.outcome==='Accepted').length,2);
    assert(!JSON.stringify(attempts).includes('synthetic-invoice-success@example.test'));
  });
}
