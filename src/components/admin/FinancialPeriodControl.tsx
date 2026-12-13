import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { api, ApiClientError } from '../../services/apiClient';
import {
  captureOrganizationProfileContext,
  assertOrganizationProfileContext,
  isOrganizationProfileContextCurrent,
  type OrganizationProfileContext,
} from '../../services/organizationProfileScope';
import { hasRatePermission } from '../../services/rateCandidates';

const base = '/api/v1/organization-setup/financial-periods';
const period = z
  .object({
    id: z.string().min(1),
    code: z.string(),
    name: z.string(),
    frequency: z.enum(['Weekly', 'Monthly', 'Fiscal']),
    startsOn: z.string().date(),
    endsOn: z.string().date(),
    status: z.enum([
      'Planned',
      'Open',
      'Submission Closed',
      'Approval Closed',
      'Financially Locked',
      'Closed',
    ]),
    revision: z.number().int().positive(),
  })
  .strict();
const identity = {
  ownerKey: z.string().regex(/^[a-f0-9]{64}$/),
  organizationId: z.string(),
  legalEntityId: z.string(),
};
const list = z.object({ ...identity, periods: z.array(period).max(3) }).strict();
const receipt = z.object({ ...identity, period }).strict();
const transitions = {
  lock: {
    label: 'Financially lock period',
    target: 'Financially Locked',
    impact: 'New valuations are blocked. An authorized reviewer can reopen the period for valuation.',
  },
  reopen: {
    label: 'Reopen for financial valuation',
    target: 'Approval Closed',
    impact: 'Reopening permits valuation of approved work. Submissions and approval decisions stay closed.',
  },
  close: {
    label: 'Permanently close period',
    target: 'Closed',
    impact: 'This permanently closes the period. It cannot be reopened for submissions, approvals or valuation.',
  },
} as const;
type Transition = keyof typeof transitions;

export function FinancialPeriodControl() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [review, setReview] = useState<Transition | null>(null);
  const [date, setDate] = useState(''),
    [reason, setReason] = useState(''),
    [selected, setSelected] = useState('');
  const [data, setData] = useState<z.infer<typeof list> | null>(null),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState('');
  const gen = useRef(0),
    owner = useRef<OrganizationProfileContext | null>(null),
    inFlight = useRef(false);
  const clear = () => {
    setReview(null);
    ++gen.current;
    owner.current = null;
    inFlight.current = false;
    setData(null);
    setSelected('');
    setReason('');
    setBusy(false);
    setNotice('');
  };
  useEffect(() => {
    const reset = () => {
        clear();
        setDate('');
      },
      check = () => {
        if (owner.current && !isOrganizationProfileContextCurrent(owner.current)) reset();
      };
    window.addEventListener('workos:organization-scope-switch-requested', reset);
    window.addEventListener('workos:organization-scope-changed', reset);
    window.addEventListener('storage', check);
    window.addEventListener('focus', check);
    return () => {
      ++gen.current;
      window.removeEventListener('workos:organization-scope-switch-requested', reset);
      window.removeEventListener('workos:organization-scope-changed', reset);
      window.removeEventListener('storage', check);
      window.removeEventListener('focus', check);
    };
  }, []);
  const current = data?.periods.find((p) => p.id === selected);
  const reopen = current?.status === 'Financially Locked';
  const canAct =
    current &&
    (reopen
      ? hasRatePermission('periods.financial_reopen')
      : ['Open', 'Submission Closed', 'Approval Closed'].includes(current.status));
  const canClose = current && current.status !== 'Closed';
  const allowed = (action: Transition) => action === 'close'
    ? canClose
    : canAct && action === (reopen ? 'reopen' : 'lock');
  useLayoutEffect(() => {
    const element = dialog.current;
    if (review && element) {
      element.showModal();
      return () => element.close();
    }
  }, [review]);
  const run = async (action?: Transition) => {
    if (inFlight.current) return;
    if ((action && !owner.current) || (owner.current && !isOrganizationProfileContextCurrent(owner.current))) {
      clear();
      setNotice('Access changed. Inspect the period again.');
      return;
    }
    const sequence = ++gen.current,
      c = captureOrganizationProfileContext(() => gen.current === sequence);
    if (!c) {
      clear();
      return;
    }
    owner.current = c;
    inFlight.current = true;
    setBusy(true);
    setNotice('');
    try {
      if (action) {
        if (!current || !data || !allowed(action) || reason.trim().length < 3) return;
        const raw = await api.requestWithContext(
          'POST',
          base + '/' + encodeURIComponent(current.id) + '/transitions',
          {
            action,
            expectedOwnerKey: data.ownerKey,
            expectedRevision: current.revision,
            reason: reason.trim(),
          },
          c,
        );
        assertOrganizationProfileContext(c);
        const result = receipt.parse(raw);
        if (
          result.ownerKey !== data.ownerKey ||
          result.organizationId !== c.scope.organizationId ||
          result.legalEntityId !== c.scope.legalEntityId ||
          result.period.id !== current.id ||
          result.period.revision !== current.revision + 1 ||
          result.period.status !== transitions[action].target
        )
          throw new Error();
        setData({ ...data, periods: data.periods.map((p) => (p.id === current.id ? result.period : p)) });
        setReason('');
        setNotice(current.code + ' is now ' + result.period.status + '.');
      } else {
        setData(null);
        setSelected('');
        setReason('');
        const raw = await api.requestWithContext(
          'GET',
          base + '?' + new URLSearchParams({ date }),
          undefined,
          c,
        );
        assertOrganizationProfileContext(c);
        const result = list.parse(raw);
        if (
          result.organizationId !== c.scope.organizationId ||
          result.legalEntityId !== c.scope.legalEntityId ||
          result.periods.some((p) => p.startsOn > date || p.endsOn < date)
        )
          throw new Error();
        setData(result);
      }
    } catch (e) {
      if (sequence === gen.current) {
        setData(null);
        setSelected('');
        setReason('');
        setNotice(
          e instanceof ApiClientError && e.status === 403
            ? 'Access to the period changed.'
            : 'Reload the period to verify its current state.',
        );
      }
    } finally {
      if (sequence === gen.current) {
        inFlight.current = false;
        setBusy(false);
      }
    }
  };
  return (
    <section
      aria-label="Financial period controls"
      className="period-controls space-y-4 rounded-2xl border border-border-light bg-white p-4 shadow-sm sm:p-6"
    >
      <h2 className="text-lg font-bold">Financial period controls</h2>
      <p className="text-sm">Inspect the reporting date, then review the period and the effect of a change before confirming.</p>
      <fieldset disabled={busy} className="flex min-w-0 flex-wrap items-end gap-4">
        <label>
          Reporting date{' '}
          <input
            type="date"
            value={date}
            onChange={(e) => {
              clear();
              setDate(e.target.value);
            }}
          />
        </label>
        <button type="button" disabled={!date} onClick={() => void run()}>
          Inspect reporting periods
        </button>
        {data &&
          (data.periods.length === 0 ? (
            <p>No reporting periods cover this date.</p>
          ) : (
            <label>
              Reporting period{' '}
              <select
                aria-label="Reporting period"
                value={selected}
                onChange={(e) => {
                  setReview(null);
                  setSelected(e.target.value);
                  setReason('');
                  setNotice('');
                }}
              >
                <option value="">Choose a period</option>
                {data.periods.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.frequency} · {p.code} · {p.status}
                  </option>
                ))}
              </select>
            </label>
          ))}
        {current && (
          <p className="w-full rounded-lg bg-bg-secondary p-3 text-sm font-semibold text-heading">
            {current.name} · {current.startsOn} through {current.endsOn} · {current.status} · revision{' '}
            {current.revision}
          </p>
        )}
        {(canAct || canClose) && (
          <>
            {reopen && canAct && (
              <p className="w-full text-sm">{transitions.reopen.impact}</p>
            )}
            <label className="w-full">
              Financial transition reason{' '}
              <input value={reason} maxLength={1000} onChange={(e) => {
                setReview(null);
                setReason(e.target.value);
              }} />
            </label>
            {canAct && (
              <button
                type="button"
                disabled={reason.trim().length < 3}
                onClick={() => setReview(reopen ? 'reopen' : 'lock')}
              >
                {transitions[reopen ? 'reopen' : 'lock'].label}
              </button>
            )}
            {canClose && (
              <button type="button" className="period-close" disabled={reason.trim().length < 3} onClick={() => setReview('close')}>
                {transitions.close.label}
              </button>
            )}
          </>
        )}
      </fieldset>
      {review && current && data && (
        <dialog ref={dialog} aria-labelledby="period-review-title" aria-describedby="period-impact"
          onCancel={() => setReview(null)}
          className="m-auto max-h-[90dvh] w-[min(32rem,92vw)] space-y-4 overflow-auto rounded-2xl bg-white p-5 text-sm text-body shadow-xl backdrop:bg-slate-950/50">
          <h3 id="period-review-title" className="text-lg">{transitions[review].label}</h3>
          <p id="period-impact" className={review === 'close' ? 'font-semibold text-red-800' : ''}>
            {transitions[review].impact}
          </p>
          <dl className="space-y-3 rounded-xl bg-bg-secondary p-4">
            <div><dt>Organization / legal entity</dt><dd>{data.organizationId} / {data.legalEntityId}</dd></div>
            <div><dt>Reporting period</dt><dd>{current.code} · {current.name} · {current.frequency}</dd></div>
            <div><dt>Dates</dt><dd>{current.startsOn} through {current.endsOn}</dd></div>
            <div><dt>Revision {current.revision}</dt><dd>{current.status} → {transitions[review].target}</dd></div>
            <div><dt>Reason</dt><dd className="whitespace-pre-wrap">{reason.trim()}</dd></div>
          </dl>
          <div className="flex flex-wrap justify-end gap-3">
            <button type="button" className="period-cancel" onClick={() => setReview(null)}>Cancel</button>
            <button type="button" className={review === 'close' ? 'period-close' : ''}
              disabled={busy || !allowed(review) || reason.trim().length < 3}
              onClick={() => { setReview(null); void run(review); }}>
              {review === 'close' ? 'Confirm permanent closure' : review === 'lock' ? 'Confirm lock' : 'Confirm reopening'}
            </button>
          </div>
        </dialog>
      )}
      {busy && <p role="status">Checking the reporting period…</p>}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}
