import {useId} from 'react';

export type PlanGroup = {id: string; name: string; count: number; average: number};

// Averages are independent, and one person can appear in more than one group.
// Use the same horizontal scale for both comparisons, including values over 100%.
export const PlanComparison = ({title, description, groups, scale, limitedVisibility}: {
  title: string;
  description: string;
  groups: PlanGroup[];
  scale: number;
  limitedVisibility: boolean;
}) => {
  const heading = useId();
  const coverage = useId();
  return (
    <section aria-labelledby={heading} aria-describedby={limitedVisibility ? coverage : undefined}
      className="min-w-0 rounded-xl border border-border-light bg-white p-4 shadow-sm sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={heading} className="text-base">{title}</h2>
        {limitedVisibility && (
          <span id={coverage} className="rounded-md bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-950">
            Visible plans only
          </span>
        )}
      </div>
      <p className="mt-1 text-sm leading-relaxed text-body">{description}</p>
      {groups.length ? (
        <ul className="mt-4 max-h-72 space-y-4 overflow-y-auto pr-2" tabIndex={groups.length > 3 ? 0 : undefined}
          aria-label={title}>
          {groups.map(group => (
            <li key={group.id}>
              <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                <span className="min-w-0 font-medium text-heading [overflow-wrap:anywhere]">{group.name}</span>
                <span className="flex items-center gap-2 tabular-nums">
                  <span className="text-xs text-body">{group.count} {group.count === 1 ? 'plan' : 'plans'}</span>
                  <strong className="text-heading">{group.average}%</strong>
                </span>
              </div>
              <div aria-hidden="true" className="relative h-2 rounded-full bg-slate-100">
                <div data-plan-bar="" className="h-full rounded-full bg-slate-dark"
                  style={{width: `${100 * group.average / scale}%`}} />
                <span className="absolute inset-y-0 w-0.5 bg-primary ring-1 ring-white" style={{left: `${10000 / scale}%`}} />
              </div>
            </li>
          ))}
        </ul>
      ) : <p className="mt-4 text-sm">No eligible plans in this group.</p>}
    </section>
  );
};
