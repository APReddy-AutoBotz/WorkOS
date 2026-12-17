export const invoiceReviewAuditVersion = 'status-v1';

export function invoiceReviewCancellationAudit({batchId, instanceId, invalidationId, reason}) {
  const review = {batchId, instanceId};
  return {
    module: 'Invoice Batch Approval',
    action: 'Cancel Review',
    entityType: 'InvoiceBatchApproval',
    entityId: invalidationId,
    oldValue: {...review, status: 'Pending'},
    newValue: {...review, invalidationId, status: 'Cancelled'},
    reason,
    details: 'Recorded the invoice review status change.',
  };
}
