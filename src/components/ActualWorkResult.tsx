import { CalendarRange } from 'lucide-react';
import { WORK_STATES } from '../../shared/actual-work.mjs';
import type { ActualResult } from '../services/actualWork';

const hours = (value: string | null | undefined) => value == null ? 'Unavailable' : value + 'h';
const missingProfile = 'CAPACITY_PROFILE_NOT_ADOPTED';
const observedTime = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  second: '2-digit', timeZone: 'UTC', timeZoneName: 'short',
});

function CoverageNote({result}: {result: ActualResult}) {
  if (result.status === 'available') return null;
  const uncovered = result.capacity.days.filter(day => day.reasonCodes.includes(missingProfile));
  const future = result.reasonCodes.includes('FUTURE_ACTUAL_PERIOD');
  const limited = result.reasonCodes.includes('ACTUAL_SOURCE_LIMIT');
  const unresolved = result.controls?.unresolvedApprovedEntryCount;
  return <div role="status" className="flex items-start gap-3 rounded-lg border border-border-light bg-primary-soft p-4 text-sm text-heading">
    <CalendarRange className="mt-0.5 shrink-0 text-primary-strong" size={19} aria-hidden="true" />
    <div className="min-w-0 space-y-1">
      {result.status === 'not_applicable' ? <>
        <p className="font-semibold">No eligible hours in this period</p>
        <p>Utilization needs a positive number of eligible hours. Check the schedule, holidays and approved leave for these dates.</p>
      </> : <>
        <p className="font-semibold">Why utilization is unavailable</p>
        {future && <p>The period includes future dates. Choose an end date no later than today.</p>}
        {uncovered.length > 0 && <p>
          {result.days.length === 1 ? 'No capacity profile covers this date.'
            : `A capacity profile is missing for ${uncovered.length} of ${result.days.length} days.`}
          {' '}Check the profile’s effective date or choose a covered period. Standard weekly hours alone cannot establish capacity.
        </p>}
        {result.capacity.days.some(day => day.status === 'unavailable' && !day.reasonCodes.includes(missingProfile)) &&
          <p>Check the daily capacity details for gaps in the schedule, calendar or absence records.</p>}
        {limited && <p>The source limit was reached. Try a shorter period.</p>}
        {!!unresolved && <p>Some approved entries lack verified inclusion decisions. Review the affected dates before using this result.</p>}
        <p>Missing information stays unavailable. It does not count as zero.</p>
      </>}
    </div>
  </div>;
}

export function ActualWorkResult({result}: {result: ActualResult}) {
  const {capacity, controls, percentage} = result;
  const utilization = percentage ? percentage.displayPercent + '% (rounded display)'
    : result.status === 'not_applicable' ? 'Not applicable' : 'Unavailable';

  return <div className="min-w-0 space-y-4 [overflow-wrap:anywhere]">
    <p className="flex flex-wrap gap-x-4 text-sm text-slate-600">
      <span>Period {result.startsOn} – {result.endsOn}</span>
      <time dateTime={result.observedAt}>Observed {observedTime.format(new Date(result.observedAt))}</time>
    </p>
    <dl className="grid gap-px overflow-hidden rounded-lg border border-border-light bg-slate-200 sm:grid-cols-3">
      <div className="min-w-0 bg-heading p-4 text-white">
        <dt className="text-sm font-medium">Actual utilization</dt>
        <dd className="mt-1 text-xl font-semibold tabular-nums">{utilization}</dd>
      </div>
      {[
        ['Approved included work', hours(result.includedHoursExact)],
        ['Eligible available capacity', hours(result.eligibleAvailableHoursExact)],
      ].map(([label, value]) => <div key={label} className="min-w-0 bg-white p-4">
        <dt className="metric-label text-sm">{label}</dt>
        <dd className="mt-1 text-xl font-semibold tabular-nums text-heading">{value}</dd>
      </div>)}
    </dl>
    <CoverageNote result={result} />
    {controls && <div className="space-y-2 text-sm">
      <dl className="flex flex-wrap gap-x-5 gap-y-2">
        {WORK_STATES.map(state => <div key={state} className="flex gap-1">
          <dt>{state}</dt><dd className="font-semibold tabular-nums">{controls.hoursByStatus[state]}h</dd>
        </div>)}
      </dl>
      <p>Approved hours include {controls.knownIncludedHoursExact}h counted toward utilization, {controls.knownExcludedHoursExact}h excluded and {controls.unresolvedApprovedHoursExact}h unresolved.</p>
    </div>}
    <details className="rounded-lg border border-border-light bg-white">
      <summary className="min-h-11 cursor-pointer px-4 py-3 font-semibold text-heading">Daily work and capacity</summary>
      <div className="max-h-96 overflow-auto border-t border-border-light" role="region" aria-label="Daily breakdown" tabIndex={0}>
        <table className="block w-full text-left text-sm tabular-nums md:table">
          <caption className="sr-only">Daily actual-work and capacity controls</caption>
          <thead className="sr-only bg-slate-50 text-heading md:not-sr-only md:sticky md:top-0"><tr>
            {['Date', 'Included approved hours', 'Eligible capacity', 'Context'].map(label =>
              <th key={label} scope="col" className="px-3 py-2">{label}</th>)}
          </tr></thead>
          <tbody className="block md:table-row-group">{result.days.map((day, index) => {
            const capacityReasons = capacity.days[index].reasonCodes;
            const missing = capacityReasons.includes(missingProfile);
            const context = [...new Set([...day.reasonCodes, ...capacityReasons])]
              .filter(code => !missing || (code !== missingProfile && code !== 'CAPACITY_UNAVAILABLE'));
            return <tr key={day.date} className="grid grid-cols-2 border-t border-border-light md:table-row">
              <th className="col-span-2 whitespace-nowrap px-3 py-2 font-semibold" scope="row">{day.date}</th>
              <td className="px-3 py-2"><span aria-hidden="true" className="block text-xs text-slate-600 md:hidden">Included approved hours</span>{hours(day.controls?.knownIncludedHoursExact)}</td>
              <td className="px-3 py-2"><span aria-hidden="true" className="block text-xs text-slate-600 md:hidden">Eligible capacity</span>{hours(day.eligibleAvailableHoursExact)}</td>
              <td className="col-span-2 px-3 py-2">
                {missing && <p className="font-semibold text-primary-strong">No capacity profile</p>}
                {context.length > 0 && <span className="text-xs">{context.join(', ')}</span>}
                {!missing && context.length === 0 && 'Resolved'}
              </td>
            </tr>;
          })}</tbody>
        </table>
      </div>
    </details>
    <details className="text-sm">
      <summary className="min-h-11 cursor-pointer py-3 font-semibold text-heading">Calculation and source details</summary>
      <div className="space-y-2">
        <p>Only approved work with verified category inclusion counts. Billability and assignment percentages do not determine inclusion. Holidays and approved leave reduce capacity once.</p>
        {percentage && <p>Exact percentage fraction {percentage.numeratorExact}/{percentage.denominatorExact}</p>}
        {controls && <p>Unresolved approved entries · {controls.unresolvedApprovedEntryCount}</p>}
        {result.reasonCodes.length > 0 && <p>Result codes · {result.reasonCodes.join(', ')}</p>}
        {capacity.status === 'unavailable' && <p>Capacity codes · {capacity.reasonCodes.join(', ')}</p>}
        <p>Observed at <code>{result.observedAt}</code></p>
        <p>Capacity source <code>{capacity.sourceToken}</code></p>
        <p>Actual source <code>{result.sourceToken}</code></p>
      </div>
    </details>
  </div>;
}
