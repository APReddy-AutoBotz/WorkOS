import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {migrateCommercialDatabase} from './commercial-drafting-test.mjs';
import {expectedMigrationsFrom} from './expected-migrations.mjs';
import {assertReversalLifecycleAudit,withIncompleteReversalAudit} from './invoice-reversal-lifecycle-audit-test.mjs';
import {readApprovalOwner} from './work-approval-test.mjs';

const expect=(reply,status)=>{
  assert.equal(reply.status,status,JSON.stringify(reply.body));
  return reply.body;
};

export async function verifyCorrectionReviewReplacement({
  pool,request,path,scope,requester,reviewer,original,ownerKey,batchId,lineId,
}) {
  const read=()=>request(path+'/review',{identity:requester});
  const stored=async()=> (await pool.query(`select to_jsonb(s)-array['supersedes_id','replacement_request_id','replacement_sequence','replacement_reason'] row
    from invoice_reversal_reviews s where id=$1`,[original.id])).rows[0].row;
  const invoiceEvidence=async()=> (await pool.query(`
    select (select to_jsonb(r) from invoice_line_reversal_requests r where r.id=$1) request,
      (select to_jsonb(l) from invoice_draft_lines l where l.id=$2) line,
      (select jsonb_agg(a order by a.id) from invoice_csv_artifacts a where a.batch_id=$3) artifacts,
      (select jsonb_agg(o order by o.item_id) from invoice_draft_occupancies o where o.batch_id=$3) occupancies,
      (select count(*)::int from billing_eligibility_events e where e.reverses_event_id=(select event_id from invoice_draft_lines where id=$2)) issued
  `,[original.requestId,lineId,batchId])).rows[0];
  const previous=await stored(), source=await invoiceEvidence();
  const {review:beforeUpgrade,recovery}=expect(await read(),200);
  assert.equal(beforeUpgrade.id,original.id);
  assert.equal(recovery,undefined);
  assert.deepEqual((await migrateCommercialDatabase(pool)).applied,expectedMigrationsFrom('222_wos06_invoice_correction_review_replacement'));
  assert.deepEqual(await stored(),previous);
  assert.deepEqual(await invoiceEvidence(),source);
  assert.deepEqual((await migrateCommercialDatabase(pool)).applied,[]);
  const {review:pending,recovery:available}=expect(await read(),200);
  assert.deepEqual(pending,beforeUpgrade);
  assert.deepEqual(available,{confirmationId:original.confirmationId});
  const command={
    expectedOwnerKey:ownerKey, requestId:original.requestId, reviewId:original.id,
    expectedSequence:pending.sequence, policyId:original.policyId, confirmationId:available.confirmationId,
    replacementRequestId:randomUUID(), reason:'Synthetic correction reviewer recovery',
  };
  const replace=(body=command,identity=requester,organizationScope=scope)=>request(path+'/review/replacements',{
    method:'POST',identity,body,scope:organizationScope,
  });
  expect(await replace({...command,expectedOwnerKey:await readApprovalOwner(request,reviewer)},reviewer),403);
  expect(await replace(command,requester,{organizationId:scope.organizationId,legalEntityId:scope.otherLegalEntityId}),403);
  expect(await replace({...command,expectedSequence:pending.sequence+1}),409);
  expect(await replace({...command,confirmationId:original.confirmationId ? null : randomUUID()}),409);
  await withIncompleteReversalAudit(pool,replace);
  assert.deepEqual(expect(await read(),200).review,pending);
  assert.deepEqual(await invoiceEvidence(),source);

  const attempts=await Promise.all([replace(),replace()]);
  assert.deepEqual(attempts.map(r=>r.status).sort(),[200,201],JSON.stringify(attempts.map(r=>r.body)));
  const committed=attempts.find(r=>r.status===201), review=committed.body.review;
  assert.equal(review.state,'Pending');
  assert.equal(review.sequence,0);
  assert.notEqual(review.id,original.id);
  assert.deepEqual(review.replacement,{supersedesId:original.id,replacementRequestId:command.replacementRequestId,
    sequence:command.expectedSequence,reason:command.reason});
  assert.deepEqual(expect(attempts.find(r=>r.status===200),200).review,review);
  expect(await replace({...command,reason:'Changed earlier request reason'}),409);
  expect(await replace({...command,replacementRequestId:randomUUID()}),409);
  const occupiedAttempt=expect(await request(path+'/review/history/'+original.id,{identity:requester}),200);
  assert.equal(occupiedAttempt.review.state,'Superseded');
  assert.equal(occupiedAttempt.review.sequence,pending.sequence);
  expect(await request(path+'/review/history/'+review.id,{identity:requester}),404);
  const oldDecision='/api/v1/work-approvals/reversal-reviews/'+original.id;
  assert.equal(expect(await request(oldDecision,{identity:reviewer}),200).review.canDecide,false);
  expect(await request(oldDecision+'/decisions',{method:'POST',identity:reviewer,body:{
    expectedOwnerKey:await readApprovalOwner(request,reviewer),expectedSequence:0,
    policyId:original.policyId,confirmationId:original.confirmationId,decision:'Approved',reason:'Synthetic old review refusal',
  }}),409);
  assert.deepEqual(await stored(),previous);
  assert.deepEqual(await invoiceEvidence(),source);
  const {rows:[newReview]}=await pool.query('select delivery_id from invoice_reversal_reviews where id=$1',[review.id]);
  await assertReversalLifecycleAudit(pool,{
    entityType:'Invoice Reversal Review',id:review.id,action:'Replace Invoice Correction Review',
    actor:requester,scope,reason:command.reason,headers:committed.response.headers,
    before:{requestId:original.requestId,reviewId:original.id,state:'Pending',sequence:command.expectedSequence},
    after:{requestId:original.requestId,reviewId:review.id,state:'Pending',lineId,batchId,confirmationId:review.confirmationId,
      reviewerId:review.reviewerId,reviewerRole:review.reviewerRole,policyId:review.policyId,deliveryId:newReview.delivery_id,
      supersedesId:original.id,replacementRequestId:command.replacementRequestId},
  });
  return {review,replace:(body={})=>replace({...command,reviewId:review.id,replacementRequestId:randomUUID(),...body})};
}
