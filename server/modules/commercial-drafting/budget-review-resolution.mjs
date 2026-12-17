import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {z} from 'zod';
import {fail} from './contracts.mjs';

const sourcePins=z.object({
  amendmentSequence:z.number().int().nonnegative(),
  lifecycleSequence:z.number().int().positive(),
  contractVersion:z.number().int().positive(),
}).strict();
export const budgetResolutionInput=z.object({
  requestId:z.string().uuid(),expectedPolicyId:z.string().uuid(),
  expectedApprovalSequence:z.number().int().min(1).max(10),expectedSourcePins:sourcePins,
  reason:z.string().trim().min(3).max(1000),
}).strict();

export async function budgetResolutionAvailable(c) {
  const {rows:[schema]}=await c.query("select to_regclass('public.budget_review_resolutions') is not null as ready");
  return schema?.ready===true;
}

export const unresolvedBudgetReviewSql=(ready,alias)=>ready
  ? `not exists(select from budget_review_resolutions resolved where resolved.draft_id=${alias}.id)` : 'true';

const receiptColumns=`id,actor_id as "actorId",active_role as "activeRole",request_id as "requestId",
  approval_sequence as "approvalSequence",observed_pins as "observedPins",reason,created_at as "createdAt"`;

export async function readBudgetResolution(c,draftId,actor) {
  const {rows:[resolution]}=await c.query(`select ${receiptColumns} from budget_review_resolutions where draft_id=$1`,[draftId]);
  if (resolution) return {resolution};
  if (!actor) return {};
  const {rows:[source]}=await c.query(`select budget_review_resolution_pins(p,d) as pins,
    budget_review_resolution_actor_valid(p,d,$2,$3) as "canResolve"
    from budget_approval_drafts d join budget_approval_policies p on p.id=d.policy_id
    where d.id=$1`,[draftId,actor.userId,actor.role]);
  return source?.pins?{sourceChanged:true,...(source.canResolve?{resolutionPins:source.pins}:{})}:{};
}

const stale=()=>fail(409,'BUDGET_REVIEW_RESOLUTION_STALE','Reload the approved budget proposal and its current source before resolving it.');

export async function resolveBudgetReview(c,r,row,state,input,audit) {
  const {sub,activeRole}=r.user;
  if (!await budgetResolutionAvailable(c)) stale();
  await c.query('select lock_commercial_candidate_identity($1,$2,$3,$4)',[row.organization_id,row.legal_entity_id,sub,activeRole]);
  const {rows:[authority]}=await c.query(`select p.entity_type,p.entity_id,budget_review_resolution_actor_valid(p,d,$2,$3) allowed,
    budget_review_resolution_pins(p,d) pins
    from budget_approval_drafts d join budget_approval_policies p on p.id=d.policy_id where d.id=$1`,[row.id,sub,activeRole]);
  if (!authority?.allowed) fail(403,'BUDGET_APPROVAL_DENIED','A current independent named budget reviewer is required.');
  if (row.policy_id!==input.expectedPolicyId) stale();
  const {rows:[previous]}=await c.query(`select draft_id as "draftId",${receiptColumns}
    from budget_review_resolutions where actor_id=$1 and request_id=$2`,[sub,input.requestId]);
  if (previous) {
    if (previous.draftId!==row.id || previous.activeRole!==activeRole || previous.approvalSequence!==input.expectedApprovalSequence
      || previous.reason!==input.reason || !isDeepStrictEqual(previous.observedPins,input.expectedSourcePins)) stale();
    return;
  }
  const approval=state.rows.at(-1);
  if (state.status!=='Approved' || approval?.sequence!==input.expectedApprovalSequence
    || !authority.pins || !isDeepStrictEqual(authority.pins,input.expectedSourcePins)) stale();
  const id=randomUUID();
  await c.query("select set_config('workos.budget_review_resolution_context',$1,true)",
    [JSON.stringify({draftId:row.id,operationId:r.operationId,actorId:sub,role:activeRole})]);
  await c.query(`insert into budget_review_resolutions(id,draft_id,actor_id,active_role,request_id,approval_sequence,observed_pins,reason,operation_id)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[id,row.id,sub,activeRole,input.requestId,approval.sequence,
    authority.pins,input.reason,r.operationId]);
  const evidence={sourceType:authority.entity_type,sourceId:authority.entity_id,policyId:row.policy_id,
    termsWitness:row.witness,approvalSequence:approval.sequence};
  await audit(c,r,{module:'Commercial Approvals',action:'Resolve Stale Budget Approval',entityType:'Commercial Review',
    entityId:row.id,oldValue:{...evidence,status:'Approved'},newValue:{...evidence,status:'Superseded',
      resolutionId:id,requestId:input.requestId,observedPins:authority.pins},
    source:'Web',reason:'See the protected review record.',details:'Retained the independent resolution of an approved, unapplied budget review.'});
}
