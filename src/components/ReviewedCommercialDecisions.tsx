import { useEffect, useRef, useState } from 'react';
import { approvalUuid } from '../../shared/work-approval.mjs';
import { commercialCandidateApprovals } from '../services/commercialCandidateApprovals';
import { captureRateContext, isRateContextCurrent, type RateContext, type RateKind } from '../services/rateCandidates';
import { reviewedRateQueueOwner } from '../services/reviewedRateDecisionQueue';
import {
  canReviewCommercialKind,
  canReviewCommercialSource,
  commercialReviewStages,
  executeReviewedCommercialDecisions,
  reconcileReviewedCommercialDecision,
  reviewCommercialDecision,
  type CommercialBatchResult,
  type CommercialReviewSource,
  type ReviewedCommercialDecision,
} from '../services/reviewedCommercialDecisions';

type QueueEntry = {
  owner: string;
  item: ReviewedCommercialDecision;
  result?: Pick<CommercialBatchResult,'status'|'httpStatus'>;
};
const label = {billing:'Billing rate',cost:'Confidential cost'};
const availableKinds: RateKind[] = ['billing','cost'];

export function ReviewedCommercialDecisions() {
  const [kind,setKind] = useState<RateKind|''>('');
  const [reference,setReference] = useState('');
  const [inspected,setInspected] = useState<CommercialReviewSource|null>(null);
  const [decision,setDecision] = useState<''|'Approved'|'Rejected'>('');
  const [reason,setReason] = useState('');
  const [reviewed,setReviewed] = useState(false);
  const [queue,setQueue] = useState<QueueEntry[]>([]);
  const [hidden,setHidden] = useState(false);
  const [busy,setBusy] = useState(false);
  const [notice,setNotice] = useState('');
  const mounted = useRef(false);
  const generation = useRef(0);
  const context = useRef<RateContext|null>(null);
  const inFlight = useRef(false);

  useEffect(()=>{
    mounted.current = true;
    const invalidate = () => {
      generation.current++;
      context.current = null;
      setHidden(true);
      setKind('');
      setReference('');
      setInspected(null);
      setDecision('');
      setReason('');
      setReviewed(false);
      setNotice('Account, role or scope changed. Resume the queue from its original context.');
    };
    const check = () => {
      if (context.current && !isRateContextCurrent(context.current)) invalidate();
    };
    window.addEventListener('workos:organization-scope-switch-requested',invalidate);
    window.addEventListener('workos:organization-scope-changed',invalidate);
    window.addEventListener('focus',check);
    window.addEventListener('storage',check);
    return ()=>{
      mounted.current = false;
      generation.current++;
      window.removeEventListener('workos:organization-scope-switch-requested',invalidate);
      window.removeEventListener('workos:organization-scope-changed',invalidate);
      window.removeEventListener('focus',check);
      window.removeEventListener('storage',check);
    };
  },[]);

  const kinds = availableKinds.filter(canReviewCommercialKind);
  if (!kinds.length) return null;
  const owner = reviewedRateQueueOwner(captureRateContext());
  const items = hidden ? [] : queue.filter(entry=>entry.owner===owner && kinds.includes(entry.item.kind));
  const page = !hidden && inspected && kinds.includes(inspected.candidate.kind) &&
    context.current && isRateContextCurrent(context.current) ? inspected : null;
  const pending = items.filter(entry=>!entry.result || entry.result.status==='NotAttempted');
  const uncertain = items.some(entry=>entry.result?.status==='Uncertain');

  const run = async (fn:(ctx:RateContext,live:()=>boolean)=>Promise<void>, message:string) => {
    if (inFlight.current) return;
    const revision = ++generation.current;
    const live = () => mounted.current && revision===generation.current;
    const ctx = captureRateContext(live);
    if (!ctx) { setNotice('Select an organization and legal entity to review candidates.'); return; }
    context.current = ctx;
    inFlight.current = true;
    setBusy(true);
    setNotice('');
    try {
      await fn(ctx,live);
    } catch {
      if (live() && isRateContextCurrent(ctx)) setNotice(message);
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  const clearInspection = () => {
    setInspected(null);
    setDecision('');
    setReason('');
    setReviewed(false);
  };
  const inspect = () => {
    if (!kind || !kinds.includes(kind) || !approvalUuid(reference)) return;
    clearInspection();
    void run(async(ctx,live)=>{
      const source=await commercialCandidateApprovals.inspectReviewSource(reference,kind,ctx);
      if (live() && isRateContextCurrent(ctx)) {
        setInspected(source);
        setHidden(false);
      }
    },'This commercial review is unavailable in the current scope.');
  };
  const add = () => {
    if (!owner || !page || !decision || !reviewed || items.length>=20) return;
    try {
      const item = reviewCommercialDecision(page,decision,reason);
      if (items.some(entry=>entry.item.operation.id===item.operation.id)) throw Error('Review already queued');
      setQueue(old=>[...old,{owner,item}]);
      clearInspection();
      setReference('');
      setNotice('');
    } catch {
      setNotice('Select a distinct, current commercial review with a decision and reason.');
    }
  };
  const report = ({requestId,status,httpStatus}:CommercialBatchResult) => {
    if (mounted.current) setQueue(old=>old.map(entry=>entry.item.operation.data.requestId!==requestId
      ? entry : {...entry,result:{status,httpStatus}}));
  };
  const submit = () => {
    if (!pending.length || uncertain) return;
    void run((ctx,live)=>executeReviewedCommercialDecisions(pending.map(entry=>entry.item),ctx,live,report),
      'The queue could not be confirmed. Inspect its original receipts.');
  };
  const readReceipt = (item:ReviewedCommercialDecision) => void run(async(ctx,live)=>{
    await reconcileReviewedCommercialDecision(item,ctx);
    if (live() && isRateContextCurrent(ctx)) report({requestId:item.operation.data.requestId,status:'Confirmed'});
  },'The original decision receipt is unavailable for this account, role and scope.');

  return <section aria-label="Reviewed commercial decisions" className="my-4 space-y-3 rounded border p-4">
    <h2>Reviewed commercial decisions</h2>
    <p>Inspect each candidate and stage before adding it. Each item is checked separately when submitted.</p>
    {notice && <p role="status">{notice}</p>}
    {hidden && <button type="button" disabled={busy} onClick={()=>{
      context.current=captureRateContext();
      setHidden(false);
    }}>Show commercial queue for current account and scope</button>}
    <fieldset disabled={busy}>
      <label>Candidate type
        <select value={kind} onChange={event=>{clearInspection();setKind(event.target.value as RateKind|'');}}>
          <option value="">Choose a type</option>
          {kinds.map(key=><option key={key} value={key}>{label[key]}</option>)}
        </select>
      </label>
      <label>Commercial review reference
        <input value={reference} onChange={event=>{clearInspection();setReference(event.target.value.trim());}}/>
      </label>
      <button type="button" disabled={!kind || !approvalUuid(reference)} onClick={inspect}>Inspect commercial bulk source</button>
      {page && <article aria-label="Commercial bulk retained source">
        <p>{label[page.candidate.kind]} version {page.candidate.sequence} · {page.candidate.currency} {page.candidate.amount}/{page.candidate.unit} · priority {page.candidate.priority}</p>
        <p>Candidate {page.candidate.id} · {page.candidate.bindingType} {page.candidate.bindingId} · {page.candidate.effectiveFrom} to {page.candidate.effectiveTo}.</p>
        <p>Candidate reason {page.candidate.reason}</p>
        <p>Review {page.approval.id} · {page.approval.state.status} · policy {page.approval.policy.id} · owner version {page.approval.ownerEventId}.</p>
        {page.approval.state.currentStage!==null && <p>
          Stage {page.approval.state.currentStage+1} · named reviewer {commercialReviewStages(page.approval)[page.approval.state.currentStage].userId} · held role {page.activeRole}.
        </p>}
        {canReviewCommercialSource(page) ? <>
          <label>Commercial bulk decision
            <select value={decision} onChange={event=>setDecision(event.target.value as typeof decision)}>
              <option value="">Choose a decision</option>
              <option value="Approved">Approve</option><option value="Rejected">Reject</option>
            </select>
          </label>
          <label>Commercial bulk reason<input maxLength={1000} value={reason} onChange={event=>setReason(event.target.value)}/></label>
          <label><input type="checkbox" checked={reviewed} onChange={event=>setReviewed(event.target.checked)}/>I inspected this candidate and stage</label>
          <button type="button" disabled={!reviewed || !decision || reason.trim().length<3 || items.length>=20} onClick={add}>Add reviewed commercial decision</button>
        </> : <p role="status">This stage is unavailable for your current decision.</p>}
      </article>}
      <button type="button" disabled={!pending.length || uncertain} onClick={submit}>Execute reviewed commercial decisions</button>
    </fieldset>
    {items.map(({item,result})=>{
      const {id,data}=item.operation;
      return <article key={data.requestId} aria-label={'Reviewed commercial '+id}>
        <p>{label[item.kind]} review {id} · {data.decision} · {data.reason} · request {data.requestId} · {result?.status ?? 'Waiting'}{result?.httpStatus && ' · HTTP '+result.httpStatus}</p>
        {result?.status==='Uncertain' ? <button type="button" disabled={busy} onClick={()=>readReceipt(item)}>Read original commercial decision receipt</button>
          : <button type="button" aria-label={'Remove reviewed commercial decision '+id} disabled={busy}
              onClick={()=>setQueue(old=>old.filter(entry=>entry.item.operation.data.requestId!==data.requestId))}>Remove</button>}
      </article>;
    })}
  </section>;
}
