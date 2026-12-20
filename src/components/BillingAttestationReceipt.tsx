import { formatNativeAmount } from '../lib/format';
import { CircleCheck, FileSearch } from 'lucide-react';
import type { InvoiceConfirmation, InvoiceConfirmationOperation } from '../services/invoiceCsv';

const recordedTime = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  second: '2-digit', timeZone: 'UTC', timeZoneName: 'short',
});

type RecoveryProps = {
  pending: InvoiceConfirmationOperation;
  busy: boolean;
  readReceipt: () => void;
  checkBatch: () => void;
};

export function BillingAttestationRecovery({pending, busy, readReceipt, checkBatch}: RecoveryProps) {
  return (
    <section aria-label="Attestation recovery" className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-950 [overflow-wrap:anywhere]">
      <h3 className="flex items-center gap-2 font-semibold"><FileSearch size={18} aria-hidden />Verify the original request</h3>
      <p>Original attestation request <span className="font-mono text-xs">{pending.requestId}</span> may still be in flight.
        Both checks are read-only. No write is retried automatically.</p>
      <p>Read the receipt first. If it is unavailable, check the batch for a matching record.
        After a reload, inspect this batch again before taking further action.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="min-h-11 w-full whitespace-normal px-3 sm:w-auto" disabled={busy} onClick={readReceipt}>
          Read original billing attestation receipt
        </button>
        <button type="button" className="min-h-11 w-full whitespace-normal px-3 sm:w-auto" disabled={busy} onClick={checkBatch}>
          Check current billing record
        </button>
      </div>
    </section>
  );
}

export function BillingAttestationReceipt({receipt}: {receipt: InvoiceConfirmation}) {
  const credit = receipt.sourceType === 'FULL_LINE_REVERSAL';
  return (
    <section aria-label="Billing attestation receipt" className="min-w-0 space-y-4 rounded-xl border border-border-light p-4 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 font-semibold text-heading">
          <CircleCheck size={18} aria-hidden className="shrink-0 text-emerald-700" />
          {credit ? 'Credit application recorded' : 'Invoice billing recorded'}
        </h3>
        <span className="text-xl font-bold tabular-nums text-heading">{receipt.currency} {formatNativeAmount(receipt.currency, receipt.total)}</span>
      </div>
      <dl className="grid min-w-0 gap-3 rounded-lg bg-bg-secondary p-3 sm:grid-cols-2">
        <div><dt>Downstream reference</dt><dd className="font-semibold text-heading">{receipt.reference}</dd></div>
        <div><dt>Recorded at</dt><dd><time dateTime={receipt.confirmedAt} title={receipt.confirmedAt}>{recordedTime.format(new Date(receipt.confirmedAt))}</time></dd></div>
        <div className="sm:col-span-2"><dt>Batch ID</dt><dd className="font-mono text-xs">{receipt.batchId}</dd></div>
      </dl>
      <p className="text-sm text-slate-600">Retained manual attestation {receipt.id}</p>
      <details>
        <summary className="min-h-11 cursor-pointer py-3 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2">Request and artifact details</summary>
        <dl className="space-y-2">
          {[
            ['Request ID', receipt.requestId],
            ['Actor', receipt.actorId + ' · ' + receipt.activeRole],
            ['Reason', receipt.reason],
            ['Artifact', receipt.artifactId + ' v' + receipt.artifactVersion],
            ['SHA-256', receipt.artifactSha256],
            ['Operation ID', receipt.operationId],
          ].map(([label,value]) => (
            <div key={label} className="grid gap-1 sm:grid-cols-[7rem_minmax(0,1fr)]">
              <dt className="text-slate-600">{label}</dt>
              <dd className="font-medium tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      </details>
      <p className="text-sm text-slate-600">This manual record does not verify payment or provider delivery.</p>
    </section>
  );
}
