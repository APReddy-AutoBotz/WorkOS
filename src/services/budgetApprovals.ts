import * as z from 'zod';
import {commercialReviewNextBefore,commercialReviewStatus,commercialWithdrawalFields,confirmCommercialWithdrawal,type CommercialWithdrawalCommand} from './commercialReviewTiming';
import {api,ApiClientError} from './apiClient';
import {commercialReviewDelegationEvidence,commercialReviewDelegationReference,validCommercialReviewDelegationHistory,commercialStageDeadline,commercialStageDueMinutes,commercialStageNoticeHistory,commercialStageNoticeSettings} from './commercialReviewTiming';
import {assertCommercialAmendmentContext,normalizeAmendmentTerms,type AmendmentInput,type CommercialAmendmentContext} from './commercialAmendments';

export const stagedBudgetReference = 'Staged budget review';
export type BudgetSource = 'Engagement'|'Project';
export type BudgetProposal = AmendmentInput & {previewToken:string};
const id = z.string().uuid();
const timestamp = z.string().datetime({offset:true});
const terms = z.unknown().transform(value=>normalizeAmendmentTerms(value));
const sourcePins=z.object({amendmentSequence:z.number().int().nonnegative(),
  lifecycleSequence:z.number().int().positive(),contractVersion:z.number().int().positive()}).strict();
const resolution=z.object({id,actorId:id,activeRole:z.string().min(1),requestId:id,
  approvalSequence:z.number().int().min(1).max(10),observedPins:sourcePins,reason:z.string().min(3),createdAt:timestamp}).strict();
export type BudgetResolutionCommand={requestId:string;expectedPolicyId:string;expectedApprovalSequence:number;
  expectedSourcePins:z.infer<typeof sourcePins>;reason:string};
const draft = z.object({id,policyId:id,status:z.enum([...commercialReviewStatus.options,'Superseded']),...commercialWithdrawalFields,
  sourceChanged:z.literal(true).optional(),resolution:resolution.optional(),resolutionPins:sourcePins.optional(),
  stage:z.number().int().min(0).max(9).nullable(),stageDeadline:commercialStageDeadline,stageNoticeHistory:commercialStageNoticeHistory,delegations:commercialReviewDelegationEvidence,createdAt:timestamp,before:terms,after:terms,
  effectiveOn:z.string().date(),reason:z.string().min(3),amendmentId:z.string().min(1).nullable(),owns:z.boolean(),canDecide:z.boolean(),
  history:z.array(z.object({sequence:z.number().int().min(0).max(10),outcome:z.enum(['Submitted','Approved','Rejected']),
    actorId:id,role:z.string().min(1),reason:z.string().min(3),createdAt:timestamp,delegationBindingId:commercialReviewDelegationReference}).strict()).max(11)}).strict().refine(validCommercialReviewDelegationHistory);
const threshold=z.string().regex(/^(?:0|[1-9]\d{0,13})(?:\.\d{1,4})?$/).optional();
const workspace=z.object({currentPolicyId:id.nullable(),latestPolicyId:id.nullable(),
  minimumBudgetValue:threshold,latestMinimumBudgetValue:threshold,latestStageDueMinutes:commercialStageDueMinutes,latestStageNotices:commercialStageNoticeSettings,
  nextBefore:commercialReviewNextBefore,drafts:z.array(draft).max(20)}).strict()
  .refine(row=>(row.minimumBudgetValue===undefined||row.currentPolicyId!==null)
    &&(row.latestMinimumBudgetValue===undefined||row.latestPolicyId!==null));
export type BudgetApprovalWorkspace=z.infer<typeof workspace>;

export async function budgetApprovalRequest<T extends z.ZodTypeAny>(context:CommercialAmendmentContext|null,type:BudgetSource,
  sourceId:string,path:string,schema:T,body?:Record<string,unknown>,manage=false):Promise<z.infer<T>> {
  const owner=assertCommercialAmendmentContext(context,manage);
  const result=await api.requestWithContext<unknown>(body?'POST':'GET',
    `/api/v1/commercial-drafting/amendments/${type}/${encodeURIComponent(sourceId)}/${path}`,body,owner.request);
  assertCommercialAmendmentContext(owner,manage);
  const parsed=schema.safeParse(result);
  if (!parsed.success) throw new ApiClientError('Budget approval response could not be confirmed.',{status:502});
  return parsed.data;
}

export async function withdrawBudgetReview(context:CommercialAmendmentContext|null,type:BudgetSource,sourceId:string,
  draftId:string,command:CommercialWithdrawalCommand) {
  const result=await budgetApprovalRequest(context,type,sourceId,`budget-drafts/${encodeURIComponent(draftId)}/withdrawals`,draft,command,true);
  return confirmCommercialWithdrawal(result,draftId,command);
}

export async function resolveBudgetApproval(context:CommercialAmendmentContext|null,type:BudgetSource,sourceId:string,
  draftId:string,command:BudgetResolutionCommand) {
  const result=await budgetApprovalRequest(context,type,sourceId,`budget-drafts/${encodeURIComponent(draftId)}/resolutions`,draft,command);
  const saved=result.resolution;
  if (result.id!==draftId || result.policyId!==command.expectedPolicyId || result.status!=='Superseded' || !saved
    || saved.requestId!==command.requestId || saved.reason!==command.reason || saved.approvalSequence!==command.expectedApprovalSequence
    || saved.observedPins.amendmentSequence!==command.expectedSourcePins.amendmentSequence
    || saved.observedPins.lifecycleSequence!==command.expectedSourcePins.lifecycleSequence
    || saved.observedPins.contractVersion!==command.expectedSourcePins.contractVersion) {
    throw new ApiClientError('Budget resolution receipt could not be confirmed. Reload the proposal.',{status:502});
  }
  return result;
}

export const budgetApprovals = {
  workspace, draft, policyReceipt:z.object({id}).strict(),
  adoptionReceipt:z.object({id:z.string().startsWith('amendment-')}).strict(),
};
