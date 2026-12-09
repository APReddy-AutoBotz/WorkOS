import { approvalUuid } from '../../shared/work-approval.mjs';
import { canActAtStage } from './canonicalDelegations';
import {
  commercialCandidateApprovals,
  type ApprovalOperation,
  type CommercialApproval,
} from './commercialCandidateApprovals';
import { hasRatePermission, type RateContext, type RateKind } from './rateCandidates';
import { ownsReviewedRateDecision, runReviewedRateDecisions, type ReviewedDecisionResult } from './reviewedRateDecisionQueue';

export type CommercialReviewSource = Awaited<ReturnType<typeof commercialCandidateApprovals.inspectReviewSource>>;
type Decision = 'Approved' | 'Rejected';
type DecisionOperation = Extract<ApprovalOperation,{type:'decision'}>;
export type ReviewedCommercialDecision = Readonly<{
  kind: RateKind;
  actorId: string;
  activeRole: string;
  ownerKey: string;
  stage: number;
  bindingId?: string;
  operation: Readonly<{type:'decision'; id:string; data:Readonly<DecisionOperation['data']>}>;
}>;
export type CommercialBatchResult = ReviewedDecisionResult<CommercialApproval>;

export const canReviewCommercialKind = (kind: RateKind) => [
  'commercial.contracts.view','approvals.view','notifications.view','employees.view',
  ...(kind==='billing'
    ? ['commercial.rate_candidates.view','commercial.rate_approvals.decide']
    : ['commercial.cost_candidates.view','commercial.cost_approvals.decide']),
].every(hasRatePermission);

export const commercialReviewStages = (review: CommercialApproval) =>
  (review.policy.definition as {stages:{userId:string;role:string}[]}).stages;

export function canReviewCommercialSource(page: CommercialReviewSource) {
  const {approval,candidate,actorUserId,activeRole}=page;
  return approval.current && !approval.stageReviewerUnavailable && approval.state.status==='Pending' && approval.candidateId===candidate.id &&
    approval.requesterUserId!==actorUserId && canReviewCommercialKind(candidate.kind) &&
    canActAtStage(commercialReviewStages(approval),approval.delegations,approval.state.currentStage,actorUserId,activeRole);
}

export function reviewCommercialDecision(
  page: CommercialReviewSource, decision: Decision, reason: string, requestId = crypto.randomUUID(),
): ReviewedCommercialDecision {
  const {approval,candidate}=page;
  const stage=approval.state.currentStage;
  const note=reason.trim();
  if (!canReviewCommercialSource(page) || stage===null ||
      !['Approved','Rejected'].includes(decision) || note.length<3 || note.length>1000 || !approvalUuid(requestId))
    throw Error('Inspect a current commercial stage and enter a decision and reason.');

  const bindingId=approval.delegations?.find(binding =>
    binding.stage===stage && binding.delegateUserId===page.actorUserId && binding.eligible)?.id;
  return Object.freeze({
    kind:candidate.kind, actorId:page.actorUserId, activeRole:page.activeRole, ownerKey:page.ownerKey, stage,bindingId,
    operation:Object.freeze({type:'decision',id:approval.id,data:Object.freeze({
      requestId,expectedCandidateId:candidate.id,expectedOwnerEventId:approval.ownerEventId,
      expectedPolicyId:approval.policy.id,expectedSequence:approval.state.sequence,decision,reason:note,
    })}),
  });
}

async function readOrDecide(item: ReviewedCommercialDecision, ctx: RateContext, receipt=false) {
  const approval = await commercialCandidateApprovals.run(item.operation,item.operation.data.expectedCandidateId,item.kind,ctx,receipt);
  if (!('transitions' in approval)) return null;
  const transition = approval.transitions.find(row=>row.requestId===item.operation.data.requestId);
  return transition && transition.actorId===item.actorId && transition.stage===item.stage &&
    transition.delegationBindingId===item.bindingId ? approval : null;
}

export function executeReviewedCommercialDecisions(
  items: readonly ReviewedCommercialDecision[], ctx: RateContext | null,
  live: () => boolean, report: (result: CommercialBatchResult) => void,
) {
  return runReviewedRateDecisions(items,ctx,'commercial',item=>({
    reviewId:item.operation.id,requestId:item.operation.data.requestId,ownerKey:item.ownerKey,activeRole:item.activeRole,
  }),readOrDecide,live,report);
}

export async function reconcileReviewedCommercialDecision(item: ReviewedCommercialDecision, ctx: RateContext) {
  if (!await ownsReviewedRateDecision(item,ctx)) throw Error('The original account, role and scope are required.');
  const approval=await readOrDecide(item,ctx,true);
  if (!approval) throw Error('The original decision receipt is unavailable.');
  return approval;
}
