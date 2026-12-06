type BillingControlEvidence = {
  sourceAmount?: string | null;
  sourceCurrency?: string | null;
  sourceMatches: boolean;
  acceptanceMatches?: boolean;
  lineMatches: boolean;
  artifactMatches: boolean;
  history: readonly { batchState: string; matches: boolean }[];
  batchId?: string | null;
  batchState?: string | null;
  artifactId?: string | null;
  confirmationId?: string | null;
};

const occupyingStates = new Set(['Draft', 'Under Review', 'Approved', 'Exported', 'Billed/Confirmed']);

export function billingControlFailures(item: BillingControlEvidence, milestone: boolean) {
  const exportRequired = item.batchState === 'Exported' || item.batchState === 'Billed/Confirmed';
  const sourceAvailable = item.sourceAmount != null && item.sourceCurrency != null;
  return [
    {
      code: 'source',
      passed: item.sourceMatches,
      reason: sourceAvailable ? 'Source amount or currency mismatch' : 'Retained billing source unavailable',
      action: sourceAvailable ? 'Compare the retained source with the eligibility event.'
        : 'Use the eligibility event and approval to locate the retained source before exporting.',
    },
    {
      code: 'milestone',
      passed: !milestone || item.acceptanceMatches === true,
      reason: 'Milestone acceptance evidence mismatch',
      action: 'Compare the retained milestone acceptance and decision with the eligibility record.',
    },
    {
      code: 'line',
      passed: item.lineMatches,
      reason: 'Current invoice line mismatch',
      action: 'Compare the occupying line, register item version, and eligibility event.',
    },
    {
      code: 'artifact',
      passed: item.artifactMatches,
      reason: 'Export or confirmation evidence mismatch',
      action: 'Compare the retained export checksum and totals with the invoice lines and confirmation receipt.',
    },
    {
      code: 'history',
      passed: item.history.every(line => line.batchState === 'Cancelled' && line.matches),
      reason: 'Earlier invoice line failed release checks',
      action: 'Review the earlier batch cancellation and compare its retained line with the eligibility event.',
    },
    {
      code: 'batch',
      passed: !item.batchId || occupyingStates.has(item.batchState ?? ''),
      reason: 'Current occupancy has an unexpected batch state',
      action: 'Review the occupying batch and its lifecycle history.',
    },
    {
      code: 'export',
      passed: !exportRequired || !!item.artifactId,
      reason: 'Required export artifact is unavailable',
      action: 'Look up the retained export receipt for the occupying batch.',
    },
    {
      code: 'confirmation',
      passed: item.batchState !== 'Billed/Confirmed' || !!item.confirmationId,
      reason: 'Required billing confirmation is unavailable',
      action: 'Look up the retained downstream confirmation for the occupying batch.',
    },
  ].filter(check => !check.passed);
}
