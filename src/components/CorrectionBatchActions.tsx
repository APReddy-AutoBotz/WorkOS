import {useId, useState} from 'react';
import {invoiceDraftTotal} from '../../shared/invoice-batch-draft.mjs';
import type {CorrectionEvidence, IssuedCredit} from '../services/invoiceCsv';
import {InvoiceCorrectionReview} from './InvoiceCorrectionReview';

type BatchCommand = {
  originalId: string;
  reason: string;
  currency: string;
  total: string;
  itemIds: string[];
  release?: {
    batchId: string;
    state: 'Draft' | 'Under Review' | 'Approved';
    reviewId?: string;
  };
};

export type {BatchCommand};

type ActionProps = {
  key?: string;
  disabled: boolean;
  onConfirm: (command: BatchCommand) => void;
};

export function ReserveCredits({chosen, disabled, onConfirm}: ActionProps & {chosen: IssuedCredit[]}) {
  const reasonId = useId();
  const [reason, setReason] = useState('');
  const first = chosen[0];
  if (!first) return null;
  const valid = chosen.every(row => row.currency === first.currency && row.batchId === first.batchId && !row.correctionBatchId);
  if (!valid) return <p role="alert">Refresh issued credits and select available items from one original batch and currency.</p>;
  const total = '-' + invoiceDraftTotal(chosen.map(row => row.amount.slice(1))).amount;
  const itemIds = chosen.map(row => row.itemId);
  return <fieldset disabled={disabled} className="invoice-adjustments min-w-0 space-y-3 rounded-xl border border-border-light bg-white p-4">
    <legend className="px-1 font-semibold text-heading">Reserve credits</legend>
    <p>Selected credits · {first.currency} {total} · original batch {first.batchId}</p>
    <label htmlFor={reasonId}>Correction batch reason</label>
    <textarea id={reasonId} rows={2} maxLength={1000} value={reason} onChange={event => setReason(event.target.value)} />
    <InvoiceCorrectionReview title="Review credit reservation" action="Reserve selected credits"
      impact="These credits will be reserved in one draft. They cannot be used in another batch while reserved."
      amountLabel="Selected credit total" amount={total} currency={first.currency} reason={reason}
      details={[['Original batch', first.batchId]]}
      items={chosen}
      onConfirm={() => onConfirm({originalId:first.batchId, reason:reason.trim(), currency:first.currency, total, itemIds})} />
  </fieldset>;
}

export function CancelCorrectionBatch({evidence, row, disabled, onConfirm}: ActionProps & {
  evidence: CorrectionEvidence;
  row: IssuedCredit;
}) {
  const reasonId = useId();
  const [reason, setReason] = useState('');
  const {header, lines, originalId} = evidence;
  const {state, batchId, currency, total} = header;
  if (state === 'Cancelled' || state === 'Exported' || state === 'Billed/Confirmed') return null;
  if (state !== row.correctionState || batchId !== row.correctionBatchId || originalId !== row.batchId ||
      (state === 'Under Review' && !row.correctionReviewId) || lines.some(line => !line.reserved)) {
    return <p role="alert">Reservation details changed. Reload issued credits and inspect this batch again.</p>;
  }
  const release = {batchId, state, reviewId: row.correctionReviewId ?? undefined} as const;
  return <fieldset disabled={disabled} className="invoice-adjustments min-w-0 space-y-3 rounded-xl border border-border-light bg-white p-4">
    <legend className="px-1 font-semibold text-heading">Cancel the entire batch</legend>
    <p>Cancellation releases all {lines.length} reserved credit {lines.length === 1 ? 'item' : 'items'} in this batch.</p>
    <label htmlFor={reasonId}>Cancellation reason</label>
    <textarea id={reasonId} rows={2} maxLength={1000} value={reason} onChange={event => setReason(event.target.value)} />
    <InvoiceCorrectionReview title="Review batch cancellation" action="Cancel correction batch" dismiss="Keep batch"
      impact={state === 'Under Review'
        ? 'This closes the pending review and releases every reserved credit. The original export stays in place.'
        : 'This cancels the entire correction batch and releases all its credits. The original export stays in place.'}
      amountLabel="Credit total to release" currency={currency} amount={total} reason={reason}
      details={[['Correction batch', batchId], ['Batch state', state], ['Original batch', originalId]]}
      items={lines}
      onConfirm={() => onConfirm({originalId, reason:reason.trim(), currency, total, itemIds:lines.map(line => line.itemId), release})} />
  </fieldset>;
}
