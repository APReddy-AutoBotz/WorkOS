import {amendmentEngagementInput} from './commercial-amendments-test.mjs';
import assert from 'node:assert/strict';
import {assertRouting} from './check-risk-routing.mjs';
import {randomUUID} from 'node:crypto';
import {processPurchaseOrderRisks} from '../../server/modules/commercial-drafting/purchase-order-risk-worker.mjs';
import {readCommercialRiskHealth} from '../../server/delivery-health.mjs';
import {assertCommercialRiskEmailDispatch,assertCommercialRiskIntent,seedCommercialRiskEmailPolicy} from './commercial-risk-channels-test.mjs';
import {seedExpiredPurchaseOrder} from './purchase-order-expiry-fixture.mjs';
import {verifyRiskNoticePolicyRevisions} from './risk-notice-policy-audit-test.mjs';
import {assertRiskRoutingAssignmentAudits,rejectIncompleteRiskRoutingAudit} from './risk-routing-assignment-audit-test.mjs';

export async function verifyPurchaseOrderNotices({pool,databaseUrl,request,ids,roots,orderId,orderNumber,commitmentLineId,scope,today,work,open,historicalOrder,origin}) {
  const assignment='/purchase-orders/'+orderId+'/risk-assignments', policy='/purchase-orders/'+orderId+'/risk-policy';
  await seedCommercialRiskEmailPolicy(pool,ids.requester.id,scope);
  const post=(path,body)=>request(path,{method:'POST',identity:ids.requester,body});
  const state=()=>pool.query(`select e.id,d.failure,d.attempts,d.delivered_at from po_risk_events e join po_risk_dispatch d on d.event_id=e.id
    where e.purchase_order_id=$1 and e.kind='threshold'`,[orderId]).then(r=>r.rows[0]);
  await Promise.all([processPurchaseOrderRisks(pool),processPurchaseOrderRisks(pool)]);
  for (const [before,after,kinds] of [[100,0,['exhaustion','threshold']],[20,0,['exhaustion']],[19,18,[]]]) {
    const signals=await pool.query('select kind from po_commitment_risk_kinds(100,80,$1,$2) order by kind',[before,after]);
    assert.deepEqual(signals.rows.map(x=>x.kind),kinds);
  }
  const pending=await state();
  assert.equal(pending.failure,'POLICY_UNAVAILABLE');
  assert.equal(pending.attempts,1);
  assert.equal((await request(policy,{identity:ids.requester})).status,403);
  await pool.query("insert into role_permissions(role_name,permission_key,enabled) values('Admin','commercial.po_risk.configure',true) on conflict(role_name,permission_key) do update set enabled=true");
  const sibling=await request('/engagements',{method:'POST',body:amendmentEngagementInput('SYN-PO-SHARED',roots.contract,{
    contractVersionId:(await pool.query('select contract_version_id from commercial_purchase_orders where id=$1',[orderId])).rows[0].contract_version_id,
    startsOn:today,endsOn:roots.engagement.endsOn,ownerId:ids.optional.employeeRecordId
  })});
  assert.equal(sibling.status,201,JSON.stringify(sibling.body));
  const assigned=[roots.engagement.id,sibling.body.id];
  await pool.query("insert into role_permissions(role_name,permission_key,enabled) values('Employee','employees.view',true) on conflict(role_name,permission_key) do update set enabled=true");
  const initialAssignment={expectedVersion:0,engagementIds:assigned,reason:'Route the shared order explicitly'};
  assert.equal((await post(assignment,{...initialAssignment,engagementIds:['synthetic-unavailable-engagement']})).status,409);
  const saved=await post(assignment,initialAssignment);
  assert.equal(saved.status,201,JSON.stringify(saved.body));
  assert.deepEqual((await post(assignment,{...initialAssignment,engagementIds:[...assigned].reverse()})).body,saved.body);
  const verifyAssignments=(sets)=>assertRiskRoutingAssignmentAudits({
    pool,scope,actor:ids.requester,sourceId:orderId,family:'purchase_order',
  },sets);
  await verifyAssignments([assigned]);
  // Use the employee account already linked to the engagement owner, if present.
  let owner=(await pool.query('select id,username from users where employee_record_id=$1',[scope.ownerId])).rows[0];
  if (!owner) {
    owner={id:randomUUID(),username:'synthetic-order-risk-owner'};
    await pool.query("insert into users(id,username,email,status,employee_record_id) values($1,$2,$3,'Active',$4)",[owner.id,owner.username,owner.username+'@example.test',scope.ownerId]);
  }
  await pool.query("insert into user_roles(user_id,role_id) select $1,id from roles where name='Admin' on conflict do nothing",[owner.id]);
  await pool.query('insert into user_organization_scopes(user_id,organization_id,legal_entity_id,active) values($1,$2,$3,true) on conflict do nothing',[owner.id,scope.organizationId,scope.legalEntityId]);
  const named={userId:owner.id,role:'Admin'}, command={expectedVersion:0,effectiveFrom:today,manager:named,finance:named,
    locale:'en-GB',title:'Review this purchase order',body:'A released purchase order needs attention.',reason:'Synthetic scoped mandatory recipients'};
  const reviewer=await open(ids.requester);
  await reviewer.p.goto(origin+'/tests/fixtures/commercial-drafting.html?live=1');
  const order=reviewer.p.getByRole('listitem').filter({hasText:orderNumber}).filter({has:reviewer.p.getByRole('button',{name:'Inspect release'})});
  await order.getByRole('button',{name:'Inspect release'}).click();
  const form=order.getByRole('region',{name:'Purchase-order risk recipients'});
  await form.getByRole('button',{name:'Review purchase-order risk recipients'}).click();
  for (const [label,value] of [['Commercial manager user ID',named.userId],['Commercial manager role',named.role],
    ['Finance or billing owner user ID',named.userId],['Finance or billing owner role',named.role],['Template locale',command.locale],
    ['Notification title',command.title],['Notification body',command.body],['Reason for change',command.reason]]) {
    await form.getByLabel(label,{exact:true}).fill(value);
  }
  const saving=reviewer.p.waitForResponse(r=>r.url().endsWith(policy) && r.request().method()==='POST');
  await form.getByRole('button',{name:'Save notice policy'}).click();
  const response=await saving,configured={status:response.status(),body:await response.json()};
  assert.equal(configured.status,201,JSON.stringify(configured.body));
  assert.deepEqual((await post(policy,command)).body,configured.body);
  await verifyRiskNoticePolicyRevisions({pool,scope,actor:ids.requester,sourceId:orderId,
    action:'Configure Purchase Order Risk Notices',entityType:'Purchase Order Risk Policy',prior:configured.body.latest,
    publish:input=>post(policy,input),read:()=>request(policy,{identity:ids.requester})});
  const clearCommand={expectedVersion:1,engagementIds:[],reason:'Review removed engagement assignment'};
  await rejectIncompleteRiskRoutingAudit({pool,clearCommand,publish:input=>post(assignment,input),
    read:()=>request(assignment,{identity:ids.requester})});
  await verifyAssignments([assigned]);
  const clear=await post(assignment,clearCommand);
  assertRouting(databaseUrl,scope,'purchaseOrder',orderId,'RECIPIENTS_UNAVAILABLE');
  assert.equal(clear.status,201);
  assert.deepEqual((await post(assignment,clearCommand)).body,clear.body);
  const retry=async()=>{await pool.query('update po_risk_dispatch set next_attempt=now() where event_id=$1',[pending.id]);await processPurchaseOrderRisks(pool);};
  await retry();
  assert.equal((await state()).failure,'RECIPIENTS_UNAVAILABLE');
  assert.equal((await pool.query('select * from po_risk_inbox where event_id=$1',[pending.id])).rowCount,0);
  assert.equal((await post(assignment,{expectedVersion:2,engagementIds:assigned,reason:'Confirm the current engagement'})).status,201);
  await pool.query("update po_risk_dispatch set next_attempt=statement_timestamp()-interval '90 seconds' where event_id=$1",[pending.id]);
  const beforeDelivery=(await readCommercialRiskHealth(pool)).queues.purchaseOrder;
  assertRouting(databaseUrl,scope,'purchaseOrder',orderId,'RESOLVED');
  assert.ok(beforeDelivery.retrying>=1 && beforeDelivery.due>=1 && beforeDelivery.oldestDueSeconds>=90);
  await retry();
  assert.equal((await state()).attempts,3);
  assert((await state()).delivered_at);
  const afterDelivery=(await readCommercialRiskHealth(pool)).queues.purchaseOrder;
  assert.ok(afterDelivery.pending<beforeDelivery.pending && afterDelivery.retrying<beforeDelivery.retrying);
  const {rows:[receipt]}=await pool.query('select id,user_id,reasons from po_risk_inbox where event_id=$1 and user_id=$2',[pending.id,owner.id]);
  assert.equal(receipt.user_id,owner.id);
  assert.deepEqual(receipt.reasons,['commercial_manager','engagement_owner','finance_billing_owner']);
  await assertCommercialRiskIntent(pool,'PurchaseOrderRisk',receipt.id,owner.id,pending.id,receipt.reasons);
  const identity={...owner,role:'Admin'},inbox=await request(work+'/inbox',{identity});
  assert.equal(inbox.status,200,JSON.stringify(inbox.body));
  const viewer=await open(identity,scope.ownerId);
  const panel=viewer.p.getByRole('region',{name:'Canonical work approval notifications'});
  const loadPage=viewer.p.waitForResponse(r=>r.url().includes(work+'/inbox') && r.request().method()==='GET');
  await panel.getByRole('button',{name:'Load my governed notifications'}).click();
  let page=await loadPage;
  const article=panel.getByRole('article',{name:'Governed notification '+receipt.id});
  for (;;) {
    assert.equal(page.status(),200);
    const payload=await page.json();
    if (payload.notifications.some(n=>n.id===receipt.id)) break;
    assert(payload.nextAfter,'Recipient must be listed before the last page');
    const more=viewer.p.waitForResponse(r=>r.url().includes(work+'/inbox?'));
    await panel.getByRole('button',{name:'More governed notifications'}).click();
    page=await more;
  }
  try {await article.getByText('Purchase order '+orderId+' · threshold').waitFor();}
  catch (error) {throw new Error('Could not render alert. Inbox status: '+await panel.getByRole('status').allTextContents(),{cause:error});}
  const acknowledging=viewer.p.waitForResponse(r=>r.url().endsWith('/inbox/'+receipt.id+'/read'));
  await article.getByRole('button',{name:'Mark governed notification read '+receipt.id}).click();
  assert.equal((await acknowledging).status(),200);
  const read=await request(work+'/inbox/'+receipt.id+'/read',{identity,method:'POST',body:{expectedOwnerKey:inbox.body.ownerKey}});
  assert.equal(read.status,200,JSON.stringify(read.body));
  assert.equal(read.body.notification.orderId,orderId);
  assert.equal(read.body.notification.metric,'threshold');
  assert(read.body.notification.readAt);
  const status=await request('/purchase-orders/'+orderId+'/risk-deliveries',{identity:ids.requester});
  assert.equal(status.status,200);
  const diagnostic=status.body.events.find(e=>e.id===pending.id);
  assert.equal(diagnostic.basis,historicalOrder?'opening_balance':'commitment');
  assert.equal(diagnostic.history.length,3);
  const checkDelivery=form.getByRole('button',{name:'Check order alert deliveries'});
  const deliveryPanel=form.getByRole('region',{name:'Warning delivery status'});
  await checkDelivery.click();
  const summary=deliveryPanel.locator('summary').filter({hasText:/threshold.*Delivered/});
  await summary.waitFor();
  const damaged=structuredClone(status.body);
  damaged.events.find(e=>e.id===pending.id).failure='DELIVERY_UNAVAILABLE';
  await reviewer.p.route('**/purchase-orders/'+orderId+'/risk-deliveries',route=>route.fulfill({json:damaged}),{times:1});
  await checkDelivery.click();
  await form.getByText(/Could not load notice delivery status/).waitFor();
  assert.equal(await deliveryPanel.count(),0,'a failed refresh must retire prior delivery evidence');
  await checkDelivery.click();
  await summary.press('Enter');
  await deliveryPanel.getByText('3 attempts in total').waitFor();
  await deliveryPanel.getByText(/Attempt 3 · Delivered/).waitFor();
  await deliveryPanel.getByText(/Attempt 2 · Recipients unavailable/).waitFor();
  assert.doesNotMatch(await deliveryPanel.innerText(),/_UNAVAILABLE/);
  const previousSize=reviewer.p.viewportSize();
  for (const width of [375,1280]) {
    await reviewer.p.setViewportSize({width,height:900});
    assert.ok(await deliveryPanel.evaluate(node=>node.scrollWidth<=node.clientWidth+1));
    if (process.env.WORKOS_BROWSER_SCREENSHOT)
      await deliveryPanel.screenshot({path:process.env.WORKOS_BROWSER_SCREENSHOT.replace(/\.png$/, '-delivery-'+width+'.png')});
  }
  await reviewer.p.setViewportSize(previousSize);
  const unrelated=await request(work+'/inbox/'+receipt.id+'/read',{identity:ids.second,method:'POST',
    body:{expectedOwnerKey:(await request(work+'/inbox',{identity:ids.second})).body.ownerKey}});
  assert.equal(unrelated.status,404);
  const other=(await pool.query('select id,reasons from po_risk_inbox where event_id=$1 and user_id=$2',[pending.id,ids.optional.id])).rows[0];
  assert.deepEqual(other.reasons,['engagement_owner']);

  const {order:unused,engagement:expiryEngagement}=await seedExpiredPurchaseOrder({pool,request,ids,scope,today});
  assert.equal((await pool.query('select 1 from commercial_po_line_commitments where purchase_order_id=$1',[unused.id])).rowCount,0);
  for (const [asOf,expected] of [[unused.endsOn,0],[today,1]]) {
    const sources=await pool.query('select * from po_expiry_risk_sources($1) where purchase_order_id=$2',[asOf,unused.id]);
    assert.equal(sources.rowCount,expected);
  }
  const expiryPath='/purchase-orders/'+unused.id;
  assert.equal((await post(expiryPath+'/risk-assignments',{expectedVersion:0,engagementIds:[expiryEngagement.id],reason:'Route the unused expired order'})).status,201);
  assert.equal((await post(expiryPath+'/risk-policy',command)).status,201);

  const exhaustionRows=(await pool.query(`select id,source_id,available_before::text,available_after::text
    from po_risk_events where purchase_order_id=$1 and kind='exhaustion'`,[orderId])).rows;
  assert.equal(exhaustionRows.length,historicalOrder?0:1);
  const [exhaustion]=exhaustionRows;
  if (exhaustion) {
    assert.deepEqual([exhaustion.source_id,Number(exhaustion.available_before),Number(exhaustion.available_after)],[commitmentLineId,80,0]);
    await pool.query('update po_risk_dispatch set next_attempt=now() where event_id=$1 and delivered_at is null',[exhaustion.id]);
  }
  await Promise.all([processPurchaseOrderRisks(pool),processPurchaseOrderRisks(pool)]);
  const expiryRows=(await pool.query(`select id,source_id,risk_date::text,available_before,available_after
    from po_risk_events where purchase_order_id=$1 and kind='expiry'`,[unused.id])).rows;
  assert.equal(expiryRows.length,1);
  const [expiry]=expiryRows;
  assert.deepEqual([expiry.source_id,expiry.risk_date,expiry.available_before,expiry.available_after],[unused.id,today,null,null]);
  const checkIntent=async(eventId,accountId,reasons)=>{
    const intents=await pool.query('select id,reasons from po_risk_inbox where event_id=$1 and user_id=$2',[eventId,accountId]);
    assert.equal(intents.rowCount,1);
    assert.deepEqual(intents.rows[0].reasons,reasons);
    await assertCommercialRiskIntent(pool,'PurchaseOrderRisk',intents.rows[0].id,accountId,eventId,reasons);
  };
  await checkIntent(expiry.id,owner.id,receipt.reasons);
  if (exhaustion) {
    await checkIntent(exhaustion.id,owner.id,receipt.reasons);
    await checkIntent(exhaustion.id,ids.optional.id,other.reasons);
  }

  assert.equal((await post(assignment,{expectedVersion:3,engagementIds:[roots.engagement.id],reason:'Only the first engagement remains assigned'})).status,201);
  await verifyAssignments([assigned,[],assigned,[roots.engagement.id]]);
  const revoked=await request(work+'/inbox/'+other.id+'/read',{identity:ids.optional,method:'POST',
    body:{expectedOwnerKey:(await request(work+'/inbox',{identity:ids.optional})).body.ownerKey}});
  assert.equal(revoked.status,404);
  await processPurchaseOrderRisks(pool);
  assert.equal((await state()).attempts,3);
  assert.deepEqual((await pool.query('select failure from po_risk_delivery_attempts where event_id=$1 order by attempt',[pending.id])).rows.map(x=>x.failure),
    ['POLICY_UNAVAILABLE','RECIPIENTS_UNAVAILABLE',null]);
  const accepted=[owner.id,'Accepted','Accepted',null];
  const currentRecipientOutcomes=[accepted,[ids.optional.id,'Suppressed','Suppressed','RECIPIENT_NOT_AUTHORIZED']];
  const events=[{eventId:pending.id,expected:currentRecipientOutcomes},{eventId:expiry.id,expected:[accepted]}];
  if (exhaustion) events.push({eventId:exhaustion.id,expected:currentRecipientOutcomes});
  await assertCommercialRiskEmailDispatch({pool,databaseUrl,identities:ids,sourceKind:'PurchaseOrderRisk',events});
  console.log(`Purchase-order threshold and expiry Email sent once${exhaustion?' and exhaustion Email sent once':''}. The removed engagement owner was suppressed.`);
}
