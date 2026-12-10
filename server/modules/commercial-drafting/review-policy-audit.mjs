import {commercialReviewNoticeAudit} from './review-stage-notices.mjs';

export const commercialReviewPolicyAuditColumns = `id,version,effective_from::text as effective_date,enabled,
  jsonb_array_length(stages) as stage_count,stage_due_minutes,stage_notices`;

export function commercialReviewPolicyAudit(before, after, {includeBudgetThreshold = false} = {}) {
  const timed = after.stage_due_minutes != null || before?.stage_due_minutes != null;
  const notices = after.stage_notices || before?.stage_notices;
  const snapshot = row => row && {
    policyId: row.id,
    version: row.version,
    effectiveFrom: row.effective_date,
    enabled: row.enabled,
    stageCount: row.stage_count,
    ...(includeBudgetThreshold ? {minimumBudgetValue: row.minimum_budget_value ?? null,
      minimumBudgetCurrency: row.minimum_budget_currency ?? null} : {}),
    ...(timed ? {stageDueMinutes: row.stage_due_minutes} : {}),
    ...(notices ? {stageNotices: commercialReviewNoticeAudit(row.stage_notices)} : {}),
  };
  return {before: snapshot(before) ?? null, after: snapshot(after)};
}
