import { formatNativeAmount } from '../lib/format';
import { useEffect, useRef, useState } from 'react';
import { approvalText } from '../../shared/work-approval.mjs';
import { BillingAttestationReceipt, BillingAttestationRecovery } from './BillingAttestationReceipt';
import { ApiClientError } from '../services/apiClient';
import {
  captureRateContext,
  invoiceCsv,
  type InvoiceConfirmationSource,
  type InvoiceConfirmation,
  type InvoiceConfirmationOperation,
} from '../services/invoiceCsv';
import { canViewInvoiceWorkspace, invoiceDrafts, type InvoiceDraft } from '../services/invoiceDrafts';
import { isRateContextCurrent, type RateContext } from '../services/rateCandidates';
type Choice = { id: string; label: string };
export const InvoiceBillingConfirmation = ({ choices, sectionId }: { choices: Choice[]; sectionId?: string }) => {
  const [engagement, setEngagement] = useState(''),
    [drafts, setDrafts] = useState<InvoiceDraft[]>([]),
    [next, setNext] = useState<string | null>(null),
    [credits,setCredits] = useState<{id:string;state:string}[]>([]),
    [creditNext,setCreditNext] = useState<string|null>(null),
    [batch, setBatch] = useState(''),
    [source, setSource] = useState<InvoiceConfirmationSource | null>(null),
    [existing, setExisting] = useState<InvoiceConfirmation | null>(null),
    [reference, setReference] = useState(''),
    [reason, setReason] = useState(''),
    [attested, setAttested] = useState(false),
    [pending, setPending] = useState<InvoiceConfirmationOperation | null>(null),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(''),
    [ownsReceipt, setOwnsReceipt] = useState(false),
    [notification, setNotification] = useState('');
  const mounted = useRef(false),
    generation = useRef(0),
    inFlight = useRef(false),
    context = useRef<RateContext | null>(null),
    allowed = canViewInvoiceWorkspace('confirmation');
  const clearInputs = () => {
    setReference('');
    setReason('');
    setAttested(false);
  };
  const clearInspection = () => {
    clearInputs();
    setSource(null);
    setExisting(null);
    setOwnsReceipt(false);
    setNotification('');
    setNotice('');
  };
  const clear = (message: string) => {
    ++generation.current;
    context.current = null;
    inFlight.current = false;
    setEngagement('');
    setDrafts([]);
    setCredits([]);
    setCreditNext(null);
    setNext(null);
    setBatch('');
    clearInspection();
    setPending(null);
    setBusy(false);
    setNotice(message);
  };
  useEffect(() => {
    mounted.current = true;
    const block = () => clear('Account, role or scope changed. Unsent confirmation inputs were cleared.');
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
      if (mounted.current && generation.current === n)
        setNotice(
          'The operation could not be confirmed. Read the original receipt if offered; otherwise reload.',
        );
    } finally {
      if (mounted.current && generation.current === n) {
        if (!isRateContextCurrent(c)) {
          clear('Account, role or scope changed. Inspect the batch again.');
        } else {
          inFlight.current = false;
          setBusy(false);
        }
      }
    }
  };
  const load = (after?: string) =>
    void run(async (c) => {
      if (!after) {
        setBatch('');
        clearInspection();
      }
      const x = await invoiceDrafts.list(c, after);
      setDrafts((old) => (after ? [...old, ...x.batches] : x.batches));
      setNext(x.nextAfter);
    });
  const inspect = () => {
    if (batch)
      void run(async (c) => {
        clearInspection();
        const x = await invoiceCsv.confirmationSource(batch, c);
        if (!isRateContextCurrent(c)) return;
        setSource(x.confirmation ? null : x.source);
        setExisting(x.confirmation);
        setOwnsReceipt(x.confirmation?.actorId === x.actorUserId && x.confirmation.activeRole === x.activeRole);
      });
  };
  const showReceipt = (receipt: InvoiceConfirmation, originalRequestId: string) => {
    const matched = receipt.requestId === originalRequestId;
    clearInputs();
    setPending(null);
    setSource(null);
    setExisting(receipt);
    setOwnsReceipt(matched);
    setNotice(matched
      ? 'Manual downstream attestation recorded. No provider verification or payment is implied.'
      : `A different request confirmed this batch. Compare the retained record with your original request ${originalRequestId}.`);
  };
  const checkBatch = (op: InvoiceConfirmationOperation) => void run(async (c) => {
    const result = await invoiceCsv.reconcileConfirmation(op, c);
    if (!isRateContextCurrent(c)) return;
    if (result.state === 'pending') {
      setNotice('No confirmation is visible yet. The original request may still complete. Check again without resubmitting.');
      return;
    }
    showReceipt(result.receipt, op.requestId);
  });
  const execute = (op: InvoiceConfirmationOperation, receipt = false) =>
    void run(async (c) => {
      if (!receipt) {
        setPending(op);
        setOwnsReceipt(false);
        setNotification('');
      }
      try {
        const x = await invoiceCsv.confirm(op, c, receipt);
        if (isRateContextCurrent(c)) showReceipt(x, op.requestId);
      } catch (e) {
        if (!isRateContextCurrent(c)) return;
        if (receipt) {
          setNotice('The original receipt could not be verified. Check the current billing record without resubmitting.');
          return;
        }
        if (e instanceof ApiClientError && [400, 403, 409, 422].includes(e.status)) {
          clearInspection();
          setPending(null);
          setNotice(
            e.status === 409 && e.code === 'INVOICE_CONFIRMATION_SOURCE'
              ? 'The invoice details or billing status changed. Load invoice confirmation batches again and inspect this batch for an existing attestation.'
              : 'Attestation was refused. Reload before a deliberate new request.',
          );
          return;
        }
        throw e;
      }
    });
  const loadCredits = (after: string | null = null) => run(async c => {
    if (!after) {
      setBatch('');
      clearInspection();
    }
    const result = await invoiceCsv.correctionBatches(engagement, after, c, 'confirmation');
    setCredits(old => after ? [...old, ...result.batches] : result.batches);
    setCreditNext(result.nextAfter);
  });
  const validReference = approvalText(reference.trim(), 200) && !reference.trim().includes('\t');
  const validReason = approvalText(reason.trim(), 1000) && reason.trim().length >= 3;
  const canSubmit = !busy && !pending && attested && validReference && validReason &&
    source?.state === 'Exported' && source.batchId === batch;
  const submit = () => {
    if (!source || !canSubmit) return;
    execute({
      ...(source.sourceType ? { sourceType: source.sourceType } : {}),
      requestId: crypto.randomUUID(),
      batchId: source.batchId,
      artifactId: source.artifactId,
      artifactVersion: source.artifactVersion,
      artifactSha256: source.artifactSha256,
      currency: source.currency,
      total: source.total,
      reference: reference.trim(),
      reason: reason.trim(),
    });
  };
  const checkNotification = () => {
    if (existing && ownsReceipt)
      void run(async (c) => {
        setNotification('');
        const x = await invoiceCsv.confirmationNotificationStatus(existing, c).catch(() => null);
        if (!isRateContextCurrent(c)) return;
        if (!x) {
          setNotice('Notification status could not be verified for this receipt. Check again without resubmitting the attestation.');
          return;
        }
        setNotification(
          x.state === 'Recorded'
            ? 'Confirmation notification event recorded.'
            : x.state === 'DeliveryIncomplete'
              ? 'Confirmation notification delivery needs recovery.'
              : 'Confirmation notification event needs recovery.',
        );
      });
  };
  return (
    <section id={sectionId} tabIndex={sectionId ? -1 : undefined} aria-label="Invoice billing confirmation" className="invoice-confirmation my-4 min-w-0 space-y-4 rounded-2xl border border-border-light bg-white p-4 text-sm shadow-sm sm:p-6">
      <h2 className="text-lg">Invoice billing confirmation</h2>
      <p>
        Confirm that a downstream system billed this invoice or applied this credit. Enter the external reference and check the
        exported total before submitting. The receipt records your attestation.
      </p>
      {!allowed ? (
        <p role="status">Scoped billing confirmation authority is required.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-0 flex-[1_1_18rem]">
            Engagement
            <select
              aria-label="Invoice confirmation engagement"
              value={engagement}
              disabled={busy || !!pending}
              onChange={(e) => {
                setEngagement(e.target.value);
                setDrafts([]);
                setCredits([]);
                setCreditNext(null);
                setNext(null);
                setBatch('');
                clearInspection();
              }}
            >
              <option value="">Choose</option>
              {choices.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </select>
          </label>
          <button type="button" disabled={!engagement || busy || !!pending} onClick={() => load()}>
            Load invoice confirmation batches
          </button>
          <button type="button" disabled={!engagement || busy || !!pending} onClick={() => loadCredits()}>Find exported credits</button>
          {creditNext && <button type="button" disabled={busy || !!pending} onClick={() => loadCredits(creditNext)}>More credit batches</button>}
          {next && (
            <button type="button" disabled={busy || !!pending} onClick={() => load(next)}>
              More invoice confirmation batches
            </button>
          )}
          </div>
          <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-0 flex-[1_1_18rem]">
            Batch
            <select
              aria-label="Invoice confirmation batch"
              value={batch}
              disabled={busy || !!pending}
              onChange={(e) => {
                setBatch(e.target.value);
                clearInspection();
              }}
            >
              <option value="">Choose</option>
              {credits.map(x => <option key={x.id} value={x.id}>Credit · {x.state} · {x.id}</option>)}
              {drafts
                .filter(
                  (x) => x.engagementId === engagement && ['Exported', 'Billed/Confirmed'].includes(x.state),
                )
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.state} · {x.id}
                  </option>
                ))}
            </select>
          </label>
          <button type="button" disabled={!batch || busy || !!pending} onClick={inspect}>
            Inspect exported invoice artifact
          </button>
          </div>
          {source && (
            <section aria-label="Inspected confirmation source" className="space-y-4">
              <div className="rounded-xl border border-border-light bg-bg-secondary p-4">
              <p className="text-heading">
                {source.state} · {source.sourceType === 'FIXED_FEE_INSTALLMENT' ? 'fixed-fee installment · ' : source.sourceType === 'MILESTONE_ACCEPTANCE' ? 'milestone source · ' : source.sourceType === 'MANAGED_SERVICE_PERIOD' ? 'fixed-period source · ' : source.sourceType === 'MANAGED_SERVICE_UNIT' ? 'managed-service source · ' : source.sourceType === 'RETAINER_PERIOD' ? 'retainer source · ' : source.sourceType === 'FULL_LINE_REVERSAL' ? 'credit · ' : ''}
                artifact {source.artifactId} v{source.artifactVersion}
              </p>
              <dl className="mt-3 grid gap-3 sm:grid-cols-[minmax(9rem,1fr)_2fr]">
                <div className="sm:col-span-2"><dt>Batch ID</dt><dd className="font-mono text-xs leading-5">{source.batchId}</dd></div>
                <div><dt>Exported total</dt><dd className="text-lg font-bold tabular-nums text-heading">{source.currency} {formatNativeAmount(source.currency, source.total)}</dd></div>
                <div><dt>SHA-256</dt><dd className="font-mono text-xs leading-5">{source.artifactSha256}</dd></div>
              </dl>
              </div>
              {source.state === 'Exported' && (
                <fieldset disabled={busy || !!pending} className="min-w-0 space-y-3">
                  <legend className="mb-2 text-base font-bold text-heading">Manual downstream attestation</legend>
                  <p>Use the reference for this export only. Selecting or inspecting a batch clears unsent details.</p>
                  <div className="grid gap-3 sm:grid-cols-2">
                  <label>
                    Downstream reference
                    <input
                      aria-label="Invoice confirmation reference"
                      value={reference}
                      onChange={(e) => { setReference(e.target.value); setAttested(false); }}
                    />
                  </label>
                  <label>
                    Attestation reason
                    <input
                      aria-label="Invoice confirmation reason"
                      value={reason}
                      onChange={(e) => { setReason(e.target.value); setAttested(false); }}
                    />
                  </label>
                  </div>
                  {reference && !validReference && <p role="alert">Use a reference of up to 200 characters without control characters.</p>}
                  {reason && !validReason && <p role="alert">Enter a reason of 3 to 1,000 characters.</p>}
                  <label className="flex min-h-11 items-center gap-2">
                    <input
                      type="checkbox"
                      checked={attested}
                      onChange={(e) => setAttested(e.target.checked)}
                    />
                    I attest the referenced downstream confirmation matches this exact artifact and total
                  </label>
                  <button type="button" disabled={!canSubmit} onClick={submit}>
                    Record manual billing attestation
                  </button>
                </fieldset>
              )}
            </section>
          )}
          {existing && <BillingAttestationReceipt receipt={existing} />}
          {pending && (
            <BillingAttestationRecovery pending={pending} busy={busy}
              readReceipt={() => execute(pending, true)} checkBatch={() => checkBatch(pending)} />
          )}
          {existing && ownsReceipt && !pending && (
            <button type="button" className="min-h-11 w-full whitespace-normal px-3 sm:w-auto" disabled={busy} onClick={checkNotification}>
              Check billing confirmation notification status
            </button>
          )}
          {notification && <p role="status">{notification}</p>}
        </>
      )}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
};
