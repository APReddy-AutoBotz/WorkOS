import {
  invoiceBatchApprovals,
  type InvoiceApprovalSource,
  type InvoiceBatchApproval,
  type InvoiceApprovalOperation,
} from './invoiceBatchApprovals';
import { hasRatePermission, type RateContext } from './rateCandidates';
import { ownsReviewedRateDecision, runReviewedRateDecisions, type ReviewedDecisionResult } from './reviewedRateDecisionQueue';
import { canonicalHours } from '../../shared/work-hours.mjs';
import { approvalUuid } from '../../shared/work-approval.mjs';

type Decision = 'Approved' | 'Rejected';
type DecisionOperation = Extract<InvoiceApprovalOperation, { type: 'decision' }>;
export type ReviewedInvoice = Readonly<{
  engagementId: string;
  approval: InvoiceBatchApproval;
  batch: InvoiceApprovalSource;
  operation: DecisionOperation;
  actorId: string;
  activeRole: string;
  ownerKey: string;
}>;
export type InvoiceBatchResult = ReviewedDecisionResult<InvoiceBatchApproval>;
const freeze = <T>(value: T): T => {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
};
export const reviewInvoiceDecision = (
  page: Awaited<ReturnType<typeof invoiceBatchApprovals.inspect>>,
  decision: Decision,
  reason: string,
  requestId = crypto.randomUUID(),
): ReviewedInvoice => {
  const { approval, batch } = page,
    stage = approval.state.currentStage;
  if (
    !approval.current ||
    approval.state.status !== 'Pending' ||
    stage === null ||
    !batch.current ||
    batch.state !== 'Under Review' ||
    approval.batchId !== batch.id ||
    approval.lineageHash !== batch.lineageHash ||
    approval.lineCount !== batch.lineCount ||
    approval.currency !== batch.currency ||
    canonicalHours(approval.total) !== canonicalHours(batch.total) ||
    !Array.isArray(batch.lines) ||
    batch.lines.length !== batch.lineCount ||
    batch.lines.some((line) =>
      batch.sourceType === 'MILESTONE_ACCEPTANCE'
        ? !('sourceType' in line) || line.sourceType !== 'MILESTONE_ACCEPTANCE' || line.snapshotId !== null
        : 'sourceType' in line || typeof line.snapshotId !== 'string',
    ) ||
    (batch.sourceType === 'MILESTONE_ACCEPTANCE' &&
      !hasRatePermission('commercial.milestone_billing.view')) ||
    !approvalUuid(requestId) ||
    !['Approved', 'Rejected'].includes(decision) ||
    reason.trim().length < 3 ||
    reason.trim().length > 1000
  )
    throw Error('Inspect a current invoice review and enter a decision and reason.');
  const operation: DecisionOperation = {
    type: 'decision',
    id: approval.id,
    data: { requestId, expectedSequence: approval.state.sequence, decision, reason: reason.trim() },
  };
  return freeze(
    JSON.parse(
      JSON.stringify({
        engagementId: batch.engagementId,
        approval,
        batch,
        operation,
        actorId: page.actorUserId,
        activeRole: page.activeRole,
        ownerKey: page.ownerKey,
      }),
    ) as ReviewedInvoice,
  );
};
export const executeReviewedInvoices = (
  items: readonly ReviewedInvoice[],
  ctx: RateContext | null,
  live: () => boolean,
  report: (result: InvoiceBatchResult) => void,
) => runReviewedRateDecisions(items, ctx, 'invoice', item => ({
  reviewId:item.approval.id,
  requestId:item.operation.data.requestId,
  ownerKey:item.ownerKey,
  activeRole:item.activeRole,
}), async (item, c) => {
  const approval = await invoiceBatchApprovals.run(item.operation, item.engagementId, c);
  return 'batchId' in approval && matchesReviewedInvoice(item, approval) ? approval : null;
},live,report);

const matchesReviewedInvoice = (item: ReviewedInvoice, approval: InvoiceBatchApproval) => {
  try {
    return (
      approval.id === item.approval.id &&
      approval.batchId === item.batch.id &&
      approval.lineageHash === item.batch.lineageHash &&
      approval.lineCount === item.batch.lineCount &&
      approval.currency === item.batch.currency &&
      canonicalHours(approval.total) === canonicalHours(item.batch.total)
    );
  } catch {
    return false;
  }
};
export const reconcileReviewedInvoice = async (
  item: ReviewedInvoice,
  ctx: RateContext | null,
): Promise<InvoiceBatchApproval> => {
  if (!ctx || !await ownsReviewedRateDecision(item,ctx))
    throw Error('The original account, role and scope are required.');
  const approval = await invoiceBatchApprovals.run(item.operation, item.engagementId, ctx, true);
  if (!('batchId' in approval) || !matchesReviewedInvoice(item, approval))
    throw Error('The original decision receipt is unavailable.');
  return approval;
};
