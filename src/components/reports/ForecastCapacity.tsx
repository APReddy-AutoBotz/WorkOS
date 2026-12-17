import {Bar, BarChart, CartesianGrid, ResponsiveContainer, XAxis, YAxis} from 'recharts';
import {formatMetric, formatPercent, roundMetric} from '../../lib/format';

type Checkpoint = {
  period: string;
  demand: number;
  capacity: number;
  pressure: number | null;
};

export const pressureReviewThreshold = 90;

export function ForecastCapacity({points, peak, incomplete}: {
  points: Checkpoint[];
  peak?: Checkpoint & {pressure: number};
  incomplete: boolean;
}) {
  return (
    <section aria-labelledby="forecast-capacity" className="rounded-xl border border-border-light bg-white p-4 text-sm shadow-sm sm:p-5">
      <h2 id="forecast-capacity" className="text-base">Capacity vs Demand Horizon</h2>
      <p className="mt-1 leading-relaxed">Each eligible worker adds 100 capacity points. Demand includes active allocations on active and proposed projects in term at each checkpoint.</p>
      {points.length > 0 ? (
        <div className="mt-4 grid min-w-0 gap-5 @[60rem]:grid-cols-[1.5fr_1fr]">
          {/* The visible list gives exact values at every width, including when the chart cannot fit. */}
          <div className="hidden min-w-0 @[32rem]:block" aria-hidden="true">
            <div className="flex flex-wrap justify-center gap-x-5 gap-y-1">
              <span className="inline-flex items-center gap-2"><i className="size-3 rounded-sm bg-heading" />Eligible capacity</span>
              <span className="inline-flex items-center gap-2"><i className="size-3 rounded-sm bg-primary" />Allocated demand</span>
            </div>
            <div className="mt-2 h-52">
              <ResponsiveContainer width="100%" height="100%" minWidth={1} minHeight={1}>
                <BarChart data={points} accessibilityLayer={false} margin={{top: 10, right: 10}}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-border-light)" />
                  <XAxis dataKey="period" axisLine={false} tickLine={false} tick={{fontSize:12, fill:'var(--color-body)'}} />
                  <YAxis axisLine={false} tickLine={false} tick={{fontSize:12, fill:'var(--color-body)'}} />
                  <Bar name="Eligible capacity" dataKey="capacity" isAnimationActive={false}
                    fill="var(--color-heading)" radius={[4, 4, 0, 0]} maxBarSize={40} />
                  <Bar name="Allocated demand" dataKey="demand" isAnimationActive={false}
                    fill="var(--color-primary)" radius={[4, 4, 0, 0]} maxBarSize={40} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
          <ol aria-label="Allocation checkpoints" className="min-w-0 divide-y divide-border-light tabular-nums">
            {points.map(({period, capacity, demand, pressure}, index) => (
              <li key={period} className="grid gap-1 py-2 [overflow-wrap:anywhere]">
                <div className="flex flex-wrap items-center justify-between gap-x-3 font-semibold text-heading">
                  <time dateTime={period}>{index === 0 ? 'Now' : '+' + index + 'M'} · {period}</time>
                  <span>{pressure === null ? 'Pressure unavailable' : formatPercent(pressure) + ' pressure'}</span>
                </div>
                <p>{formatMetric(demand, 2)} demand / {formatMetric(capacity)} capacity</p>
              </li>
            ))}
          </ol>
        </div>
      ) : (
        <p role="status" className="py-4">{incomplete ? 'Capacity and demand require complete project visibility.'
          : 'No capacity and demand checkpoints were returned for this horizon.'}</p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-4 rounded-lg bg-bg-secondary p-4">
        <div className="min-w-0 flex-1 basis-56">
          <h3 className="text-sm">Peak Forecast Pressure</h3>
          <p className="mt-1 text-lg font-semibold tabular-nums text-heading">
            {peak ? formatPercent(peak.pressure) + ' on ' + peak.period : 'Capacity unavailable'}
          </p>
        </div>
        <div className="flex-[2] basis-80 space-y-1">
          <p>{!peak ? 'Pressure requires eligible workforce capacity.' : peak.demand > peak.capacity
            ? 'Allocations exceed capacity by ' + roundMetric(peak.demand - peak.capacity, 4) + ' allocation percentage points at this checkpoint.'
            : 'Allocated demand is within capacity at the measured checkpoints.'}</p>
          <p>{!peak ? 'No staffing signal is available without eligible capacity.' : peak.pressure > pressureReviewThreshold
            ? `Peak demand exceeds the ${pressureReviewThreshold}% review threshold. Check assignments and project start dates.`
            : `Measured allocation pressure is within the ${pressureReviewThreshold}% review threshold.`}</p>
        </div>
      </div>
    </section>
  );
}
