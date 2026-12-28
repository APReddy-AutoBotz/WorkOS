import {InvoiceNotificationCheck, type NoticeCheck} from './InvoiceNotificationCheck';
import { formatNativeAmount } from '../lib/format';
import {canAssignPurchaseOrder,type PoCommitment} from '../services/invoiceCsv';
import { CancelCorrectionBatch, ReserveCredits, type BatchCommand } from './CorrectionBatchActions';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { InvoiceBatchSummary, InvoiceLineSummary, VerifiedInvoiceFile } from './InvoiceExportEvidence';
import { termTitle } from '../config/terminology';
import { InvoiceLineReversal } from './InvoiceLineReversal';
import { ProviderDeliveryReview } from './ProviderDeliveryReview';
import { ApiClientError } from '../services/apiClient';
import {
  captureRateContext,
  invoiceCsv,
  invoiceSchemaFor,
  type IssuedCredit,
  type InvoiceLinePricing,
  type CreditExportLink,
  type CorrectionEvidence,
  type InvoiceCsvSource,
  type InvoiceCsvArtifact,
  type InvoiceCsvOperation,
  type InvoiceExportNoticeSource,
} from '../services/invoiceCsv';
import { canViewInvoiceWorkspace, invoiceDrafts, type InvoiceDraft } from '../services/invoiceDrafts';
import { hasRatePermission, isRateContextCurrent, type RateContext } from '../services/rateCandidates';
type Choice = { id: string; label: string };
type Verified = { artifact: InvoiceCsvArtifact; bytes: Uint8Array };
export const InvoiceCsvWorkspace = ({ choices, sectionId }: { choices: Choice[]; sectionId?: string }) => {
  const [engagement, setEngagement] = useState(''),
    [locked, setLocked] = useState(false),
    canRead = canViewInvoiceWorkspace('export');
  return (
    <section id={sectionId} tabIndex={sectionId ? -1 : undefined} aria-label="Invoice CSV export" className="invoice-export my-4 min-w-0 space-y-4 rounded-2xl border border-border-light bg-white p-4 text-sm shadow-sm sm:p-6">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-lg">Invoice CSV export</h2>
          <p className="mt-1 text-slate-600">Review an approved batch or retrieve a file already exported.</p>
        </div>
        <details className="max-w-xl">
          <summary className="cursor-pointer py-3 font-semibold text-heading">Export requirements</summary>
          <p>Configure the invoice notification policy and alert route before exporting.
            Decode the Base64 columns to read identifiers and billing evidence in the versioned file.</p>
        </details>
      </header>
      {!canRead ? (
        <p role="status">Scoped invoice export access is required.</p>
      ) : choices.length===0 ? (
        <p role="status">No {termTitle('engagement').toLowerCase()} is available for export in this scope.</p>
      ) : (
        <>
          <label className="block max-w-2xl">
            {termTitle('engagement')}
            <select
              aria-label={'Invoice export '+termTitle('engagement').toLowerCase()}
              value={engagement}
              disabled={locked}
              onChange={(e) => setEngagement(e.target.value)}
            >
              <option value="">Select {termTitle('engagement').toLowerCase()}</option>
              {choices.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </select>
          </label>
          {engagement && (
            <InvoiceCsvEngagement key={engagement} engagementId={engagement} onLockChange={setLocked} />
          )}
        </>
      )}
    </section>
  );
};
const InvoiceCsvEngagement = ({
  engagementId,
  onLockChange,
}: {
  engagementId: string;
  onLockChange: (v: boolean) => void;
  key?: string;
}) => {
  const [drafts, setDrafts] = useState<InvoiceDraft[]>([]),
    [next, setNext] = useState<string | null>(null),
    [loaded, setLoaded] = useState(false),
    [selected, setSelected] = useState(''),
    [source, setSource] = useState<InvoiceCsvSource | null>(null),
    [version, setVersion] = useState(''),
    [confirmed, setConfirmed] = useState(false),
    [reason, setReason] = useState(''),
    [pendingCsv, setPending] = useState<InvoiceCsvOperation | null>(null),
    [reservationCheck, setReservationCheck] = useState<{batch:InvoiceCsvSource; requestId:string} | null>(null),
    [verified, setVerified] = useState<Verified | null>(null),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(''),
    [noticeSource, setNoticeSource] = useState<InvoiceExportNoticeSource | null>(null),
    [notificationStatus, setNotificationStatus] = useState<NoticeCheck>(null);
  const [credits,setCredits] = useState<IssuedCredit[]|null>(null);
  const [creditCursor,setCreditCursor] = useState<string|null>(null);
  const [evidence,setEvidence]=useState<CorrectionEvidence|null>(null);
  const [chosen,setChosen] = useState<IssuedCredit[]>([]);
  const [corrections,setCorrections]=useState<{id:string;currency:string;state:string}[]>([]);
  const [correctionNext,setCorrectionNext]=useState<string|null>(null);
  const pending = pendingCsv ?? reservationCheck;
  const mounted = useRef(false),
    generation = useRef(0),
    inFlight = useRef(false),
    context = useRef<RateContext | null>(null);
  useEffect(() => {
    onLockChange(busy || !!pending);
    return () => onLockChange(false);
  }, [busy, pending, onLockChange]);
  const render=Symbol();
  const latest=useRef(render);
  useLayoutEffect(()=>{latest.current=render;});
  const active=()=>mounted.current && latest.current===render && !inFlight.current;
  // Clear the previous inspection before an asynchronous refresh. Its confirmation,
  // reason, schema and download must never authorize actions for the next result.
  const retireInspection=()=>{
    setSource(null);
    setVersion('');
    setConfirmed(false);
    setReason('');
    setVerified(null);
    setNoticeSource(null);
    setNotificationStatus(null);
  };
  const clear = (message: string) => {
    ++generation.current;
    context.current = null;
    inFlight.current = false;
    setChosen([]);
    setEvidence(null);
    setCredits(null);
    setCreditCursor(null);
    setDrafts([]);setCorrections([]);setCorrectionNext(null);
    setNext(null);
    setLoaded(false);
    setSelected('');
    retireInspection();
    setPending(null);
    setReservationCheck(null);
    setBusy(false);
    setNotice(message);
  };
  useEffect(() => {
    mounted.current = true;
    const block = () =>
      clear('Account, role or scope changed. Unsent export inputs and locally held bytes were cleared.');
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
  }, [engagementId]);
  const run = async (fn: (c: RateContext) => Promise<void>) => {
    if (!active()) return;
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
        if (!isRateContextCurrent(c)) clear('Account, role or scope changed. Reload.');
        else {
          inFlight.current = false;
          setBusy(false);
        }
      }
    }
  };
  const loadCredits = (after:string|null) => void run(async c => {
    setChosen([]);
    setEvidence(null);
    setCredits(null);
    setCreditCursor(null);
    const result = await invoiceCsv.issuedCredits(engagementId,after,c);
    setCredits(result.credits);
    setCreditCursor(result.nextAfter);
  });
  const changeReservation = ({originalId, reason, currency, total, itemIds, release}: BatchCommand) => void run(async c=>{
    setChosen([]);
    setEvidence(null);
    setCredits(null);
    setCreditCursor(null);
    const receipt=await invoiceCsv.correctionDraft(originalId,crypto.randomUUID(),reason,
      release?.batchId ?? itemIds,c,release?.state,release?.reviewId);
    const expectedItems = [...itemIds].sort();
    const receivedItems = [...receipt.itemIds].sort();
    if (receipt.currency !== currency || receipt.total !== total || receivedItems.length !== expectedItems.length ||
        receivedItems.some((id,index) => id !== expectedItems[index])) {
      throw Error('Correction receipt differs from reviewed credits');
    }
    const result=await invoiceCsv.issuedCredits(engagementId,null,c);
    setCredits(result.credits);
    setCreditCursor(result.nextAfter);
    setNotice('Correction batch '+receipt.batchId+' · '+receipt.state+' · '+receipt.currency+' '+formatNativeAmount(receipt.currency, receipt.total));
  });
  const load = () =>
    void run(async (c) => {
      retireInspection();
      setSelected('');
      setLoaded(false);
      setDrafts([]);
      setNext(null);
      setCorrections([]);
      setCorrectionNext(null);
      const x = await invoiceDrafts.list(c);
      setDrafts(x.batches);
      setNext(x.nextAfter);
      setLoaded(true);
    });
  const findCorrections=(after:string|null)=>void run(async c=>{
    if (!after) {
      retireInspection();
      setSelected('');
      setCorrections([]);
      setCorrectionNext(null);
    }
    const page=await invoiceCsv.correctionBatches(engagementId,after,c);
    setCorrections(old=>after?[...old,...page.batches]:page.batches);
    setCorrectionNext(page.nextAfter);
    if(!page.batches.length)setNotice('No approved or exported correction batches on this page.');
  });
  const more = () => {
    if (next)
      void run(async (c) => {
        const x = await invoiceDrafts.list(c, next);
        setDrafts((old) => [...old, ...x.batches]);
        setNext(x.nextAfter);
      });
  };
  const inspect = () => {
    if (selected)
      void run(async (c) => {
        retireInspection();
        const x = await invoiceCsv.source(selected, c);
        if (x.engagementId !== engagementId) throw Error('Engagement changed');
        setSource(x);
      });
  };
  const perform = (op: InvoiceCsvOperation) => {
    if (pending) return;
    void run(async (c) => {
      setPending(op);
      setNoticeSource(null);
      setNotificationStatus(null);
      try {
        const x = await invoiceCsv.run(op, c);
        if (!isRateContextCurrent(c)) return;
        setPending(null);
        setLoaded(false);
        setSource(null);
        const receipt = x.artifact ?? x.failure;
        if (receipt) setNoticeSource({
          batchId: receipt.batchId, requestId: receipt.requestId, actorId: receipt.actorId,
          activeRole: receipt.activeRole, failed: !x.artifact,
        });
        if (x.artifact && x.bytes) {
          setVerified({ artifact: x.artifact, bytes: x.bytes });
          setNotice('The approved CSV artifact was accepted and verified.');
        } else {
          setVerified(null);
          setNotice('CSV generation failed and was recorded. The batch remains approved.');
        }
      } catch (e) {
        if (e instanceof ApiClientError && [400, 403, 409, 422].includes(e.status)) {
          setPending(null);
          setLoaded(false);
          setSource(null);
          setNotice(
            e.status === 409 && e.code === 'INVOICE_CSV_SOURCE'
              ? 'The batch or approval changed. Load invoice export batches again and inspect this batch. If a CSV is available, retrieve it instead of exporting again.'
              : 'The operation was refused. Reload before a deliberate new request.',
          );
          return;
        }
        throw e;
      }
    });
  };
  const reconcile = () => {
    if (pendingCsv)
      void run(async (c) => {
        const x = await invoiceCsv.run(pendingCsv, c, true);
        if (!isRateContextCurrent(c)) return;
        setPending(null);
        setLoaded(false);
        setSource(null);
        const receipt = x.artifact ?? x.failure;
        if (receipt) setNoticeSource({
          batchId: receipt.batchId, requestId: receipt.requestId, actorId: receipt.actorId,
          activeRole: receipt.activeRole, failed: !x.artifact,
        });
        if (x.artifact && x.bytes) {
          setVerified({ artifact: x.artifact, bytes: x.bytes });
          setNotice('The original artifact receipt and bytes were confirmed.');
        } else {
          setVerified(null);
          setNotice('The original generation failure was confirmed.');
        }
      });
  };
  const retrieve = () => {
    if (source?.artifactId)
      void run(async (c) => {
        setVerified(null);
        setNoticeSource(null);
        setNotificationStatus(null);
        try {
          const x = await invoiceCsv.retainedArtifact(source,c);
          if (!isRateContextCurrent(c)) return;
          setVerified(x);
          const {actorId, activeRole, requestId, batchId} = x.artifact;
          if (actorId === c.ownerIdentity[1] && activeRole === c.activeRole)
            setNoticeSource({actorId, activeRole, requestId, batchId, failed:false});
          setNotice('The retained artifact bytes and checksum were verified.');
        } catch {
          if (isRateContextCurrent(c))
            setNotice('The retained CSV could not be verified against this batch. Inspect the batch again before downloading.');
        }
      });
  };
  const checkReservation = () => reservationCheck && void run(async c => {
    try {
      const batch=await invoiceCsv.providerReservation(reservationCheck.batch,c);
      if (!isRateContextCurrent(c)) return;
      setReservationCheck(null);
      setSource(batch);
      setNotice('Reservation found on the approved batch. Review its current status before delivery.');
    } catch {
      if (isRateContextCurrent(c))
        setNotice('The provider reservation is still unverified. Check again before delivery.');
    }
  });
  const deliverProvider = () => source && void run(async c => {
    try {
      const result=await invoiceCsv.deliverProvider(source,c);
      if (!isRateContextCurrent(c)) {
        if (c.isCurrent()) clear('Account, role or scope changed. Inspect the reservation again.');
        return;
      }
      setSource({...source,provider:{...source.provider!,status:result.status},
        ...(result.verified ? {state:'Exported',artifactId:result.verified.artifact.id} : {})});
      if (result.verified) setVerified(result.verified);
      setNotice(result.status==='accepted' ? 'Provider accepted the export. Receipt and CSV verified.' :
        result.status==='unconfirmed' ? 'Provider delivery is unconfirmed. Retry the same reservation.' :
        'Provider permanently rejected the export. Finance can cancel the batch.');
    } catch (e) {
      if (!isRateContextCurrent(c)) {
        if (c.isCurrent()) clear('Account, role or scope changed. Inspect the reservation again.');
        return;
      }
      if (!(e instanceof ApiClientError) || e.code!=='INVOICE_PROVIDER_PENDING') throw e;
      setNotice('Provider receipt is still pending. Retry the same reservation.');
    }
  });
  const readyToExport=!!source && source.id===selected && source.state==='Approved' && !source.providerReserved &&
    source.sourceCurrent && !!source.approvalId && !!source.finalTransitionId && !!source.lineageHash &&
    !!source.control && version===invoiceSchemaFor(source) && confirmed && reason.trim().length>=3 && reason.trim().length<=1000;
  const create = (provider=false) => {
    if (
      !source ||
      !readyToExport ||
      !active() || !!pending ||
      !source.approvalId || !source.finalTransitionId || !source.lineageHash || !source.control
    )
      return;
    const op: InvoiceCsvOperation = {
      requestId: crypto.randomUUID(),
      batchId: source.id,
      approvalId: source.approvalId,
      finalTransitionId: source.finalTransitionId,
      lineageHash: source.lineageHash,
      schemaVersion: invoiceSchemaFor(source),
      expectedLineCount: source.control.lineCount,
      expectedTotal: source.control.total,
      reason: reason.trim(),
    };
    if (provider) void run(async c => {
      let receiptId;
      try {
        receiptId=await invoiceCsv.reserveProvider(op,c);
        const batch=await invoiceCsv.providerReservation(source,c,receiptId);
        if (!isRateContextCurrent(c)) return;
        retireInspection();
        setSource(batch);
        setNotice('Provider reservation verified against the approved batch.');
      } catch (e) {
        if (!isRateContextCurrent(c)) return;
        if (!receiptId && e instanceof ApiClientError && e.code==='INVOICE_NOTICE_POLICY') {
          setNotice('Configure the invoice notification policy before reserving provider delivery.');
          return;
        }
        retireInspection();
        setReservationCheck({batch:source,requestId:op.requestId});
        setNotice('The provider reservation could not be verified. Check the original batch before delivery.');
      }
    });
    else perform(op);
  };
  const download = () => {
    if (!active() || pending) return;
    if (!verified || !context.current || !isRateContextCurrent(context.current)) {
      clear('Account, role or scope changed. Reload.');
      return;
    }
    const bytes = Uint8Array.from(verified.bytes),
      url = URL.createObjectURL(new Blob([bytes.buffer], { type: 'text/csv;charset=utf-8' })),
      link = document.createElement('a');
    link.href = url;
    link.download = `invoice-ready-${verified.artifact.id}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };
  const checkNotification = () => {
    if (noticeSource)
      void run(async (c) => {
        setNotificationStatus(null);
        const result = await invoiceCsv.notificationStatus(noticeSource.requestId, c, noticeSource).catch(() => null);
        if (isRateContextCurrent(c)) setNotificationStatus(result ?? 'unavailable');
      });
  };
  const canCreate = hasRatePermission('commercial.invoice_export.create');
  const eligibleDrafts=drafts.filter(x=>x.engagementId===engagementId &&
    ['Approved','Exported','Billed/Confirmed'].includes(x.state));
  const inspectedCredit = evidence && credits?.find(row => row.correctionBatchId === evidence.header.batchId);
  return (
    <div className="min-w-0 space-y-4" aria-busy={busy}>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy || !!pending} onClick={load}>Load invoice export batches</button>
        {hasRatePermission('commercial.invoice_drafts.prepare') &&
          <button type="button" className="export-secondary" disabled={busy || !!pending} onClick={()=>loadCredits(null)}>View issued credits</button>}
        {busy && <span role="status" className="text-sm text-slate-600">Checking export records…</span>}
      </div>
      {hasRatePermission('commercial.invoice_drafts.prepare') && credits && <section aria-label="Issued billing credits" className="space-y-3">
        {credits && (credits.length ? <div className="overflow-x-auto rounded-xl border border-border-light">
        <table className="w-full text-left text-sm [&_td]:p-3 [&_td]:align-top [&_th]:p-3 [&_tr]:border-b [&_tr]:border-border-light">
          <caption>Issued credits for this engagement</caption>
          <thead><tr><th>Eligibility date</th><th>Credit</th><th>Original batch</th><th>Original line</th><th>Register item</th><th>Correction batch</th></tr></thead>
          <tbody>{credits.map(row=><tr key={row.itemId}><td>{row.eligibleOn}</td><td>{row.kind} {row.currency} {formatNativeAmount(row.currency, row.amount)}</td>
            <td>{row.batchId}</td><td>{row.lineId}</td><td><span>{row.itemId}</span>
              <details><summary>Credit evidence</summary><dl>
                <dt>Eligibility event</dt><dd>{row.eventId}</dd>
                <dt>Original eligibility event</dt><dd>{row.originalEventId}</dd>
                <dt>Final credit decision</dt><dd>{row.decisionId}</dd>
              </dl></details></td><td>{row.correctionBatchId ? <>{row.correctionState} · {row.correctionBatchId}
              <button type="button" disabled={busy || !!pending} onClick={()=>void run(async c=>{
                setChosen([]);
                setEvidence(null);
                setEvidence(await invoiceCsv.correctionEvidence(row,engagementId,c));
              })}>Inspect correction draft</button>
              </>
              : hasRatePermission('commercial.invoice_drafts.own') ? <label><input type="checkbox" checked={chosen.some(x=>x.itemId===row.itemId)}
                disabled={busy || !!pending || (chosen.length>0 && (chosen[0].batchId!==row.batchId || chosen[0].currency!==row.currency))}
                onChange={e=>{
                  setEvidence(null);
                  setChosen(e.target.checked?[...chosen,row]:chosen.filter(x=>x.itemId!==row.itemId));
                }}/>Select credit {row.itemId}</label> : 'Available'}
            </td></tr>)}</tbody>
        </table></div> : <p>No issued credits on this page.</p>)}
        {evidence && <section aria-label="Correction draft evidence" className="space-y-3 [overflow-wrap:anywhere]">
          <h3>Correction draft {evidence.header.batchId}</h3>
          <p>{evidence.header.state} · {evidence.header.currency} {formatNativeAmount(evidence.header.currency, evidence.header.total)} · eligible {evidence.header.periodStart} to {evidence.header.periodEnd}</p>
          <p>{evidence.header.ownerCurrent ? 'Current owner' : 'Owner unavailable'} · {evidence.header.ownerRole} · {evidence.header.ownerId}</p>
          <p>Original export {evidence.originalId} · CSV checksum {evidence.lines[0].artifactSha256}</p>
          <p>Correction line checksum {evidence.header.lineageHash}</p>
          <ol>{evidence.lines.map(x=><li key={x.lineId}>{x.currency} {formatNativeAmount(x.currency, x.amount)} · {x.reserved?'Reserved':'Released'} · original line {x.originalLineId}
            {' · credit item '}{x.itemId} v{x.itemVersion} · eligibility event {x.eventId} v{x.eventVersion} · decision {x.decisionId}</li>)}</ol>
          {inspectedCredit && hasRatePermission('commercial.invoice_drafts.cancel') &&
            <CancelCorrectionBatch key={evidence.header.batchId} row={inspectedCredit} evidence={evidence}
              disabled={busy || !!pending} onConfirm={changeReservation} />}
        </section>}
        {chosen.length>0 && hasRatePermission('commercial.invoice_drafts.own') &&
          <ReserveCredits key={chosen.map(row=>row.itemId).join(',')} chosen={chosen}
            disabled={busy || !!pending} onConfirm={changeReservation} />}
        {creditCursor && <button type="button" disabled={busy || !!pending} onClick={()=>loadCredits(creditCursor)}>Next credit page</button>}
      </section>}

      {notice && !pendingCsv && <p role="status" className="rounded-lg border border-border-light bg-slate-50 p-3 text-heading">{notice}</p>}
      {noticeSource && !pending && (
        <InvoiceNotificationCheck receipt={noticeSource.failed ? 'failure' : 'export'} result={notificationStatus}
          busy={busy} check={checkNotification} />
      )}
      {reservationCheck && (
        <section aria-label="Verify provider reservation" className="rounded-xl border border-border-light p-4 space-y-3 [overflow-wrap:anywhere]">
          <h3 className="font-semibold">Verify provider reservation</h3>
          <p>Batch {reservationCheck.batch.id} · {reservationCheck.batch.currency} {reservationCheck.batch.control ? formatNativeAmount(reservationCheck.batch.currency, reservationCheck.batch.control.total) : 'Unavailable'}</p>
          <p className="text-sm">Request {reservationCheck.requestId}. Checking reads the batch without reserving or sending it.
            If the reservation stays unavailable, reconcile this request with Finance before starting again.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={checkReservation}>Check provider reservation</button>
            <button type="button" disabled={busy} onClick={()=>{
              if (active()) clear('Inspection closed. Check the original batch with Finance before making a new request.');
            }}>Close inspection</button>
          </div>
        </section>
      )}
      {pendingCsv && (
        <section aria-label="Invoice export recovery" className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-950 [overflow-wrap:anywhere]">
          <h3 className="font-semibold">Check the export receipt</h3>
          {notice && <p role="status">The operation could not be confirmed. The export may still be in flight.</p>}
          <p>Reading the receipt will not send another export. If the receipt stays unavailable, ask Finance to check both IDs before submitting again.</p>
          <dl className="grid gap-2 sm:grid-cols-2">
            <div><dt className="font-semibold">Batch ID</dt><dd className="font-mono text-xs leading-5">{pendingCsv.batchId}</dd></div>
            <div><dt className="font-semibold">Request ID</dt><dd className="font-mono text-xs leading-5">{pendingCsv.requestId}</dd></div>
          </dl>
          <button type="button" disabled={busy} onClick={reconcile}>
            Read original invoice export receipt
          </button>
        </section>
      )}
      {verified && <VerifiedInvoiceFile artifact={verified.artifact} disabled={busy || !!pending} onDownload={download} />}
      {loaded && (
        <>
          <div className="flex min-w-0 flex-wrap items-end gap-2 border-t border-border-light pt-4">
          <label className="block min-w-0 flex-[1_1_20rem]">
            Invoice batch
            <select
              aria-label="Invoice export batch"
              value={selected}
              disabled={busy || !!pending}
              onChange={(e) => {
                if (!active() || pending) return;
                retireInspection();
                setNotice('');
                setSelected(e.target.value);
              }}
            >
              <option value="">Choose a batch</option>
              {corrections.map(x=><option value={x.id} key={x.id}>{x.state} credit · {x.currency} · {x.id}</option>)}
              {eligibleDrafts.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.state} · {x.currency} · {x.id}
                  </option>
                ))}
            </select>
          </label>
          <button type="button" disabled={busy || !!pending || !selected} onClick={inspect}>
            Inspect invoice export source
          </button>
          <button type="button" className="export-secondary" disabled={busy || !!pending} onClick={()=>findCorrections(null)}>Find credit exports</button>
          {correctionNext && <button type="button" disabled={busy || !!pending} onClick={()=>findCorrections(correctionNext)}>More credit exports</button>}
          {next && <button type="button" disabled={busy || !!pending} onClick={more}>More invoice export batches</button>}
          </div>
          {selected && !source && !pending && (
            <p className="text-xs text-slate-600">Selected batch <code>{selected}</code></p>
          )}
          {!busy && !eligibleDrafts.length && !corrections.length && (
            <p role="status">No approved or exported batches on the loaded pages.{next && ' Load more batches to continue.'}</p>
          )}
          {source && (
            <section aria-label="Inspected invoice export source" className="min-w-0 space-y-4">
              <InvoiceBatchSummary batch={source} />
              <h3 className="text-base">Invoice lines</h3>
              <ul className="divide-y divide-border-light rounded-xl border border-border-light">
                {source.lines.map((x) => (
                  <li key={x.lineId} className="space-y-3 p-4">
                    <InvoiceLineSummary line={x} />
                    {(!('sourceType' in x) || (x.sourceType==='MILESTONE_ACCEPTANCE' && hasRatePermission('commercial.milestone_billing.view')) ||
                      (x.sourceType==='FIXED_FEE_INSTALLMENT' && hasRatePermission('commercial.fixed_fee_eligibility.issue'))) && canAssignPurchaseOrder() && <LinePurchaseOrder
                      batchId={source.id} lineId={x.lineId} approved={source.state==='Approved'} disabled={busy || !!pending} run={run}/>}
                    {!('sourceType' in x) && hasRatePermission('commercial.rate_candidates.view') &&
                      <LinePricing disabled={busy || !!pending} run={run} load={c=>invoiceCsv.linePricing(source.id,x,c)}/>}
                  </li>
                ))}
              </ul>
              {['Exported', 'Billed/Confirmed'].includes(source.state) && source.artifactId && (
                <button type="button" disabled={busy || !!pending} onClick={retrieve}>
                  Retrieve retained invoice CSV
                </button>
              )}
              {source.sourceType!=='FULL_LINE_REVERSAL' && verified && source.artifactId === verified.artifact.id && source.id === verified.artifact.batchId &&
                (source.state === 'Exported' || source.state === 'Billed/Confirmed') && hasRatePermission('commercial.invoice_drafts.prepare') && (
                  <InvoiceLineReversal key={source.id + source.state + verified.artifact.id} source={source} state={source.state} artifact={verified.artifact}
                    run={run} disabled={busy || !!pending} />
                )}
              {source.sourceType!=='FULL_LINE_REVERSAL' && source.artifactId && <ExportedCredits key={source.artifactId} original={source} run={run} disabled={busy || !!pending}/>}
              {source.providerReserved && !source.provider && source.state==='Approved' &&
                <p>Reserved for finance provider delivery. A finance operator can reconcile this batch.</p>}
              {canCreate && hasRatePermission('commercial.invoice_export.deliver') && source.provider?.exportId &&
                <section aria-label="Finance provider delivery" className="space-y-3 rounded-xl border border-border-light p-4">
                  <h3 className="text-base">Finance provider delivery</h3>
                  <p>Provider reservation {source.provider.exportId} · {source.provider.status ?? 'reserved'}</p>
                  {source.provider.status==='permanently_rejected' && source.state==='Approved' && <p>The provider permanently rejected this export. Finance can cancel the batch.</p>}
                  {!source.provider.available && source.provider.status!=='permanently_rejected' && source.state==='Approved' && <p>The original finance provider is unavailable. Restore its configuration to reconcile this reservation.</p>}
                  {source.provider.available && source.state==='Approved' && source.provider.status!=='permanently_rejected' &&
                    <ProviderDeliveryReview batch={source} context={context.current} disabled={busy || !!pending}
                      invalidate={() => clear('Account, role or scope changed. Inspect the reservation again.')}
                      deliver={deliverProvider} />}
                </section>}
              {canCreate && source.state === 'Approved' && !source.providerReserved && (
                <fieldset disabled={busy || !!pending} className="min-w-0 space-y-4 rounded-xl bg-slate-50 p-4">
                  <legend className="float-left mb-3 w-full text-base font-bold text-heading">Accept approved CSV artifact</legend>
                  <div className="clear-both grid gap-3 md:grid-cols-2">
                  <label>
                    CSV schema
                    <select
                      aria-label="Invoice CSV schema"
                      value={version}
                      onChange={(e) => setVersion(e.target.value)}
                    >
                      <option value="">Choose</option>
                      {source.sourceType==='FIXED_FEE_INSTALLMENT' ? <option value="workos.invoice-fixed-fee-csv/2">Fixed-fee installment CSV v2</option> : source.sourceType==='MANAGED_SERVICE_PERIOD' ? <option value="workos.invoice-service-period-csv/1">Fixed-period CSV v1</option> : source.sourceType==='MANAGED_SERVICE_UNIT' ? <option value="workos.invoice-service-unit-csv/1">Managed-service CSV v1</option> : source.sourceType==='RETAINER_PERIOD' ? <option value="workos.invoice-retainer-csv/1">Retainer CSV v1</option> : source.sourceType==='FULL_LINE_REVERSAL' ? <option value="workos.invoice-credit-csv/1">Credit CSV v1</option> : source.sourceType === 'MILESTONE_ACCEPTANCE' ? (
                        <option value="workos.invoice-milestone-csv/1">
                          Milestone invoice CSV v1
                        </option>
                      ) : (
                        <option value="workos.invoice-tm-csv/1">T&M invoice CSV v1</option>
                      )}
                    </select>
                  </label>
                  <label>
                    Export reason
                    <input
                      aria-label="Invoice CSV reason" maxLength={1000}
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                    />
                  </label>
                  </div>
                  <label className="flex min-h-11 cursor-pointer items-center gap-3">
                    <input
                      type="checkbox" className="size-5 shrink-0 accent-heading"
                      checked={confirmed}
                      onChange={(e) => setConfirmed(e.target.checked)}
                    />
                    I inspected the final approval, retained lineage and control total
                  </label>
                  <p className="text-sm text-slate-600">{source.sourceCurrent?
                    'Choose the schema, confirm the inspection and enter a reason of at least three characters.':
                    'The source is no longer current. Inspect the batch again before exporting.'}</p>
                  <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={!readyToExport} onClick={()=>create()}>
                    Accept invoice CSV artifact
                  </button>
                  {source.provider && hasRatePermission('commercial.invoice_export.deliver') &&
                    <button type="button" disabled={!readyToExport}
                      onClick={()=>create(true)}>Reserve finance provider export</button>}
                  </div>
                </fieldset>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
};


function LinePricing({disabled,run,load}:{disabled:boolean;run:(f:(c:RateContext)=>Promise<void>)=>Promise<void>;load:(c:RateContext)=>Promise<InvoiceLinePricing>}){
  const [pricing,setPricing]=useState<InvoiceLinePricing|null>(null);
  return <div>
    <button type="button" disabled={disabled} onClick={()=>void run(async c=>{setPricing(null);setPricing(await load(c));})}>Inspect line pricing</button>
    {pricing && <section aria-label="Retained invoice line pricing">
      <p>{pricing.hours} hours × {pricing.currency} {pricing.rate} = {pricing.rawAmount}.</p>
      <p>{pricing.ceiling===null?'Uncapped':`Per-entry ceiling ${pricing.currency} ${pricing.ceiling}`} · rounding basis {pricing.roundingBasis} · {pricing.rounding} at {pricing.precision} decimal places · invoice amount {pricing.currency} {formatNativeAmount(pricing.currency, pricing.amount)}.</p>
      <p>Work date {pricing.workDate} · valuation policy {pricing.policyId} effective {pricing.policyEffectiveFrom}.</p>
      <p>Billing rate {pricing.rateCandidateId} effective {pricing.rateFrom} through {pricing.rateTo} · adoption {pricing.billingAdoptionId}.</p>
    </section>}
  </div>;
}

function ExportedCredits({original,run,disabled}:{key?:string;original:InvoiceCsvSource;disabled:boolean;run:(f:(c:RateContext)=>Promise<void>)=>Promise<void>}){
  const [links,setLinks]=useState<CreditExportLink[]|null>(null),[next,setNext]=useState<string|null>(null);
  const load=(after:string|null)=>void run(async c=>{
    setLinks(null);setNext(null);
    const result=await invoiceCsv.exportedCredits(original,after,c);
    setLinks(result.lines);setNext(result.nextAfter);
  });
  return <section aria-label="Exported credits against original lines">
    <button type="button" disabled={disabled} onClick={()=>load(null)}>Check exported credits</button>
    {links && (links.length ? <ul>{links.map(l=><li key={l.lineId}>{l.kind && l.kind+' '}{l.currency} {formatNativeAmount(l.currency, l.amount)} · original line {l.originalLineId}
      {' · credit batch '}{l.batchId} · credit artifact {l.artifactId} · SHA-256 {l.sha256} · {l.applicationAttested ? 'Downstream application attested' : 'Awaiting downstream attestation'}</li>)}</ul> : <p>No exported credits on this page.</p>)}
    {next && <button type="button" disabled={disabled} onClick={()=>load(next)}>Next exported credits</button>}
  </section>;
}

function LinePurchaseOrder({batchId,lineId,approved,disabled,run}:{batchId:string;lineId:string;approved:boolean;disabled:boolean;
  run:(f:(c:RateContext)=>Promise<void>)=>Promise<void>}) {
  const [item,setItem]=useState<PoCommitment|null|undefined>(undefined);
  const [number,setNumber]=useState('');
  const [reason,setReason]=useState('');
  return <fieldset disabled={disabled} className="min-w-0 space-y-2"><legend className="mb-2 text-sm font-semibold text-heading">Purchase order</legend>
    <button type="button" onClick={()=>void run(async c=>{setItem(undefined);setItem(await invoiceCsv.purchaseOrder(batchId,lineId,c));})}>Inspect order allocation</button>
    {item && <p>{item.number} · {item.currency} {formatNativeAmount(item.currency, item.amount)} assigned · Order committed {formatNativeAmount(item.currency, item.committed)} · Gross consumed {formatNativeAmount(item.currency, item.consumed)} · Available {formatNativeAmount(item.currency, item.remaining)}
      {item.warning && <> · Warning threshold reached ({item.warningPercent}%)</>}</p>}
    {item===null && <p>No order assigned</p>}
    {item===null && approved && <>
      <label>Released order number <input value={number} onChange={e=>setNumber(e.target.value)} /></label>
      <label>Allocation reason <input value={reason} maxLength={1000} onChange={e=>setReason(e.target.value)} /></label>
      <button type="button" disabled={!number.trim() || reason.trim().length<3} onClick={()=>void run(async c=>{
        setItem(undefined);
        setItem(await invoiceCsv.purchaseOrder(batchId,lineId,c,{number:number.trim(),reason:reason.trim()}));
      })}>Commit invoice line</button>
    </>}
  </fieldset>;
}
