import { formatNativeAmount } from '../lib/format';
import { termTitle } from '../config/terminology';
import { milestoneInvoiceItemMatches } from '../../shared/milestone-invoice-source.mjs';
import { milestoneBilling } from '../services/milestoneBilling';
import { useEffect, useRef, useState } from 'react';
import { validInvoiceDraft, invoiceItemMatches } from '../../shared/invoice-batch-draft.mjs';
import { InvoiceCancellationReview } from './InvoiceCancellationReview';
import { ApiClientError } from '../services/apiClient';
import {
  captureRateContext,
  canViewInvoiceWorkspace,
  invoiceDrafts,
  type InvoiceDraft,
  type InvoiceDraftDetail,
  type InvoiceDraftOperation,
} from '../services/invoiceDrafts';
import { tmBillingEligibility } from '../services/tmBillingEligibility';
import { hasRatePermission, isRateContextCurrent, type RateContext } from '../services/rateCandidates';
type Choice = {
  id: string;
  label: string;
  clientId: string;
  contractId: string;
  currency: string;
  sourceType?: 'MILESTONE_ACCEPTANCE' | 'FIXED_FEE_INSTALLMENT' | 'RETAINER_PERIOD' | 'MANAGED_SERVICE_UNIT' | 'MANAGED_SERVICE_PERIOD';
};
type MilestoneItem = Awaited<ReturnType<typeof milestoneBilling.register>>['items'][number];
type RegisterItem = Awaited<ReturnType<typeof tmBillingEligibility.register>>['items'][number];
function batchDefinition(d: InvoiceDraft) {
  const {clientId, contractId, engagementId, currency, periodStart, periodEnd, periodBasis, ownerUserId, ownerRole} = d;
  return {clientId, contractId, engagementId, currency, periodStart, periodEnd, periodBasis, ownerUserId, ownerRole};
}

function matchesDraft(draft: InvoiceDraft, item: RegisterItem) {
  return invoiceItemMatches(batchDefinition(draft), {
    itemId: item.id, itemVersion: item.version, clientId: item.clientId, contractId: item.contractId,
    engagementId: item.engagementId, currency: item.currency, workDate: item.evidence.workDate,
    eligibleOn: item.eligibleOn, amount: item.amount, current: true,
  });
}

const choiceKey=(choice:Choice)=>choice.sourceType==='MANAGED_SERVICE_PERIOD'?'period:'+choice.id:choice.id;
const isContractCharge=(source?:string)=>source==='MANAGED_SERVICE_PERIOD' || source==='MANAGED_SERVICE_UNIT' || source==='RETAINER_PERIOD' || source==='FIXED_FEE_INSTALLMENT';
async function availableCharges(batch:InvoiceDraft,context:RateContext|null,after?:string) {
  if (batch.sourceType==='MANAGED_SERVICE_UNIT') {
    const page=await invoiceDrafts.availableServiceCharges(batch.id,context,after);
    return {nextAfter:page.nextAfter,items:page.items.map(x=>({id:x.id,value:'unit:'+x.id,label:`Service ${x.dimensionCode} · ${x.serviceDate} · ${x.currency} ${formatNativeAmount(x.currency, x.amount)}`}))};
  }
  if (batch.sourceType==='RETAINER_PERIOD' || batch.sourceType==='MANAGED_SERVICE_PERIOD') {
    const fixedPeriod=batch.sourceType==='MANAGED_SERVICE_PERIOD';
    const page=await invoiceDrafts.availablePeriodCharges(batch.id,context,after,fixedPeriod?'period':'retainer');
    return {nextAfter:page.nextAfter,items:page.items.map(x=>({id:x.id,value:(fixedPeriod?'period:':'retainer:')+x.id,label:`${fixedPeriod?'Service period':'Retainer'} ${x.startsOn} through ${x.endsOn} · ${x.currency} ${formatNativeAmount(x.currency, x.amount)}`}))};
  }
  const page=await invoiceDrafts.availableInstallments(batch.id,context,after);
  return {nextAfter:page.nextAfter,items:page.items.map(x=>({id:x.id,value:'fixed:'+x.id,label:`Installment ${x.installment} · ${x.dueOn} · ${x.currency} ${formatNativeAmount(x.currency, x.amount)}`}))};
}
export const InvoiceDraftWorkspace = ({ choices, sectionId }: { choices: Choice[]; sectionId?: string }) => {
  const [batches, setBatches] = useState<InvoiceDraft[]>([]),
    [batchNext, setBatchNext] = useState<string | null>(null),
    [register, setRegister] = useState<RegisterItem[]>([]),
    [registerNext, setRegisterNext] = useState<string | null>(null),
    [chargeItems,setChargeItems]=useState<Awaited<ReturnType<typeof availableCharges>>['items']>([]),
    [chargeNext,setChargeNext]=useState<string|null>(null),
    [milestones, setMilestones] = useState<MilestoneItem[]>([]),
    [milestoneNext, setMilestoneNext] = useState<string | null>(null),
    [milestoneEnabled, setMilestoneEnabled] = useState(false),
    [loaded, setLoaded] = useState(false),
    [selected, setSelected] = useState(''),
    [detail, setDetail] = useState<InvoiceDraftDetail | null>(null),
    [itemId, setItemId] = useState(''),
    [itemReason, setItemReason] = useState(''),
    [engagementId, setEngagementId] = useState(''),
    [periodStart, setPeriodStart] = useState(''),
    [periodEnd, setPeriodEnd] = useState(''),
    [periodBasis, setPeriodBasis] = useState(''),
    [ownerId, setOwnerId] = useState(''),
    [ownerRole, setOwnerRole] = useState(''),
    [reason, setReason] = useState(''),
    [confirmedChoice, setConfirmedChoice] = useState<Choice | null>(null),
    [pending, setPending] = useState<InvoiceDraftOperation | null>(null),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState('');
  const mounted = useRef(false),
    generation = useRef(0),
    inFlight = useRef(false),
    context = useRef<RateContext | null>(null);
  const resetDraft = () => {
    setEngagementId('');
    setPeriodStart('');
    setPeriodEnd('');
    setPeriodBasis('');
    setOwnerId('');
    setOwnerRole('');
    setReason('');
    setConfirmedChoice(null);
  };
  const resetItem = (next = '') => {
    setItemId(next);
    setItemReason('');
  };
  const clearReview = () => {
    setBatches([]);
    setBatchNext(null);
    setRegister([]);
    setRegisterNext(null);
    setChargeItems([]);setChargeNext(null);
    setMilestones([]);
    setMilestoneNext(null);
    setMilestoneEnabled(false);
    setLoaded(false);
    setSelected('');
    setDetail(null);
    resetItem();
    setConfirmedChoice(null);
  };
  const clear = (message: string) => {
    ++generation.current;
    context.current = null;
    inFlight.current = false;
    clearReview();
    resetDraft();
    setPending(null);
    setBusy(false);
    setNotice(message);
  };
  useEffect(() => {
    mounted.current = true;
    const block = () => clear('Account, role or scope changed. Unsent invoice draft inputs were cleared.');
    const check = () => {
      if (context.current && !isRateContextCurrent(context.current)) block();
    };
    window.addEventListener('workos:organization-scope-switch-requested', block);
    window.addEventListener('workos:organization-scope-changed', block);
    window.addEventListener('focus', check);
    window.addEventListener('storage', check);
    return () => {
      mounted.current = false;
      ++generation.current;
      window.removeEventListener('workos:organization-scope-switch-requested', block);
      window.removeEventListener('workos:organization-scope-changed', block);
      window.removeEventListener('focus', check);
      window.removeEventListener('storage', check);
    };
  }, []);
  const run = async (operation: 'load' | 'inspect' | 'more' | 'write' | 'receipt', fn: (c: RateContext) => Promise<void>) => {
    if (inFlight.current) return;
    if (context.current && !isRateContextCurrent(context.current)) {
      clear('Account, role or scope changed. Reload.');
      return;
    }
    const n = ++generation.current,
      c = captureRateContext(() => mounted.current && generation.current === n);
    if (!c) {
      clear('An active session and selected scope are required.');
      return;
    }
    context.current = c;
    inFlight.current = true;
    setBusy(true);
    setNotice(operation === 'load' ? 'Loading drafts and available items…'
      : operation === 'inspect' ? 'Checking the selected draft…'
      : operation === 'more' ? 'Loading more records…' : '');
    try {
      await fn(c);
      if (mounted.current && generation.current === n && operation !== 'write' && operation !== 'receipt')
        setNotice('');
    } catch (error) {
      if (!mounted.current || generation.current !== n) return;
      const status = error instanceof ApiClientError ? error.status : 0;
      if (!isRateContextCurrent(c)) {
        clear('Account, role or scope changed. Unsent invoice draft inputs were cleared.');
      } else if (operation === 'write') {
        setNotice('The change could not be confirmed. Check the original receipt before continuing.');
      } else if (operation === 'receipt') {
        if (status === 401 || status === 403) {
          clearReview();
          resetDraft();
          setNotice('Receipt access could not be confirmed. Check your role and scope before checking the original receipt again.');
        } else {
          setNotice('The original receipt is unavailable. Check the receipt again before making another change.');
        }
      } else if (status === 401 || status === 403) {
        clear('Invoice access could not be confirmed. Check your role and scope, then reload.');
      } else if (operation === 'inspect' && status === 404) {
        clearReview();
        setNotice('This invoice draft is no longer available. Reload the list to choose another draft.');
      } else {
        setNotice(operation === 'inspect' ? 'The draft could not be inspected. Try inspecting it again.'
          : operation === 'more' ? 'More records could not be loaded. Try again.'
          : 'Invoice drafts or available items could not be loaded. Try loading them again.');
      }
    } finally {
      if (mounted.current && generation.current === n) {
        inFlight.current = false;
        setBusy(false);
      }
    }
  };
  const load = () =>
    void run('load', async (c) => {
      setLoaded(false);
      setConfirmedChoice(null);
      setDetail(null);
      resetItem();
      const [b, i, m] = await Promise.all([
        invoiceDrafts.list(c),
        tmBillingEligibility.register(c),
        hasRatePermission('commercial.milestone_billing.view')
          ? milestoneBilling.register(null, c)
          : Promise.resolve(null),
      ]);
      setBatches(b.batches);
      setBatchNext(b.nextAfter);
      setRegister(i.items);
      setRegisterNext(i.nextAfter);
      setMilestones(m?.batchSupport ? m.items : []);
      setMilestoneNext(m?.batchSupport ? m.nextAfter : null);
      setMilestoneEnabled(m?.batchSupport === true);
      setLoaded(true);
      setSelected('');
    });
  const moreBatches = () => {
    if (!batchNext) return;
    void run('more', async (c) => {
      const x = await invoiceDrafts.list(c, batchNext);
      setBatches((old) => [...old, ...x.batches]);
      setBatchNext(x.nextAfter);
    });
  };
  const moreItems = () => {
    if (!registerNext) return;
    void run('more', async (c) => {
      const x = await tmBillingEligibility.register(c, registerNext);
      setRegister((old) => [...old, ...x.items]);
      setRegisterNext(x.nextAfter);
    });
  };
  const moreMilestones = () => {
    if (!milestoneNext) return;
    void run('more', async (c) => {
      const x = await milestoneBilling.register(null, c, milestoneNext);
      if (!x.batchSupport) throw Error('Milestone batch support changed');
      setMilestones((old) => [...old, ...x.items]);
      setMilestoneNext(x.nextAfter);
    });
  };
  const inspect = () => {
    if (!selected) return;
    resetItem();
    setDetail(null);
    void run('inspect', async (c) => {
      const x = await invoiceDrafts.inspect(selected, c, canCancel);
      const charges=isContractCharge(x.batch.sourceType) && x.batch.state==='Draft' && canPrepare
        ? await availableCharges(x.batch,c) : null;
      setChargeItems(charges?.items??[]);setChargeNext(charges?.nextAfter??null);
      setDetail(x);
    });
  };
  const perform = (op: InvoiceDraftOperation) => {
    if (pending) return;
    void run('write', async (c) => {
      setPending(op);
      try {
        await invoiceDrafts.run(op, c);
        if (op.type === 'batch') resetDraft();
        resetItem();
        setPending(null);
        setBatches([]);
        setRegister([]);
        setLoaded(false);
        setSelected('');
        setDetail(null);
        setNotice(op.type === 'cancellation'
          ? 'Batch cancelled. Reload to check which items are eligible again.'
          : 'Operation recorded. Reload the current draft and register before another action.');
      } catch (e) {
        if (e instanceof ApiClientError && [400, 403, 409, 422].includes(e.status)) {
          setPending(null);
          setLoaded(false);
          setBatches([]);
          setRegister([]);
          setDetail(null);
          setNotice(
            op.type === 'cancellation' && e.status === 409
              ? 'Cancellation conflicted with the current batch. Reload and inspect it before cancelling.'
              : 'The operation was refused. Reload before a deliberate new request.',
          );
          return;
        }
        throw e;
      }
    });
  };
  const reconcile = () => {
    if (!pending) return;
    void run('receipt', async (c) => {
      await invoiceDrafts.run(pending, c, true);
      if (pending.type === 'batch') resetDraft();
      resetItem();
      setPending(null);
      setLoaded(false);
      setDetail(null);
      setNotice(pending.type === 'cancellation'
        ? 'Cancellation confirmed by the original receipt. Reload the register.'
        : 'The original request was confirmed by a read-only receipt. Reload.');
    });
  };
  const canRead = canViewInvoiceWorkspace('drafts'),
    canPrepare = hasRatePermission('commercial.invoice_drafts.prepare'),
    canCancel = hasRatePermission('commercial.invoice_drafts.cancel'),
    choice = choices.find((x) => choiceKey(x) === engagementId),
    timeBatch = detail && !detail.batch.sourceType ? detail.batch : null,
    matchingItems = timeBatch ? register.filter(item => matchesDraft(timeBatch, item)) : [],
    chosen = matchingItems.find((x) => x.id === itemId),
    chosenMilestone = itemId.startsWith('milestone:')
      ? milestones.find((x) => x.id === itemId.slice(10))
      : undefined;
  const confirmed = !!choice && !!confirmedChoice && choiceKey(choice) === choiceKey(confirmedChoice) &&
    choice.sourceType === confirmedChoice.sourceType && choice.clientId === confirmedChoice.clientId &&
    choice.contractId === confirmedChoice.contractId && choice.currency === confirmedChoice.currency;
  const draft = choice && {
    clientId: choice.clientId,
    contractId: choice.contractId,
    engagementId: choice.id,
    ...(choice.sourceType === 'MANAGED_SERVICE_PERIOD' ? { sourceType: choice.sourceType } : {}),
    currency: choice.currency,
    periodStart,
    periodEnd,
    periodBasis,
    ownerUserId: ownerId,
    ownerRole,
  };
  const needsEligibility = isContractCharge(choice?.sourceType) || choice?.sourceType === 'MILESTONE_ACCEPTANCE';
  const draftIssue = !draft ? 'Choose an engagement.'
    : choice?.sourceType === 'MILESTONE_ACCEPTANCE' && !milestoneEnabled ? 'Milestone drafts are unavailable.'
    : !periodStart || !periodEnd ? 'Enter both period dates.'
    : periodStart > periodEnd ? 'The end date must be on or after the start date.'
    : needsEligibility && periodBasis !== 'ELIGIBLE_DATE' ? 'Select Eligibility date for this engagement.'
    : !periodBasis ? 'Choose a period basis.'
    : !validInvoiceDraft(draft) ? 'Check the owner user ID, role and draft details.'
    : reason.trim().length < 3 || reason.trim().length > 1000 ? 'Enter a reason of 3 to 1,000 characters.'
    : !confirmed ? 'Confirm the client, contract and currency.' : '';
  const create = () => {
    if (!draft || draftIssue) return;
    perform({ type: 'batch', data: { requestId: crypto.randomUUID(), definition: draft, reason: reason.trim() } });
  };
  const itemReady = !!itemId && itemReason.trim().length >= 3 && itemReason.trim().length <= 1000;
  const add = () => {
    if (
      !detail ||
      !itemReady ||
      detail.batch.state !== 'Draft' ||
      !detail.batch.ownerCurrent
    )
      return;
    const d = detail.batch;
    if (isContractCharge(d.sourceType)) {
      const selected=chargeItems.find(item=>item.value===itemId);
      if (!selected) return;
      perform({type:'line',batchId:d.id,data:{requestId:crypto.randomUUID(),itemId:selected.id,itemVersion:1,
        expectedLineCount:detail.total.lineCount,reason:itemReason.trim()}});
      return;
    }
    if (d.sourceType === 'MILESTONE_ACCEPTANCE') {
      if (
        !chosenMilestone ||
        !milestoneEnabled ||
        !milestoneInvoiceItemMatches(batchDefinition(d), {
          sourceType: 'MILESTONE_ACCEPTANCE',
          itemId: chosenMilestone.id,
          itemVersion: chosenMilestone.version,
          eventId: chosenMilestone.eventId,
          clientId: chosenMilestone.clientId,
          contractId: chosenMilestone.contractId,
          engagementId: chosenMilestone.engagementId,
          currency: chosenMilestone.currency,
          eligibleOn: chosenMilestone.eligibleOn,
          amount: chosenMilestone.amount,
          current: true,
          evidence: chosenMilestone.evidence,
        })
      )
        return;
      perform({
        type: 'line',
        batchId: d.id,
        data: {
          requestId: crypto.randomUUID(),
          itemId: chosenMilestone.id,
          itemVersion: 1,
          expectedLineCount: detail.total.lineCount,
          reason: itemReason.trim(),
        },
      });
      return;
    }
    if (!chosen || !matchesDraft(d, chosen)) return;
    perform({
      type: 'line',
      batchId: d.id,
      data: {
        requestId: crypto.randomUUID(),
        itemId: chosen.id,
        itemVersion: 1,
        expectedLineCount: detail.total.lineCount,
        reason: itemReason.trim(),
      },
    });
  };
  return (
    <section id={sectionId} tabIndex={sectionId ? -1 : undefined} aria-label="Invoice-ready draft batches" className="my-4 min-w-0 space-y-3 rounded-xl border p-4 [overflow-wrap:anywhere] [&_fieldset]:min-w-0 [&_select]:max-w-full [&_input]:max-w-full">
      <h2>Invoice-ready draft batches</h2>
      <p>
        Drafts reserve whole approved-unbilled items. Approval, export, billing confirmation and statutory
        invoice issuance are not available here.
      </p>
      {!canRead ? (
        <p role="status">Scoped invoice draft and billing access are required.</p>
      ) : (
        <>
          <button type="button" disabled={busy || !!pending} onClick={load}>
            Load drafts and available items
          </button>
          <div role="status" aria-atomic="true">
            {notice && <p className="rounded-lg bg-bg-secondary px-3 py-2 text-sm text-heading">{notice}</p>}
            {!notice && loaded && !batches.length && <p>No invoice drafts are visible in the current scope.</p>}
          </div>
          {pending && (
            <div>
              <p>
                Original {pending.type} request {pending.data.requestId} may still be in flight; no write is
                retried automatically.
              </p>
              <button type="button" disabled={busy} onClick={reconcile}>
                Read original invoice draft receipt
              </button>
            </div>
          )}
          {loaded && (
            <>
              {canPrepare && (
                <fieldset disabled={busy || !!pending} className="billing-review space-y-3 rounded-xl border border-border-light bg-white p-4">
                  <legend className="px-1">Create an invoice draft</legend>
                  <label className="block">
                    Invoice engagement
                    <select
                      aria-label="Invoice engagement"
                      value={engagementId}
                      onChange={(e) => {
                        resetDraft();
                        setEngagementId(e.target.value);
                      }}
                    >
                      <option value="">Choose an engagement</option>
                      {choices.map((x) => (
                        <option key={choiceKey(x)} value={choiceKey(x)}>
                          {x.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  {choice && (
                    <p>
                      Client {choice.clientId} · contract {choice.contractId} · currency {choice.currency}.
                    </p>
                  )}
                  <div className="billing-fields">
                    <label>
                      Period start
                      <input
                        type="date"
                        aria-label="Invoice period start"
                        value={periodStart}
                        onChange={(e) => setPeriodStart(e.target.value)}
                      />
                    </label>
                    <label>
                      Period end
                      <input
                        type="date"
                        aria-label="Invoice period end"
                        value={periodEnd}
                        onChange={(e) => setPeriodEnd(e.target.value)}
                      />
                    </label>
                    <label>
                      Period basis
                      <select
                        aria-label="Invoice period basis"
                        value={periodBasis}
                        onChange={(e) => setPeriodBasis(e.target.value)}
                      >
                        <option value="">Choose</option>
                        <option value="WORK_DATE">Retained work date</option>
                        <option value="ELIGIBLE_DATE">Eligibility date</option>
                      </select>
                    </label>
                    <label>
                      Batch owner user ID
                      <input
                        aria-label="Invoice owner user ID"
                        value={ownerId}
                        onChange={(e) => setOwnerId(e.target.value)}
                      />
                    </label>
                    <label>
                      Batch owner role
                      <input
                        aria-label="Invoice owner role"
                        value={ownerRole}
                        onChange={(e) => setOwnerRole(e.target.value)}
                      />
                    </label>
                  </div>
                  <label className="block">
                    Draft reason
                    <input
                      aria-label="Invoice draft reason"
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                    />
                  </label>
                  <label className="flex min-h-11 items-center gap-3">
                    <input
                      type="checkbox"
                      className="size-5 shrink-0"
                      disabled={!choice}
                      checked={confirmed}
                      onChange={(e) => setConfirmedChoice(e.target.checked && choice ? choice : null)}
                    />
                    Confirm the displayed client, contract and currency
                  </label>
                  {draftIssue && <p role="status" className="text-sm">{draftIssue}</p>}
                  <button type="button" disabled={!!draftIssue} onClick={create}>
                    Create invoice Draft
                  </button>
                </fieldset>
              )}
              <label>
                Retained draft
                <select
                  aria-label="Invoice draft"
                  disabled={busy || !!pending || !batches.length}
                  value={selected}
                  onChange={(e) => {
                    setSelected(e.target.value);
                    resetItem();
                    setDetail(null);
                  }}
                >
                  <option value="">Choose a draft</option>
                  {batches.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.state} · {x.id} · {x.currency}
                    </option>
                  ))}
                </select>
              </label>
              {batchNext && (
                <button type="button" disabled={busy || !!pending} onClick={moreBatches}>
                  More invoice drafts
                </button>
              )}
              <button type="button" disabled={busy || !!pending || !selected} onClick={inspect}>
                Inspect invoice draft
              </button>
              {detail && (
                <section aria-label="Inspected invoice draft" className="min-w-0 [overflow-wrap:anywhere]">
                  <p>
                    {detail.batch.state} · Owner {detail.batch.ownerUserId} ({detail.batch.ownerRole}) ·
                    current {String(detail.batch.ownerCurrent)} · Client {detail.batch.clientId} · Contract{' '}
                    {detail.batch.contractId} · Engagement {detail.batch.engagementId} ·{' '}
                    {detail.batch.periodStart}–{detail.batch.periodEnd} by {detail.batch.periodBasis}.
                  </p>
                  <p>
                    Retained lines {detail.total.lineCount} · {detail.batch.currency} {formatNativeAmount(detail.batch.currency, detail.total.amount)}.
                    Cancelled draft totals are historical.
                  </p>
                  <ul>
                    {detail.lines.map((x) => (
                      <li key={x.id}>
                        Item {x.itemId} version {x.itemVersion} · Event {x.eventId} ·{' '}
                        {'sourceType' in x
                          ? x.sourceType==='MANAGED_SERVICE_PERIOD' ? `service period ${x.evidence.startsOn} through ${x.evidence.endsOn}` : x.sourceType==='MANAGED_SERVICE_UNIT' ? `service ${x.evidence.dimensionCode} · ${x.evidence.serviceDate}` : x.sourceType==='RETAINER_PERIOD' ? `retainer ${x.evidence.startsOn} through ${x.evidence.endsOn}` : x.sourceType==='FIXED_FEE_INSTALLMENT' ? `installment ${x.evidence.installment}` : `milestone ${x.evidence.milestoneId}`
                          : `snapshot ${x.snapshotId}`}{' '}
                        · {x.currency} {formatNativeAmount(x.currency, x.amount)}
                        <details>
                          <summary>Supporting evidence</summary>
                          {'sourceType' in x && x.sourceType==='MANAGED_SERVICE_PERIOD' ? (
                            <p>Period review {x.evidence.reviewId} · contract version {x.evidence.contractVersionId} · {x.evidence.reason}</p>
                          ) : 'sourceType' in x && x.sourceType==='MANAGED_SERVICE_UNIT' ? (
                            <p>Acceptance {x.evidence.reviewId} · {x.evidence.quantity} units at {x.evidence.unitPrice} · contract version {x.evidence.contractVersionId}</p>
                          ) : 'sourceType' in x && x.sourceType==='RETAINER_PERIOD' ? (
                            <p>Statement {x.evidence.statementId} · revision {x.evidence.statementVersion} · review {x.evidence.reviewId} · base fee {x.evidence.periodPrice.baseFee} · overage {x.evidence.periodPrice.overage} · contract version {x.evidence.contractVersionId}</p>
                          ) : 'sourceType' in x && x.sourceType==='FIXED_FEE_INSTALLMENT' ? (
                            <p>Due {x.evidence.dueOn} · Contract version {x.evidence.contractVersionId} · Approval reason {x.evidence.approvalReason}</p>
                          ) : 'sourceType' in x ? (
                            <>
                              <p>Milestone acceptance decision {x.evidence.decisionId}</p>
                              <ul>
                                {x.evidence.evidence.map((assertion) => (
                                  <li key={assertion.kind}>
                                    {assertion.kind === 'CLIENT_EVIDENCE_ASSERTION'
                                      ? 'Client evidence'
                                      : 'Internal evidence'}{' '}
                                    ·{' '}
                                    <a href={assertion.url} target="_blank" rel="noopener noreferrer">
                                      {assertion.reference}
                                    </a>
                                  </li>
                                ))}
                              </ul>
                            </>
                          ) : (
                            <>
                              <p>
                                Work date {x.evidence.workDate} · Project {x.evidence.projectId}
                              </p>
                              <p>
                                Work entry {x.evidence.entryId} · Submission {x.evidence.submissionId}
                              </p>
                              <p>Work approval decision {x.evidence.decisionId}</p>
                              <p>Adopted billing rate {x.evidence.billingAdoptionId}</p>
                            </>
                          )}
                        </details>
                      </li>
                    ))}
                  </ul>
                  {canPrepare && detail.batch.state === 'Draft' && detail.batch.ownerCurrent && (
                    <fieldset disabled={busy || !!pending} className="billing-review space-y-3 rounded-xl border border-border-light bg-white p-4">
                      <legend className="px-1">Reserve a whole approved-unbilled item</legend>
                      <label className="block">
                        Available item
                        <select
                          aria-label="Available invoice item"
                          value={itemId}
                          onChange={(e) => resetItem(e.target.value)}
                        >
                          <option value="">Choose an item</option>
                          {isContractCharge(detail.batch.sourceType)
                            ? chargeItems.map(x=><option key={x.id} value={x.value}>{x.label}</option>)
                            : detail.batch.sourceType === 'MILESTONE_ACCEPTANCE'
                            ? milestones.map((x) => (
                                <option key={x.id} value={'milestone:' + x.id}>
                                  {x.currency} {formatNativeAmount(x.currency, x.amount)} · {x.evidence.milestoneId} · {x.engagementId}
                                </option>
                              ))
                            : matchingItems.map((x, index) => (
                                <option key={x.id} value={x.id}>
                                  Work {x.evidence.workDate} · {x.currency} {formatNativeAmount(x.currency, x.amount)} · Eligible {x.eligibleOn} · #{index + 1}
                                </option>
                              ))}
                        </select>
                      </label>
                      {timeBatch && !matchingItems.length && (
                        <p role="status">{registerNext
                          ? 'No matching items loaded yet. Choose More available items to check the next page.'
                          : 'No available time entries match this draft and its period.'}</p>
                      )}
                      {isContractCharge(detail.batch.sourceType)
                        ? chargeNext && <button type="button" onClick={()=>void run('more', async c=>{
                          const page=await availableCharges(detail.batch,c,chargeNext);
                          setChargeItems(old=>[...old,...page.items]);setChargeNext(page.nextAfter);
                        })}>{detail.batch.sourceType==='MANAGED_SERVICE_PERIOD'?'More available fixed-period charges':detail.batch.sourceType==='MANAGED_SERVICE_UNIT'?'More available service charges':detail.batch.sourceType==='RETAINER_PERIOD'?'More available retainer charges':'More available installments'}</button>
                        : detail.batch.sourceType === 'MILESTONE_ACCEPTANCE'
                        ? milestoneNext && (
                            <button type="button" onClick={moreMilestones}>
                              More available milestones
                            </button>
                          )
                        : registerNext && (
                            <button type="button" onClick={moreItems}>
                              More available items
                            </button>
                          )}
                      {chosen && (
                        <div key={chosen.id} className="space-y-2 rounded-lg bg-bg-secondary p-3">
                          <div role="status" className="flex flex-wrap items-center justify-between gap-2">
                            <strong className="text-heading">Work date {chosen.evidence.workDate}</strong>
                            <span>Eligible {chosen.eligibleOn}</span>
                            <strong className="text-primary tabular-nums">{chosen.currency} {formatNativeAmount(chosen.currency, chosen.amount)}</strong>
                          </div>
                          <details className="text-sm">
                            <summary className="cursor-pointer py-2 font-semibold">Item references</summary>
                            <p>Item {chosen.id} version {chosen.version} · Event {chosen.eventId}</p>
                            <p>{termTitle('project')} {chosen.evidence.projectId} · Work entry {chosen.evidence.entryId}</p>
                            <p>Submission {chosen.evidence.submissionId} · Snapshot {chosen.snapshotId}</p>
                          </details>
                        </div>
                      )}
                      {chosenMilestone && (
                        <p>
                          Milestone {chosenMilestone.evidence.milestoneId} · item {chosenMilestone.id} · event{' '}
                          {chosenMilestone.eventId} · {chosenMilestone.currency} {formatNativeAmount(chosenMilestone.currency, chosenMilestone.amount)}.
                        </p>
                      )}
                      <label className="block">
                        Acquisition reason
                        <input
                          aria-label="Invoice item reason"
                          disabled={!itemId}
                          value={itemReason}
                          onChange={(e) => setItemReason(e.target.value)}
                        />
                      </label>
                      {itemId && !itemReady && <p role="status">Enter an acquisition reason of 3 to 1,000 characters.</p>}
                      <button type="button" disabled={!itemReady} onClick={add}>
                        Reserve selected whole item
                      </button>
                    </fieldset>
                  )}
                  {canCancel && (
                    <InvoiceCancellationReview detail={detail} disabled={busy || !!pending} perform={perform} />
                  )}
                </section>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
};
