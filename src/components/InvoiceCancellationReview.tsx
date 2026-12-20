import { formatNativeAmount } from '../lib/format';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { InvoiceDraftDetail, InvoiceDraftOperation } from '../services/invoiceDrafts';

type Props = {
  detail: InvoiceDraftDetail;
  disabled: boolean;
  perform: (operation: InvoiceDraftOperation) => void;
};

const consequences = {
  Draft: 'This draft will close permanently. It cannot be submitted for review.',
  'Under Review': 'This also cancels the pending review. No further decisions can be recorded.',
  Approved: 'The approval stays in history. Any replacement needs a new batch and a new approval.',
};

export function InvoiceCancellationReview({ detail, disabled, perform }: Props) {
  const [reason, setReason] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const title = useId();
  const hint = useId();
  useLayoutEffect(() => {
    if (reviewing) {
      dialog.current?.showModal();
      heading.current?.focus();
      dialog.current?.scrollTo(0, 0);
    }
  }, [reviewing]);

  const { batch, total, cancellationToken } = detail;
  const state = batch.state;
  if (!cancellationToken || (state !== 'Draft' && state !== 'Under Review' && state !== 'Approved')) return null;
  const trimmed = reason.trim();
  const ready = !disabled && trimmed.length >= 3 && trimmed.length <= 1000;
  const confirm = () => {
    if (!ready || !dialog.current?.open) return;
    dialog.current.close();
    perform({
      type: 'cancellation',
      batchId: batch.id,
      data: {
        requestId: crypto.randomUUID(),
        expectedLineCount: total.lineCount,
        expectedCancellationToken: cancellationToken,
        reason: trimmed,
      },
    });
  };
  return (
    <div className="mt-4 rounded-xl border border-red-200 bg-white p-4 text-slate-900">
      <fieldset disabled={disabled} className="min-w-0 space-y-3">
        <legend className="font-semibold">Cancel invoice batch · {state}</legend>
        <p className="text-sm">{consequences[state]}</p>
        <label className="block">
          Cancellation reason
          <textarea
            aria-label="Invoice cancellation reason"
            aria-describedby={hint}
            rows={3}
            maxLength={1000}
            className="mt-1 block w-full rounded-lg border border-slate-300 p-3"
            value={reason}
            onChange={event => setReason(event.target.value)}
          />
        </label>
        <p id={hint} className="text-sm text-slate-600">Enter 3 to 1,000 characters. This reason remains in the batch history.</p>
        <button type="button" disabled={!ready} onClick={() => setReviewing(true)}
          className="min-h-11 rounded-lg border border-red-300 px-4 font-semibold text-red-800 hover:bg-red-50 disabled:opacity-50">
          Review cancellation
        </button>
      </fieldset>
      {reviewing && (
        <dialog ref={dialog} aria-labelledby={title} onClose={() => setReviewing(false)}
          className="m-auto max-h-[90dvh] w-[min(36rem,94vw)] overflow-auto rounded-2xl bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-950/50">
          <div className="space-y-3 p-4 [overflow-wrap:anywhere] sm:space-y-4 sm:p-5">
            <h3 ref={heading} tabIndex={-1} id={title} className="text-xl font-semibold">Review invoice cancellation</h3>
            <div className="rounded-xl bg-slate-100 p-4">
              <p className="font-medium">{state} → Cancelled</p>
              <p className="text-2xl font-semibold tabular-nums">{batch.currency} {formatNativeAmount(batch.currency, total.amount)}</p>
              <p className="text-sm">{batch.periodStart} to {batch.periodEnd}</p>
            </div>
            <div className="space-y-1 text-sm">
              <p className="font-semibold text-red-800">Cancellation is permanent.</p>
              <p>{consequences[state]}</p>
              <p>{total.lineCount === 0
                ? 'There are no reserved items to release.'
                : `This releases ${total.lineCount} reserved ${total.lineCount === 1 ? 'item' : 'items'} and keeps line history. Only eligible items return to the register.`}</p>
            </div>
            <div className="rounded-lg border border-slate-200 p-3">
              <p className="text-sm font-medium text-slate-600">Reason</p>
              <p className="whitespace-pre-wrap">{trimmed}</p>
            </div>
            <div className="space-y-1 text-sm text-slate-700">
              <p>Batch {batch.id}</p>
              <p>Client {batch.clientId} · Entity {detail.legalEntityId}</p>
              <p>Acting as {detail.activeRole} · {detail.actorUserId}</p>
            </div>
            <details>
              <summary className="cursor-pointer font-medium">{total.lineCount ? 'Review reserved items' : 'Review batch references'}</summary>
              <p className="mt-2 text-sm">Engagement {batch.engagementId} · Contract {batch.contractId}</p>
              {total.lineCount > 0 && (
                <ul className="divide-y text-sm">
                  {detail.lines.map(line => (
                    <li key={line.id} className="py-2">
                      {line.currency} {formatNativeAmount(line.currency, line.amount)} · Item {line.itemId} version {line.itemVersion} · Event {line.eventId}
                    </li>
                  ))}
                </ul>
              )}
            </details>
            <div className="sticky bottom-0 -mx-4 -mb-4 flex flex-wrap justify-end gap-2 border-t border-slate-200 bg-white p-3 sm:-mx-5 sm:-mb-5">
              <button type="button" className="btn-secondary min-h-11" onClick={() => dialog.current?.close()}>Keep batch</button>
              <button type="button" disabled={!ready} onClick={confirm}
                className="min-h-11 rounded-lg bg-red-700 px-3 font-semibold text-white hover:bg-red-800">
                Confirm cancellation
              </button>
            </div>
          </div>
        </dialog>
      )}
    </div>
  );
}
