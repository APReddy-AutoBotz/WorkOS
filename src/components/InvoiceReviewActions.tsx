import { formatNativeAmount } from '../lib/format';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { canActAtStage } from '../services/canonicalDelegations';
import type { invoiceBatchApprovals, InvoiceApprovalOperation } from '../services/invoiceBatchApprovals';
import type { WorkStage } from '../services/workApprovals';
import { InvoiceReviewLines } from './InvoiceReviewLines';

type Inspection = Awaited<ReturnType<typeof invoiceBatchApprovals.inspect>>;
type Props = {
  inspection: Inspection;
  canDecide: boolean;
  canWithdraw: boolean;
  disabled: boolean;
  perform: (operation: InvoiceApprovalOperation) => void;
};

export function InvoiceReviewActions({ inspection, canDecide, canWithdraw, disabled, perform }: Props) {
  const [decision, setDecision] = useState('');
  const [reason, setReason] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (reviewing) {
      dialog.current?.showModal();
      heading.current?.focus();
      dialog.current?.scrollTo(0, 0);
    }
  }, [reviewing]);
  const title = useId();
  const hint = useId();
  const { approval, batch, actorUserId, activeRole } = inspection;
  const { currentStage, sequence } = approval.state;
  const { stages } = approval.policy.definition as { stages: WorkStage[] };
  if (currentStage === null) return null;
  const reviewer = stages[currentStage];
  const eligible = canDecide && approval.current && approval.requesterUserId !== actorUserId &&
    canActAtStage(stages, approval.delegations, currentStage, actorUserId, activeRole);
  if (!eligible && !canWithdraw) return approval.current ? (
    <p role="status">Read only. A named reviewer or eligible delegate with stage access must decide.</p>
  ) : null;
  const binding = eligible && approval.delegations?.find(
    row => row.stage === currentStage && row.delegateUserId === actorUserId && row.eligible,
  );
  const trimmed = reason.trim();
  const ready = !disabled && trimmed.length >= 3 && trimmed.length <= 1000 &&
    (canWithdraw || decision === 'Approved' || decision === 'Rejected');
  const action = canWithdraw ? 'withdrawal' : decision === 'Approved' ? 'approval' : 'rejection';
  const reviewLabel = canWithdraw ? 'Review withdrawal' : 'Review invoice decision';
  const confirm = () => {
    if (!ready || !dialog.current?.open) return;
    dialog.current.close();
    const data = { requestId: crypto.randomUUID(), reason: trimmed };
    if (canWithdraw) {
      perform({ type: 'withdrawal', id: approval.id, data });
    } else if (eligible && (decision === 'Approved' || decision === 'Rejected')) {
      perform({ type: 'decision', id: approval.id, data: { ...data, expectedSequence: sequence, decision } });
    }
  };

  return (
    <div className="mt-4 space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-slate-900">
      <fieldset disabled={disabled} className="min-w-0 space-y-3">
        <legend className="font-semibold">
          {canWithdraw ? 'Withdraw pending review' : `Decide stage ${currentStage + 1} of ${stages.length}`}
        </legend>
        {eligible && (
          <label className="block">
            Decision
            <select
              className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3"
              aria-label="Invoice approval decision"
              value={decision}
              onChange={event => setDecision(event.target.value)}
            >
              <option value="">Choose a decision</option>
              <option>Approved</option>
              <option>Rejected</option>
            </select>
          </label>
        )}
        <label className="block">
          Reason
          <textarea
            className="mt-1 block w-full rounded-lg border border-slate-300 bg-white p-3"
            aria-label={canWithdraw ? 'Invoice approval withdrawal reason' : 'Invoice approval decision reason'}
            aria-describedby={hint}
            maxLength={1000}
            rows={3}
            value={reason}
            onChange={event => setReason(event.target.value)}
          />
        </label>
        <p id={hint} className="text-sm text-slate-600">Enter 3 to 1,000 characters. The reason stays with the review.</p>
        <button type="button" className="btn-primary min-h-11" disabled={!ready} onClick={() => setReviewing(true)}>
          {reviewLabel}
        </button>
      </fieldset>
      {reviewing && <dialog ref={dialog} aria-labelledby={title} onClose={() => setReviewing(false)}
        className="m-auto max-h-[90dvh] w-[min(36rem,94vw)] overflow-auto rounded-2xl bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-950/50">
        <div className="space-y-4 p-5 [overflow-wrap:anywhere]">
          <h3 ref={heading} id={title} tabIndex={-1} className="text-xl font-semibold">{reviewLabel}</h3>
          <div className="rounded-xl bg-slate-100 p-4">
            <p className="text-sm">Stage {currentStage + 1} of {stages.length} · {canWithdraw ? 'Withdraw review' : decision === 'Approved' ? 'Approve stage' : 'Reject batch'}</p>
            <p className="text-2xl font-semibold tabular-nums">{approval.currency} {formatNativeAmount(approval.currency, approval.total)}</p>
            <p>{batch.periodStart} to {batch.periodEnd} · {approval.lineCount} {approval.lineCount === 1 ? 'line' : 'lines'}</p>
          </div>
          <p>{canWithdraw
            ? `${approval.current ? '' : 'This review is stale. '}Withdrawal cancels this review and returns the batch to Draft.`
            : decision === 'Rejected'
              ? 'Rejection ends this review.'
              : 'Approval records your decision for this stage. It does not confirm billing.'}</p>
          <div className="rounded-lg border border-slate-200 p-3">
            <p className="text-sm font-medium text-slate-600">Reason</p>
            <p className="whitespace-pre-wrap">{trimmed}</p>
          </div>
          <div className="space-y-1 text-sm text-body">
            {actorUserId === reviewer.userId && activeRole === reviewer.role && !binding ? (
              <>
                <p className="font-medium text-heading">Acting as {activeRole} · Named reviewer</p>
                <p>{actorUserId}</p>
              </>
            ) : (
              <>
                <p>Acting as {activeRole} · {actorUserId}</p>
                <p>Named reviewer {reviewer.role} · {reviewer.userId}</p>
                {binding && <p>Delegation {binding.delegationId} · binding {binding.id}</p>}
              </>
            )}
          </div>
          <details className="border-y border-border-light">
            <summary className="min-h-11 cursor-pointer py-3 font-medium text-heading focus-visible:outline-2">
              Inspect batch lines · {batch.currency} {formatNativeAmount(batch.currency, batch.total)}
            </summary>
            <InvoiceReviewLines lines={batch.lines} />
            <details className="border-t border-border-light text-sm text-body">
              <summary className="min-h-11 cursor-pointer py-3 font-medium text-heading focus-visible:outline-2">
                Batch references
              </summary>
              <p>Batch {batch.id}</p>
              <p className="mb-3">Retained lineage {approval.lineageHash}</p>
            </details>
          </details>
          <p className="text-sm text-body">Review {approval.id} · sequence {sequence}</p>
          <div className="sticky bottom-0 -mx-5 -mb-5 flex flex-wrap justify-end gap-3 border-t border-slate-200 bg-white p-4">
            <button type="button" className="btn-secondary min-h-11" onClick={() => dialog.current?.close()}>Cancel</button>
            <button type="button" disabled={!ready} onClick={confirm}
              className={action === 'approval' ? 'btn-primary min-h-11' : 'min-h-11 rounded-lg bg-red-700 px-4 font-semibold text-white hover:bg-red-800'}>
              Confirm {action}
            </button>
          </div>
        </div>
      </dialog>}
    </div>
  );
}
