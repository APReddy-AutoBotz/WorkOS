import {readActualWorkResult} from '../../../shared/actual-work.mjs';
import {employeeActualGaps} from '../../../shared/employee-actual-gaps.mjs';
import {shiftCapacityDate} from '../../../shared/worker-capacity.mjs';
import {validCapabilityDate} from '../../../shared/workforce-capabilities.mjs';

// Only accept a whole question. Keep named people, custom periods and requests to change work out.
export function asksAboutActual(input) {
  const text = input.trim().toLowerCase().replace(/\s+/g,' ').replace(/[?.]$/,'');
  return /^(?:explain|break down) my (?:(?:latest |last )?approved |actual )?utili[sz]ation$/.test(text)
    || /^how (?:is|was) my (?:approved |actual )?utili[sz]ation calculated$/.test(text)
    || /^why is my utili[sz]ation (?:at that level|unavailable)$/.test(text);
}

// Read only the fields the employee can see in their own weekly summary.
export function approvedAnswer({period,asOfDate},employeeId) {
  const unavailable = 'Your latest approved week could not be verified.';
  if (!employeeId || !validCapabilityDate(asOfDate)) return unavailable;
  if (period === null) return 'No approved week through '+asOfDate+'.';
  if (period?.worker?.id !== employeeId) return unavailable;
  let r;
  try {
    r = readActualWorkResult(period.result,employeeId);
    if (r.endsOn > asOfDate || shiftCapacityDate(r.endsOn,-6) !== r.startsOn ||
        !Array.isArray(r.capacity.reasonCodes)) return unavailable;
  } catch {
    return unavailable;
  }

  const {controls,eligibleAvailableHoursExact:eligible} = r;
  const value = r.percentage ? r.percentage.displayPercent+'%'
    : r.status === 'not_applicable' ? 'Not applicable' : 'Unavailable';
  const lines = ['Approved utilization · '+value, r.startsOn+' to '+r.endsOn];
  if (controls) {
    const pending = controls.unresolvedApprovedEntryCount > 0;
    lines.push(controls.hoursByStatus.Approved+'h approved · '+controls.knownIncludedHoursExact+
      (pending ? 'h confirmed included' : 'h included')+' · '+controls.knownExcludedHoursExact+'h excluded by category');
    if (pending) lines.push('Needs verification · '+controls.unresolvedApprovedHoursExact+'h');
  }
  if (eligible !== null) lines.push(eligible+'h eligible capacity');
  if (r.status === 'available') {
    lines.push('Your utilization is included hours divided by eligible capacity. Billable time is tracked separately.');
  } else if (r.status === 'not_applicable') {
    lines.push('This week has no eligible hours, so a percentage does not apply.');
  } else {
    lines.push(...employeeActualGaps(r),'Ask your administrator to review this week.');
  }
  return lines.join('\n');
}
