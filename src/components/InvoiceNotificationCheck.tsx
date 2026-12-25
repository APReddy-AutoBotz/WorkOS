import {Bell, CircleAlert} from 'lucide-react';
import type {invoiceCsv} from '../services/invoiceCsv';

export type NoticeCheck = Awaited<ReturnType<typeof invoiceCsv.notificationStatus>> | 'unavailable' | null;

type Props = {
  receipt: 'export' | 'failure' | 'confirmation';
  result: NoticeCheck;
  busy: boolean;
  check: () => void;
};

const alertLabels = {
  Pending: 'Operational alert is queued.',
  Accepted: 'The operational receiver accepted the alert.',
  Unconfirmed: 'The operational alert is awaiting receiver confirmation.',
  RouteUnavailable: 'The configured alert route is unavailable.',
};

export function InvoiceNotificationCheck({receipt, result, busy, check}: Props) {
  const confirmation = receipt === 'confirmation';
  const label = confirmation ? 'Billing attestation recorded' :
    receipt === 'failure' ? 'CSV generation failed' : 'CSV export verified';
  const status = result && result !== 'unavailable' ? result : null;
  const history = status?.channelFailureRecorded === true;
  const recovery = status && status.state !== 'Recorded';
  const warning = history || recovery || result === 'unavailable';
  const Icon = warning ? CircleAlert : Bell;
  const message = status && {
    Recorded: confirmation ? 'Confirmation notification event recorded.' : 'Notification event recorded.',
    DeliveryIncomplete: confirmation ? 'Confirmation notification delivery needs recovery.' : 'Notification delivery needs recovery.',
    EventUnavailable: confirmation ? 'Confirmation notification event needs recovery.' : 'Notification event needs recovery.',
  }[status.state];

  return (
    <section aria-label={confirmation ? 'Billing notification' : 'Export notification'}
      className="rounded-xl border border-border-light bg-white p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="rounded-lg bg-primary-soft p-2 text-primary-strong"><Icon size={19} aria-hidden /></span>
          <div>
            <h3 className="font-semibold text-heading">{label}</h3>
            <p className="text-slate-600">Checking the notification sends nothing.</p>
          </div>
        </div>
        <button type="button" className="min-h-11 w-full whitespace-normal px-3 sm:w-auto" disabled={busy} onClick={check}>
          {confirmation ? 'Check billing confirmation notification status' : 'Check invoice notification status'}
        </button>
      </div>
      <div role="status" aria-atomic="true">
        {result && <div className={'mt-3 space-y-1 rounded-lg p-3 ' +
          (warning ? 'bg-amber-50 text-amber-950' : 'bg-slate-50 text-heading')}>
          {result === 'unavailable' ? (
            <p>Notification status could not be verified for this receipt. {confirmation
              ? 'Check again without resubmitting the attestation.'
              : 'Check again without starting another export.'}</p>
          ) : <>
            <p className="font-semibold">{message}</p>
            {history && <p>An earlier attempt to queue channel notifications failed.</p>}
            {status?.alertOutbox && <p>{alertLabels[status.alertOutbox]}</p>}
            {recovery
              ? <p>Ask the notification administrator to review this batch in invoice notice recovery.</p>
              : <p>This record does not confirm email or Teams delivery.</p>}
            {(history || recovery) && <p>{confirmation
              ? 'Keep the original attestation. Do not submit it again.'
              : 'Keep the original receipt. Do not repeat the export to fix a notification.'}</p>}
          </>}
        </div>}
      </div>
    </section>
  );
}
