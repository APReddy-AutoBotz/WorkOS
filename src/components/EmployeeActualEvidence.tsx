import {Info} from 'lucide-react';
import type {ActualResult} from '../services/actualWork';
import {employeeActualGaps} from '../services/employeeActual';

function HoursRow({label, hours, total = false}: {label: string; hours: string; total?: boolean}) {
  return (
    <div className={`flex items-baseline justify-between gap-3 ${total ? 'border-b border-border-light pb-1 font-semibold text-heading' : ''}`}>
      <dt>{label}</dt>
      <dd className="min-w-0 text-right font-semibold tabular-nums text-heading">{hours}h</dd>
    </div>
  );
}

export function EmployeeActualEvidence({result}: {result: ActualResult}) {
  const gaps = employeeActualGaps(result);
  const {controls, eligibleAvailableHoursExact} = result;
  return (
    <div className="space-y-2 text-sm text-body [overflow-wrap:anywhere]">
      {(controls || eligibleAvailableHoursExact !== null) && (
        <dl className="max-w-md space-y-1">
          {controls && <>
            <HoursRow label="Total approved" hours={controls.hoursByStatus.Approved} total />
            <HoursRow label={controls.unresolvedApprovedEntryCount ? 'Confirmed included' : 'Included in utilization'} hours={controls.knownIncludedHoursExact} />
            <HoursRow label="Excluded by category" hours={controls.knownExcludedHoursExact} />
            {controls.unresolvedApprovedEntryCount > 0 && (
              <HoursRow label="Needs verification" hours={controls.unresolvedApprovedHoursExact} />
            )}
          </>}
          {eligibleAvailableHoursExact !== null && (
            <HoursRow label="Eligible capacity" hours={eligibleAvailableHoursExact} />
          )}
        </dl>
      )}
      {result.status === 'available' && (
        <p className="border-l-2 border-primary pl-3">
          Your utilization is included hours divided by eligible capacity. Billable time is tracked separately.
        </p>
      )}
      {gaps.length > 0 && (
        <div className="space-y-1 border-l-2 border-primary pl-3">
          <p className="flex items-start gap-2 font-semibold text-primary-strong">
            <Info className="mt-0.5 shrink-0" size={16} aria-hidden="true" />
            Why the percentage is unavailable
          </p>
          <p>{gaps.join(' ')}</p>
          <p>Ask your administrator to review this week. Your approved entries stay on record.</p>
        </div>
      )}
      {result.status === 'not_applicable' && <p>This week has no eligible hours, so a percentage does not apply.</p>}
    </div>
  );
}
