import { useId, useRef } from 'react';

type CorrectionReviewProps = {
  title: string;
  action: string;
  impact: string;
  amountLabel: string;
  amount: string;
  currency: string;
  lineId: string;
  reason: string;
  details: [label: string, value: string][];
  onConfirm: () => void;
};

export function InvoiceCorrectionReview({
  title, action, impact, amountLabel, amount, currency, lineId, reason, details, onConfirm,
}: CorrectionReviewProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const invalid = reason.trim().length < 3;
  const confirm = () => {
    if (!dialog.current?.open || invalid) return;
    dialog.current.close();
    onConfirm();
  };

  return <>
    <button type="button" disabled={invalid} onClick={() => dialog.current?.showModal()}>{title}</button>
    <dialog ref={dialog} aria-labelledby={id} aria-describedby={id + '-impact'}
      className="m-auto max-h-[90dvh] w-[min(32rem,92vw)] overflow-auto rounded-2xl bg-white p-5 text-sm text-body shadow-xl backdrop:bg-slate-950/50 sm:p-6">
      <h3 id={id} className="text-lg font-semibold text-heading">{title}</h3>
      <p id={id + '-impact'} className="mt-2 leading-5">{impact}</p>
      <div className="my-4 rounded-xl bg-primary-soft px-4 py-3">
        <p className="font-semibold text-primary-strong">{amountLabel}</p>
        <p className="text-2xl font-semibold tabular-nums text-heading">{currency} {amount}</p>
      </div>
      <dl className="space-y-3">
        {details.map(([label, value]) => (
          <div key={label} className="grid gap-1 sm:grid-cols-[8rem_1fr]">
            <dt>{label}</dt><dd className="min-w-0">{value}</dd>
          </div>
        ))}
        <div className="grid gap-1 sm:grid-cols-[8rem_1fr]">
          <dt>Original line</dt><dd className="min-w-0">{lineId}</dd>
        </div>
        <div className="border-t border-border-light pt-3">
          <dt>Reason</dt><dd className="mt-1 whitespace-pre-wrap">{reason.trim()}</dd>
        </div>
      </dl>
      <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:justify-end">
        <button type="button" className="border border-slate-300 bg-white text-heading"
          onClick={() => dialog.current?.close()}>Cancel</button>
        <button type="button" disabled={invalid} onClick={confirm}>{action}</button>
      </div>
    </dialog>
  </>;
}
