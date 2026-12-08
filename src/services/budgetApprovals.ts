import {z} from 'zod';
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
const draft = z.object({id,policyId:id,status:commercialReviewStatus,...commercialWithdrawalFields,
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

export const budgetApprovals = {
  workspace, draft, policyReceipt:z.object({id}).strict(),
  adoptionReceipt:z.object({id:z.string().startsWith('amendment-')}).strict(),
};
