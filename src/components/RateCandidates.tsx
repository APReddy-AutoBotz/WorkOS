import { useEffect, useId, useRef, useState } from 'react';
import { shiftCapacityDate } from '../../shared/worker-capacity.mjs';
import { ApiClientError } from '../services/apiClient';
import { CandidateOwner } from './CandidateOwner';
import { CommercialCandidateApproval } from './CommercialCandidateApproval';
import { ApprovedRateSource, AdoptedRateResolution } from './ApprovedRateSource';
import {
  captureRateContext,
  rateCandidateInput,
  rateCandidateService,
  type RateCandidate,
  type RateInput,
  type Binding,
} from '../services/rateCandidates';
import { hasRatePermission, isRateContextCurrent, type RateContext } from '../services/rateCandidates';

type Choice = { id: string; label: string; type: 'contract' | 'engagement' };
type Props =
  | { kind: 'cost'; workerId: string; workerCode: string; choices?: never }
  | { kind: 'billing'; choices: Choice[]; workerId?: never; workerCode?: never };
function firstStart(today: string, prior: RateCandidate | null) {
  if (!prior || prior.effectiveTo < today) return today;
  return prior.effectiveTo === '9999-12-31' ? null : shiftCapacityDate(prior.effectiveTo, 1);
}

export const RateCandidates = ({ kind, workerId, workerCode, choices = [] }: Props) => {
  const sourceHint = useId();
  const windowHint = useId();
  const startInput = useRef<HTMLInputElement>(null);
  const [ownerCandidate, setOwnerCandidate] = useState<string | null>(null),
    [approvalCandidate, setApprovalCandidate] = useState<string | null>(null),
    [adoptionCandidate, setAdoptionCandidate] = useState<string | null>(null);
  const [selection, setSelection] = useState(''),
    [previewSource, setPreviewSource] = useState(''),
    [rows, setRows] = useState<RateCandidate[] | null>(null),
    [truncated, setTruncated] = useState(false),
    [pageStarts, setPageStarts] = useState<string[]>([]),
    [prior, setPrior] = useState<RateCandidate | null>(null),
    [serverDate, setServerDate] = useState(''),
    [from, setFrom] = useState(''),
    [to, setTo] = useState(''),
    [currency, setCurrency] = useState(''),
    [unit, setUnit] = useState(''),
    [amount, setAmount] = useState(''),
    [priority, setPriority] = useState(''),
    [reason, setReason] = useState(''),
    [confirm, setConfirm] = useState(false),
    [asOf, setAsOf] = useState(''),
    [preview, setPreview] = useState<Awaited<ReturnType<typeof rateCandidateService.preview>> | null>(null),
    [pending, setPending] = useState<RateInput | null>(null),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false);
  const generation = useRef(0),
    mounted = useRef(false),
    inFlight = useRef(false),
    owner = useRef<RateContext | null>(null);
  const earliest = firstStart(serverDate, prior);
  const dateError = earliest === null
    ? 'This version already ends on the last supported date.'
    : from && from < earliest
      ? 'Choose a start date on or after ' + earliest + '.'
      : from && to && to < from
        ? 'Choose an end date on or after the start date.'
        : '';
  const datesReady = Boolean(from && to && !dateError);
  const selectVersion = (version: RateCandidate | null) => {
    setPrior(version);
    setFrom(firstStart(serverDate, version) ?? '');
    setTo('');
    setConfirm(false);
    setPreview(null);
    startInput.current?.focus();
  };
  const clear = (message = '') => {
    ++generation.current;
    owner.current = null;
    inFlight.current = false;
    setSelection('');
    setPreviewSource('');
    setRows(null);
    setServerDate('');
    setTruncated(false);
    setPageStarts([]);
    setOwnerCandidate(null);
    setApprovalCandidate(null);
    setAdoptionCandidate(null);
    setPrior(null);
    setFrom('');
    setTo('');
    setCurrency('');
    setUnit('');
    setAmount('');
    setPriority('');
    setReason('');
    setConfirm(false);
    setAsOf('');
    setPreview(null);
    setPending(null);
    setNotice(message);
    setBusy(false);
  };
  useEffect(() => {
    mounted.current = true;
    const block = () => clear('Account, role or scope changed. Unsent candidate details cleared.');
    const check = () => {
      if (owner.current && !isRateContextCurrent(owner.current)) block();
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
  }, [kind, workerId]);
  const run = async (fn: (c: RateContext) => Promise<void>) => {
    if (inFlight.current) return;
    if (owner.current && !isRateContextCurrent(owner.current)) {
      clear('Account, role or scope changed. Reload.');
      return;
    }
    const n = ++generation.current,
      c = captureRateContext(() => mounted.current && generation.current === n);
    if (!c) {
      clear('An active session and selected scope are required.');
      return;
    }
    owner.current = c;
    inFlight.current = true;
    setBusy(true);
    setNotice('');
    try {
      await fn(c);
    } catch {
      if (mounted.current && n === generation.current)
        setNotice(
          'Operation could not be confirmed. Read the original receipt if offered; otherwise reload.',
        );
    } finally {
      if (mounted.current && n === generation.current) {
        inFlight.current = false;
        setBusy(false);
      }
    }
  };
  const selected =
    kind === 'cost' && workerId
      ? { type: 'worker' as Binding, id: workerId, label: workerCode }
      : choices.find((x) => x.type + ':' + x.id === selection);
  const sourceId = kind === 'cost' ? workerId : previewSource;
  const load = (starts: string[] = []) => {
    if (!selected) return;
    void run(async (c) => {
      const r = await rateCandidateService.list(kind, selected.type, selected.id, c, starts.at(-1));
      setPageStarts(starts);
      setServerDate(r.serverDate);
      setRows(r.candidates);
      setOwnerCandidate(null);
      setTruncated(r.truncated);
      setPrior(null);
      setConfirm(false);
      setPreview(null);
    });
  };
  const doPreview = () => {
    if (!sourceId) return;
    void run(async (c) => {
      const r = await rateCandidateService.preview(kind, sourceId, asOf, currency, unit, c);
      setPreview(r);
    });
  };
  const submit = () => {
    if (!selected || pending || !confirm || !datesReady) return;
    const input: RateInput = {
      requestId: crypto.randomUUID(),
      streamId: prior?.streamId ?? crypto.randomUUID(),
      expectedLatestId: prior?.id ?? null,
      kind,
      bindingType: selected.type,
      bindingId: selected.id,
      effectiveFrom: from,
      effectiveTo: to,
      currency,
      unit,
      amount,
      priority: Number(priority),
      reason,
    };
    if (!rateCandidateInput.safeParse(input).success) return;
    void run(async (c) => {
      setPending(input);
      try {
        const row = await rateCandidateService.submit(input, c);
        setPending(null);
        setRows(null);
        setPrior(null);
        setConfirm(false);
        setPreview(null);
        setNotice('Candidate ' + row.id + ' recorded. Reload before another change.');
      } catch (e) {
        if (e instanceof ApiClientError && [400, 403, 409, 422].includes(e.status)) {
          setPending(null);
          setRows(null);
          setPrior(null);
          setConfirm(false);
          setNotice(e.code === 'RATE_DATE_CONFLICT'
            ? 'The dates overlap a previous version or the start date has passed. Load candidates to check the current dates.'
            : 'Candidate refused. Reload the source before a deliberate new request.');
          return;
        }
        throw e;
      }
    });
  };
  const reconcile = () => {
    if (!pending) return;
    void run(async (c) => {
      const row = await rateCandidateService.submit(pending, c, true);
      setPending(null);
      setRows(null);
      setPrior(null);
      setConfirm(false);
      setNotice('Original candidate ' + row.id + ' confirmed by read-only receipt.');
    });
  };
  const read =
    hasRatePermission('commercial.contracts.view') &&
    hasRatePermission(
      kind === 'billing' ? 'commercial.rate_candidates.view' : 'commercial.cost_candidates.view',
    ) &&
    (kind !== 'cost' || hasRatePermission('employees.view'));
  const write =
    read &&
    hasRatePermission(
      kind === 'billing' ? 'commercial.rate_candidates.manage' : 'commercial.cost_candidates.manage',
    );
  return (
    <div className="workflow-panels min-w-0">
    <section
      aria-label={kind === 'billing' ? 'Billing rate candidates' : 'Worker cost candidates'}
      className="space-y-3 rounded-xl border p-4"
    >
      <h2>{kind === 'billing' ? 'Billing rate candidates' : 'Confidential worker cost candidates'}</h2>
      <p className="max-w-3xl text-body">
        Preview includes unapproved rates. Approval and adoption are separate steps. Recording a candidate
        does not change work, valuations or invoices. The highest priority wins for the same currency and
        unit. A tie needs review. No currency or unit conversion is applied.
      </p>
      {!read && (
        <p role="status">
          Separate commercial and {kind === 'billing' ? 'billing-rate' : 'cost-rate and worker'} view
          permissions are required.
        </p>
      )}
      {read && (
        <>
          <div className="flex flex-wrap items-end gap-3">
            {kind === 'billing' && (
              <label className="flex-1 basis-64">
                Candidate source
                <select
                  aria-label="Candidate source"
                  value={selection}
                  disabled={
                    busy || Boolean(pending) || !!ownerCandidate || !!approvalCandidate || !!adoptionCandidate
                  }
                  onChange={(e) => {
                    setSelection(e.target.value);
                    setRows(null);
                    setOwnerCandidate(null);
                    setApprovalCandidate(null);
                    setAdoptionCandidate(null);
                    setPrior(null);
                    setPreview(null);
                    setConfirm(false);
                  }}
                >
                  <option value="">Choose a contract or engagement</option>
                  {choices.map((x) => (
                    <option key={x.type + ':' + x.id} value={x.type + ':' + x.id}>
                      {x.type}: {x.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button
              type="button"
              onClick={() => load()}
              disabled={
                !selected ||
                busy ||
                Boolean(pending) ||
                !!ownerCandidate ||
                !!approvalCandidate ||
                !!adoptionCandidate
              }
            >
              Load candidates
            </button>
          </div>
          {rows && (
            <>
              <p>Candidate history · Page {pageStarts.length + 1}</p>
              {(truncated || pageStarts.length > 0) && (
                <nav aria-label="Candidate history pages" className="flex flex-wrap gap-3">
                  <button type="button" disabled={!pageStarts.length || busy || !!pending || !!ownerCandidate || !!approvalCandidate || !!adoptionCandidate}
                    onClick={() => load(pageStarts.slice(0, -1))}>Newer candidates</button>
                  <button type="button" disabled={!truncated || busy || !!pending || !!ownerCandidate || !!approvalCandidate || !!adoptionCandidate}
                    onClick={() => load([...pageStarts, rows[rows.length - 1].id])}>Older candidates</button>
                </nav>
              )}
              <ul className="space-y-3">
                {rows.map((x) => (
                  <li key={x.id} className="flex flex-wrap items-start gap-3 rounded-lg border border-border-light p-3 [overflow-wrap:anywhere] [&>button]:min-h-11 [&>:not(button)]:w-full">
                    <div className="space-y-1">
                      <p className="font-semibold text-heading">
                        <span className="text-primary-strong">Version {x.sequence}</span> · {x.currency} {x.amount}/{x.unit}
                      </p>
                      <p>{x.effectiveFrom}–{x.effectiveTo} · priority {x.priority}</p>
                      <p>{x.reason}</p>
                    </div>
                    <button
                      type="button"
                      disabled={
                        busy ||
                        Boolean(pending) ||
                        !!ownerCandidate ||
                        !!approvalCandidate ||
                        !!adoptionCandidate
                      }
                      onClick={() => setOwnerCandidate(x.id)}
                    >
                      Change owner for version {x.sequence}
                    </button>
                    {ownerCandidate === x.id && (
                      <CandidateOwner
                        key={x.id}
                        candidateId={x.id}
                        kind={kind}
                        onClose={() => setOwnerCandidate(null)}
                      />
                    )}
                    <button
                      type="button"
                      disabled={
                        busy ||
                        Boolean(pending) ||
                        !!ownerCandidate ||
                        !!approvalCandidate ||
                        !!adoptionCandidate
                      }
                      onClick={() => setApprovalCandidate(x.id)}
                    >
                      Review approval for version {x.sequence}
                    </button>
                    {approvalCandidate === x.id && (
                      <CommercialCandidateApproval
                        key={x.id}
                        candidateId={x.id}
                        kind={kind}
                        proposerId={x.actorId}
                        proposerRole={x.activeRole}
                        onClose={() => setApprovalCandidate(null)}
                      />
                    )}
                    <button
                      type="button"
                      disabled={
                        busy ||
                        Boolean(pending) ||
                        !!ownerCandidate ||
                        !!approvalCandidate ||
                        !!adoptionCandidate
                      }
                      onClick={() => setAdoptionCandidate(x.id)}
                    >
                      Inspect adoption for version {x.sequence}
                    </button>
                    {adoptionCandidate === x.id && (
                      <ApprovedRateSource
                        key={x.id}
                        candidateId={x.id}
                        kind={kind}
                        effectiveFrom={x.effectiveFrom}
                        onClose={() => setAdoptionCandidate(null)}
                      />
                    )}{' '}
                    {write && (
                      <button
                        type="button"
                        disabled={
                          busy ||
                          Boolean(pending) ||
                          rows.some((y) => y.streamId === x.streamId && y.sequence > x.sequence)
                        }
                        onClick={() => selectVersion(x)}
                      >
                        Append after version {x.sequence}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              {write && selected && (
                <fieldset className="space-y-3 border-t border-border-light pt-3"
                  disabled={
                    busy || Boolean(pending) || !!ownerCandidate || !!approvalCandidate || !!adoptionCandidate
                  }
                >
                  <legend className="pr-3 text-primary">{prior ? 'Append candidate version' : 'New candidate'}</legend>
                  <div id={windowHint} role="status" className="rounded-lg border-l-4 border-primary bg-primary-soft px-4 py-3 text-sm text-heading">
                    {prior && earliest && <p>Version {prior.sequence} ends on {prior.effectiveTo}. The next version can start on {earliest} or later.</p>}
                    {!prior && <p>Choose a start date on or after {serverDate} UTC. Both dates are inclusive.</p>}
                    {dateError && <p className="font-semibold text-primary-strong">{dateError}</p>}
                  </div>
                  <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                    <label>
                      Effective from UTC
                      <input
                        ref={startInput}
                        min={earliest ?? undefined}
                        max="9999-12-31"
                        aria-describedby={windowHint}
                        aria-invalid={earliest === null || Boolean(from && from < earliest)}
                        aria-label="Effective from UTC"
                        type="date"
                        value={from}
                        onChange={(e) => {
                          setFrom(e.target.value);
                          setConfirm(false);
                        }}
                      />
                    </label>
                    <label>
                      Effective to UTC
                      <input
                        min={earliest && from > earliest ? from : earliest ?? undefined}
                        max="9999-12-31"
                        aria-describedby={windowHint}
                        aria-invalid={Boolean(from && to && to < from)}
                        aria-label="Effective to UTC"
                        type="date"
                        value={to}
                        onChange={(e) => {
                          setTo(e.target.value);
                          setConfirm(false);
                        }}
                      />
                    </label>
                  </div>
                  <div className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    <label>
                      Currency
                      <input
                        aria-label="Currency"
                        value={currency}
                        maxLength={3}
                        onChange={(e) => {
                          setCurrency(e.target.value);
                          setConfirm(false);
                          setPreview(null);
                        }}
                      />
                    </label>
                    <label>
                      Unit code
                      <input
                        aria-label="Unit code"
                        value={unit}
                        maxLength={40}
                        onChange={(e) => {
                          setUnit(e.target.value);
                          setConfirm(false);
                          setPreview(null);
                        }}
                      />
                    </label>
                    <label>
                      Exact rate amount
                      <input
                        aria-label="Exact rate amount"
                        inputMode="decimal"
                        value={amount}
                        onChange={(e) => {
                          setAmount(e.target.value);
                          setConfirm(false);
                        }}
                      />
                    </label>
                    <label>
                      Explicit priority
                      <input
                        aria-label="Explicit priority"
                        inputMode="numeric"
                        value={priority}
                        onChange={(e) => {
                          setPriority(e.target.value);
                          setConfirm(false);
                        }}
                      />
                    </label>
                  </div>
                  <label className="block">
                    Reason
                    <input
                      aria-label="Candidate reason"
                      value={reason}
                      maxLength={1000}
                      onChange={(e) => {
                        setReason(e.target.value);
                        setConfirm(false);
                      }}
                    />
                  </label>
                  <div className="rounded-lg border border-border-light bg-primary-soft px-3 py-2">
                    <p id={sourceHint} className="font-semibold text-heading [overflow-wrap:anywhere]">
                      <span className="text-primary-strong">
                        {selected.type === 'worker' ? 'Worker cost' : selected.type === 'contract' ? 'Contract rate' : 'Engagement rate'}
                      </span> · {selected.label}
                    </p>
                    <label className="flex min-h-11 items-center gap-2">
                      <input className="size-4 shrink-0 accent-primary" type="checkbox" aria-describedby={sourceHint} disabled={!datesReady} checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />
                      Confirm this unapproved candidate
                    </label>
                  </div>
                  <div className="flex flex-wrap gap-3">
                    <button
                      type="button"
                      className="btn-primary min-h-11"
                      onClick={submit}
                      disabled={
                        !confirm ||
                        !datesReady ||
                        !currency ||
                        !unit ||
                        !amount ||
                        !/^\d+$/.test(priority) ||
                        !reason
                      }
                    >
                      Record candidate
                    </button>
                    {prior && (
                      <button type="button" className="min-h-11" onClick={() => selectVersion(null)}>
                        Start a separate candidate
                      </button>
                    )}
                  </div>
                </fieldset>
              )}
            </>
          )}
          <fieldset className="grid gap-3 border-t border-border-light pt-3 sm:grid-cols-2 xl:grid-cols-4"
            disabled={
              busy || Boolean(pending) || !!ownerCandidate || !!approvalCandidate || !!adoptionCandidate
            }
          >
            <legend className="pr-3 text-primary">Preview candidate resolution</legend>
            {kind === 'billing' && (
              <label>
                Engagement for preview
                <select
                  aria-label="Engagement for preview"
                  value={previewSource}
                  onChange={(e) => {
                    setPreviewSource(e.target.value);
                    setPreview(null);
                  }}
                >
                  <option value="">Choose an engagement</option>
                  {choices
                    .filter((x) => x.type === 'engagement')
                    .map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.label}
                      </option>
                    ))}
                </select>
              </label>
            )}
            <label>
              Preview as-of UTC
              <input
                aria-label="Preview as-of UTC"
                type="date"
                value={asOf}
                onChange={(e) => {
                  setAsOf(e.target.value);
                  setPreview(null);
                }}
              />
            </label>
            <label>
              Preview currency
              <input
                aria-label="Preview currency"
                value={currency}
                maxLength={3}
                onChange={(e) => {
                  setCurrency(e.target.value);
                  setPreview(null);
                  setConfirm(false);
                }}
              />
            </label>
            <label>
              Preview unit
              <input
                aria-label="Preview unit"
                value={unit}
                maxLength={40}
                onChange={(e) => {
                  setUnit(e.target.value);
                  setPreview(null);
                  setConfirm(false);
                }}
              />
            </label>
            <button type="button" onClick={doPreview} disabled={!sourceId || !asOf || !currency || !unit}>
              Preview resolution
            </button>
          </fieldset>
          {preview && (
            <p role="status">
              Preview: {preview.result}
              {preview.candidate
                ? ' · ' +
                  preview.candidate.currency +
                  ' ' +
                  preview.candidate.amount +
                  '/' +
                  preview.candidate.unit +
                  ' · ' +
                  preview.matchingBasis +
                  ' source ' +
                  preview.candidate.id
                : ''}
              . No financial authority.
            </p>
          )}
          <AdoptedRateResolution key={kind + ':' + (sourceId ?? '')} kind={kind} sourceId={sourceId} />
        </>
      )}
      {pending && (
        <section>
          <p>
            Original request {pending.requestId} may still be in flight; no write is retried automatically.
          </p>
          <button type="button" disabled={busy} onClick={reconcile}>
            Read original candidate receipt
          </button>
        </section>
      )}
      {notice && <p role="status" className="rounded-lg bg-primary-soft p-3 text-primary-strong">{notice}</p>}
    </section>
    </div>
  );
};
