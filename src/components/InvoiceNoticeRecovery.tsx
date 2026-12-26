import { useEffect, useRef, useState } from 'react';
import { CircleCheck, RefreshCw } from 'lucide-react';
import * as z from 'zod';
import { ApiClientError } from '../services/apiClient';
import {
  captureRateContext,
  invoiceCsv,
  type InvoiceNoticeRecoveryTarget,
  type InvoiceNoticeRecoveryReceipt,
  type InvoiceNoticeRecoveryOperation,
} from '../services/invoiceCsv';
import { invoiceDrafts } from '../services/invoiceDrafts';
import { hasRatePermission, isRateContextCurrent, type RateContext } from '../services/rateCandidates';
type Choice = { id: string; label: string };
type BatchType = 'invoice' | 'credit';
type Batch = { id: string; state: string; currency: string };
const requestKey = z.string().uuid();
const timestamp = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium', timeStyle: 'medium', timeZone: 'UTC',
});
const targetLabel = (kind: InvoiceNoticeRecoveryTarget['kind']) =>
  kind === 'producer' ? 'Event creation failed' : 'Incomplete event';

export const InvoiceNoticeRecovery = ({ choices }: { choices: Choice[] }) => {
  const [engagement, setEngagement] = useState(''),
    [drafts, setDrafts] = useState<Batch[]>([]),
    [batchType, setBatchType] = useState<BatchType>('invoice'),
    [requestId, setRequestId] = useState(''),
    [record, setRecord] = useState<InvoiceNoticeRecoveryReceipt | null>(null),
    [nextDraft, setNextDraft] = useState<string | null>(null),
    [batch, setBatch] = useState(''),
    [targets, setTargets] = useState<InvoiceNoticeRecoveryTarget[]>([]),
    [nextTarget, setNextTarget] = useState<string | null>(null),
    [selected, setSelected] = useState(''),
    [reason, setReason] = useState(''),
    [pending, setPending] = useState<InvoiceNoticeRecoveryOperation | null>(null),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState('');
  const mounted = useRef(false),
    generation = useRef(0),
    inFlight = useRef(false),
    context = useRef<RateContext | null>(null),
    allowed = [
      'commercial.contracts.view',
      'commercial.tm_billing.view',
      'commercial.invoice_drafts.view',
      'commercial.invoice_export.view',
      'commercial.invoice_export.recover_notices',
      'employees.view',
      'notifications.view',
    ].every(hasRatePermission);
  const resetTargets = () => {
    setRecord(null);
    setRequestId('');
    setTargets([]);
    setNextTarget(null);
    setSelected('');
    setReason('');
  };
  const resetBatches = () => {
    setBatchType('invoice');
    setDrafts([]);
    setNextDraft(null);
    setBatch('');
    resetTargets();
  };
  const clear = (message: string) => {
    ++generation.current;
    context.current = null;
    inFlight.current = false;
    setEngagement('');
    resetBatches();
    setPending(null);
    setBusy(false);
    setNotice(message);
  };
  useEffect(() => {
    mounted.current = true;
    const block = () => clear('Account, role or scope changed. Unsent recovery inputs were cleared.');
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
  const run = async (fn: (c: RateContext) => Promise<void>) => {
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
    setNotice('');
    try {
      await fn(c);
    } catch {
      if (mounted.current && generation.current === n) {
        if (!isRateContextCurrent(c)) clear('Account, role or scope changed. Reload.');
        else setNotice('Unable to verify the result. Check the original receipt before retrying.');
      }
    } finally {
      if (mounted.current && generation.current === n) {
        inFlight.current = false;
        setBusy(false);
      }
    }
  };
  const loadDrafts = (kind: BatchType, after?: string) =>
    void run(async (c) => {
      if (!after) resetBatches();
      const result = kind === 'credit'
        ? await invoiceCsv.correctionBatches(engagement, after ?? null, c)
        : await invoiceDrafts.list(c, after);
      const matches = result.batches.filter((item) =>
        (kind === 'credit' || ('engagementId' in item && item.engagementId === engagement)) &&
        ['Approved', 'Exported', 'Billed/Confirmed'].includes(item.state),
      );
      setBatchType(kind);
      setDrafts((old) => (after ? [...old, ...matches] : matches));
      setNextDraft(result.nextAfter);
      if (!matches.length)
        setNotice(result.nextAfter ? 'No eligible batches on this page. Load more to continue.' :
          after ? 'No more eligible batches.' : 'No eligible batches for this engagement.');
    });
  const loadTargets = (after?: string) => {
    if (batch)
      void run(async (c) => {
        if (!after) resetTargets();
        try {
          const x = await invoiceCsv.recoveryTargets(batch, c, after);
          setTargets((old) => (after ? [...old, ...x.targets] : x.targets));
          setNextTarget(x.nextAfter);
          if (!after && !x.targets.length) setNotice('No incomplete notices found for this batch.');
        } catch (error) {
          if (!isRateContextCurrent(c)) throw error;
          resetTargets();
          setNotice('Unable to verify the notice list. Load invoice recovery targets again.');
        }
      });
  };
  const execute = (op: InvoiceNoticeRecoveryOperation, receipt = false) =>
    void run(async (c) => {
      if (!receipt) setPending(op);
      try {
        const result = await invoiceCsv.recover(op, c, receipt);
        setPending(null);
        resetTargets();
        setRecord(result);
        setNotice('Recovery attempt recorded. Reload targets to check remaining work.');
      } catch (e) {
        if (!isRateContextCurrent(c)) throw e;
        if (!receipt && e instanceof ApiClientError && [400, 403, 409, 422].includes(e.status)) {
          setPending(null);
          resetTargets();
          setNotice('Recovery was refused. Reload before a deliberate new request.');
          return;
        }
        throw e;
      }
    });
  const lookup = () =>
    void run(async (c) => {
      if (!batch || !requestKey.safeParse(requestId.trim()).success || pending) return;
      setRecord(null);
      try {
        const result = await invoiceCsv.recoveryReceipt(batch, requestId.trim(), c);
        resetTargets();
        setRecord(result);
        setNotice('Original recovery receipt verified. Reload targets to check remaining work.');
      } catch (error) {
        if (!isRateContextCurrent(c)) throw error;
        setNotice('Receipt unavailable for this batch, request and role. Check the ID before trying again.');
      }
    });
  const submit = () => {
    const t = targets.find((x) => x.id === selected);
    if (!t || !batch || reason.trim().length < 3) return;
    execute({
      requestId: crypto.randomUUID(),
      batchId: batch,
      policyId: t.policyId,
      eventId: t.kind === 'event' ? t.id : null,
      producerFailureId: t.kind === 'producer' ? t.id : null,
      reason: reason.trim(),
    });
  };
  const locked = busy || !!pending;
  const target = targets.find((item) => item.id === selected);
  const currentBatch = drafts.find((item) => item.id === batch);
  return (
    <section aria-label="Invoice notification recovery" className="invoice-notices my-4 min-w-0 space-y-4 rounded-2xl border border-border-light bg-white p-4 text-sm shadow-sm sm:p-6">
      <div>
        <h2 className="flex items-center gap-2 text-lg font-semibold text-heading">
          <RefreshCw size={18} aria-hidden /> Invoice notification recovery
        </h2>
        <p className="mt-1 text-slate-600">Recover a missing notice using the original export or billing record. This leaves the invoice and credit unchanged.</p>
      </div>
      {!allowed ? (
        <p role="status">Scoped notice recovery authority is required.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex-[1_1_16rem]">
              Engagement
              <select aria-label="Invoice recovery engagement" value={engagement} disabled={locked}
                onChange={(e) => {
                  setEngagement(e.target.value);
                  resetBatches();
                  setNotice('');
                }}>
                <option value="">Choose engagement</option>
                {choices.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
              </select>
            </label>
            <button type="button" disabled={!engagement || locked} onClick={() => loadDrafts('invoice')}>
              Load invoice recovery batches
            </button>
            <button type="button" disabled={!engagement || locked} onClick={() => loadDrafts('credit')}>
              Find credit recovery batches
            </button>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex-[1_1_20rem]">
              {batchType === 'credit' ? 'Credit batch' : 'Invoice batch'}
              <select aria-label="Invoice recovery batch" value={batch} disabled={locked || !drafts.length}
                onChange={(e) => {
                  setBatch(e.target.value);
                  resetTargets();
                  setNotice('');
                }}>
                <option value="">Choose batch</option>
                {drafts.map((x) => (
                  <option key={x.id} value={x.id}>
                    {batchType === 'credit' ? 'Credit' : 'Invoice'} · {x.currency} · {x.state} · {x.id}
                  </option>
                ))}
              </select>
            </label>
            {nextDraft && (
              <button type="button" disabled={locked} onClick={() => loadDrafts(batchType, nextDraft)}>
                More {batchType} recovery batches
              </button>
            )}
            <button type="button" disabled={!batch || locked} onClick={() => loadTargets()}>
              Load invoice recovery targets
            </button>
          </div>
          {currentBatch && (
            <div className="space-y-2 rounded-xl border border-border-light bg-bg-secondary p-4">
              <p className="font-semibold text-heading">
                {batchType === 'credit' ? 'Credit' : 'Invoice'} · {currentBatch.currency} · {currentBatch.state}
              </p>
              <p className="font-mono text-xs">{currentBatch.id}</p>
              {!pending && !target && (
                <details>
                  <summary className="min-h-11 cursor-pointer py-3 font-semibold">Check a previous recovery</summary>
                  <p>Use the original account, role and recovery request ID to check a receipt without sending another notice.</p>
                  <div className="mt-2 flex flex-wrap items-end gap-3">
                    <label className="flex-[1_1_18rem]">
                      Recovery request ID
                      <input value={requestId} disabled={busy} autoComplete="off" spellCheck={false}
                        onChange={(e) => { setRequestId(e.target.value); setRecord(null); setNotice(''); }} />
                    </label>
                    <button type="button" disabled={busy || !requestKey.safeParse(requestId.trim()).success} onClick={lookup}>
                      Check recovery receipt
                    </button>
                  </div>
                </details>
              )}
            </div>
          )}
          {targets.length > 0 && (
            <div className="flex flex-wrap items-end gap-3">
              <label className="flex-[1_1_20rem]">
                Incomplete notice
                <select aria-label="Invoice recovery target" value={selected} disabled={locked}
                  onChange={(e) => {
                    setSelected(e.target.value);
                    setReason('');
                    setRequestId('');
                    setNotice('');
                  }}>
                  <option value="">Choose notice</option>
                  {targets.map((x) => (
                    <option key={x.id} value={x.id}>
                      {targetLabel(x.kind)} · {timestamp.format(new Date(x.createdAt))} UTC · {x.id}
                    </option>
                  ))}
                </select>
              </label>
              {nextTarget && (
                <button type="button" disabled={locked} onClick={() => loadTargets(nextTarget)}>
                  More invoice recovery targets
                </button>
              )}
            </div>
          )}
          {target && (
            <section aria-label="Selected notice" className="space-y-2 rounded-xl border border-border-light p-4">
              <h3 className="font-semibold text-heading">{targetLabel(target.kind)}</h3>
              <time dateTime={target.createdAt}>{timestamp.format(new Date(target.createdAt))} UTC</time>
              <p>Target <span className="font-mono text-xs">{target.id}</span></p>
              <p>Original policy <span className="font-mono text-xs">{target.policyId}</span></p>
            </section>
          )}
          {!pending && (
            <div className="flex flex-wrap items-end gap-3">
              <label className="flex-[1_1_20rem]">
                Recovery reason
                <input aria-label="Invoice recovery reason" value={reason} maxLength={1000}
                  disabled={!target || locked} onChange={(e) => setReason(e.target.value)} />
              </label>
              <button type="button" disabled={!target || reason.trim().length < 3 || locked} onClick={submit}>
                Attempt invoice notice recovery
              </button>
            </div>
          )}
          {pending && (
            <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4">
              <p>Original recovery request <strong className="select-all font-mono text-xs">{pending.requestId}</strong> may still be in flight. Keep this ID if you leave the page.</p>
              <button type="button" disabled={busy} onClick={() => execute(pending, true)}>
                Read original invoice recovery receipt
              </button>
            </div>
          )}
          {record && <RecoveryReceipt record={record} />}
        </>
      )}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
};

function RecoveryReceipt({ record }: { record: InvoiceNoticeRecoveryReceipt }) {
  return (
    <section aria-label="Verified notice recovery receipt" className="space-y-3 rounded-xl border border-border-light p-4">
      <h3 className="flex items-center gap-2 font-semibold text-heading">
        <CircleCheck size={18} className="shrink-0 text-emerald-700" aria-hidden /> Notice recovery receipt
      </h3>
      <p>Check remaining targets and delivery status separately. This receipt confirms the attempt only.</p>
      <dl className="grid min-w-0 gap-3 sm:grid-cols-2">
        <div><dt>Request ID</dt><dd className="select-all font-mono text-xs">{record.requestId}</dd></div>
        <div><dt>Recorded at</dt><dd><time dateTime={record.createdAt}>{timestamp.format(new Date(record.createdAt))} UTC</time></dd></div>
        <div><dt>{record.eventId ? 'Event' : 'Producer failure'}</dt><dd className="font-mono text-xs">{record.eventId ?? record.producerFailureId}</dd></div>
        <div><dt>Original policy</dt><dd className="font-mono text-xs">{record.policyId}</dd></div>
        <div className="sm:col-span-2"><dt>Reason</dt><dd>{record.reason}</dd></div>
      </dl>
    </section>
  );
}
