import {PERIOD_NOTICE_KEYS} from './work-period-notices.mjs';
import {assignmentEffectiveNoticeKey} from './assignment-effective-notice.mjs';
import {INVOICE_ACTION_REQUIRED} from './invoice-action-required.mjs';

export const LEGACY_RECEIPT_EVENTS = Object.freeze(['ApprovalRequested', 'ApprovalDecided', 'AllocationChangeApproved']);
export const protectedApprovalCorrectionKey = 'approval.rejected_or_correction_required';
export const approvalStageActionKey = 'approval.action_required';
export const approvalStageOverdueKey = 'approval.overdue_or_escalated';
export const commercialPromptKey = 'commercial.approval_required';
export const commercialRiskKey = 'commercial.risk_threshold_breached';

export const OPERATIONAL_ALERT_EVENTS = Object.freeze([
  'invoice_batch.export_failed',
  'integration.delivery_failed_or_degraded',
]);

export const operationalAlertPreferenceMessage =
  'Designated recipients receive a required in-app notice. External alerts follow the configured alert route.';

const requiredInAppEvents = new Set([
  ...LEGACY_RECEIPT_EVENTS, ...OPERATIONAL_ALERT_EVENTS, ...PERIOD_NOTICE_KEYS,
  protectedApprovalCorrectionKey, approvalStageActionKey, approvalStageOverdueKey,
  assignmentEffectiveNoticeKey, commercialPromptKey, commercialRiskKey, INVOICE_ACTION_REQUIRED,
]);

export function requiresInAppReceipt(eventType) {
  return requiredInAppEvents.has(eventType);
}
