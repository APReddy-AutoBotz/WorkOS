import {ChevronDown, Mail, MessagesSquare} from 'lucide-react';
import type {ProtectedApprovalChannelAttempt as Attempt} from '../services/api';

const protectedDeliveryReasons: Record<string, string> = {
  PROVIDER_REJECTED: 'Provider refused the request',
  PROVIDER_UNCONFIRMED: 'Provider response could not confirm acceptance',
  RECIPIENT_NOT_AUTHORIZED: 'Recipient no longer has current access',
  DESTINATION_CHANGED: 'Delivery destination is missing or changed',
  CHANNEL_DISABLED: 'Channel policy or provider changed',
  PREFERENCE_WITHDRAWN: 'Recipient withdrew the channel preference',
  ATTEMPT_EXPIRED: 'Acceptance requires provider reconciliation',
};

function currentState(row: Attempt) {
  const simulated = row.provider === 'mock';
  switch (row.status) {
    case 'Accepted': return simulated ? 'Simulated' : 'Accepted by provider';
    case 'Pending': return 'Waiting for retry';
    case 'Sending': return 'Sending';
    case 'Suppressed': return 'Suppressed';
    case 'Failed': return 'Failed';
    case 'Unconfirmed': return 'Unconfirmed';
    default: return 'Status unavailable';
  }
}

function attemptLabel(row: Attempt) {
  switch (row.outcome) {
    case 'Accepted': return row.provider === 'mock' ? 'Simulated acceptance' : 'Accepted';
    case 'NotDelivered': return 'Not delivered';
    case 'Suppressed': return 'Suppressed';
    case 'Unconfirmed': return 'Unconfirmed';
    case null: return 'Sending';
    default: return 'Outcome unavailable';
  }
}

function Delivery({rows}: {rows: Attempt[]}) {
  const latest = rows[0];
  const Icon = latest.channel === 'Email' ? Mail : MessagesSquare;
  const tone = latest.status === 'Failed' || latest.status === 'Unconfirmed'
    ? 'bg-amber-50 text-amber-950'
    : latest.status === 'Accepted' && latest.provider !== 'mock'
      ? 'bg-emerald-50 text-emerald-900' : 'bg-slate-100 text-slate-800';
  return (
    <details className="group rounded-xl border border-border-light bg-white px-3 sm:px-4">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 rounded-md py-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-heading [&::-webkit-details-marker]:hidden">
        <span className="hidden size-9 shrink-0 items-center justify-center rounded-lg bg-bg-secondary text-heading sm:flex">
          <Icon aria-hidden size={18}/>
        </span>
        <span className="grid min-w-0 flex-1 items-center gap-x-5 gap-y-1 lg:grid-cols-[minmax(14rem,1fr)_minmax(12rem,1fr)_minmax(14rem,1fr)]">
          <span className="flex flex-wrap items-center gap-2 font-semibold">
            {latest.channel}
            {latest.digestId && <span className="text-xs text-slate-600">Daily digest</span>}
            <span className={'rounded-md px-2 py-1 text-xs '+tone}>{currentState(latest)}</span>
          </span>
          <span className="block text-xs tabular-nums text-slate-600">
            Attempt {latest.attempt} · <time dateTime={latest.attemptedAt}>{new Date(latest.attemptedAt).toLocaleString()}</time>
          </span>
          {latest.status === 'Pending' && latest.nextAttemptAt &&
            <span className="block text-xs text-slate-700">Next retry <time dateTime={latest.nextAttemptAt}>{new Date(latest.nextAttemptAt).toLocaleString()}</time></span>}
          {latest.status === 'Unconfirmed' &&
            <span className="block text-xs text-amber-950">Check the attempt ID with the provider before sending again.</span>}
        </span>
        <ChevronDown aria-hidden size={16} className="shrink-0 group-open:rotate-180"/>
      </summary>
      <ol className="divide-y divide-border-light border-t border-border-light">
        {rows.map(row => (
          <li key={row.attemptId} className="grid items-baseline gap-x-5 gap-y-1 py-3 sm:pl-12 lg:grid-cols-[minmax(14rem,1fr)_minmax(12rem,1fr)_minmax(14rem,1fr)] lg:pr-7">
            <p className="font-medium">Attempt {row.attempt} · {attemptLabel(row)}</p>
            <p className="text-xs tabular-nums text-slate-600">
              <time dateTime={row.attemptedAt}>{new Date(row.attemptedAt).toLocaleString()}</time>
              <span className="ml-1 lg:ml-0 lg:block">{row.provider}{row.statusCode && ' · HTTP '+row.statusCode}</span>
            </p>
            {row.code && <p>{protectedDeliveryReasons[row.code] ?? 'Delivery unavailable'}</p>}
            {row.outcome === 'Unconfirmed' && <p className="lg:col-span-3">Attempt ID <code className="select-all text-xs">{row.attemptId}</code></p>}
          </li>
        ))}
      </ol>
    </details>
  );
}

export function ProtectedDeliveryHistory({attempts}: {attempts: Attempt[]}) {
  if (!attempts.length) return <p className="rounded-lg bg-bg-secondary p-3 text-sm text-heading">
    No delivery attempts recorded for this event in the current scope.
  </p>;

  // Every attempt carries the delivery's current state and retry time.
  // Group by scoped delivery, since digest members may share an attempt ID.
  const deliveries = new Map<string, Attempt[]>();
  for (const row of attempts) {
    const group = deliveries.get(row.deliveryId);
    if (group) group.push(row);
    else deliveries.set(row.deliveryId, [row]);
  }
  return (
    <section aria-label="Protected delivery history" className="min-w-0 space-y-2 text-sm text-heading [overflow-wrap:anywhere]">
      <h3 className="font-semibold">Recent delivery attempts</h3>
      <p className="text-xs text-slate-600">Up to 100 recent records, grouped by delivery. Provider acceptance does not confirm receipt.</p>
      <ul className="space-y-2">
        {[...deliveries].map(([id, rows]) =>
          <li key={id}><Delivery rows={rows.sort((a,b) => b.attempt-a.attempt)}/></li>)}
      </ul>
    </section>
  );
}
