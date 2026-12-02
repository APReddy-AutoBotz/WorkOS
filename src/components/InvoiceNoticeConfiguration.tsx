import { useEffect, useRef, useState } from 'react';
import { ApiClientError } from '../services/apiClient';
import {
  captureRateContext,
  invoiceNoticeConfig,
  type NoticePolicy,
  type NoticePolicyCommand,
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
  const mounted = useRef(false),
    generation = useRef(0),
    inFlight = useRef(false),
    context = useRef<RateContext | null>(null),
    canRoute = hasRatePermission('integrations.invoice_alert_routes.manage'),
    canPolicy = hasRatePermission('commercial.invoice_export.configure');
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
      if (mounted.current && generation.current === n)
        setNotice(
          'The operation could not be confirmed. Read the original receipt if offered; otherwise reload.',
        );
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
        setPolicies(await invoiceNoticeConfig.policies(engagement, c));
        setLoaded(true);
      });
  };
  const execute = (op: Pending, receipt = false) =>
    void run(async (c) => {
      if (!receipt) setPending(op);
      try {
        if (op.kind === 'route') {
          const result = await invoiceNoticeConfig.route(op.command, c, receipt);
          setRouteId(result.id);
          setNotice(result.routeKind === 'OPS_HTTPS'
            ? 'Configured HTTPS receiver saved for invoice export alerts.'
            : 'Internal alert route configuration recorded. No external delivery is enabled.');
        } else {
          await invoiceNoticeConfig.policy(op.command, c, receipt);
          setLoaded(false);
          setNotice('Prospective invoice notification policy recorded. Reload before another change.');
        }
        setPending(null);
      } catch (e) {
        if (!receipt && e instanceof ApiClientError && [400, 403, 409, 422].includes(e.status)) {
          setPending(null);
          setNotice('Configuration was refused. Reload before a deliberate new request.');
          return;
        }
        throw e;
      }
    });
  const addRoute = () => {
    if (!routeLabel.trim() || !['yes', 'no'].includes(routeActive) || routeReason.trim().length < 3) return;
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
  const addPolicy = () => {
    if (
      !loaded ||
      !engagement ||
      !routeId ||
      !financeUser ||
      !financeRole ||
      !adminUser ||
      !adminRole ||
      !effectiveFrom ||
      !locale ||
      !successSubject.trim() ||
      !successBody.trim() ||
      !failureSubject.trim() ||
      !failureBody.trim() ||
      !['yes', 'no'].includes(completion) ||
      policyReason.trim().length < 3
    )
      return;
    const latest = [...policies].sort((a, b) => b.sequence - a.sequence)[0] ?? null;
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
    <section aria-label="Invoice notification configuration" className="my-4 space-y-3 rounded-xl border p-4">
      <h2>Invoice notification configuration</h2>
      <p>
        Select the finance owner, integration administrator and alert route. Templates can use {'{{sourceRef}}'}.
        An HTTPS route uses the receiver configured for this deployment.
      </p>
      {!canRoute && !canPolicy ? <p role="status">Scoped configuration authority is required.</p> : null}
      {notice && <p role="status">{notice}</p>}
      {pending && (
        <div>
          <p>
            Original configuration request {pending.command.requestId} may still be in flight. No write is
            retried automatically.
          </p>
          <button type="button" disabled={busy} onClick={() => execute(pending, true)}>
            Read original notification configuration receipt
          </button>
        </div>
      )}
      {canRoute && (
        <fieldset disabled={busy || !!pending}>
          <legend>Register invoice alert route</legend>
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
            Route active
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
          <label>
            Route reason
            <input
              aria-label="Invoice alert route reason"
              value={routeReason}
              onChange={(e) => setRouteReason(e.target.value)}
            />
          </label>
          <button type="button" onClick={addRoute}>
            Record invoice alert route
          </button>
        </fieldset>
      )}
      {canPolicy && (
        <fieldset disabled={busy || !!pending}>
          <legend>Prospective notification policy</legend>
          <label>
            Engagement
            <select
              aria-label="Invoice notice engagement"
              value={engagement}
              onChange={(e) => {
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
          {loaded && (
            <>
              <p>
                Current latest policy:{' '}
                {policies.length ? [...policies].sort((a, b) => b.sequence - a.sequence)[0].id : 'None'}.
              </p>
              <label>
                Alert route ID
                <input
                  aria-label="Invoice notice route ID"
                  value={routeId}
                  onChange={(e) => setRouteId(e.target.value)}
                />
              </label>
              <label>
                Finance owner user ID
                <input
                  aria-label="Invoice finance owner user ID"
                  value={financeUser}
                  onChange={(e) => setFinanceUser(e.target.value)}
                />
              </label>
              <label>
                Finance owner held role
                <input
                  aria-label="Invoice finance owner role"
                  value={financeRole}
                  onChange={(e) => setFinanceRole(e.target.value)}
                />
              </label>
              <label>
                Integration administrator user ID
                <input
                  aria-label="Invoice integration administrator user ID"
                  value={adminUser}
                  onChange={(e) => setAdminUser(e.target.value)}
                />
              </label>
              <label>
                Integration administrator held role
                <input
                  aria-label="Invoice integration administrator role"
                  value={adminRole}
                  onChange={(e) => setAdminRole(e.target.value)}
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
                <textarea
                  aria-label="Invoice export notice body"
                  value={successBody}
                  onChange={(e) => setSuccessBody(e.target.value)}
                />
              </label>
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
                <textarea
                  aria-label="Invoice failure notice body"
                  value={failureBody}
                  onChange={(e) => setFailureBody(e.target.value)}
                />
              </label>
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
              <button type="button" onClick={addPolicy}>
                Record invoice notification policy
              </button>
            </>
          )}
        </fieldset>
      )}
    </section>
  );
};
