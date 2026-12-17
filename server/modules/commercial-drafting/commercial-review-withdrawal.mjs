import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {fail} from './contracts.mjs';

export const commercialWithdrawalInput = z.object({
  requestId:z.string().uuid(),expectedPolicyId:z.string().uuid(),
  expectedStage:z.number().int().min(0).max(9),reason:z.string().trim().min(3).max(1000),
}).strict();

export async function commercialWithdrawalAvailable(c) {
  const {rows:[schema]}=await c.query("select to_regclass('public.commercial_review_withdrawals') is not null as \"commercialWithdrawalReady\"");
  return schema?.commercialWithdrawalReady===true;
}

export const commercialActiveDraftSql = (available,alias) => available
  ? `not exists(select from commercial_review_withdrawals w where w.draft_id=${alias}.id)` : 'true';

const receiptColumns = `id,draft_id as "draftId",actor_id as "actorId",active_role as "activeRole",
  request_id as "requestId",stage,reason,operation_id as "operationId",created_at as "createdAt"`;

export async function readCommercialWithdrawal(c,draftId) {
  const withdrawalReady=await commercialWithdrawalAvailable(c);
  const withdrawal=withdrawalReady
    ? (await c.query(`select ${receiptColumns} from commercial_review_withdrawals where draft_id=$1`,[draftId])).rows[0] : null;
  return {withdrawalReady,withdrawal};
}

export function commercialWithdrawalFields(state,owns) {
  if (state.withdrawal) return {withdrawal:state.withdrawal};
  return state.withdrawalReady && owns && state.status==='Pending' ? {canWithdraw:true} : {};
}

export async function withdrawCommercialReview(c,r,draft,state,input,audit) {
  const {sub,activeRole}=r.user;
  if (!state.withdrawalReady || draft.policy_id!==input.expectedPolicyId)
    fail(409,'COMMERCIAL_WITHDRAWAL_STALE','Reload the retained proposal and stage before withdrawing.');
  if (draft.proposer_id!==sub || draft.proposer_role!==activeRole)
    fail(403,'COMMERCIAL_WITHDRAWAL_DENIED','The original proposer and active role are required.');
  await c.query('select lock_commercial_candidate_identity($1,$2,$3,$4)',[draft.organization_id,draft.legal_entity_id,sub,activeRole]);
  const {rows:[authority]}=await c.query(`select commercial_review_withdrawal_actor_valid(p,$2,$3) allowed,p.entity_type,p.entity_id
    from budget_approval_policies p where p.id=$1`,[draft.policy_id,sub,activeRole]);
  if (!authority?.allowed) fail(403,'COMMERCIAL_WITHDRAWAL_DENIED','Current scoped proposal authority is required.');
  const {rows:[prior]}=await c.query(`select ${receiptColumns} from commercial_review_withdrawals where actor_id=$1 and request_id=$2`,
    [sub,input.requestId]);
  if (prior) {
    if (prior.draftId!==draft.id || prior.activeRole!==activeRole || prior.stage!==input.expectedStage || prior.reason!==input.reason)
      fail(409,'COMMERCIAL_WITHDRAWAL_STALE','This request already has different retained withdrawal evidence.');
    return;
  }
  if (state.status!=='Pending' || state.stage!==input.expectedStage)
    fail(409,'COMMERCIAL_WITHDRAWAL_STALE','Reload the pending proposal before withdrawing.');
  await c.query("select set_config('workos.budget_approval_transition_context',$1,true)",
    [JSON.stringify({draftId:draft.id,operationId:r.operationId,actorId:sub,role:activeRole})]);
  const id=randomUUID();
  await c.query(`insert into commercial_review_withdrawals(id,draft_id,actor_id,active_role,request_id,stage,reason,operation_id)
    values($1,$2,$3,$4,$5,$6,$7,$8)`,[id,draft.id,sub,activeRole,input.requestId,input.expectedStage,input.reason,r.operationId]);
  const reference={sourceType:authority.entity_type,sourceId:authority.entity_id,policyId:draft.policy_id,termsWitness:draft.witness};
  await audit(c,r,{
    module:'Commercial Approvals',action:'Withdraw Commercial Review',entityType:'Commercial Review',entityId:draft.id,
    oldValue:{...reference,status:'Pending',stage:input.expectedStage},
    newValue:{...reference,status:'Withdrawn',stage:null,withdrawalId:id,requestId:input.requestId},
    source:'Web',reason:'See the protected review record.',details:'Retained the requester withdrawal of the inspected pending commercial review.',
  });
}
