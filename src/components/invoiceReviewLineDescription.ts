import type { InvoiceApprovalSource } from '../services/invoiceBatchApprovals';

export function invoiceReviewLineDescription(line: InvoiceApprovalSource['lines'][number]) {
  if (!('sourceType' in line)) return `snapshot ${line.snapshotId}`;
  switch (line.sourceType) {
    case 'FULL_LINE_REVERSAL':
      return `${line.evidence.adjustmentKind ?? 'correction'} for line ${line.evidence.originalLineId} · reversal decision ${line.evidence.decisionId}`;
    case 'FIXED_FEE_INSTALLMENT':
      return `installment ${line.evidence.installment} due ${line.evidence.dueOn} · contract version ${line.evidence.contractVersionId}`;
    case 'MANAGED_SERVICE_PERIOD':
      return `fixed period ${line.evidence.startsOn} through ${line.evidence.endsOn} · contract version ${line.evidence.contractVersionId} · review ${line.evidence.reviewId}`;
    case 'MANAGED_SERVICE_UNIT':
      return `service ${line.evidence.dimensionCode} · ${line.evidence.quantity} at ${line.evidence.unitPrice} · acceptance ${line.evidence.reviewId}`;
    case 'RETAINER_PERIOD':
      return `retainer ${line.evidence.startsOn} through ${line.evidence.endsOn} · statement ${line.evidence.statementId} · review ${line.evidence.reviewId}`;
    case 'MILESTONE_ACCEPTANCE':
      return `milestone ${line.evidence.milestoneId}`;
  }
}
