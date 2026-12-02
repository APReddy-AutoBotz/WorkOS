import {z} from 'zod';
import {delegationBindingSchema,type DelegationBinding} from './canonicalDelegations';

const timestamp = z.string().datetime({offset:true});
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
