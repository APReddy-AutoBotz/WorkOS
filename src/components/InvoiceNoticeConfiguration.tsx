import { useEffect, useRef, useState } from 'react';
import { ApiClientError } from '../services/apiClient';
import {
  captureRateContext,
  invoiceNoticeConfig,
  type NoticePolicy,
  type NoticePolicyCommand,
  type NoticeRoute,
  type NoticeRouteCommand,
} from '../services/invoiceNoticeConfig';
import { hasRatePermission, isRateContextCurrent, type RateContext } from '../services/rateCandidates';
type Choice = { id: string; label: string };
type Pending =
  | { kind: 'route'; command: NoticeRouteCommand }
  | { kind: 'policy'; command: NoticePolicyCommand };
export const InvoiceNoticeConfiguration = ({ choices }: { choices: Choice[] }) => {
  const [engagement, setEngagement] = useState(''),
    [policies, setPolicies] = useState<NoticePolicy[]>([]),
    [loaded, setLoaded] = useState(false),
    [routeLabel, setRouteLabel] = useState(''),
    [routeKind, setRouteKind] = useState<'INTERNAL_OUTBOX' | 'OPS_HTTPS'>('INTERNAL_OUTBOX'),
    [routeActive, setRouteActive] = useState(''),
    [routeReason, setRouteReason] = useState(''),
    [routeId, setRouteId] = useState(''),
    [savedRoute, setSavedRoute] = useState<NoticeRoute | null>(null),
    [financeUser, setFinanceUser] = useState(''),
    [financeRole, setFinanceRole] = useState(''),
    [adminUser, setAdminUser] = useState(''),
    [adminRole, setAdminRole] = useState(''),
    [effectiveFrom, setEffectiveFrom] = useState(''),
    [locale, setLocale] = useState(''),
    [successSubject, setSuccessSubject] = useState(''),
    [successBody, setSuccessBody] = useState(''),
    [failureSubject, setFailureSubject] = useState(''),
    [failureBody, setFailureBody] = useState(''),
    [completion, setCompletion] = useState(''),
    [policyReason, setPolicyReason] = useState(''),
    [busy, setBusy] = useState(false),
    [pending, setPending] = useState<Pending | null>(null),
    [notice, setNotice] = useState('');
  const feedback = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (notice && !busy) feedback.current?.focus();
  }, [notice, busy]);
  const mounted = useRef(false),
    generation = useRef(0),
    inFlight = useRef(false),
    context = useRef<RateContext | null>(null),
    canRoute = hasRatePermission('integrations.invoice_alert_routes.manage'),
    canPolicy = hasRatePermission('commercial.invoice_export.configure');
  const resetPolicyDraft = () => {
    setRouteId('');
    setFinanceUser('');
    setFinanceRole('');
    setAdminUser('');
    setAdminRole('');
    setEffectiveFrom('');
    setLocale('');
    setSuccessSubject('');
    setSuccessBody('');
    setFailureSubject('');
    setFailureBody('');
    setCompletion('');
    setPolicyReason('');
  };
  const clear = (message: string) => {
    ++generation.current;
    context.current = null;
    inFlight.current = false;
    setEngagement('');
    setPolicies([]);
    setLoaded(false);
    setRouteLabel('');
    setRouteKind('INTERNAL_OUTBOX');
    setRouteActive('');
    setRouteReason('');
    setSavedRoute(null);
    resetPolicyDraft();
    setPending(null);
    setBusy(false);
    setNotice(message);
  };
  useEffect(() => {
    mounted.current = true;
    const block = () =>
      clear('Account, role or scope changed. Unsent notification configuration was cleared.');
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
        else setNotice('The save could not be confirmed. Check the original receipt before making another change.');
      }
    } finally {
      if (mounted.current && generation.current === n) {
        inFlight.current = false;
        setBusy(false);
      }
    }
  };
  const load = () => {
    if (engagement)
      void run(async (c) => {
        setLoaded(false);
        setPolicies([]);
        try {
          const versions = await invoiceNoticeConfig.policies(engagement, c);
          setPolicies(versions);
          setLoaded(true);
        } catch (error) {
          if (!isRateContextCurrent(c)) throw error;
          setNotice('Policy history could not be verified. Load the policies again to continue.');
        }
      });
  };
  const execute = (op: Pending, receipt = false) =>
    void run(async (c) => {
      if (!receipt) setPending(op);
      try {
        if (op.kind === 'route') {
          const result = await invoiceNoticeConfig.route(op.command, c, receipt);
          setSavedRoute(result);
          setRouteId(result.active ? result.id : '');
          setRouteLabel('');
          setRouteActive('');
          setRouteReason('');
          setNotice(result.routeKind === 'OPS_HTTPS'
            ? 'Configured HTTPS receiver saved for invoice export alerts.'
            : 'Internal alert route configuration recorded.');
        } else {
          const result = await invoiceNoticeConfig.policy(op.command, c, receipt);
          if (result.sequence !== policies.length + 1) throw new Error('Policy version mismatch');
          resetPolicyDraft();
          setPolicies([]);
          setLoaded(false);
          setNotice('Prospective invoice notification policy recorded. Reload before another change.');
        }
        setPending(null);
      } catch (e) {
        if (!receipt && e instanceof ApiClientError && [400, 403, 409, 422].includes(e.status)) {
          setPending(null);
          if (op.kind === 'policy') {
            setLoaded(false);
            setPolicies([]);
          }
          setNotice('Configuration was refused. Reload before a deliberate new request.');
          return;
        }
        throw e;
      }
    });
  const routeReady = !!routeLabel.trim() && ['yes', 'no'].includes(routeActive) && routeReason.trim().length >= 3;
  const addRoute = () => {
    if (!routeReady) return;
    execute({
      kind: 'route',
      command: {
        requestId: crypto.randomUUID(),
        routeKey: crypto.randomUUID(),
        expectedLatestId: null,
        label: routeLabel.trim(),
        active: routeActive === 'yes',
        ...(routeKind === 'OPS_HTTPS' ? {routeKind} : {}),
        reason: routeReason.trim(),
      },
    });
  };
  const latest = policies.at(-1);
  const policyReady = loaded && engagement && effectiveFrom && ['yes', 'no'].includes(completion) &&
    [routeId, financeUser, financeRole, adminUser, adminRole, locale, successSubject, successBody,
      failureSubject, failureBody].every(value => value.trim()) && policyReason.trim().length >= 3;
  const addPolicy = () => {
    if (!policyReady) return;
    execute({
      kind: 'policy',
      command: {
        requestId: crypto.randomUUID(),
        expectedLatestId: latest?.id ?? null,
        effectiveFrom,
        definition: {
          entityType: 'InvoiceExport',
          engagementId: engagement,
          financeOwner: { userId: financeUser.trim(), role: financeRole.trim() },
          integrationAdmin: { userId: adminUser.trim(), role: adminRole.trim() },
          alertRouteId: routeId.trim(),
          locale: locale.trim(),
          templates: [
            { key: 'invoice_batch.export_failed', subject: failureSubject.trim(), body: failureBody.trim() },
            {
              key: 'invoice_batch.exported_or_billed_confirmed',
              subject: successSubject.trim(),
              body: successBody.trim(),
            },
          ],
          completionInApp: completion === 'yes',
        },
        reason: policyReason.trim(),
      },
    });
  };
  return (
    <section aria-label="Invoice notification configuration"
      className="invoice-notices my-4 min-w-0 space-y-5 rounded-2xl border border-border-light bg-white p-4 text-sm shadow-sm sm:p-6">
      <header>
        <h2 className="text-lg font-semibold text-heading">Invoice notification configuration</h2>
        <p className="mt-1 text-slate-600">
          Choose where failure alerts go and who receives updates for each engagement.
        </p>
      </header>
      {!canRoute && !canPolicy && <p role="status">Scoped configuration authority is required.</p>}
      {notice && <p ref={feedback} tabIndex={-1} role="status"
        className="scroll-mt-24 rounded-xl bg-bg-secondary p-3 text-heading focus-visible:outline-2">{notice}</p>}
      {pending && (
        <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4">
          <p>
            Original configuration request <strong className="select-all font-mono text-xs">{pending.command.requestId}</strong> may still be in flight.
            No write is retried automatically.
          </p>
          <button type="button" disabled={busy} onClick={() => execute(pending, true)}>
            Read original notification configuration receipt
          </button>
        </div>
      )}
      {canRoute && (
        <fieldset disabled={busy || !!pending} className="min-w-0 space-y-4 rounded-xl border border-border-light p-4">
          <legend className="px-1 text-base font-semibold text-heading">Register invoice alert route</legend>
          <p className="text-slate-600">Each save creates a route. HTTPS uses the receiver configured for this deployment.</p>
          <div className="grid min-w-0 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <label>
              Delivery route
              <select aria-label="Invoice alert delivery route" value={routeKind}
                onChange={(e) => setRouteKind(e.target.value === 'OPS_HTTPS' ? 'OPS_HTTPS' : 'INTERNAL_OUTBOX')}>
                <option value="INTERNAL_OUTBOX">Internal outbox</option>
                <option value="OPS_HTTPS">Configured HTTPS receiver</option>
              </select>
            </label>
            <label>
              Route label
              <input
                aria-label="Invoice alert route label"
                value={routeLabel}
                onChange={(e) => setRouteLabel(e.target.value)}
              />
            </label>
            <label>
              Route status
              <select
                aria-label="Invoice alert route active"
                value={routeActive}
                onChange={(e) => setRouteActive(e.target.value)}
              >
                <option value="">Choose</option>
                <option value="yes">Active</option>
                <option value="no">Inactive</option>
              </select>
            </label>
          </div>
          <div className="grid min-w-0 items-end gap-3 md:grid-cols-[minmax(0,1fr)_auto]">
            <label>
              Route reason
              <input
                aria-label="Invoice alert route reason"
                value={routeReason}
                onChange={(e) => setRouteReason(e.target.value)}
              />
            </label>
            <button type="button" disabled={!routeReady} onClick={addRoute}>
              Record invoice alert route
            </button>
          </div>
          {savedRoute && (
            <div className="space-y-1 rounded-lg bg-bg-secondary p-3">
              <p className="font-semibold text-heading">{savedRoute.label} · {savedRoute.active ? 'Active' : 'Inactive'}</p>
              <p>{savedRoute.routeKind === 'OPS_HTTPS' ? 'Configured HTTPS receiver' : 'Internal outbox'} · Route ID</p>
              <p className="select-all font-mono text-xs">{savedRoute.id}</p>
            </div>
          )}
        </fieldset>
      )}
      {canPolicy && (
        <fieldset disabled={busy || !!pending} className="min-w-0 space-y-4">
          <legend className="text-base font-semibold text-heading">Prospective notification policy</legend>
          <p className="text-slate-600">Switching engagements clears unsaved policy fields. Reloading the same engagement keeps your entries.</p>
          <div className="grid min-w-0 items-end gap-3 md:grid-cols-[minmax(0,1fr)_auto]">
            <label>
              Engagement
              <select
                aria-label="Invoice notice engagement"
                value={engagement}
                onChange={(e) => {
                  if (engagement) resetPolicyDraft();
                  setNotice('');
                  setEngagement(e.target.value);
                  setLoaded(false);
                  setPolicies([]);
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
            <button type="button" disabled={!engagement} onClick={load}>
              Load invoice notification policies
            </button>
          </div>
          {loaded && (
            <>
              <div className="rounded-lg bg-bg-secondary px-4 py-3 text-heading">
                {latest ? (
                  <>
                    <p className="font-semibold">Latest version {latest.sequence} · Effective from {latest.effectiveFrom} UTC</p>
                    <p className="mt-1 select-all font-mono text-xs">{latest.id}</p>
                  </>
                ) : <p>No policy recorded for this engagement.</p>}
              </div>
              <div className="grid min-w-0 gap-4 sm:grid-cols-2 xl:grid-cols-[2fr_1fr_1fr]">
                <label>
                  Alert route ID
                  <textarea rows={2} spellCheck={false} className="h-[4.5rem] resize-none py-2 font-mono sm:h-11"
                    aria-label="Invoice notice route ID"
                    value={routeId}
                    onChange={(e) => setRouteId(e.target.value)}
                  />
                </label>
                <label>
                  Effective from UTC
                  <input
                    aria-label="Invoice notice effective from"
                    type="date"
                    value={effectiveFrom}
                    onChange={(e) => setEffectiveFrom(e.target.value)}
                  />
                </label>
                <label>
                  Locale
                  <input
                    aria-label="Invoice notice locale"
                    value={locale}
                    onChange={(e) => setLocale(e.target.value)}
                  />
                </label>
              </div>
              <div className="grid min-w-0 gap-4 lg:grid-cols-2">
                <div className="grid min-w-0 gap-3 rounded-xl border border-border-light p-4">
                  <h3 className="font-semibold text-heading">Finance owner</h3>
                  <label>
                    User ID
                    <textarea rows={2} spellCheck={false} className="h-[4.5rem] resize-none py-2 font-mono sm:h-11"
                      aria-label="Invoice finance owner user ID"
                      value={financeUser}
                      onChange={(e) => setFinanceUser(e.target.value)}
                    />
                  </label>
                  <label>
                    Held role
                    <input
                      aria-label="Invoice finance owner role"
                      value={financeRole}
                      onChange={(e) => setFinanceRole(e.target.value)}
                    />
                  </label>
                </div>
                <div className="grid min-w-0 gap-3 rounded-xl border border-border-light p-4">
                  <h3 className="font-semibold text-heading">Integration administrator</h3>
                  <label>
                    User ID
                    <textarea rows={2} spellCheck={false} className="h-[4.5rem] resize-none py-2 font-mono sm:h-11"
                      aria-label="Invoice integration administrator user ID"
                      value={adminUser}
                      onChange={(e) => setAdminUser(e.target.value)}
                    />
                  </label>
                  <label>
                    Held role
                    <input
                      aria-label="Invoice integration administrator role"
                      value={adminRole}
                      onChange={(e) => setAdminRole(e.target.value)}
                    />
                  </label>
                </div>
              </div>
              <div>
                <h3 className="font-semibold text-heading">Message templates</h3>
                <p className="mt-1 text-slate-600">Use <code className="select-all">{'{{sourceRef}}'}</code> to insert the source reference.</p>
              </div>
              <div className="grid min-w-0 gap-4 lg:grid-cols-2">
                <div className="grid min-w-0 gap-3">
                  <label>
                    Export subject
                    <input
                      aria-label="Invoice export notice subject"
                      value={successSubject}
                      onChange={(e) => setSuccessSubject(e.target.value)}
                    />
                  </label>
                  <label>
                    Export body
                    <textarea rows={3} className="py-2"
                      aria-label="Invoice export notice body"
                      value={successBody}
                      onChange={(e) => setSuccessBody(e.target.value)}
                    />
                  </label>
                </div>
                <div className="grid min-w-0 gap-3">
                  <label>
                    Failure subject
                    <input
                      aria-label="Invoice failure notice subject"
                      value={failureSubject}
                      onChange={(e) => setFailureSubject(e.target.value)}
                    />
                  </label>
                  <label>
                    Failure body
                    <textarea rows={3} className="py-2"
                      aria-label="Invoice failure notice body"
                      value={failureBody}
                      onChange={(e) => setFailureBody(e.target.value)}
                    />
                  </label>
                </div>
              </div>
              <div className="grid min-w-0 gap-4 md:grid-cols-2">
                <label>
                  Informational in-app
                  <select
                    aria-label="Invoice informational in-app"
                    value={completion}
                    onChange={(e) => setCompletion(e.target.value)}
                  >
                    <option value="">Choose</option>
                    <option value="yes">Enabled, subject to preference</option>
                    <option value="no">Disabled by policy</option>
                  </select>
                </label>
                <label>
                  Policy reason
                  <input
                    aria-label="Invoice notice policy reason"
                    value={policyReason}
                    onChange={(e) => setPolicyReason(e.target.value)}
                  />
                </label>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-light pt-4">
                <p className="text-slate-600">
                  {policyReady ? 'Review recipients and templates before recording version ' + (policies.length + 1) + '.'
                    : 'Complete all fields and give a reason of at least three characters.'}
                </p>
                <button type="button" disabled={!policyReady} onClick={addPolicy}>
                  Record invoice notification policy
                </button>
              </div>
            </>
          )}
        </fieldset>
      )}
    </section>
  );
};
