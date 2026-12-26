import * as z from 'zod';

const terms = {
  effectiveFrom:z.string().date(),
  profile:z.enum(['accepted_unit','approved_period','disabled']),
  precision:z.number().int().min(0).max(4).nullable(),
};
const validPrecision = row => (row.profile === 'disabled') === (row.precision === null);
export const policyCommand = z.object({
  ...terms, previousId:z.string().uuid().nullable(), reason:z.string().trim().min(3).max(1000),
}).strict().refine(validPrecision);

export const scheduledPolicy = z.object({
  ...terms, engagementId:z.string().min(1), id:z.string().uuid(), ownerId:z.string().uuid(),
  reason:z.string().min(3).max(1000).refine(value=>value===value.trim()),
}).strict().refine(validPrecision);

export function matchesScheduledPolicy(record,command) {
  return !!record && record.id !== command.previousId && record.profile === command.profile &&
    record.effectiveFrom === command.effectiveFrom && record.precision === command.precision &&
    record.reason === command.reason;
}

export const policySchedule = z.object({
  engagementId:z.string().min(1), asOf:z.string().date(),
  latest:scheduledPolicy.nullable(), effective:scheduledPolicy.nullable(),
}).strict().refine(({engagementId,asOf,latest,effective})=>{
  if (!latest) return effective === null;
  if (latest.engagementId !== engagementId || (effective && effective.engagementId !== engagementId)) return false;
  if (latest.effectiveFrom > asOf)
    return !effective || (effective.effectiveFrom <= asOf && effective.id !== latest.id);
  return !!effective && Object.keys(latest).every(key=>latest[key] === effective[key]);
});
