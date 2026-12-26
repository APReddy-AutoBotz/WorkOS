import * as z from 'zod';
import { validMilestoneEvidence } from '../../shared/milestone-billing-eligibility.mjs';
import { canonicalHours } from '../../shared/work-hours.mjs';

const uuid = z.string().uuid(),
  id = z.string().trim().min(1).max(200),
  date = z.string().date(),
  amount = z.string().regex(/^(?:0|[1-9]\d{0,15})(?:\.\d{1,4})?$/);
const assertion = z
  .object({
    kind: z.enum(['INTERNAL_ASSERTION', 'CLIENT_EVIDENCE_ASSERTION']),
    reference: id,
    url: z.string(),
  })
  .strict();
const amendmentIds = {contractAmendmentId:id.nullable(),engagementAmendmentId:id.nullable()};
export const milestoneSourceTerms = z.object({contractVersionId:id,...amendmentIds}).strict()
  .refine(v=>Boolean(v.contractAmendmentId || v.engagementAmendmentId));
const milestoneEvidenceFields = {
  milestoneId:id,engagementId:id,contractVersionId:id,engagementLifecycleId:id,contractLifecycleId:id,dueOn:date,
  evidence:z.array(assertion).min(1).max(2),ownerUserId:uuid,ownerRole:id,policyId:uuid,decisionId:uuid,
  currency:z.string().regex(/^[A-Z]{3}$/),amount,
};
export const milestoneInvoiceEvidence = z.discriminatedUnion('sourceVersion',[
  z.object({...milestoneEvidenceFields,sourceVersion:z.literal(1)}).strict(),
  z.object({...milestoneEvidenceFields,sourceVersion:z.literal(2),...amendmentIds}).strict(),
])
  .refine(
    (v) =>
      (v.sourceVersion === 1 || Boolean(v.contractAmendmentId || v.engagementAmendmentId)) &&
      /[1-9]/.test(v.amount) &&
      validMilestoneEvidence(
        v.evidence,
        v.evidence.map((x) => x.kind),
      ),
  );
export const milestoneEvidenceMatches = (
  e: z.infer<typeof milestoneInvoiceEvidence>,
  engagementId: string,
  currency: string,
  value: string,
) => {
  try {
    return (
      e.engagementId === engagementId &&
      e.currency === currency &&
      canonicalHours(e.amount) === canonicalHours(value)
    );
  } catch {
    return false;
  }
};
