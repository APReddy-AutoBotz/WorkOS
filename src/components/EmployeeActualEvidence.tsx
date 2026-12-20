import {Info} from 'lucide-react';
import type {ActualResult} from '../services/actualWork';
import {employeeActualGaps} from '../services/employeeActual';

export function EmployeeActualEvidence({result}: {result: ActualResult}) {
  const gaps = employeeActualGaps(result);
  return (
    <div className="space-y-2 text-sm text-body [overflow-wrap:anywhere]">
      {(result.includedHoursExact !== null || result.eligibleAvailableHoursExact !== null) && (
        <dl className="flex flex-wrap gap-x-6 gap-y-1">
          {result.includedHoursExact !== null && <div>
            <dt>Approved work included</dt>
            <dd className="font-semibold tabular-nums text-heading">{result.includedHoursExact}h</dd>
          </div>}
          {result.eligibleAvailableHoursExact !== null && <div>
            <dt>Eligible capacity</dt>
            <dd className="font-semibold tabular-nums text-heading">{result.eligibleAvailableHoursExact}h</dd>
          </div>}
        </dl>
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
