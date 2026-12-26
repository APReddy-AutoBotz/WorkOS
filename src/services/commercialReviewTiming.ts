import * as z from 'zod';
import {delegationBindingSchema,type DelegationBinding} from './canonicalDelegations';

const timestamp = z.string().datetime({offset:true});
const uuid=z.string().uuid();
const commercialReviewBoundary=z.tuple([z.string().datetime({precision:6}).refine(value=>!value.startsWith('0000')),uuid]);
export const commercialReviewNextBefore=z.string().max(64).refine(value=>
  commercialReviewBoundary.safeParse(value.split('~')).success).optional();

export type CommercialReviewPage={overdueOnly?:boolean;before?:string};
export function commercialReviewPageQuery({overdueOnly,before}:CommercialReviewPage={}) {
  const query=new URLSearchParams();
  if (overdueOnly) query.set('overdueOnly','true');
  if (before) query.set('before',before);
  return query.size?'?'+query.toString():'';
}
const withdrawalReceipt=z.object({
  id:uuid,draftId:uuid,actorId:uuid,activeRole:z.string().min(1),requestId:uuid,stage:z.number().int().min(0).max(9),
  reason:z.string().min(3).max(1000),operationId:z.string().min(1),createdAt:timestamp,
}).strict();
export const commercialReviewStatus=z.enum(['Draft','Pending','Approved','Rejected','Applied','Withdrawn']);
export const commercialWithdrawalFields={canWithdraw:z.literal(true).optional(),withdrawal:withdrawalReceipt.optional()};
export type CommercialWithdrawalReceipt=z.infer<typeof withdrawalReceipt>;
export type CommercialWithdrawalCommand={requestId:string;expectedPolicyId:string;expectedStage:number;reason:string};

export function confirmCommercialWithdrawal<T extends {id:string;policyId:string;status:string;stage?:number|null;withdrawal?:CommercialWithdrawalReceipt}>(
  review:T,draftId:string,command:CommercialWithdrawalCommand,
) {
  const receipt=review.withdrawal;
  if (review.id!==draftId || review.policyId!==command.expectedPolicyId || review.status!=='Withdrawn' ||
      review.stage!==null || !receipt || receipt.draftId!==draftId || receipt.requestId!==command.requestId ||
      receipt.stage!==command.expectedStage || receipt.reason!==command.reason)
    throw new Error('The withdrawal receipt could not be confirmed. Reload the proposal.');
  return review;
}

export const commercialStageDeadline = z.object({
  stage:z.number().int().min(0).max(9), dueAt:timestamp, observedAt:timestamp, overdue:z.boolean(),
}).strict().optional();
export const commercialStageDueMinutes = z.number().int().positive().max(2147483647).optional();

export const commercialStageNoticeSettings = z.object({
  locale:z.string().regex(/^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8}){0,4}$/),
  reminderLeadMinutes:commercialStageDueMinutes,
  escalation:z.object({userId:z.string().uuid(),role:z.string().min(1).max(80)}).strict().optional(),
  overdueTemplate:z.object({key:z.literal('approval.overdue_or_escalated'),
    subject:z.string().min(1).max(200),body:z.string().min(1).max(8000)}).strict().optional(),
}).strict().optional();
export type CommercialStageNoticeSettings = NonNullable<z.infer<typeof commercialStageNoticeSettings>>;

export const commercialStageNoticeHistory = z.array(z.object({
  stage:z.number().int().min(0).max(9),dueAt:timestamp,kind:z.enum(['Reminder','Overdue']),
  attempts:z.number().int().nonnegative(),
  status:z.enum(['Delivered','Expired','Recipient unavailable','Template unavailable','Pending']),
}).strict()).max(20).optional();
export type CommercialStageNoticeHistory = z.infer<typeof commercialStageNoticeHistory>;

export const commercialReviewDelegationEvidence = z.array(delegationBindingSchema).min(1).max(10).optional();
export const commercialReviewDelegationReference = z.string().uuid().optional();

export function validCommercialReviewDelegationHistory(value:{
  delegations?:DelegationBinding[];
  history:{sequence:number;actorId:string;role:string;createdAt?:string;delegationBindingId?:string}[];
}) {
  const bindings=value.delegations??[];
  if (new Set(bindings.map(row=>row.stage)).size!==bindings.length ||
      new Set(bindings.map(row=>row.id)).size!==bindings.length) return false;
  return value.history.every(row=>!row.delegationBindingId || (row.createdAt!==undefined && bindings.some(binding=>
    binding.id===row.delegationBindingId && binding.stage+1===row.sequence &&
    binding.delegateUserId===row.actorId && binding.role===row.role)));
}
