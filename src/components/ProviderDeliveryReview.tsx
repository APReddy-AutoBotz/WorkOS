import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Send } from 'lucide-react';
import { invoiceSchemaFor, reviewableProviderReservation, type InvoiceCsvSource } from '../services/invoiceCsv';
import { isRateContextCurrent, type RateContext } from '../services/rateCandidates';

type Props = {
  batch: InvoiceCsvSource;
  context: RateContext | null;
  disabled: boolean;
  deliver: () => void;
  invalidate: () => void;
};

export function ProviderDeliveryReview({batch, context, disabled, deliver, invalidate}: Props) {
  const [review, setReview] = useState<{batch: InvoiceCsvSource; owner: RateContext} | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const title = useId();
  const impact = useId();
  const open = review && review.batch === batch && review.owner === context;
  useLayoutEffect(() => {
    if (open) {
      dialog.current?.showModal();
      heading.current?.focus();
      dialog.current?.scrollTo(0, 0);
    }
  }, [open]);

  if (!reviewableProviderReservation(batch) || !batch.control || !batch.provider?.exportId) {
    return <p role="status">Inspect the approved batch again to verify the reservation and control total.</p>;
  }
  const retry = batch.provider.status === 'unconfirmed';
  const begin = () => {
    if (!context || !isRateContextCurrent(context)) return invalidate();
    setReview({batch, owner: context});
  };
  const confirm = () => {
    if (!dialog.current?.open || !open || disabled) return;
    dialog.current.close();
    setReview(null);
    if (!isRateContextCurrent(review.owner)) return invalidate();
    deliver();
  };

  return (
    <>
      <button type="button" className="btn-primary min-h-11 px-4" disabled={disabled} onClick={begin}
        aria-haspopup="dialog">
        {retry ? 'Retry provider delivery' : 'Deliver to finance provider'}
      </button>
      {open && (
        <dialog ref={dialog} aria-labelledby={title} aria-describedby={impact} onClose={() => setReview(null)}
          className="m-auto max-h-[92dvh] w-[calc(100%-2rem)] max-w-xl overflow-auto rounded-2xl bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-950/55 [overflow-wrap:anywhere]">
          <div className="space-y-4 p-4 sm:p-6">
            <header className="flex items-center gap-3">
              <span className="shrink-0 rounded-xl bg-primary/10 p-2.5 text-primary"><Send size={20} aria-hidden /></span>
              <div>
                <p className="text-xs font-medium text-slate-600">Finance provider · {retry ? 'Unconfirmed' : 'Reserved'}</p>
                <h3 id={title} ref={heading} tabIndex={-1} className="text-lg font-bold outline-none">
                  {retry ? 'Review delivery retry' : 'Review provider delivery'}
                </h3>
              </div>
            </header>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
              <p className="text-xs font-medium text-slate-600">Approved control total</p>
              <p className="text-2xl font-bold tabular-nums">{batch.control.currency} {batch.control.total}</p>
              <p className="mt-1 text-sm">{batch.control.lineCount} {batch.control.lineCount === 1 ? 'line' : 'lines'} · {batch.periodStart} to {batch.periodEnd}</p>
            </div>
            <p id={impact} className="text-sm leading-relaxed">
              {retry ? 'The provider may already have received this export. Retry uses the same reservation.'
                : 'Confirming can send the reserved invoice data to the configured finance provider.'}
              {' '}The server checks whether it can send the reserved data or only check for a receipt.
            </p>
            <dl className="space-y-2 text-sm">
              {[
                ['Reservation', batch.provider.exportId],
                ['Batch', batch.id],
                ['Client', batch.clientId],
                ['Engagement', batch.engagementId],
                ['Acting as', String(review.owner.ownerIdentity[0]) + ' · ' + review.owner.activeRole],
                ['Organization', review.owner.scope.organizationId],
                ['Legal entity', review.owner.scope.legalEntityId],
              ].map(([label, value]) => (
                <div key={label} className="grid gap-0.5 sm:grid-cols-[7rem_minmax(0,1fr)] sm:gap-3">
                  <dt className="text-slate-600">{label}</dt>
                  <dd className="font-medium">{value}</dd>
                </div>
              ))}
            </dl>
            <details className="text-sm">
              <summary className="cursor-pointer py-2 font-semibold">Approval and export details</summary>
              <div className="space-y-1 text-slate-700">
                <p>Contract · {batch.contractId}</p>
                <p>Approval · {batch.approvalId}</p>
                <p>Decision · {batch.finalTransitionId}</p>
                <p>Lineage · {batch.lineageHash}</p>
                <p>Schema · {invoiceSchemaFor(batch)}</p>
              </div>
            </details>
          </div>
          <footer className="sticky bottom-0 flex flex-wrap justify-end gap-2 border-t border-slate-200 bg-white p-3 sm:p-4">
            <button type="button" className="btn-secondary min-h-11 flex-auto px-3 text-sm sm:flex-none"
              onClick={() => dialog.current?.close()}>Go back</button>
            <button type="button" className="btn-primary min-h-11 flex-auto px-3 text-sm sm:flex-none" disabled={disabled}
              onClick={confirm}>{retry ? 'Confirm retry' : 'Confirm delivery'}</button>
          </footer>
        </dialog>
      )}
    </>
  );
}
