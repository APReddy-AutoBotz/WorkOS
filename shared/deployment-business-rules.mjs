import * as z from 'zod';

// The business rules form owns only these six values. Currency and timesheet
// limits can be maintained by other callers and must survive a form save.
export const businessRules = z.object({
  expectedWeeklyHours: z.number().min(1).max(168),
  utilizationThresholdHigh: z.number().min(0).max(300),
  utilizationThresholdLow: z.number().min(0).max(300),
  benchThreshold: z.number().min(0).max(100),
  blockOverAllocation: z.boolean(),
  demoSubmissionMode: z.boolean(),
});

export function rulesFromRows(rows, receipt = false) {
  const values = new Map();
  if (!Array.isArray(rows)) return null;
  for (const row of rows) {
    if (typeof row?.key !== 'string' || !Object.hasOwn(row, 'value') || values.has(row.key)) return null;
    values.set(row.key, row.value);
  }
  // Older installations can lack either switch. A guarded save always
  // persists both and its acknowledgement must actually contain both.
  const defaults = receipt ? {} : {blockOverAllocation: false, demoSubmissionMode: false};
  const result = businessRules.safeParse({...defaults, ...Object.fromEntries(values)});
  return result.success ? result.data : null;
}

export function sameRules(left, right) {
  return !!left && !!right && Object.keys(businessRules.shape).every(key => left[key] === right[key]);
}
