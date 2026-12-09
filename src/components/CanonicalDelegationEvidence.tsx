import type {DelegationBinding} from '../services/canonicalDelegations';
import type {WorkDecisionReceipt} from '../services/workApprovals';

export function CommercialReviewDelegationEvidence({review}:{
  review:{id:string;delegations?:DelegationBinding[];history:{sequence:number;actorId:string;createdAt?:string;delegationBindingId?:string}[]};
}) {
  const transitions=review.history.flatMap(row=>row.delegationBindingId&&row.createdAt
    ? [{id:`${review.id}/${row.sequence}`,actorId:row.actorId,createdAt:row.createdAt,delegationBindingId:row.delegationBindingId}] : []);
  return <CanonicalDelegationEvidence bindings={review.delegations} transitions={transitions}/>;
}
export const CanonicalDelegationEvidence=({bindings,transitions}:{bindings?:DelegationBinding[];transitions:Pick<WorkDecisionReceipt,'id'|'actorId'|'createdAt'|'delegationBindingId'>[]})=>!bindings?.length?null:<section aria-label="Retained canonical delegation evidence" className="rounded border p-2"><h4>Retained delegated stage authority</h4>{bindings.map(b=><article key={b.id}><p>Stage {b.stage+1}: named account {b.delegatorUserId}; delegate {b.delegateUserId}; held role {b.role}</p><p>UTC {b.startsAt} to {b.endsAt} (end exclusive). {b.eligible?'Currently eligible; server revalidates each decision.':'Not currently eligible for a new delegated decision.'}{b.revokedAt&&` Revoked ${b.revokedAt}.`}</p><p>Binding {b.id} · Delegation {b.delegationId}</p>{transitions.filter(t=>t.delegationBindingId===b.id).map(t=><p key={t.id}>Actual actor {t.actorId} · Stage receipt {t.id} · {t.createdAt}. Original account did not act on this receipt.</p>)}</article>)}</section>;
