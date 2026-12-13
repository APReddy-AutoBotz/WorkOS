import {useEffect, useId, useRef} from 'react';
import type {DelegationDefinition, DelegationKind} from '../services/canonicalDelegations';

const kinds: Record<DelegationKind, string> = {
  Creation: 'Assignment creation', Leave: 'Leave', Material: 'Assignment changes', Work: 'Work',
  Invoice: 'Invoice batches', CommercialBilling: 'Billing rate candidates',
  CommercialCost: 'Confidential cost candidates', CommercialReview: 'Commercial review policies',
};

type Props = {
  definition: DelegationDefinition;
  actor: string;
  delegateName?: string;
  workers: {id: string; name: string; code: string}[];
  reason: string;
  revokeId?: string;
  onCancel: () => void;
  onConfirm: () => void;
};

export function DelegationReview({definition, actor, delegateName, workers, reason, revokeId, onCancel, onConfirm}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  const [label, ids] = 'workerIds' in definition ? ['Workers', definition.workerIds] as const
    : 'invoiceBatchIds' in definition ? ['Invoice batches', definition.invoiceBatchIds] as const
    : 'commercialCandidateIds' in definition ? ['Candidates', definition.commercialCandidateIds] as const
    : ['Review policies', definition.commercialReviewPolicyIds] as const;
  const names = new Map(workers.map(w => [w.id, w.name + ' · ' + w.code]));
  const cancel = () => {
    dialog.current?.close();
    onCancel();
  };
  const confirm = () => {
    if (!dialog.current?.open) return;
    dialog.current.close();
    onConfirm();
  };

  return <dialog ref={dialog} aria-labelledby={heading} aria-describedby={heading + '-effect'} onCancel={cancel}
    className="m-auto max-h-[90dvh] w-[min(36rem,94vw)] overflow-auto rounded-2xl bg-white p-5 text-sm text-body shadow-xl backdrop:bg-slate-950/50 [overflow-wrap:anywhere] sm:p-6">
    <h3 id={heading} className="text-lg">{revokeId ? 'Review revocation' : 'Review delegation'}</h3>
    <p id={heading + '-effect'} className="mt-1">{revokeId
      ? 'Revoking stops future decisions under this delegation. Previous decisions remain in the history.'
      : 'Only new reviews created during the UTC window can use this delegation. You retain your own authority.'}</p>
    <dl className="my-4 space-y-3 [&_dt]:font-semibold [&_dt]:text-heading">
      <div className="rounded-lg bg-primary-soft p-3">
        <dt>Delegate</dt>
        {delegateName && <dd>{delegateName}</dd>}
        <dd>{definition.delegateUserId}</dd>
        <dt className="mt-2">Shared role</dt><dd>{definition.role}</dd>
      </div>
      <div><dt>Original approver</dt><dd>{actor}</dd></div>
      {revokeId && <div><dt>Delegation ID</dt><dd>{revokeId}</dd></div>}
      <div><dt>Approval types</dt><dd>{definition.sourceKinds.map(k => kinds[k]).join(', ')}</dd></div>
      <div>
        <dt>{label} ({ids.length})</dt>
        <dd><ul className="divide-y divide-slate-200">
          {ids.map(id => <li key={id} className="py-1">
            {'workerIds' in definition && names.has(id) && <p>{names.get(id)}</p>}
            <span>{id}</span>
          </li>)}
        </ul></dd>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><dt>Start UTC (inclusive)</dt><dd>{definition.startsAt}</dd></div>
        <div><dt>End UTC (exclusive)</dt><dd>{definition.endsAt}</dd></div>
      </div>
      <div><dt>Reason</dt><dd className="whitespace-pre-wrap">{reason}</dd></div>
    </dl>
    <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 pt-4">
      <button type="button" className="btn-secondary min-h-11" onClick={cancel}>Cancel</button>
      <button type="button" className={revokeId ? 'min-h-11 rounded-lg bg-red-800 px-4 py-2 font-semibold text-white' : 'btn-primary min-h-11'}
        onClick={confirm}>{revokeId ? 'Confirm revocation' : 'Confirm delegation'}</button>
    </div>
  </dialog>;
}
