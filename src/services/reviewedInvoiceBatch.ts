import {
  canReadInvoiceApprovalSource,
  invoiceBatchApprovals,
  type InvoiceApprovalSource,
  type InvoiceBatchApproval,
  type InvoiceApprovalOperation,
} from './invoiceBatchApprovals';
import type { RateContext } from './rateCandidates';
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
const invoiceAmount = (value: string) => value.startsWith('-')
  ? '-' + canonicalHours(value.slice(1))
  : canonicalHours(value);

const sourceMatchesReview = (batch: InvoiceApprovalSource, approval: InvoiceBatchApproval) => {
  const credit = batch.sourceType === 'FULL_LINE_REVERSAL';
  return approval.batchId === batch.id &&
    approval.policy.engagementId === batch.engagementId &&
    approval.lineageHash === batch.lineageHash &&
    approval.lineCount === batch.lineCount &&
    approval.currency === batch.currency &&
    approval.sourceType === (credit ? 'FULL_LINE_REVERSAL' : undefined) &&
    batch.total.startsWith('-') === credit &&
    invoiceAmount(approval.total) === invoiceAmount(batch.total);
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
    !sourceMatchesReview(batch, approval) ||
    !Array.isArray(batch.lines) ||
    batch.lines.length !== batch.lineCount ||
    batch.lines.some(line => batch.sourceType
      ? !('sourceType' in line) || line.sourceType !== batch.sourceType || line.snapshotId !== null
      : 'sourceType' in line || !approvalUuid(line.snapshotId)) ||
    !canReadInvoiceApprovalSource(batch) ||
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
    const transition = approval.transitions.find(row => row.requestId === item.operation.data.requestId);
    return (
      approval.id === item.approval.id &&
      approval.policy.id === item.approval.policy.id &&
      sourceMatchesReview(item.batch, approval) &&
      Boolean(transition && transition.stage === item.approval.state.currentStage &&
        transition.actorId === item.actorId && transition.activeRole === item.activeRole)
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
