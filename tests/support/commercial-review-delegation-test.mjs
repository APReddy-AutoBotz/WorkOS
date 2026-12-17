import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {processCommercialReviewStageNotices} from '../../server/modules/commercial-drafting/review-stage-notices.mjs';
import {assertApprovalStageIntent} from './approval-stage-channels-test.mjs';
import {commercialFixture as scope} from './commercial-drafting-test.mjs';

const route='/api/v1/work-approvals/delegations';

export async function seedCommercialReviewDelegate(pool,role,permissions) {
  const account={id:randomUUID(),username:'synthetic-review-delegate',role,employeeRecordId:'employee-synthetic-review-delegate'};
  await pool.query(`insert into employees(id,employee_id,name,email,designation,department,country,primary_country_director_id,status,organization_id,legal_entity_id)
    values($1,'SYN-COMMERCIAL-REVIEW-DELEGATE','Synthetic review delegate','review-worker@example.test','Reviewer','Delivery','US','director-commercial','Active',$2,$3)`,
  [account.employeeRecordId,scope.organizationId,scope.legalEntityId]);
  await pool.query("insert into users(id,username,email,status,employee_record_id) values($1,$2,'review-account@example.test','Active',$3)",
    [account.id,account.username,account.employeeRecordId]);
  await pool.query('insert into user_roles(user_id,role_id) select $1,id from roles where name=$2',[account.id,role]);
  await pool.query('insert into user_organization_scopes(user_id,organization_id,legal_entity_id,active) values($1,$2,$3,true)',
    [account.id,scope.organizationId,scope.legalEntityId]);
  await pool.query('insert into user_permission_grants(user_id,permission_key) select $1,unnest($2::text[]) on conflict do nothing',
    [account.id,permissions]);
  return account;
}

export async function grantCommercialReviewDelegation(request,actor,delegate,policyIds) {
  const list=await request(route,{identity:actor});
  assert.equal(list.status,200,JSON.stringify(list.body));
  const start=Date.now()+2500;
  const definition={delegateUserId:delegate.id,role:actor.role,sourceKinds:['CommercialReview'],
    commercialReviewPolicyIds:[...policyIds].sort(),clockBasis:'UTC',cohort:'NewInstances',
    startsAt:new Date(start).toISOString(),endsAt:new Date(start+300000).toISOString()};
  const send=(patch={})=>request(route,{identity:actor,method:'POST',body:{
    expectedOwnerKey:list.body.ownerKey,requestId:randomUUID(),reason:'Synthetic exact commercial review delegation',
    definition:{...definition,...patch},
  }});
  const outside=await send({commercialReviewPolicyIds:[randomUUID()]});
  assert.equal(outside.status,422,JSON.stringify(outside.body));
  const grant=await send();
  assert.equal(grant.status,201,JSON.stringify(grant.body));
  const duplicate=await send({startsAt:new Date(Date.now()+2500).toISOString()});
  assert.equal(duplicate.status,409,JSON.stringify(duplicate.body));
  await delay(Math.max(0,start-Date.now()+30));
  return {delegation:grant.body.delegation,revoke:()=>request(route+'/'+grant.body.delegation.id+'/revoke',{
    identity:actor,method:'POST',body:{expectedOwnerKey:list.body.ownerKey,requestId:randomUUID(),reason:'Synthetic prospective revocation'},
  })};
}

export async function verifyDelegatedCommercialReviewTiming(pool,{request,draftId,reviewer,delegate,sourceKind,escalation}) {
  const inbox=async identity=>{
    const result=await request('/api/v1/work-approvals/inbox',{identity});
    assert.equal(result.status,200,JSON.stringify(result.body));
    return result.body.notifications.filter(n=>n.draftId===draftId);
  };
  const action=(await inbox(delegate)).find(n=>n.eventKey==='approval.action_required'&&!n.reminder);
  assert(action,'The delegate has the original action on the submitted review.');

  // Advance only the disposable fixture's stage clock. Leave the submitted draft and delegation window intact.
  const elapseStage=async minutes=>{
    const client=await pool.connect();
    try {
      await client.query('begin');
      await client.query('alter table budget_approval_transitions disable trigger immutable_budget_approval');
      const {rowCount}=await client.query(`update budget_approval_transitions
        set created_at=statement_timestamp()-make_interval(mins=>$2) where draft_id=$1 and sequence=0 and outcome='Submitted'`,[draftId,minutes]);
      assert.equal(rowCount,1);
      await client.query('alter table budget_approval_transitions enable trigger immutable_budget_approval');
      await client.query('commit');
    } catch (error) {
      await client.query('rollback');
      throw error;
    } finally {
      client.release();
    }
    await Promise.all([processCommercialReviewStageNotices(pool),processCommercialReviewStageNotices(pool)]);
  };

  await elapseStage(25);
  await elapseStage(31);
  const overdueKey='approval.overdue_or_escalated';
  const timedNotices=async identity=>(await inbox(identity)).filter(n=>n.reminder||n.eventKey===overdueKey);
  const [delegated,named]=await Promise.all([timedNotices(delegate),timedNotices(reviewer)]);
  for (const [actor,receipts] of [[delegate,delegated],[reviewer,named]]) {
    assert.equal(receipts.length,2);
    assert.equal(receipts.filter(n=>n.reminder).length,1);
    assert(receipts.every(n=>n.transitionSequence===action.transitionSequence));
    for (const receipt of receipts) {
      const reasons=['current_stage_approver'];
      if (actor.id===escalation?.id&&receipt.eventKey===overdueKey) reasons.push('escalation_target');
      assert.deepEqual(receipt.reasons,reasons);
    }
  }
  for (const receipt of delegated) {
    const original=named.find(n=>n.eventId===receipt.eventId);
    assert(original);
    assert.equal(receipt.operationId,original.operationId);
    assert.notEqual(receipt.id,original.id);
  }
  const overdue=delegated.find(n=>n.eventKey===overdueKey);
  await assertApprovalStageIntent(pool,overdue,delegate.id,sourceKind);
  await assertApprovalStageIntent(pool,named.find(n=>n.eventId===overdue.eventId),reviewer.id,sourceKind);
  if (escalation&&![delegate.id,reviewer.id].includes(escalation.id)) {
    const target=await timedNotices(escalation);
    assert.equal(target.length,1);
    assert.equal(target[0].eventId,overdue.eventId);
    assert.deepEqual(target[0].reasons,['escalation_target']);
    await assertApprovalStageIntent(pool,target[0],escalation.id,sourceKind);
  }
  const {rows}=await pool.query(`select e.kind,a.attempt,a.failure from commercial_review_stage_notice_events e
    join commercial_review_stage_notice_attempts a on a.event_id=e.id where e.draft_id=$1 order by e.kind,a.attempt`,[draftId]);
  assert.deepEqual(rows,[{kind:'Overdue',attempt:1,failure:null},{kind:'Reminder',attempt:1,failure:null}]);
}
