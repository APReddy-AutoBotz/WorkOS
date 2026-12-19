import {useState} from 'react';
import type {CapacityResult} from '../services/workerCapacity';

const hours = (value: string | null) => value === null ? 'Unavailable' : value + 'h';
const windowSize = 7;

export function OwnPeriodCapacity({capacity}: {capacity: CapacityResult}) {
  const {days, totals} = capacity;
  const [offset, setOffset] = useState(0);
  const visible = days.slice(offset, offset + windowSize);
  const metrics = [
    ['Available capacity', totals.availableHoursExact],
    ['Eligible for utilization', totals.eligibleHoursExact],
    ['Scheduled', totals.scheduledHoursExact],
    ['Holiday reduction', totals.holidayReductionHoursExact],
    ['Approved absence', totals.leaveReductionHoursExact],
  ] as const;

  return <section aria-label="Period capacity" className="space-y-3">
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-slate-200 bg-slate-200 lg:grid-cols-5">
      {metrics.map(([label, value], i) => (
        <div key={label} className={i === 0 ? 'col-span-2 bg-heading p-4 text-white lg:col-span-1' : 'bg-white p-4 text-heading'}>
          <dt className={i === 0 ? "text-xs font-semibold" : "metric-label text-xs"}>{label}</dt>
          <dd className="mt-1 text-lg font-bold tabular-nums">{hours(value)}</dd>
        </div>
      ))}
    </dl>
    {capacity.status === 'unavailable' && <div role="status" className="rounded-lg bg-amber-50 p-3 text-amber-950">
      <p className="font-semibold">Capacity is incomplete for this period.</p>
      <p>Check the daily details for affected dates. Your assignments and saved work are still available.</p>
      <p className="mt-1 text-xs">{capacity.reasonCodes.join(', ')}</p>
    </div>}
    <details className="rounded-lg border border-slate-200">
      <summary className="cursor-pointer px-4 py-3 font-semibold text-heading">
        Daily capacity <span className="font-normal">· {days.length} {days.length === 1 ? 'day' : 'days'}</span>
      </summary>
      <div className="space-y-3 border-t border-slate-200 p-3">
        {days.length > windowSize && <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-0 grow font-semibold text-heading">Show dates
            <select className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-2 font-normal"
              value={offset} onChange={e => setOffset(Number(e.target.value))}>
              {Array.from({length: Math.ceil(days.length / windowSize)}, (_, i) => {
                const start = i * windowSize;
                const end = Math.min(start + windowSize, days.length) - 1;
                return <option key={start} value={start}>
                  {days[start].date}{start !== end && ' – ' + days[end].date}
                </option>;
              })}
            </select>
          </label>
          <button type="button" className="btn-secondary min-h-11 disabled:opacity-50"
            disabled={!offset} onClick={() => setOffset(offset - windowSize)}>Previous dates</button>
          <button type="button" className="btn-secondary min-h-11 disabled:opacity-50"
            disabled={offset + windowSize >= days.length} onClick={() => setOffset(offset + windowSize)}>Next dates</button>
        </div>}
        <p role="status" className="text-xs">Days {offset + 1}–{offset + visible.length} of {days.length}. Totals above cover the full period.</p>
        <ul aria-label="My daily available capacity" className="divide-y divide-slate-200">
          {visible.map(day => <li key={day.date} className="grid gap-2 py-3 sm:grid-cols-[8rem_1fr_1fr_2fr] sm:items-center">
            <time dateTime={day.date} className="font-semibold tabular-nums text-heading">{day.date}</time>
            <span>Available <strong>{hours(day.availableHoursExact)}</strong></span>
            <span>Eligible <strong>{hours(day.eligibleHoursExact)}</strong></span>
            <span className="text-xs">{day.reasonCodes.join(', ') || 'Resolved'}</span>
          </li>)}
        </ul>
      </div>
    </details>
  </section>;
}
