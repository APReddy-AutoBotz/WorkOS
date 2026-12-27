import { formatNativeAmount } from '../lib/format';
import { useEffect, useRef, useState } from 'react';
import { validInvoiceBatchApprovalPolicy } from '../../shared/invoice-batch-approval.mjs';
import { ApiClientError } from '../services/apiClient';
import {
  captureRateContext,
  invoiceBatchApprovals,
  type InvoiceBatchPolicy,
  type InvoiceBatchApproval,
  type InvoiceApprovalSource,
  type InvoiceApprovalOperation,
} from '../services/invoiceBatchApprovals';
import { invoiceDrafts, type InvoiceDraft } from '../services/invoiceDrafts';
import { OverdueMessageFields, StageDeadline } from './StageDeadline';
import { CanonicalDelegationEvidence } from './CanonicalDelegationEvidence';
import { hasRatePermission, isRateContextCurrent, type RateContext } from '../services/rateCandidates';
import { InvoiceReviewActions } from './InvoiceReviewActions';
import type { WorkStage } from '../services/workApprovals';
import { InvoiceReviewLines } from './InvoiceReviewLines';
type Choice = { id: string; label: string };
type Template = { key: string; subject: string; body: string };
const events = ['approval.action_required', 'approval.rejected_or_correction_required', 'approval.completed'];
function refusalGuidance({ status, code }: ApiClientError) {
  if (status === 403 || code === 'INVOICE_APPROVAL_CONTEXT')
    return 'Access could not be verified. Check your account, role and organization. If access still fails, ask an administrator to check the review route and reporting lines.';
  if (status === 400 || status === 422)
    return 'Some details were invalid. Load the latest records and check your selections and reason before continuing.';
  switch (code) {
    case 'INVOICE_APPROVAL_STALE':
      return 'The review stage changed. Load the latest reviews and check which actions are still available.';
    case 'INVOICE_APPROVAL_POLICY':
      return 'The selected policy is no longer available for this request. Load the latest records and check the effective policy.';
    case 'INVOICE_APPROVAL_SOURCE':
      return 'The batch details no longer match. Load the latest records and inspect the lines and total again.';
    case 'INVOICE_APPROVAL_KEY':
      return 'This request conflicts with an earlier action. Load the latest records and verify what was recorded before continuing.';
    default:
      return 'The request conflicted with the current records. Load the latest batches and reviews before continuing.';
  }
}

export const InvoiceBatchApprovalWorkspace = ({ choices }: { choices: Choice[] }) => {
  const [engagement, setEngagement] = useState(''),
    [locked, setLocked] = useState(false);
  const canRead = [
    'commercial.contracts.view',
    'commercial.tm_billing.view',
    'commercial.invoice_drafts.view',
    'employees.view',
    'notifications.view',
  ].every(hasRatePermission);
  return (
    <section aria-label="Invoice batch approvals"
      className="my-4 min-w-0 space-y-3 rounded-xl border p-4 [overflow-wrap:anywhere] [&_fieldset]:min-w-0 [&_select]:max-w-full [&_input]:max-w-full [&_textarea]:max-w-full">
      <h2>Invoice batch approvals</h2>
      <p>
        Inspect the retained whole-item lineage and control total before submitting a Draft or deciding its
        current stage.
      </p>
      {!canRead ? (
        <p role="status">Scoped invoice draft and billing access are required.</p>
      ) : (
        <>
          <label>
            Invoice approval engagement
            <select
              aria-label="Invoice approval engagement"
              value={engagement}
              disabled={locked}
              onChange={(e) => setEngagement(e.target.value)}
            >
              <option value="">Choose an engagement</option>
              {choices.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          {engagement && (
            <InvoiceApprovalEngagement key={engagement} engagementId={engagement} onLockChange={setLocked} />
          )}
        </>
      )}
    </section>
  );
};
const InvoiceApprovalEngagement = ({
  engagementId,
  onLockChange,
}: {
  engagementId: string;
  onLockChange: (v: boolean) => void;
  key?: string;
}) => {
  const [policies, setPolicies] = useState<InvoiceBatchPolicy[]>([]),
    [drafts, setDrafts] = useState<InvoiceDraft[]>([]),
    [approvals, setApprovals] = useState<InvoiceBatchApproval[] | 'loading' | null>(null),
    [draftNext, setDraftNext] = useState<string | null>(null),
    [approvalNext, setApprovalNext] = useState<string | null>(null),
    [overdueOnly, setOverdueOnly] = useState(false),
    [effectivePolicy, setEffectivePolicy] = useState<InvoiceBatchPolicy | null>(null),
    [loaded, setLoaded] = useState(false),
    [batchId, setBatchId] = useState(''),
    [source, setSource] = useState<InvoiceApprovalSource | null>(null),
    [policyId, setPolicyId] = useState(''),
    [confirmed, setConfirmed] = useState(false),
    [requestReason, setRequestReason] = useState(''),
    [selected, setSelected] = useState(''),
    [inspected, setInspected] = useState<Awaited<ReturnType<typeof invoiceBatchApprovals.inspect>> | null>(null),
    [withdrawnBatchId, setWithdrawnBatchId] = useState<string | null>(null);
  const [from, setFrom] = useState(''),
    [locale, setLocale] = useState(''),
    [stageDuration, setStageDuration] = useState(''),
    [reminderLead, setReminderLead] = useState(''),
    [escalationUser, setEscalationUser] = useState(''),
    [overdueTitle, setOverdueTitle] = useState(''),
    [overdueBody, setOverdueBody] = useState(''),
    [completion, setCompletion] = useState(''),
    [fullLineReversals, setFullLineReversals] = useState(false),
    [namedChargeAdjustments, setNamedChargeAdjustments] = useState(false),
    [stages, setStages] = useState([{ userId: '', role: '' }]),
    [templates, setTemplates] = useState<Template[]>(events.map((key) => ({ key, subject: '', body: '' }))),
    [policyReason, setPolicyReason] = useState(''),
    [pending, setPending] = useState<InvoiceApprovalOperation | null>(null),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(''),
    [refusal, setRefusal] = useState('');
  const guidance = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (refusal) guidance.current?.focus();
  }, [refusal]);
  const mounted = useRef(false),
    generation = useRef(0),
    inFlight = useRef(false),
    context = useRef<RateContext | null>(null);
  useEffect(() => {
    onLockChange(busy || !!pending);
    return () => onLockChange(false);
  }, [busy, pending, onLockChange]);
  const clear = (message: string) => {
    ++generation.current;
    context.current = null;
    inFlight.current = false;
    setPolicies([]);
    setDrafts([]);setCorrections([]);setCorrectionNext(null);
    setApprovals([]);
    setDraftNext(null);
    setApprovalNext(null);
    setOverdueOnly(false);
    setEffectivePolicy(null);
    setLoaded(false);
    setBatchId('');
    setSource(null);
    setPolicyId('');
    setConfirmed(false);
    setRequestReason('');
    setSelected('');
    setInspected(null);
    setWithdrawnBatchId(null);
    setFrom('');
    setLocale('');
    setStageDuration('');
    setReminderLead('');
    setEscalationUser('');
    setOverdueTitle('');
    setOverdueBody('');
    setCompletion('');
    setFullLineReversals(false);
    setNamedChargeAdjustments(false);
    setStages([{ userId: '', role: '' }]);
    setTemplates(events.map((key) => ({ key, subject: '', body: '' })));
    setPolicyReason('');
    setPending(null);
    setBusy(false);
    setRefusal('');
    setNotice(message);
  };
  useEffect(() => {
    mounted.current = true;
    const block = () => clear('Account, role or scope changed. Unsent invoice approval inputs were cleared.');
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
  const run = async (
    fn: (c: RateContext) => Promise<void>,
    action: { readFailure: string } | 'operation' | 'receipt',
  ) => {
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
    setRefusal('');
    try {
      await fn(c);
    } catch (error) {
      if (!mounted.current || generation.current !== n) return;
      if (!isRateContextCurrent(c)) {
        clear('Account, role or scope changed. Reload.');
      } else if (action === 'operation' && error instanceof ApiClientError && [400, 403, 409, 422].includes(error.status)) {
        if (error.status === 403 || error.code === 'INVOICE_APPROVAL_CONTEXT') {
          clear('');
        } else {
          setPending(null);
          setLoaded(false);
          setSource(null);
          setInspected(null);
        }
        setRefusal(refusalGuidance(error));
      } else if (action === 'operation' || action === 'receipt') {
        setNotice('The operation could not be confirmed. Read the original receipt if offered; otherwise reload.');
      } else if (error instanceof ApiClientError && [401, 403].includes(error.status)) {
        clear('Invoice approval access could not be verified. Check your account and scope, then load again.');
      } else {
        setApprovals(rows => rows === 'loading' ? null : rows);
        setNotice(action.readFailure);
      }
    } finally {
      if (mounted.current && generation.current === n) {
        inFlight.current = false;
        setBusy(false);
      }
    }
  };
  const [corrections,setCorrections]=useState<{id:string;currency:string}[]>([]);
  const [correctionNext,setCorrectionNext]=useState<string|null>(null);
  const findCorrections=(after:string|null)=>void run(async c=>{
    const result=await invoiceBatchApprovals.correctionDrafts(engagementId,after,c);
    setCorrections(old=>after?[...old,...result.drafts]:result.drafts);
    setCorrectionNext(result.nextAfter);
    if(!result.drafts.length)setNotice('No correction drafts on this page.');
  }, { readFailure: 'Correction drafts could not be loaded. Try again.' });
  const retireInspection = () => {
    setSource(null);
    setConfirmed(false);
  };
  const load = (recoverBatchId?: string) =>
    void run(async (c) => {
      retireInspection();
      setInspected(null);
      setLoaded(false);
      const [a, b, recovered] = await Promise.all([
        invoiceBatchApprovals.load(engagementId, c), invoiceDrafts.list(c),
        recoverBatchId ? invoiceBatchApprovals.source(recoverBatchId, c) : Promise.resolve(null),
      ]);
      const draft = recovered?.engagementId === engagementId && recovered.state === 'Draft' ? recovered : null;
      setPolicies(a.policies);
      setApprovals(a.approvals);
      setEffectivePolicy(a.effectivePolicy);
      setPolicyId('');
      setApprovalNext(a.approvalsNext);
      setOverdueOnly(false);
      setCorrections([]);setCorrectionNext(null);
      setDrafts(b.batches);
      setDraftNext(b.nextAfter);
      setLoaded(true);
      setBatchId(draft?.id ?? '');
      setSource(draft);
      setSelected('');
      setRequestReason('');
      if (recoverBatchId && !draft) setNotice('The withdrawn review’s invoice is no longer a Draft. Inspect its current review state.');
    }, { readFailure: 'Invoice batches and reviews could not be loaded. Load them again before continuing.' });
  const moreDrafts = () => {
    if (draftNext)
      void run(async (c) => {
        const x = await invoiceDrafts.list(c, draftNext);
        setDrafts((old) => [...old, ...x.batches]);
        setDraftNext(x.nextAfter);
      }, { readFailure: 'More drafts could not be loaded. Try again.' });
  };
  const loadApprovals = (after: string | null, overdue: boolean) =>
    void run(async (c) => {
      setSelected('');
      setInspected(null);
      setApprovals('loading');
      setApprovalNext(null);
      setOverdueOnly(overdue);
      const x = await invoiceBatchApprovals.page(engagementId, after, c, overdue);
      setApprovals(after && Array.isArray(approvals) ? [...approvals, ...x.approvals] : x.approvals);
      setApprovalNext(x.nextAfter);
    }, { readFailure: 'Invoice reviews could not be loaded. Retry from the first page and inspect the review again.' });
  const inspectSource = () => {
    if (batchId)
      void run(async (c) => {
        retireInspection();
        const x = await invoiceBatchApprovals.source(batchId, c);
        if (x.engagementId !== engagementId) throw Error('Engagement changed');
        setSource(x);
      }, { readFailure: 'The draft could not be inspected. Inspect it again and check the lines and total before submitting.' });
  };
  const inspect = () => {
    setInspected(null);
    if (selected)
      void run(async (c) => {
        const x = await invoiceBatchApprovals.inspect(selected, c);
        if (x.batch.engagementId !== engagementId) throw Error('Engagement changed');
        setInspected(x);
      }, { readFailure: 'The review could not be inspected. Inspect it again before continuing.' });
  };
  const retainRecoveryDraft = (op: InvoiceApprovalOperation, receipt: InvoiceBatchPolicy | InvoiceBatchApproval) => {
    setWithdrawnBatchId(op.type === 'withdrawal' && 'batchId' in receipt ? receipt.batchId : null);
  };
  const perform = (op: InvoiceApprovalOperation) => {
    if (pending) return;
    void run(async (c) => {
      setPending(op);
      const receipt = await invoiceBatchApprovals.run(op, engagementId, c);
      retainRecoveryDraft(op, receipt);
      setPending(null);
      setLoaded(false);
      setPolicies([]);
      setDrafts([]);setCorrections([]);setCorrectionNext(null);
      setApprovals([]);
      setSource(null);
      setInspected(null);
      setNotice(op.type === 'withdrawal'
        ? 'Review withdrawn. Inspect the draft before submitting a fresh review.'
        : 'Operation recorded. Reload the current batch and reviews before another action.');
    }, 'operation');
  };
  const reconcile = () => {
    if (pending)
      void run(async (c) => {
        const receipt = await invoiceBatchApprovals.run(pending, engagementId, c, true);
        retainRecoveryDraft(pending, receipt);
        setPending(null);
        setLoaded(false);
        setSource(null);
        setInspected(null);
        setNotice(pending.type === 'withdrawal'
          ? 'Withdrawal confirmed. Inspect the draft before submitting a fresh review.'
          : 'The original request was confirmed by a read-only receipt. Reload.');
      }, 'receipt');
  };
  const canConfigure = ['commercial.contracts.manage', 'commercial.invoice_approval.manage'].every(
      hasRatePermission,
    ),
    canSubmit = ['commercial.invoice_drafts.prepare', 'commercial.invoice_approval.manage'].every(
      hasRatePermission,
    ),
    canDecide = ['approvals.view', 'commercial.invoice_approval.decide'].every(hasRatePermission),
    chosen = inspected?.approval;
  const pendingReview = chosen?.state.status === 'Pending' && inspected?.batch.state === 'Under Review';
  const canWithdraw = canSubmit && pendingReview && chosen.requesterUserId === inspected.actorUserId &&
    chosen.activeRole === inspected.activeRole;
  const configure = () => {
    if ((fullLineReversals || namedChargeAdjustments) && new Set(stages.map(s => s.userId.trim().toLowerCase())).size !== stages.length) {
      setNotice('Choose a different reviewer for each correction review stage.');
      return;
    }
    const definition = {
      entityType: 'InvoiceBatch',
      engagementId,
      stages,
      locale,
      templates,
      completionInApp: completion === 'yes',
      ...(stageDuration ? { stageDueMinutes: Number(stageDuration) } : {}),
      ...(stageDuration && reminderLead ? { reminderLeadMinutes: Number(reminderLead) } : {}),
      ...(stageDuration && escalationUser.trim() ? { escalationUserId: escalationUser.trim() } : {}),
      ...(stageDuration && (overdueTitle || overdueBody) ? {
        overdueTemplate: { key: 'approval.overdue_or_escalated', subject: overdueTitle, body: overdueBody },
      } : {}),
      ...(namedChargeAdjustments ? { namedChargeAdjustments:true } : {}),
      ...(fullLineReversals ? { fullLineReversals: true } : {}),
    };
    if (
      !from ||
      !['yes', 'no'].includes(completion) ||
      policyReason.trim().length < 3 ||
      !validInvoiceBatchApprovalPolicy(definition)
    )
      return;
    perform({
      type: 'policy',
      data: {
        requestId: crypto.randomUUID(),
        engagementId,
        expectedLatestId: policies[0]?.id ?? null,
        effectiveFrom: from,
        definition,
        reason: policyReason.trim(),
      },
    });
  };
  const selectedPolicy = effectivePolicy?.id === policyId ? effectivePolicy : null;
  const trimmedReason = requestReason.trim();
  const readyToRequest =
    source &&
    source.id === batchId &&
    source.state === 'Draft' &&
    source.current &&
    source.lineCount > 0 &&
    confirmed &&
    selectedPolicy &&
    trimmedReason.length >= 3 &&
    trimmedReason.length <= 1000;
  const request = () => {
    if (!readyToRequest) return;
    perform({
      type: 'request',
      data: {
        requestId: crypto.randomUUID(),
        batchId,
        expectedPolicyId: policyId,
        expectedLineCount: source.lineCount,
        expectedLineageHash: source.lineageHash,
        reason: trimmedReason,
      },
    });
  };
  return (
    <div className="space-y-3">
      {refusal && (
        <p ref={guidance} role="alert" tabIndex={-1}
          className="scroll-mt-24 rounded-lg border-l-4 border-primary bg-slate-50 p-3 text-heading focus:outline-primary">
          <strong className="block">Invoice review action refused</strong>
          {refusal}
        </p>
      )}
      <button type="button" disabled={busy || !!pending} onClick={() => load()}>
        Load invoice batches and reviews
      </button>
      {withdrawnBatchId && canSubmit && !loaded && (
        <button type="button" disabled={busy || !!pending} onClick={() => load(withdrawnBatchId)}>
          Inspect withdrawn invoice draft
        </button>
      )}
      {notice && <p role="status">{notice}</p>}
      {pending && (
        <div>
          <p>
            Original {pending.type} request {pending.data.requestId} may still be in flight; no write is
            retried automatically.
          </p>
          <button type="button" disabled={busy} onClick={reconcile}>
            Read original invoice approval receipt
          </button>
        </div>
      )}
      {loaded && (
        <>
          {policies.length > 0 && (
            <details>
              <summary>Recent invoice review policies</summary>
              <ul>
                {policies.map((p) => (
                  <li key={p.id}>
                    Version {p.sequence} · effective {p.effectiveFrom} UTC
                    {(p.definition as { namedChargeAdjustments?: boolean }).namedChargeAdjustments && ' · discounts and write-offs enabled'}
                    {(p.definition as { fullLineReversals?: boolean }).fullLineReversals && ' · full-line reversals enabled'}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {canConfigure && (
            <fieldset disabled={busy || !!pending}>
              <legend>Prospective invoice approval policy</legend>
              <label>
                Effective from UTC
                <input
                  type="date"
                  aria-label="Invoice approval policy effective from"
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                />
              </label>
              <label>
                Locale
                <input
                  aria-label="Invoice approval policy locale"
                  value={locale}
                  onChange={(e) => setLocale(e.target.value)}
                />
              </label>
              <label>
                Invoice review stage duration in minutes (optional)
                <input type="number" min="1" max="2147483647" step="1" value={stageDuration}
                  onChange={(e) => setStageDuration(e.target.value)} />
              </label>
              {stageDuration && <>
                <label>Remind invoice approvers before the deadline (minutes, optional)
                  <input type="number" min="1" max={Number(stageDuration)-1} step="1" disabled={Number(stageDuration)<=1}
                    value={reminderLead} onChange={(e) => setReminderLead(e.target.value)} />
                </label>
                <label>Invoice escalation account ID (optional)
                  <input value={escalationUser} onChange={(e) => setEscalationUser(e.target.value)} />
                </label>
                <OverdueMessageFields enabled subject={overdueTitle} body={overdueBody}
                  setSubject={setOverdueTitle} setBody={setOverdueBody} />
              </>}
              <label>
                Completion in-app
                <select
                  aria-label="Invoice approval completion in-app"
                  value={completion}
                  onChange={(e) => setCompletion(e.target.value)}
                >
                  <option value="">Choose</option>
                  <option value="yes">Enabled subject to preference</option>
                  <option value="no">Suppressed by policy</option>
                </select>
              </label>
              <label>
                <input type="checkbox" checked={fullLineReversals} onChange={e => setFullLineReversals(e.target.checked)} />
                Use these named review stages for full-line reversal requests
              </label>
              <label>
                <input type="checkbox" checked={namedChargeAdjustments} onChange={e => setNamedChargeAdjustments(e.target.checked)} />
                Use these named review stages for discounts and write-offs
              </label>
              {stages.map((stage, i) => (
                <div key={i}>
                  <label>
                    Approver user ID
                    <input
                      aria-label={`Invoice approval stage ${i + 1} user ID`}
                      value={stage.userId}
                      onChange={(e) =>
                        setStages((x) => x.map((v, n) => (n === i ? { ...v, userId: e.target.value } : v)))
                      }
                    />
                  </label>
                  <label>
                    Approver held role
                    <input
                      aria-label={`Invoice approval stage ${i + 1} role`}
                      value={stage.role}
                      onChange={(e) =>
                        setStages((x) => x.map((v, n) => (n === i ? { ...v, role: e.target.value } : v)))
                      }
                    />
                  </label>
                </div>
              ))}
              <button
                type="button"
                disabled={stages.length >= 10}
                onClick={() => setStages((x) => [...x, { userId: '', role: '' }])}
              >
                Add invoice approval stage
              </button>
              {stages.length > 1 && (
                <button type="button" onClick={() => setStages((x) => x.slice(0, -1))}>
                  Remove last invoice approval stage
                </button>
              )}
              {templates.map((t, i) => (
                <div key={t.key}>
                  <p>{t.key}</p>
                  <label>
                    Subject
                    <input
                      aria-label={`${t.key} invoice approval subject`}
                      value={t.subject}
                      onChange={(e) =>
                        setTemplates((x) =>
                          x.map((v, n) => (n === i ? { ...v, subject: e.target.value } : v)),
                        )
                      }
                    />
                  </label>
                  <label>
                    Body
                    <input
                      aria-label={`${t.key} invoice approval body`}
                      value={t.body}
                      onChange={(e) =>
                        setTemplates((x) => x.map((v, n) => (n === i ? { ...v, body: e.target.value } : v)))
                      }
                    />
                  </label>
                </div>
              ))}
              <p>
                Templates may use {'{{sourceRef}}'} and {'{{stageNumber}}'} only.
              </p>
              <label>
                Policy reason
                <input
                  aria-label="Invoice approval policy reason"
                  value={policyReason}
                  onChange={(e) => setPolicyReason(e.target.value)}
                />
              </label>
              <button type="button" onClick={configure}>
                Record invoice approval policy
              </button>
            </fieldset>
          )}
          {canSubmit && (
            <fieldset disabled={busy || !!pending} className="billing-review min-w-0 space-y-4 rounded-xl border border-border-light bg-white p-4">
              <legend className="px-1">Submit an inspected invoice Draft</legend>
              <label className="block">
                Draft
                <select
                  aria-label="Invoice approval Draft"
                  value={batchId}
                  onChange={(e) => {
                    setBatchId(e.target.value);
                    retireInspection();
                    setRequestReason('');
                    setPolicyId('');
                    setNotice('');
                  }}
                >
                  <option value="">Choose a Draft</option>
                  {source?.id === withdrawnBatchId &&
                    !drafts.some(x => x.id === source.id && x.state === 'Draft') &&
                    !corrections.some(x => x.id === source.id) && (
                    <option value={source.id}>{source.id} · {source.currency}</option>
                  )}
                  {corrections.map(x=><option value={x.id} key={x.id}>Correction · {x.id} · {x.currency}</option>)}
                  {drafts
                    .filter((x) => x.engagementId === engagementId && x.state === 'Draft')
                    .map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.id} · {x.currency}
                      </option>
                    ))}
                </select>
              </label>
              <div className="billing-actions">
                <button type="button" disabled={!batchId} onClick={inspectSource}>Inspect invoice Draft source</button>
                <button type="button" onClick={() => findCorrections(null)}>Find correction drafts</button>
                {correctionNext && (
                  <button type="button" onClick={() => findCorrections(correctionNext)}>More correction drafts</button>
                )}
                {draftNext && <button type="button" onClick={moreDrafts}>More invoice Drafts</button>}
              </div>
              {source && (
                <section aria-label="Inspected invoice Draft source" className="min-w-0 space-y-3 rounded-lg bg-slate-50 p-3 text-sm">
                  <p className="flex flex-wrap items-baseline justify-between gap-2">
                    <strong className="text-xl tabular-nums text-heading">{source.currency} {formatNativeAmount(source.currency, source.total)}</strong>
                    <span>{source.lineCount} retained {source.lineCount === 1 ? 'line' : 'lines'} · {source.state}</span>
                  </p>
                  {(!source.current || source.state !== 'Draft') && (
                    <p role="status">This draft is no longer current. Reload the batches and reviews.</p>
                  )}
                  <dl className="grid gap-3 border-y border-slate-200 py-3 sm:grid-cols-2">
                    <div>
                      <dt className="font-semibold text-heading">Batch</dt>
                      <dd>{source.id}</dd>
                    </div>
                    <div>
                      <dt className="font-semibold text-heading">
                        {source.periodBasis === 'WORK_DATE' ? 'Work date' : 'Eligibility date'}
                      </dt>
                      <dd>{source.periodStart}{source.periodStart !== source.periodEnd && ' to ' + source.periodEnd}</dd>
                    </div>
                    <div>
                      <dt className="font-semibold text-heading">Client</dt>
                      <dd>{source.clientId}</dd>
                    </div>
                    <div>
                      <dt className="font-semibold text-heading">Contract</dt>
                      <dd>{source.contractId}</dd>
                    </div>
                  </dl>
                  <InvoiceReviewLines lines={source.lines} />
                  <label className="flex min-h-11 cursor-pointer items-center gap-3 border-t border-slate-200 pt-2">
                    <input
                      type="checkbox"
                      className="size-5 shrink-0"
                      disabled={!source.current || source.state !== 'Draft'}
                      checked={confirmed}
                      onChange={(e) => setConfirmed(e.target.checked)}
                    />
                    I inspected the retained lineage and control total
                  </label>
                </section>
              )}
              <label className="block">
                Review policy
                <select
                  aria-label="Invoice batch review policy"
                  value={policyId}
                  onChange={(e) => setPolicyId(e.target.value)}
                >
                  <option value="">
                    {effectivePolicy
                      ? 'Choose the effective policy'
                      : 'No invoice review policy is effective today'}
                  </option>
                  {effectivePolicy && (
                    <option value={effectivePolicy.id}>
                      {effectivePolicy.effectiveFrom} · version {effectivePolicy.sequence}
                    </option>
                  )}
                </select>
              </label>
              {selectedPolicy && (
                <section aria-label="Invoice review route" className="min-w-0 space-y-2 rounded-lg border border-border-light p-3 text-sm">
                  <p className="font-semibold text-heading">
                    Policy version {selectedPolicy.sequence} · effective {selectedPolicy.effectiveFrom} UTC
                  </p>
                  <ol className="grid gap-2 text-slate-700 sm:grid-cols-2">
                    {(selectedPolicy.definition as { stages: WorkStage[] }).stages.map((stage, index) => (
                      <li key={index} className="min-w-0 rounded-lg bg-slate-50 p-2">
                        <strong className="block text-heading">Stage {index + 1} · {stage.role}</strong>
                        {stage.userId}
                      </li>
                    ))}
                  </ol>
                  <p className="text-sm">Submission moves this draft to Under Review. It does not export the invoice.</p>
                </section>
              )}
              <label className="block">
                Request reason
                <input
                  aria-label="Invoice approval request reason"
                  value={requestReason}
                  onChange={(e) => setRequestReason(e.target.value)}
                />
              </label>
              {trimmedReason.length > 1000 && <p role="alert">Use at most 1,000 characters for the request reason.</p>}
              <button type="button" disabled={!readyToRequest} onClick={request}>
                Submit invoice Draft for review
              </button>
            </fieldset>
          )}
          {approvals === 'loading' ? (
            <p role="status">Loading invoice reviews…</p>
          ) : approvals === null ? (
            <button type="button" disabled={busy || !!pending} onClick={() => loadApprovals(null, overdueOnly)}>
              {overdueOnly ? 'Retry overdue invoice reviews' : 'Retry all invoice reviews'}
            </button>
          ) : (
            <>
              <button type="button" disabled={busy || !!pending} onClick={() => loadApprovals(null, !overdueOnly)}>
                {overdueOnly ? 'Show all invoice reviews' : 'Show overdue invoice reviews'}
              </button>
              {overdueOnly ? (
                <p role="status">{approvals.length ? 'Showing overdue invoice review stages.' : 'No overdue invoice reviews for this engagement.'}</p>
              ) : !approvals.length && <p role="status">No invoice reviews for this engagement.</p>}
              <label>
                Retained review
                <select
                  aria-label="Invoice batch review"
                  disabled={busy || !!pending}
                  value={selected}
                  onChange={(e) => {
                    setSelected(e.target.value);
                    setInspected(null);
                  }}
                >
                  <option value="">Choose a review</option>
                  {approvals.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.state.status} · {x.id}
                    </option>
                  ))}
                </select>
              </label>
              {approvalNext && (
                <button type="button" disabled={busy || !!pending} onClick={() => loadApprovals(approvalNext, overdueOnly)}>
                  More invoice reviews
                </button>
              )}
              <button type="button" disabled={busy || !!pending || !selected} onClick={inspect}>
                Inspect invoice review
              </button>
            </>
          )}
          {inspected && (
            <section aria-label="Inspected invoice review" className="min-w-0 [overflow-wrap:anywhere]">
              <p>
                Batch {inspected.batch.id} · {inspected.batch.lineCount} lines · {inspected.batch.currency}{' '}
                {formatNativeAmount(inspected.batch.currency, inspected.batch.total)} · {inspected.batch.lineageHash}.
              </p>
              <InvoiceReviewLines lines={inspected.batch.lines} />
              <p>
                Review {chosen?.id} · {chosen?.state.status} · current {String(chosen?.current)} · owner{' '}
                {chosen?.ownerUserId} · preparer {chosen?.preparerUserId}.
              </p>
              {pendingReview && !chosen.current && (
                <p role="status">
                  {canWithdraw
                    ? 'This review is stale. Withdraw it, inspect the draft again and submit a fresh review under the effective policy.'
                    : 'This review is stale. The original requester can withdraw it and submit a fresh review.'}
                </p>
              )}
              <StageDeadline deadline={chosen?.stageDeadline} />
              {chosen && <CanonicalDelegationEvidence bindings={chosen.delegations} transitions={chosen.transitions}/>}
              {chosen?.stageNoticeDeliveries?.length ? <section aria-label="Invoice stage delivery history">
                <h4>Invoice stage delivery history</h4>
                {chosen.stageNoticeDeliveries.map(row => <p key={`${row.stage}/${row.kind}`}>
                  Stage {row.stage+1} · {row.kind} · {row.status} · Attempts {row.attempts}
                </p>)}
              </section> : null}
              {pendingReview && (
                <InvoiceReviewActions
                  inspection={inspected}
                  canDecide={canDecide}
                  canWithdraw={canWithdraw}
                  disabled={busy || !!pending}
                  perform={perform}
                />
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
};
