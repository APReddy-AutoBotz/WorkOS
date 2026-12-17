import { CalendarClock, RefreshCw } from 'lucide-react';

type Period = {
  id: string;
  code: string;
  name: string;
  startsOn: string;
  endsOn: string;
  frequency: string;
  revision: number;
  status: string;
};

export type PeriodCheck = {
  before: Period;
  target: string;
  ownerKey: string;
  organizationId: string;
  legalEntityId: string;
  refused: boolean;
  observed?: Period;
};

export function samePeriod(a: Period, b: Period) {
  return a.id === b.id && a.code === b.code && a.name === b.name && a.frequency === b.frequency &&
    a.startsOn === b.startsOn && a.endsOn === b.endsOn;
}

export function FinancialPeriodOutcome({ check, busy, verify, dismiss }: {
  check: PeriodCheck;
  busy: boolean;
  verify: () => void;
  dismiss: () => void;
}) {
  const { before, target, observed, refused } = check;
  return (
    <section aria-label="Financial period verification"
      className="min-w-0 space-y-4 rounded-xl border border-border-light p-4 text-sm [overflow-wrap:anywhere]">
      <div className="flex items-center gap-2">
        <CalendarClock size={19} aria-hidden className="shrink-0 text-heading" />
        <h3 className="font-semibold text-heading">{before.code} · {before.name}</h3>
      </div>
      <p>{check.organizationId} / {check.legalEntityId} · {before.frequency} · {before.startsOn} through {before.endsOn}</p>
      <dl className="grid min-w-0 gap-3 rounded-lg bg-bg-secondary p-3 sm:grid-cols-3">
        <div><dt>Inspected</dt><dd>{before.status} · revision {before.revision}</dd></div>
        <div><dt>Requested</dt><dd>{target} · revision {before.revision + 1}</dd></div>
        <div><dt>Current record</dt><dd>{observed ? observed.status + ' · revision ' + observed.revision : 'Unverified'}</dd></div>
      </dl>
      <p>{refused ? 'The server refused this change.' : 'The response could not be verified.'} Check the audit history for the actor and reason before taking another action.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={verify} className="inline-flex items-center justify-center gap-2">
          <RefreshCw aria-hidden size={16} /> Check current period
        </button>
        <button type="button" className="period-cancel" disabled={busy} onClick={dismiss}>Return to inspection</button>
      </div>
    </section>
  );
}
