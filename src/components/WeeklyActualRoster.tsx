import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { termPlural, termTitle } from '../config/terminology';
import { formatPercent } from '../lib/format';
import type { UtilizationReport } from '../types';

type Worker = NonNullable<UtilizationReport['unavailablePlans']>[number];
const pageSize = 20;

export function WeeklyActualRoster({ report }: { report: UtilizationReport }) {
  const [search, setSearch] = useState('');
  const [coverage, setCoverage] = useState('all');
  const [page, setPage] = useState(0);
  const workers = useMemo(() => {
    // An unavailable plan does not disqualify approved work. Use the server's
    // percentages and eligible population, including a measured zero.
    const rows: Worker[] = [...report.rows, ...(report.unavailablePlans ?? [])];
    return rows.map(worker => ({
      ...worker,
      measured: Boolean(worker.latestApprovedWeek && report.expectedWeeklyHours > 0),
    })).sort((a, b) => Number(b.measured) - Number(a.measured)
      || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  }, [report]);
  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return workers.filter(worker => (coverage === 'all' || worker.measured === (coverage === 'measured'))
      && (!query || [worker.name, worker.employeeId, worker.department].some(field => field.toLowerCase().includes(query))));
  }, [workers, search, coverage]);

  const start = page * pageSize;
  const end = Math.min(filtered.length, start + pageSize);
  return (
    <section aria-labelledby="weekly-workers" className="dashboard-card text-sm">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-border-light p-4 sm:p-5">
        <div className="min-w-0 flex-1 basis-60">
          <h2 id="weekly-workers" tabIndex={-1} className="scroll-mt-6 rounded text-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-heading">Weekly actuals by worker</h2>
          <p className="mt-1">Filters apply to this list only. The average covers all measured workers.</p>
        </div>
        <label className="min-w-0 flex-1 basis-56 text-heading">
          <span className="font-semibold">Search {termPlural('employee')}</span>
          <span className="relative mt-1 block">
            <Search size={16} aria-hidden="true" className="absolute left-3 top-3.5 text-slate-500" />
            <input type="search" placeholder="Name, code or department" value={search}
              onChange={event => { setSearch(event.target.value); setPage(0); }}
              className="min-h-11 w-full rounded-lg border border-slate-300 pl-9 pr-2 text-base placeholder:text-slate-500 sm:text-sm" />
          </span>
        </label>
        <label className="w-full font-semibold text-heading sm:w-auto">Coverage
          <select value={coverage} onChange={event => { setCoverage(event.target.value); setPage(0); }}
            className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base font-normal sm:text-sm">
            <option value="all">All workers</option>
            <option value="measured">Measured</option>
            <option value="missing">Not measured</option>
          </select>
        </label>
      </div>
      <div className="hidden grid-cols-[minmax(0,1fr)_12rem_10rem] gap-3 border-b border-border-light bg-bg-secondary px-5 py-3 text-xs font-semibold text-heading sm:grid" aria-hidden="true">
        <span>{termTitle('employee')}</span><span>Approved week ending</span><span className="text-right">Weekly actual</span>
      </div>
      <ul className="divide-y divide-border-light">
        {filtered.slice(start, end).map(worker => (
          <li key={worker.id} className="grid min-w-0 grid-cols-2 items-center gap-3 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_12rem_10rem] sm:px-5">
            <div className="col-span-2 min-w-0 sm:col-span-1">
              <p className="font-semibold text-heading">{worker.name}</p>
              <p className="mt-0.5 text-xs text-slate-600">{worker.employeeId} · {worker.department}</p>
            </div>
            <div>
              <span className="block text-xs sm:sr-only">Approved week ending</span>
              <span>{worker.latestApprovedWeek ?? 'No approved week'}</span>
            </div>
            <div className="text-right">
              <span className="block text-xs sm:sr-only">Weekly actual</span>
              <span className={worker.measured ? 'font-semibold text-heading' : 'text-slate-600'}>
                {worker.measured ? formatPercent(worker.actualUtilization) : 'Not measured'}
              </span>
            </div>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-light px-4 py-3 sm:px-5">
        <p aria-live="polite" aria-atomic="true">
          {filtered.length ? `${start + 1}–${end} of ${filtered.length} workers` : 'No workers match these filters.'}
        </p>
        {filtered.length > pageSize && <div className="flex gap-2">
          <button type="button" className="btn-secondary min-h-11 disabled:opacity-50"
            disabled={!page} onClick={() => setPage(page - 1)}>Previous workers</button>
          <button type="button" className="btn-secondary min-h-11 disabled:opacity-50"
            disabled={end === filtered.length} onClick={() => setPage(page + 1)}>Next workers</button>
        </div>}
      </div>
    </section>
  );
}
