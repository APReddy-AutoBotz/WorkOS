import {commercialReviewPage} from './commercial-review-pages.mjs';

export function noStoreCommercialApprovalRecords(_req,res,next) {
  res.set('Cache-Control','no-store');
  next();
}

export async function commercialApprovalRecordPage(req,kind,rows,readHistory) {
  const {organizationId,legalEntityId}=req.organizationScope;
  const source={kind,id:req.params.id};
  const {drafts:records,nextBefore}=await commercialReviewPage(rows,async row=>{
    const state=await readHistory(row);
    const retired=state.withdrawal??state.resolution;
    const disposition=['Applied','Withdrawn','Superseded'].includes(state.status)?state.status:null;
    const status=disposition==='Applied'?'Approved':retired?'Cancelled':state.status;
    return {
      id:row.id,source,policyId:row.policy_id,status,disposition,
      currentStage:state.stage,stageCount:row.stages.length,createdAt:row.created_at,
      stageDeadline:state.stageDeadline??null,
      applicationId:row.amendment_id??row.released_order_id??row.published_version_id??null,
      retirement:retired?{
        id:retired.id,actorId:retired.actorId,activeRole:retired.activeRole,
        reason:retired.reason,createdAt:retired.createdAt,
      }:null,
      history:state.rows.map(t=>({
        sequence:t.sequence,outcome:t.outcome,actorId:t.actor_id,activeRole:t.active_role,
        operationId:t.operation_id,reason:t.reason,createdAt:t.created_at,
        delegationBindingId:t.delegation_binding_id??null,
      })),
    };
  });
  return {contractVersion:'commercial-approval-records/1',organizationId,legalEntityId,source,records,...(nextBefore?{nextBefore}:{})};
}
