import { formatNativeAmount } from '../lib/format';
import { hasRatePermission } from '../services/rateCandidates';
import { useState } from 'react';
import { invoiceCsv, type SubmittedReversalReview, type InvoiceReversalRoute, type ReversalCredit, type InvoiceCsvArtifact, type InvoiceCsvSource, type InvoiceLineReversalRequest } from '../services/invoiceCsv';
import type { RateContext } from '../services/rateCandidates';
import { InvoiceCorrectionReview } from './InvoiceCorrectionReview';

export function InvoiceLineReversal({ source, state, artifact, run, disabled }: {
  key?: string; source: InvoiceCsvSource; state: 'Exported' | 'Billed/Confirmed'; artifact: InvoiceCsvArtifact;
  run: (fn: (context: RateContext) => Promise<void>) => Promise<void>; disabled: boolean;
}) {
  const [line, select] = useState(''), [reason, setReason] = useState('');
  const [receipt, setReceipt] = useState<InvoiceLineReversalRequest | null | undefined>();
  const [adjustments, setAdjustments] = useState<InvoiceLineReversalRequest[]>([]);
  const [kind, setKind] = useState<'Discount'|'Write-off'>('Discount');
  const [amount, setAmount] = useState('');
  const [adjustmentId, setAdjustmentId] = useState(() => crypto.randomUUID());
  const [adjustmentReason, setAdjustmentReason] = useState('');
  const [reviewingAdjustment, setReviewingAdjustment] = useState(false);
  const charge = source.lines.find(item => item.lineId === line);
  const canonicalAmount = amount.includes('.') ? amount.replace(/0+$/, '').replace(/\.$/, '') : amount;
  const validAdjustment = /^(?:0|[1-9]\d{0,15})(?:\.\d{1,4})?$/.test(amount)
    && /[1-9]/.test(amount) && adjustmentReason.trim().length >= 3;
  const [balance, setBalance] = useState<{ currency: string; remaining: string } | null>();
  const [route, setRoute] = useState<InvoiceReversalRoute | null>(null);
  const [review, setReview] = useState<SubmittedReversalReview | null>(null);
  const [canSubmit, setCanSubmit] = useState(false);
  const [recovery,setRecovery] = useState<{confirmationId:string|null}|null>(null);
  const [replacementReason,setReplacementReason] = useState('');
  const [history,setHistory] = useState<Awaited<ReturnType<typeof invoiceCsv.reversalReviewHistory>>|null>(null);
  const resetReview = () => {
    setRoute(null);
    setReview(null);
    setCanSubmit(false);
    setRecovery(null);
    setReplacementReason('');
    setHistory(null);
  };
  const inspectRoute = () => receipt && void run(async c => {
    resetReview();
    const saved = await invoiceCsv.submittedReversal(source.id, receipt, c);
    setReview(saved.review);
    setCanSubmit(saved.canSubmit && !saved.review);
    setRecovery(saved.recovery);
    if (!saved.review || saved.recovery) setRoute(await invoiceCsv.reversalReviewRoute(source.id, receipt, c));
  });
  const submitReview = () => receipt && route?.status === 'AVAILABLE' && canSubmit && void run(async c => {
    setCanSubmit(false);
    setRoute(null);
    const saved = await invoiceCsv.submittedReversal(source.id, receipt, c, {
      policyId: route.policyId, firstReviewer: route.stages[0], inspectedState: state,
    });
    setReview(saved.review);
  });
  const replaceReview = () => receipt && review && recovery && route?.status==='AVAILABLE' && void run(async c=>{
    const prior=review, reason=replacementReason, policy=route;
    resetReview();
    const saved=await invoiceCsv.replaceReversalReview(source.id,receipt,prior,c,{
      policyId:policy.policyId,firstReviewer:policy.stages[0],confirmationId:recovery.confirmationId,
      replacementRequestId:crypto.randomUUID(),reason,
    });
    setReview(saved);
  });
  const inspectHistory = (reviewId:string) => receipt && void run(async c=>{
    setHistory(null);
    setHistory(await invoiceCsv.reversalReviewHistory(source.id,receipt,reviewId,c));
  });
  const inspect = () => void run(async c => {
    resetReview();
    setAdjustments([]);
    setReviewingAdjustment(false);
    setReceipt(undefined);
    setBalance(undefined);
    const result = await invoiceCsv.lineReversal(source.id, line, artifact.id, c);
    setReceipt(result.request);
    setBalance(result.chargeBalance);
    setAdjustments(result.adjustments);
  });
  const submit = () => void run(async c => {
    resetReview();
    setReceipt(undefined);
    const result = await invoiceCsv.lineReversal(source.id, line, artifact.id, c, {
      sha256: artifact.sha256, inspectedState: state, reason: reason.trim(),
    });
    setReceipt(result.request);
    setReason('');
  });
  const choose = (request: InvoiceLineReversalRequest) => {
    setReceipt(request); resetReview();
  };
  const requestAdjustment = () => reviewingAdjustment && validAdjustment && charge && balance
    && balance.currency === charge.currency && void run(async c => {
    const result = await invoiceCsv.lineReversal(source.id,line,artifact.id,c,{
      sha256:artifact.sha256, inspectedState:state, reason:adjustmentReason.trim(),
      adjustment:{ id:adjustmentId, kind, amount:canonicalAmount },
    });
    if (result.request) {
      choose(result.request);
      const saved = result.request;
      setAdjustments(items => [...items.filter(item => item.id !== saved.id),saved]);
      setAdjustmentId(crypto.randomUUID()); setAmount(''); setAdjustmentReason(''); setReviewingAdjustment(false);
    }
  });
  return <fieldset disabled={disabled} className="invoice-adjustments min-w-0 space-y-3">
    <legend>Original charge adjustments</legend>
    <p>A request records the reason for finance review. The exported amount and line reservation stay in place.</p>
    <label>Exported line to review
      <select value={line} onChange={e => {
        select(e.target.value); resetReview(); setReceipt(undefined); setReason(''); setBalance(undefined);
        setAdjustments([]); setAmount(''); setAdjustmentReason(''); setAdjustmentId(crypto.randomUUID());
        setReviewingAdjustment(false); setKind('Discount');
      }}>
        <option value="">Choose an exported line</option>
        {source.lines.map(l => <option key={l.lineId} value={l.lineId}>Line {l.sequence} · {l.currency} {formatNativeAmount(l.currency, l.amount)} · {l.lineId}</option>)}
      </select>
    </label>
    <button type="button" disabled={!line} onClick={inspect}>Check reversal request</button>
    {balance && <p>Remaining on original charge at inspection: {balance.currency} {formatNativeAmount(balance.currency, balance.remaining)}</p>}
    {balance && charge && balance.currency !== charge.currency && <p role="alert">The balance currency differs from the original charge. Check the line again.</p>}
    {balance && charge && balance.currency === charge.currency && /[1-9]/.test(balance.remaining) && <fieldset className="min-w-0 space-y-3 rounded-xl border border-border-light bg-white p-4">
      <legend className="px-1 font-semibold text-heading">Adjust original charge</legend>
      {reviewingAdjustment ? <section aria-label="Review charge adjustment" className="space-y-3">
        <div role="status" className="rounded-lg bg-slate-50 p-3">
          <p className="text-sm font-semibold">{kind} · Line {charge.sequence}</p>
          <p className="break-words text-xl font-semibold tabular-nums">{charge.currency} {formatNativeAmount(charge.currency, canonicalAmount)}</p>
          <p className="text-sm">Original charge {charge.currency} {formatNativeAmount(charge.currency, charge.amount)} · {state}</p>
          <p className="break-all text-xs">{charge.lineId}</p>
        </div>
        <p className="whitespace-pre-wrap break-words">{adjustmentReason.trim()}</p>
        <p className="text-sm">This records a request. Submit it for independent review separately. Final approval checks and consumes the remaining balance.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="border border-slate-300 bg-white text-heading" onClick={() => setReviewingAdjustment(false)}>Edit adjustment</button>
          <button type="button" disabled={!validAdjustment} onClick={requestAdjustment}>Request adjustment</button>
        </div>
      </section> : <>
        <div className="grid gap-3 sm:grid-cols-2">
          <label>Adjustment type <select value={kind} onChange={e => setKind(e.target.value as typeof kind)}><option>Discount</option><option>Write-off</option></select></label>
          <label>Adjustment amount ({balance.currency}) <input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)}/></label>
        </div>
        <p className="text-sm">Enter a positive amount with up to four decimal places and a reason of at least three characters.</p>
        <label>Adjustment reason <textarea rows={2} value={adjustmentReason} maxLength={1000} onChange={e => setAdjustmentReason(e.target.value)}/></label>
        <button type="button" disabled={!validAdjustment} onClick={() => setReviewingAdjustment(true)}>Review adjustment</button>
      </>}
    </fieldset>}
    {adjustments.map(item => <button type="button" key={item.id} onClick={() => choose(item)}>{item.kind} {balance?.currency} {balance ? formatNativeAmount(balance.currency, item.amount) : item.amount} · {item.reason}</button>)}
    {receipt === null && charge && <>
      <label>Full reversal reason <input value={reason} maxLength={1000} onChange={e => setReason(e.target.value)} /></label>
      <InvoiceCorrectionReview title="Review full line reversal" action="Request full line reversal"
        impact="This records a request for the entire charge. The original line stays reserved. Submit the request separately for independent review."
        amountLabel={`Original charge · Line ${charge.sequence}`} amount={charge.amount} currency={charge.currency}
        lineId={line} reason={reason} details={[['Batch state', state], ['Export artifact', artifact.id]]}
        onConfirm={submit} />
    </>}
    {receipt && <p role="status">{receipt.kind ? receipt.kind + ' requested' : 'Reversal requested'} · {receipt.id} · {receipt.createdAt} · {receipt.reason}</p>}
    {receipt && <button type="button" onClick={inspectRoute}>{receipt.kind ? 'Check adjustment reviewers' : 'Check reversal reviewers'}</button>}
    {receipt && review && <p role="status">Submitted {receipt.kind ? 'adjustment' : 'reversal'} review {review.id} · {review.state ?? 'Pending'} · policy {review.policyId} · first reviewer {review.reviewerRole} {review.reviewerId}</p>}
    {review?.replacement && <section aria-label="Correction review replacement receipt">
      <p>Replaced review {review.replacement.supersedesId} · {review.replacement.reason}</p>
      <button type="button" onClick={()=>inspectHistory(review.replacement!.supersedesId)}>Inspect earlier correction review</button>
    </section>}
    {history && <section aria-label="Earlier correction review">
      <p>Superseded · {history.review.id} · Policy {history.review.policyId}</p>
      <ol>{history.decisions.map(decision=><li key={decision.sequence}>Stage {decision.sequence} · {decision.decision} · {decision.activeRole} · {decision.reason}</li>)}</ol>
      {history.review.replacement && <button type="button" onClick={()=>inspectHistory(history.review.replacement!.supersedesId)}>Load preceding correction review</button>}
    </section>}
    {review?.state === 'Approved' && receipt && <CorrectiveEligibility adjustmentAmount={receipt.amount} key={review.id} batch={source} lineId={line} requestId={receipt.id} reviewId={review.id} run={run}/>}
    {route?.status === 'NO_REVERSAL_POLICY' && <p>No effective policy enables {receipt?.kind ? 'discount and write-off' : 'full-line reversal'} review.</p>}
    {route?.status === 'REVIEWERS_UNAVAILABLE' && <p>The named reviewers do not meet current access or independence requirements.</p>}
    {route?.status === 'AVAILABLE' && <div>
      <p>Review policy {route.policyId} · effective {route.effectiveFrom}</p>
      {recovery && review && receipt && charge && <fieldset>
        <legend>Replace pending correction review</legend>
        <p>The current review will close when the new independent review opens.</p>
        <label>Reason for replacing correction review
          <input maxLength={1000} value={replacementReason} onChange={e=>setReplacementReason(e.target.value)}/>
        </label>
        <InvoiceCorrectionReview title="Review replacement" action="Replace pending review"
          impact="This closes the pending review and starts a new independent review. Previous decisions remain in history."
          amountLabel={receipt.kind ?? 'Full line reversal'} amount={receipt.amount ?? charge.amount}
          currency={charge.currency} lineId={line} reason={replacementReason}
          details={[
            ['Current review', review.id],
            ['New policy', route.policyId],
            ['First reviewer', route.stages[0].role + ' · ' + route.stages[0].userId],
          ]}
          onConfirm={replaceReview} />
      </fieldset>}
      {canSubmit && receipt && charge && <InvoiceCorrectionReview
        title={receipt.kind ? 'Review adjustment routing' : 'Review reversal routing'}
        action={receipt.kind ? 'Submit adjustment for independent review' : 'Submit reversal for independent review'}
        impact="This sends the recorded request to the named reviewers in order. The original charge stays reserved. No credit is issued."
        amountLabel={receipt.kind ?? 'Full line reversal'} currency={charge.currency}
        amount={receipt.amount ?? charge.amount} lineId={line} reason={receipt.reason}
        details={[
          ['Request', receipt.id],
          ['Batch', source.id],
          ['Batch state', state],
          ['Review policy', route.policyId],
          ['Effective from', route.effectiveFrom],
          ...route.stages.map((stage, index): [string, string] => [
            'Reviewer ' + (index + 1), stage.role + ' · ' + stage.userId,
          ]),
        ]}
        onConfirm={submitReview} />}
      <ol>{route.stages.map(stage => <li key={stage.userId}>{stage.role} · {stage.userId}</li>)}</ol>
    </div>}
  </fieldset>;
}


function CorrectiveEligibility({batch,lineId,requestId,reviewId,run,adjustmentAmount}:{
  key?:string;adjustmentAmount?:string;batch:InvoiceCsvSource;lineId:string;requestId:string;reviewId:string;
  run:(fn:(context:RateContext)=>Promise<void>)=>Promise<void>;
}){
  const [credit,setCredit]=useState<ReversalCredit|null>(null);
  const [reason,setReason]=useState('');
  const inspect=()=>void run(async c=>{
    setCredit(null);setReason('');
    setCredit(await invoiceCsv.reversalCredit(batch,lineId,requestId,reviewId,c,undefined,adjustmentAmount));
  });
  const issue=()=>credit && void run(async c=>{
    const write={credit,reason:reason.trim()};
    setCredit(null);
    setCredit(await invoiceCsv.reversalCredit(batch,lineId,requestId,reviewId,c,write,adjustmentAmount));
    setReason('');
  });
  return <section aria-label="Corrective billing eligibility">
    <button type="button" onClick={inspect}>Inspect corrective billing eligibility</button>
    {credit && <div>
      <p>{adjustmentAmount ? 'Approved adjustment' : 'Full reversal'} · {credit.source.currency} {formatNativeAmount(credit.source.currency, credit.source.amount)} · original event {credit.source.originalEventId}</p>
      {credit.receipt ? <p role="status">Approved-unbilled credit {credit.receipt.itemId} · eligibility date {credit.receipt.eligibleOn} · {credit.receipt.reason}</p>
        : <><p>UTC eligibility date {credit.eligibleOn}</p>
          {hasRatePermission('commercial.reversal_eligibility.create') && <>
            <label>Credit issuance reason <input value={reason} maxLength={1000} onChange={e=>setReason(e.target.value)}/></label>
            <InvoiceCorrectionReview title="Review credit issuance" action="Issue approved-unbilled credit"
              impact="This registers the approved credit for billing. A separate correction batch must be approved before export."
              amountLabel={adjustmentAmount ? 'Adjustment credit' : 'Full reversal credit'}
              amount={credit.source.amount} currency={credit.source.currency} lineId={lineId} reason={reason}
              details={[
                ['Eligible on', credit.eligibleOn + ' UTC'],
                ['Original event', credit.source.originalEventId],
                ['Approval', credit.source.decisionId],
              ]}
              onConfirm={issue} />
          </>}
        </>}
    </div>}
  </section>;
}
