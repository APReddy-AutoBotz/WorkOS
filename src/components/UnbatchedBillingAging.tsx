import { ChevronDown } from 'lucide-react';
import { formatNativeAmount } from '../lib/format';
import type { ChargeReportSource, invoiceDrafts } from '../services/invoiceDrafts';

type Aging = NonNullable<Awaited<ReturnType<typeof invoiceDrafts.portfolio>>['aging']>;
type Signal = Aging['signals'][number];
type Choice = { id: string; label: string; source?: ChargeReportSource };

const labels: Record<Signal['sourceType'], string> = {
  TM_SNAPSHOT: 'Time and materials',
  MILESTONE_ACCEPTANCE: 'Accepted milestone',
  FIXED_FEE_INSTALLMENT: 'Fixed-fee installment',
  RETAINER_PERIOD: 'Retainer period',
  MANAGED_SERVICE_UNIT: 'Managed-service unit',
  MANAGED_SERVICE_PERIOD: 'Managed-service period',
  FULL_LINE_REVERSAL: 'Full reversal credit',
  CHARGE_ADJUSTMENT: 'Adjustment credit',
};

function engagementLabel(row: Signal, choices: Choice[]) {
  const matches = choices.filter(choice => choice.id === row.engagementId);
  const source = row.sourceType === 'MANAGED_SERVICE_UNIT' ? 'service-units'
    : row.sourceType === 'MANAGED_SERVICE_PERIOD' ? 'service-periods' : undefined;
  const candidates = source ? matches.filter(choice => choice.source === source) : matches;
  return candidates.length === 1 ? candidates[0].label : row.engagementId;
}

export function UnbatchedBillingAging({ aging, choices, busy, load, dayFormat }: {
  dayFormat: Intl.DateTimeFormat;
  aging?: Aging;
  choices: Choice[];
  busy: boolean;
  load: (after?: string) => Promise<void>;
}) {
  const date = (value: string) => (
    <time dateTime={value} title={value}>{dayFormat.format(new Date(value))}</time>
  );
  const first = aging?.signals[0];
  const sharedOwner = first && aging?.signals.every(row => row.owner === first.owner);
  return (
    <section aria-label="Unbatched billing aging" className="space-y-2 [overflow-wrap:anywhere]">
      <h4 className="font-semibold text-heading">Unbatched billing aging</h4>
      {!aging ? <p>No aging threshold is set for this workspace.</p> : (
        <>
          <p className="flex flex-wrap gap-x-3 gap-y-1">
            <span>As of {date(aging.asOf)} UTC</span>
            <span>Limit of {aging.maxAgeDays} calendar {aging.maxAgeDays === 1 ? 'day' : 'days'}</span>
          </p>
          {!first ? <p>No visible items exceeded the policy.</p> : (
            <div className="overflow-hidden rounded-lg border border-border-light">
              <div className="space-y-1 bg-bg-secondary px-3 py-2">
                <p className="font-semibold text-primary-strong">
                  {aging.signals.length} {aging.signals.length === 1 ? 'warning' : 'warnings'} on this page
                </p>
                {sharedOwner && <p>{first.owner}</p>}
              </div>
              {aging.signals.map(row => (
                <details key={row.itemId} className="group border-t border-border-light">
                  <summary className="flex cursor-pointer items-center gap-2 px-3 py-3 hover:bg-bg-secondary focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-primary">
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2">
                      <div className="min-w-0 flex-[1_1_15rem]">
                        <strong className="block text-heading">{engagementLabel(row, choices)}</strong>
                        <span>{labels[row.sourceType]} · Item …{row.itemId.slice(-8)}</span>
                        {!sharedOwner && <span className="block">{row.owner}</span>}
                      </div>
                      <div className="flex min-w-0 flex-[1_1_17rem] flex-wrap items-center justify-between gap-2 tabular-nums">
                        <div>
                          <strong className="block text-primary-strong">{row.ageDays} {row.ageDays === 1 ? 'day' : 'days'} old</strong>
                          <span>Eligible {date(row.eligibleOn)}</span>
                        </div>
                        <strong className="text-heading">{row.currency} {formatNativeAmount(row.currency, row.amount)}</strong>
                      </div>
                    </div>
                    <ChevronDown aria-hidden="true" className="size-4 shrink-0 group-open:rotate-180" />
                  </summary>
                  <div className="space-y-1 bg-bg-secondary px-3 py-2">
                    <p>{row.reason}</p>
                    <p className="font-semibold text-heading">{row.action}</p>
                    <p>Engagement {row.engagementId} · {row.sourceType}</p>
                    <p>Item {row.itemId} v{row.itemVersion}</p>
                    <p>Eligibility {row.eventId} v{row.eventVersion}</p>
                  </div>
                </details>
              ))}
            </div>
          )}
          {(aging.after || aging.next) && (
            <div className="flex flex-wrap items-center gap-2">
              {aging.after && <button type="button" disabled={busy} onClick={() => void load()}>First aging page</button>}
              {aging.next && <button type="button" disabled={busy} onClick={() => void load(aging.next ?? undefined)}>Next aging page</button>}
              <p>The CSV includes warnings from this page only.</p>
            </div>
          )}
        </>
      )}
    </section>
  );
}
