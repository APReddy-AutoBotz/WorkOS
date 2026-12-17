import {formatMetric, formatPercent} from '../../lib/format';
import {Badge} from '../ui/Badge';

type Week = {
  weekEnding: string;
  weekLabel: string;
  planned: number | null;
  actual: number | null;
  gap: number | null;
  coverage: number | null;
  pending: number;
};
type Variance = {
  employee: {id: string; name: string; department: string};
  planned: number;
  actual: number;
  gap: number;
  weekEnding: string;
};

const difference = (gap: number | null) => gap === null ? 'N/A' : (gap > 0 ? '+' : '') + formatMetric(gap) + ' pp';

export function ActualComparison({weeks, variances}: {weeks: Week[]; variances: Variance[]}) {
  const scale = Math.max(100, ...weeks.flatMap(week => [week.actual ?? 0, week.planned ?? 0]));
  return (
    <div className="grid min-w-0 gap-4 @[62rem]:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
      <section aria-label="Actual vs Planned Reconciliation" className="@container min-w-0 rounded-xl border border-border-light bg-white p-4 shadow-sm sm:p-5">
        <h2 className="text-base">Actual vs Planned Reconciliation</h2>
        <p className="mt-1 text-sm leading-relaxed">
          Latest six weeks in the selection. Weekly actuals use approved billable hours per approved worker.
          The gap in percentage points requires a plan for each of those workers.
        </p>
        <p className="mt-2 text-sm leading-relaxed">
          Coverage counts eligible people with a non-draft log that week, across all review statuses.
        </p>
        <div className="mt-4 divide-y divide-border-light">
          {weeks.map(row => (
            <div key={row.weekEnding} data-week={row.weekEnding}
              className="grid min-w-0 items-center gap-x-4 gap-y-3 py-4 text-sm tabular-nums @[31rem]:grid-cols-[auto_1fr_auto]">
              <time dateTime={row.weekEnding} className="font-semibold text-heading">{row.weekLabel}</time>
              <div className="min-w-0 space-y-2">
                {([['Actual', row.actual], ['Planned', row.planned]] as const).map(([label, value]) => (
                  <div key={label} className="flex items-center gap-2">
                    <span className="w-14 text-xs">{label}</span>
                    <div aria-hidden="true" className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                      {value !== null && <div className={`h-full rounded-full ${label === 'Actual' ? 'bg-primary' : 'bg-slate-dark'}`}
                        style={{width:`${100 * value / scale}%`}} />}
                    </div>
                    <span data-measure={label} className="min-w-12 text-right font-semibold text-heading">{value === null ? 'N/A' : formatPercent(value)}</span>
                  </div>
                ))}
              </div>
              <dl className="grid grid-cols-3 gap-2 text-right text-xs">
                <div><dt>Gap</dt><dd className="mt-1 font-semibold text-heading">{difference(row.gap)}</dd></div>
                <div><dt>Coverage</dt><dd className="mt-1 font-semibold text-heading">{row.coverage === null ? 'N/A' : formatPercent(row.coverage)}</dd></div>
                <div><dt>Review</dt><dd className="mt-1 font-semibold text-heading">{row.pending}</dd></div>
              </dl>
            </div>
          ))}
          {!weeks.length && <p role="status" className="py-4 text-sm">No weekly utilization logs available</p>}
        </div>
      </section>
      <section aria-label="Variance Watchlist" className="min-w-0 rounded-xl border border-border-light bg-white p-4 shadow-sm sm:p-5">
        <h2 className="text-base">Variance Watchlist</h2>
        <p className="mt-1 text-sm leading-relaxed">Five largest absolute gaps between each person’s latest approved week and the dated plan.</p>
        <ol className="mt-3 divide-y divide-border-light">
          {variances.map(item => (
            <li key={item.employee.id} className="space-y-1.5 py-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="min-w-0 text-heading [overflow-wrap:anywhere]">{item.employee.name}</strong>
                <Badge variant={Math.abs(item.gap) >= 20 ? 'danger' : 'neutral'} className="tabular-nums">{difference(item.gap)}</Badge>
              </div>
              <p className="text-xs [overflow-wrap:anywhere]">{item.employee.department} · Week ending {item.weekEnding}</p>
              <div className="flex flex-wrap gap-x-4 tabular-nums">
                <span>Actual <strong className="text-heading">{formatPercent(item.actual)}</strong></span>
                <span>Planned <strong className="text-heading">{formatPercent(item.planned)}</strong></span>
              </div>
            </li>
          ))}
        </ol>
        {!variances.length && <p role="status" className="py-4 text-sm">No approved variance data yet</p>}
      </section>
    </div>
  );
}
