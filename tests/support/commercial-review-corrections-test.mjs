import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {commercialFixture as scope, withCommercialApi} from './commercial-drafting-test.mjs';

const correctionKey='approval.rejected_or_correction_required';
const noticeTables={Budget:'budget_approval_notices',PurchaseOrder:'po_release_review_notices',
  ContractTerms:'contract_term_review_notices',TmValuationPolicy:'tm_valuation_policy_review_notices'};

export async function linkCorrectionRecipients(pool, ...accounts) {
  for (const account of accounts) {
    const {rows:[current]}=await pool.query('select employee_record_id from users where id=$1',[account.id]);
    if (current.employee_record_id) continue;
    const workerId=`${account.username}-review-mail`;
    await pool.query(`insert into employees(id,employee_id,name,email,designation,department,country,primary_country_director_id,status,organization_id,legal_entity_id)
      values($1,$1,'Synthetic commercial correction recipient',$2,'Reviewer','Finance','US','director-commercial','Active',$3,$4)`,
    [workerId,`${workerId}@example.test`,scope.organizationId,scope.legalEntityId]);
    await pool.query('update users set employee_record_id=$2,employee_id=$2 where id=$1',[account.id,workerId]);
    Object.assign(account,{employeeRecordId:workerId,employeeId:workerId});
  }
}

export async function seedRequiredCommercialCorrectionEmail(pool, actor) {
  await pool.query(`insert into protected_approval_channel_policies
    (organization_id,legal_entity_id,revision,channel,mode,locale,subject,body,actor_id,active_role,reason)
    values($1,$2,1,'Email','Required','en','Synthetic commercial correction notice',
      'Open the signed-in workspace to review your notice.',$3,$4,'Synthetic correction transport rehearsal')`,
  [scope.organizationId,scope.legalEntityId,actor.id,actor.role]);
}

export async function inspectDelegatedCommercialCorrection(pool,{request,review,source,author,owner,delegate,grant}) {
  assert.equal(review.status,'Rejected');
  const decision=review.history.at(-1);
  const binding=review.delegations.find(item=>item.delegationId===grant.id);
  assert(binding);
  assert.equal(decision.actorId,delegate.id);
  assert.equal(decision.delegationBindingId,binding.id);
  const table=noticeTables[source];
  assert(table);
  const {rows}=await pool.query(`select n.id,n.event_id,n.event_key,n.operation_id,n.recipient_id,n.reasons,n.channel_decision,
      t.operation_id as decision_operation_id,d.id as delivery_id,d.status,d.channel,d.channel_decision as external_decision,
      d.recipient_reasons,d.operation_id as delivery_operation_id
    from ${table} n join budget_approval_transitions t on t.draft_id=n.draft_id and t.sequence=n.transition_sequence
    left join protected_approval_channel_deliveries d on d.event_id=n.event_id and d.in_app_recipient_id=n.id and d.source_kind=$3
    where n.draft_id=$1 and n.transition_sequence=$2`,[review.id,decision.sequence,source]);
  assert.equal(rows.length,2);
  assert.equal(new Set(rows.map(row=>row.event_id)).size,1);
  for (const [recipient,reason] of [[author,'requester'],[owner,'commercial_change_owner']]) {
    const row=rows.find(item=>item.recipient_id===recipient.id);
    assert(row);
    assert.deepEqual([row.event_key,row.reasons,row.channel_decision,row.status,row.channel,row.external_decision,row.recipient_reasons],
      [correctionKey,[reason],'Required','Pending','Email','Required',[reason]]);
    assert.equal(row.operation_id,row.decision_operation_id);
    assert.equal(row.delivery_operation_id,row.decision_operation_id);
    const inbox=await request('/api/v1/work-approvals/inbox',{identity:recipient});
    assert.equal(inbox.status,200,JSON.stringify(inbox.body));
    const delivered=inbox.body.notifications.find(notice=>notice.id===row.id);
    assert(delivered);
    assert.equal(delivered.eventId,row.event_id);
    assert.equal(delivered.operationId,row.operation_id);
    assert.deepEqual(delivered.reasons,[reason]);
  }
  return rows.map(row=>row.delivery_id);
}

export async function verifyCommercialCorrectionEmails(pool,{databaseUrl,identities,deliveryIds}) {
  assert(deliveryIds.length>0);
  await withCommercialApi({databaseUrl,identities,runBackgroundWorkers:true},async ({request})=>{
    const enabled=await request('/api/organization-setup/module-releases/notifications',{method:'PUT',body:{
      enabled:true,expectedRevision:0,evidence:'Synthetic commercial correction transport rehearsal',
    }});
    assert.equal(enabled.status,201,JSON.stringify(enabled.body));
    let attempts;
    const deadline=Date.now()+68_000;
    do {
      ({rows:attempts}=await pool.query(`select d.id,d.status,a.attempt,a.provider,a.outcome
        from protected_approval_channel_deliveries d left join protected_approval_channel_attempts a on a.delivery_id=d.id
        where d.id=any($1::uuid[]) order by d.id,a.attempt`,[deliveryIds]));
      if (attempts.length===deliveryIds.length&&attempts.every(row=>row.status==='Accepted')) break;
      await delay(300);
    } while (Date.now()<deadline);
    assert.deepEqual(attempts,[...deliveryIds].sort().map(id=>({id,status:'Accepted',attempt:1,provider:'mock',outcome:'Accepted'})));
  });
}
