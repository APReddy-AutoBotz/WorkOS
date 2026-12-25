import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {readChannelHealth} from '../../server/delivery-health.mjs';
import {captureDeliveryRecovery} from '../../server/delivery-recovery.mjs';
import {assembleInformationalDigest} from '../../server/modules/notifications/informational-digest-queue.mjs';
import {commercialFixture as f, withCommercialApi} from './commercial-drafting-test.mjs';
import {configureInvoiceSuccessChannels,invoiceSuccessEventKey,invoiceSuccessSettings} from './invoice-success-channel-test.mjs';

const approvalKey = 'approval.completed';
const approvalSettings = '/api/notifications/approval-completion-channels/' + approvalKey;
const preferencesPath = '/api/notification-preferences';

function ok(response, status = 200) {
  assert.equal(response.status,status,JSON.stringify(response.body));
  return response.body;
}

const preferences = (identity, eventKey, frequency = {}) => ({
  employee_id:identity.employeeRecordId, event_type:eventKey, in_app:false, email:true, teams:true, ...frequency,
});

export async function configureInformationalDigests(pool, request, ids) {
  await configureInvoiceSuccessChannels(pool,request,ids.manager,{denied:ids.reader});
  for (const channel of ['Email','Teams']) {
    ok(await request(approvalSettings + '/' + channel,{method:'PUT',body:{
      expectedOrganizationId:f.organizationId, expectedLegalEntityId:f.legalEntityId,
      expectedRevision:0, mode:'Optional', locale:'en-GB', subject:'Synthetic digest approval ready',
      body:'Synthetic private template body must stay out of the digest', reason:'Synthetic digest test policy',
    }}),201);
  }
  const daily = {email_frequency:'Daily',teams_frequency:'Daily'};
  const write = (identity, eventKey, frequency = daily, recipient = ids.requester) =>
    request(preferencesPath,{identity,method:'POST',body:preferences(recipient,eventKey,frequency)});
  ok(await write(ids.manager,approvalKey),403);
  ok(await write(ids.requester,'approval.action_required'),400);
  ok(await write(ids.requester,approvalKey,{email_frequency:'Weekly'}),400);
  for (const key of [approvalKey,invoiceSuccessEventKey]) {
    const choice = ok(await write(ids.requester,key));
    assert.deepEqual([choice.in_app,choice.email,choice.teams,choice.email_frequency,choice.teams_frequency],
      [false,true,true,'Daily','Daily']);
    const {rows:[receipt]} = await pool.query('select user_id,active_role,new_value from audit_logs where entity_id=$1',[choice.id]);
    assert.deepEqual([receipt.user_id,receipt.active_role,receipt.new_value.email_frequency],[ids.requester.id,'Admin','Daily']);
  }
  assert.equal((await pool.query('select 1 from informational_preference_versions')).rowCount,2);
}

async function transact(pool, run) {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const result = await run(client);
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}

// Change the clock position of the disposable fixture after asserting the
// real UTC schedule. Tests never wait for midnight or alter runtime clocks.
async function moveItemsIntoDueWindow(pool, ids) {
  await transact(pool, async client => {
    await client.query('alter table approval_completion_channel_deliveries disable trigger retain_approval_completion_channel_delivery');
    await client.query('alter table invoice_success_channel_deliveries disable trigger retain_invoice_success_channel_delivery');
    await client.query(`update approval_completion_channel_deliveries set digest_due_at=digest_due_at-interval '1 day'
      where account_id=$1 and digest_due_at is not null`,[ids.requester.id]);
    await client.query(`update invoice_success_channel_deliveries set digest_due_at=digest_due_at-interval '1 day'
      where account_id=$1 and digest_due_at is not null`,[ids.requester.id]);
    await client.query('alter table approval_completion_channel_deliveries enable trigger retain_approval_completion_channel_delivery');
    await client.query('alter table invoice_success_channel_deliveries enable trigger retain_invoice_success_channel_delivery');
  });
}

const attemptState = async pool => (await pool.query(`
  select d.channel,d.status,d.next_attempt_at,a.attempt,a.outcome,a.code,a.status_code
  from informational_digest_deliveries d join informational_digest_attempts a on a.delivery_id=d.id
  order by d.channel,a.attempt
`)).rows;

async function waitForAttempts(pool, until) {
  const deadline = Date.now() + 55_000;
  let state;
  do {
    state = await attemptState(pool);
    if (until(state)) return state;
    await delay(175);
  } while (Date.now() < deadline);
  throw new Error('Digest attempts did not settle: ' + JSON.stringify(state));
}

export async function assertInformationalDigestDispatch(pool,databaseUrl,ids,resultId) {
  // One immediate approval shares the queues with four retained daily items.
  // Only the immediate delivery and assembled bundles are actionable.
  const assertBacklog = async (immediate, pending, unconfirmed) => {
    const {queues} = await readChannelHealth(pool);
    assert.equal(queues.approvalCompletions.pending, immediate);
    assert.equal(queues.invoiceSuccesses.pending, 0);
    assert.equal(queues.digests.pending, pending);
    assert.equal(queues.digests.unconfirmed, unconfirmed);
  };
  const {rows:items} = await pool.query(`
    select i.event_key,i.channel,i.account_id,i.canonical_locale,i.delivery_locale,
      i.next_attempt_at='infinity' as owned_by_digest,
      i.digest_due_at=(date_trunc('day',clock_timestamp() at time zone 'UTC')+interval '1 day') at time zone 'UTC' as next_utc
    from informational_digest_items i order by i.channel,i.event_key
  `);
  assert.equal(items.length,4);
  assert(items.every(i => i.account_id===ids.requester.id && i.next_utc && i.owned_by_digest &&
    i.canonical_locale==='en-US' && i.delivery_locale==='en-GB'));
  assert.deepEqual(items.map(i => [i.channel,i.event_key]),[
    ['Email',approvalKey],['Email',invoiceSuccessEventKey],['Teams',approvalKey],['Teams',invoiceSuccessEventKey],
  ]);
  const {rows:retained} = await pool.query(`select s.result_id,d.account_id,d.channel_decision
    from invoice_success_channel_deliveries d join invoice_success_channel_sources s on s.recipient_id=d.in_app_recipient_id
    where s.result_id=$1 order by d.account_id,d.channel`,[resultId]);
  assert.equal(retained.length,4);
  assert(retained.filter(r=>r.account_id===ids.manager.id).every(r=>r.channel_decision==='SuppressedPreference'));
  assert.equal(await transact(pool,assembleInformationalDigest),false);

  const outstanding = async () => {
    const client = await pool.connect();
    try {
      return (await captureDeliveryRecovery(client)).unsettledDeliveries;
    } finally {
      client.release();
    }
  };
  await assertBacklog(1, 0, 0);
  const unbundled = await outstanding();
  assert(unbundled >= 5, 'One immediate delivery and four parked items still need reconciliation');
  await moveItemsIntoDueWindow(pool,ids);
  const tryMember = (wrongScope, position) => transact(pool,async client=>{
    const {rows:[item]} = await client.query("select * from informational_digest_items where ledger='ApprovalCompletion' limit 1");
    const {rows:[bundle]} = await client.query(`insert into informational_digest_deliveries
      (organization_id,legal_entity_id,account_id,employee_id,channel,locale,delivery_locale,window_ends_at)
      values($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
    [item.organization_id,wrongScope ? f.otherLegalEntityId : item.legal_entity_id,item.account_id,
      item.employee_id,item.channel,item.canonical_locale,item.delivery_locale,item.digest_due_at]);
    await client.query(`insert into informational_digest_members(bundle_id,position,approval_delivery_id)
      values($1,$2,$3)`,[bundle.id,position,item.id]);
  });
  await assert.rejects(tryMember(true,1),error=>error.code==='23514' && /same recipient and scope/.test(error.message));
  await assert.rejects(tryMember(false,13),error=>error.code==='23514');
  await transact(pool,async first => {
    assert.equal(await assembleInformationalDigest(first),true);
    assert.equal(await transact(pool,assembleInformationalDigest),false,'Another bundler cannot race the same window');
  });
  assert.equal(await transact(pool,assembleInformationalDigest),true);
  assert.equal(await transact(pool,assembleInformationalDigest),false);
  const {rows:bundles} = await pool.query(`select b.id,b.channel,count(m.id)::int as members
    from informational_digest_deliveries b join informational_digest_members m on m.bundle_id=b.id
    group by b.id,b.channel order by b.channel`);
  assert.deepEqual(bundles.map(b=>[b.channel,b.members]),[['Email',2],['Teams',2]]);
  await assertBacklog(1, 2, 0);
  assert.equal(await outstanding(),unbundled + 2,'Both new bundles are also pending');

  // Remove one channel preference after scheduling without changing Email.
  await withCommercialApi({databaseUrl,identities:ids},async({request})=>{
    ok(await request(preferencesPath,{method:'POST',identity:ids.requester,
      body:preferences(ids.requester,invoiceSuccessEventKey,{teams_frequency:'Immediate'})}));
  });
  const stderr = [];
  const providerOptions = {databaseUrl,identities:ids,runBackgroundWorkers:true,teamsProviderFixture:true,emailProvider:'graph',
    onServerError:message=>stderr.push(message)};
  await withCommercialApi(providerOptions,async({request})=>{
    const first = await waitForAttempts(pool,state=>state.length===2 && state.every(a=>a.outcome));
    assert.deepEqual(first.map(a=>[a.channel,a.status,a.outcome,a.code,a.status_code]),[
      ['Email','Pending','NotDelivered','PROVIDER_REJECTED',429],
      ['Teams','Unconfirmed','Unconfirmed','PROVIDER_UNCONFIRMED',null],
    ]);
    const attempts = ok(await request(invoiceSuccessSettings + '/attempts')).attempts;
    assert.deepEqual(attempts.map(row=>[row.channel,row.outcome,row.code]).sort(),[
      ['Email','NotDelivered','PROVIDER_REJECTED'],['Teams','Suppressed','PREFERENCE_WITHDRAWN'],
    ]);
    assert(attempts.every(row=>row.digestId));
    assert(!JSON.stringify(attempts).includes('synthetic-invoice-success@example.test'));
    assert(first[0].next_attempt_at.getTime()>Date.now());
    const {digests} = (await readChannelHealth(pool)).queues;
    assert.equal(digests.pending, 1);
    assert.equal(digests.retrying, 1);
    assert.equal(digests.unconfirmed, 1);

    await transact(pool,async client=>{
      await client.query('alter table informational_digest_deliveries disable trigger retain_informational_digest_delivery');
      await client.query("update informational_digest_deliveries set next_attempt_at=clock_timestamp() where id=$1 and status='Pending'",[bundles[0].id]);
      await client.query('alter table informational_digest_deliveries enable trigger retain_informational_digest_delivery');
    });
    const final = await waitForAttempts(pool,state=>state.length===3 && state.every(a=>a.outcome));
    assert.deepEqual(final.map(a=>[a.channel,a.attempt,a.outcome]),[
      ['Email',1,'NotDelivered'],['Email',2,'Accepted'],['Teams',1,'Unconfirmed'],
    ]);
    const approval = ok(await request(approvalSettings + '/attempts')).attempts;
    assert.deepEqual(approval.filter(a=>a.digestId).map(a=>[a.channel,a.attempt,a.outcome]).sort(),[
      ['Email',1,'NotDelivered'],['Email',2,'Accepted'],['Teams',1,'Unconfirmed'],
    ]);
    assert(approval.some(a=>!a.digestId && a.outcome==='Accepted'),'Upgraded immediate delivery remains available');
  });
  const listenerWarning = stderr.join('').split('\n').find(line=>line.includes('MaxListenersExceededWarning'));
  assert.equal(listenerWarning,undefined,listenerWarning);

  assert.equal(await transact(pool,assembleInformationalDigest),false,'Restart cannot re-bundle assigned items');
  await assertBacklog(0, 0, 1);
  // The immediate delivery, Email bundle and its two parked items settled.
  // The unconfirmed Teams bundle and both of its source rows remain on hold.
  assert.equal(await outstanding(),unbundled + 2 - 4);
  assert.equal((await pool.query('select 1 from informational_digest_members')).rowCount,4);
  assert.equal((await pool.query('select 1 from informational_digest_attempt_items')).rowCount,6);
  const {rows:workerEvidence}=await pool.query(`
    select d.id,a.attempt,l.action,l.correlation_id,l.user_id,l.organization_id,l.legal_entity_id,l.new_value
    from informational_digest_deliveries d join informational_digest_attempts a on a.delivery_id=d.id
    join audit_logs l on l.entity_id=d.id::text and l.operation_id='notification-channel/' || a.id
    order by d.channel,a.attempt,l.action`);
  assert.equal(workerEvidence.length,6);
  assert(workerEvidence.every(row=>row.correlation_id===row.id && row.user_id==='system' &&
    row.organization_id===f.organizationId && row.legal_entity_id===f.legalEntityId &&
    row.new_value.ledger==='InformationalDigest' && row.new_value.sourceOperationId===null));
  assert.deepEqual(workerEvidence.filter(row=>row.action==='Settle Notification Channel Attempt')
    .map(row=>[row.attempt,row.new_value.outcome]),[[1,'NotDelivered'],[2,'Accepted'],[1,'Unconfirmed']]);

  const {rows:payloads} = await pool.query(`
    select d.channel,p.item_count,a.attempt,p.payload_sha256
    from informational_digest_attempt_payloads p join informational_digest_attempts a on a.id=p.attempt_id
    join informational_digest_deliveries d on d.id=a.delivery_id order by d.channel,a.attempt`);
  assert.deepEqual(payloads.map(p=>[p.channel,p.item_count,p.attempt,p.payload_sha256.length]),[
    ['Email',2,1,32],['Email',2,2,32],['Teams',1,1,32],
  ]);
  assert(payloads[0].payload_sha256.equals(payloads[1].payload_sha256));
  assert.equal((await pool.query('select 1 from informational_digest_graph_failures')).rowCount,2);
  assert.equal((await pool.query(`select 1 from approval_completion_channel_attempts a
    join approval_completion_channel_deliveries d on d.id=a.delivery_id where d.account_id=$1`,
  [ids.requester.id])).rowCount,0);
  assert.equal((await pool.query('select 1 from invoice_success_channel_attempts')).rowCount,0);
  console.log('Real approval and accepted invoice share one daily digest per channel with exact retry and suppression evidence.');
}
