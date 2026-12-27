// Only describe evidence from a decoded, employee-bound period. Never display
// a server diagnostic or infer a missing profile from an unavailable total.
/** @param {{status: string, reasonCodes: string[], capacity: {reasonCodes: string[]}}} result
 *  @returns {string[]} */
export function employeeActualGaps(result) {
  if (result.status !== 'unavailable') return [];
  const reasons = new Set(result.reasonCodes);
  const gaps = [];
  if (reasons.has('APPROVED_CATEGORY_UNMAPPED')) {
    gaps.push('Some approved work has no recorded category.');
  } else if (reasons.has('APPROVED_CATEGORY_INVALID')) {
    gaps.push('A category recorded with approved work could not be verified.');
  }
  if (reasons.has('APPROVAL_EVIDENCE_UNAVAILABLE') || reasons.has('APPROVED_WORK_EVIDENCE_MISMATCH')) {
    gaps.push('Some approved entries could not be matched to their approval records.');
  }
  if (reasons.has('ACTUAL_SOURCE_LIMIT')) {
    gaps.push('This week has too many records to verify in one calculation.');
  }
  if (reasons.has('CAPACITY_UNAVAILABLE')) {
    gaps.push(result.capacity.reasonCodes.includes('CAPACITY_PROFILE_NOT_ADOPTED')
      ? 'Your capacity profile does not cover every day of this week.'
      : 'Your eligible capacity could not be verified for the full week.');
  }
  return gaps.length ? gaps : ['The records for this week could not be verified.'];
}
