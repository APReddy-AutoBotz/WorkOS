import { AlertCircle, CheckCircle2 } from 'lucide-react';
import { termPlural, termPluralTitle, termTitle } from '../config/terminology';
import type { LifecycleClosurePreflight } from '../services/commercialLifecycle';

function closureLabels(): Record<string, string> {
  return {
    engagementsAwaitingClosure: `${termPluralTitle('engagement')} still open`,
    projectsAwaitingClosure: `${termPluralTitle('project')} still open`,
    engagementDraftsAwaitingDisposition: `Draft ${termPlural('engagement')} need a decision`,
    descendantLifecycleNeedsReconciliation: 'Child records need lifecycle reconciliation',
    draftSubmittedWork: `Draft or submitted ${termPlural('worklog')}`,
    pendingTimesheetApprovals: `${termTitle('worklog')} approvals pending`,
    openAssignments: 'Open assignments',
    dueInstallmentsAwaitingRegistration: 'Due installments awaiting registration',
    futureInstallmentsAwaitingRegistration: 'Future installments awaiting registration',
    invoiceApprovalsAwaitingDecision: 'An invoice is awaiting approval',
    creditReviewsAwaitingDecision: 'A credit is awaiting review',
    approvedCreditsAwaitingRegistration: 'Approved credits still need to be registered',
    awaitingBillingConfirmation: 'Billing confirmation is outstanding',
    unverifiedFinanceApprovalSource: 'The source of a financial review could not be verified',
    billingConfirmationMismatch: 'Billing confirmation does not match the exported line',
    registeredBilling: 'Billing register and settlement',
    approvedTmWorkBeforeRegistration: 'Approved time and materials awaiting registration',
    milestoneSettlement: 'Milestone settlement',
    approvedCreditRegistration: 'Registration of approved credits',
    acceptedServiceUnitRegistration: 'Registration of accepted service units',
    approvedServicePeriodRegistration: 'Registration of approved service periods',
    approvedRetainerRegistration: 'Registration of approved retainer periods',
    invoiceAndCreditApprovals: 'Invoice and credit decisions',
    tmBillingApprovals: 'Time and materials billing decisions',
    capacityPolicyUnavailable: 'Capacity policy unavailable',
    unusedPurchaseOrderAuthority: 'Unused purchase order authority',
    futureCommercialAmendment: 'A commercial amendment takes effect later',
    openContractServicePeriod: 'A contract service period is still open',
    unverifiedScopedApproval: 'A pending approval needs verification',
    lifecycleHistoryLimit: 'Lifecycle history limit reached',
  };
}

function closureLabel(labels: Record<string, string>, check: string) {
  if (Object.hasOwn(labels, check)) return labels[check];
  return check.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/\bTm\b/g, 'T&M')
    .replace(/^./, first => first.toUpperCase());
}

export function ClosureCheckSummary({ check }: { check: LifecycleClosurePreflight }) {
  const labels = closureLabels();
  const Icon = check.available ? CheckCircle2 : AlertCircle;
  const groups = [
    { title: 'Blocking dependencies', items: check.terminalBlockers,
      help: 'Resolve these dependencies, then check this record again.' },
    { title: 'Checks requiring evidence', items: check.unresolvedChecks,
      help: 'Ask a reviewer with access to verify these sources. Missing evidence prevents closure.' },
  ];
  return (
    <div className="mt-4 space-y-4 text-sm text-slate-700">
      <div className={check.available
        ? 'rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-950'
        : 'rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-950'}>
        <p role="status" className="flex items-center gap-2 font-semibold">
          <Icon className="shrink-0" size={18} aria-hidden="true" />
          {check.available ? 'This record passed the closure check.' : 'This record cannot close yet.'}
        </p>
        <p className="mt-2">{check.available
          ? 'Review the record before confirming. The server checks dependencies again at confirmation.'
          : check.state === 'Closed' ? 'This record already closed. Open its history to review the decision.'
          : check.state === null ? 'This record has no active lifecycle.'
          : 'Review the items below. A zero balance in your own view is insufficient to close this record.'}</p>
      </div>
      <dl className="grid gap-3 rounded-xl border border-border-light p-4 tabular-nums sm:grid-cols-3">
        {[
          ['Checked on', check.checkedOn + ' UTC'],
          ['Lifecycle', check.state ?? 'Not activated'],
          ['Sequence', check.sequence],
        ].map(([label, value]) => <div key={label}>
          <dt className="text-xs font-medium text-slate-600">{label}</dt>
          <dd className="mt-1 font-semibold text-heading">{value}</dd>
        </div>)}
      </dl>
      {!check.available && <div className={check.terminalBlockers.length && check.unresolvedChecks.length
        ? 'grid gap-4 lg:grid-cols-2' : 'grid gap-4'}>
        {groups.map(({title, items, help}) => items.length > 0 && (
          <div key={title} className="min-w-0 rounded-xl border border-border-light p-4">
            <h4 className="font-semibold">{title} ({items.length})</h4>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {items.map(check => <li key={check}>{closureLabel(labels, check)}</li>)}
            </ul>
            <p className="mt-3 text-slate-600">{help}</p>
          </div>
        ))}
      </div>}
    </div>
  );
}
