import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { formatNativeAmount } from '../lib/format';
import { billingControlFailures } from '../services/billingControlFailures';
import { UnbatchedBillingAging } from './UnbatchedBillingAging';
import { reportExportKey } from '../services/invoiceWorkspacePermissions';
import { canViewInvoiceWorkspace, canReadChargeReport, canReadPortfolioSource, captureRateContext, invoiceDrafts, reconciliationGrants, type ChargeReportSource, type PortfolioCurrencyInput } from '../services/invoiceDrafts';
import { ApiClientError } from '../services/apiClient';
import { hasRatePermission, isRateContextCurrent, type RateContext } from '../services/rateCandidates';

type Report = Awaited<ReturnType<typeof invoiceDrafts.reconciliation>>;
type Choice = { id: string; label: string; source?: ChargeReportSource; selectionId?: string };
const billingSourceLabel = {
  time_and_materials:'Time and materials', milestone:'Accepted milestones', 'fixed-fee':'Fixed-fee installments',
  retainer:'Retainer periods', 'service-units':'Managed-service units', 'service-periods':'Managed-service periods',
};

const ControlTable = ({ label, children }: { label: string; children: ReactNode }) => (
  <div role="region" aria-label={label} tabIndex={0} className="overflow-x-auto rounded-lg border border-border-light">
    <table>{children}</table>
  </div>
);

const Evidence = ({ label, children }: { label: string; children: ReactNode }) => (
  <div>
    <dt className="font-semibold text-heading">{label}</dt>
    <dd className="font-mono text-xs leading-5">{children}</dd>
  </div>
);

const stateLabel = (value: string) => value.replaceAll('_', ' ').toLowerCase();

const reportDay = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
});
const reportTime = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  second: '2-digit', hourCycle: 'h23', timeZone: 'UTC',
});
const ReportTime = ({value}: {value: string}) =>
  <time dateTime={value} title={value}>{reportTime.format(new Date(value))} UTC</time>;

type ExportCheck = { requestId: string; recorded: boolean };

function ExportNotice({check, report}: {check: ExportCheck; report: 'Portfolio' | 'Engagement'}) {
  const notice = useRef<HTMLDivElement>(null);
  useEffect(() => { notice.current?.focus(); }, [check]);
  return (
    <div role="alert" tabIndex={-1} ref={notice} className="billing-issues min-w-0 space-y-1 focus:outline focus:outline-2">
      <strong>{report} export {check.recorded ? 'was already recorded.' : 'could not be confirmed.'}</strong>
      <p>Check audit history and reload this report before requesting another CSV.</p>
      <p>Search Audit Trail for this reference or share it with an authorized reviewer.</p>
      <code className="block select-all break-all text-xs">{check.requestId}</code>
    </div>
  );
}

function ExportReason({label, value, disabled, onChange}: {
  label: string;
  value: string;
  disabled: boolean;
  onChange: (reason: string) => void;
}) {
  const hint = useId();
  return (
    <label>
      {label}
      <span id={hint} className="mt-1 block text-xs font-normal">Enter at least 3 characters for the audit record.</span>
      <input
        aria-label={label}
        aria-describedby={hint}
        disabled={disabled}
        maxLength={1000}
        value={value}
        onChange={event => onChange(event.target.value)}
      />
    </label>
  );
}

type Portfolio = Awaited<ReturnType<typeof invoiceDrafts.portfolio>>;
function PortfolioBalances({report}: {report: Portfolio}) {
  if (!report.summary.length || report.exceptionCount) return null;
  return (
    <ul className="portfolio-balances" aria-label="Billing by source and currency">
      {report.summary.map(row => {
        const source = row.billingSource === 'both'
          ? 'Time and materials and accepted milestones' : billingSourceLabel[row.billingSource];
        const confirmed = report.controls.find(control =>
          ('billingSource' in control ? control.billingSource : report.source) === row.billingSource &&
          control.currency === row.currency &&
          (control.boundary === 'MANUALLY_CONFIRMED_LINE' || control.boundary === 'Confirmed line')
        )?.lineCount ?? 0;
        return (
          <li key={row.billingSource + '/' + row.currency}>
            <header className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <h4 className="font-semibold text-heading">{source} · {row.currency}</h4>
              <span className="text-xs">{confirmed} of {row.charges + row.credits} manually confirmed</span>
            </header>
            <dl>
              <div><dt>Gross charges · {row.charges}</dt><dd>{formatNativeAmount(row.currency, row.gross)}</dd></div>
              <div><dt>Credits · {row.credits}</dt><dd>{formatNativeAmount(row.currency, row.adjustments)}</dd></div>
              <div><dt>Net billing</dt><dd>{row.currency} {formatNativeAmount(row.currency, row.net)}</dd></div>
            </dl>
          </li>
        );
      })}
    </ul>
  );
}

export const BillingReconciliation = ({ choices, sectionId }: { choices: Choice[]; sectionId?: string }) => {
  const eligibilityHint = useId();
  const [engagement, setEngagement] = useState('');
  const selected=choices.find(choice=>(choice.selectionId ?? choice.id)===engagement);
  const chargeLabel=selected?.source==='fixed-fee'?'Fixed-fee':selected?.source==='retainer'?'Retainer':selected?.source==='service-units'?'Managed-service unit':'Managed-service period';
  const [report, setReport] = useState<Report | null>(null);
  const [balances,setBalances]=useState<Awaited<ReturnType<typeof invoiceDrafts.chargeReport>> | null>(null);
  const [message, setMessage] = useState<string | { reload: 'portfolio' | 'engagement' }>('');
  const portfolioButton = useRef<HTMLButtonElement>(null);
  const engagementButton = useRef<HTMLButtonElement>(null);
  const reload = typeof message === 'string' ? null : message.reload;
  const [reason, setReason] = useState('');
  const [portfolioReason, setPortfolioReason] = useState('');
  const [portfolioCheck, setPortfolioCheck] = useState<ExportCheck | null>(null);
  const [engagementCheck, setEngagementCheck] = useState<ExportCheck | null>(null);
  const [busy, setBusy] = useState(false);
  const [portfolio, setPortfolio] = useState<Portfolio | null>(null);
  const [start, setStart] = useState(''),
    [end, setEnd] = useState('');
  useEffect(() => {
    if (!busy && reload) {
      const button = reload === 'portfolio' ? portfolioButton : engagementButton;
      button.current?.focus();
    }
  }, [busy, reload]);
  const [source, setSource] = useState<Portfolio['source']>('time_and_materials');
  const [showBaseCurrency, setShowBaseCurrency] = useState(false);
  const [currencyInput, setCurrencyInput] = useState<PortfolioCurrencyInput>({
    fxRateOn: '', fxPrecision: '2', fxRounding: 'HALF_UP',
  });
  const canCompareCurrency = source === 'all' && hasRatePermission('settings.manage');
  const compareCurrency = canCompareCurrency && showBaseCurrency;
  const baseCurrency = canCompareCurrency ? portfolio?.baseCurrency : undefined;
  const changeCurrencyInput = (fields: Partial<PortfolioCurrencyInput>) => {
    setPortfolio(null);
    setCurrencyInput(value => ({...value, ...fields}));
  };
  const generation = useRef(0);
  const current = useRef<RateContext | null>(null);
  const clear = useCallback(() => {
    generation.current++;
    current.current = null;
    setPortfolio(null);
    setReport(null); setBalances(null);
    setReason('');
    setPortfolioReason('');
    setPortfolioCheck(null);
    setEngagementCheck(null);
    setShowBaseCurrency(false);
    setBusy(false);
    setMessage('Account, role or scope changed. Reload the report.');
  }, []);
  const clearReports = useCallback(() => {
    clear();
    setEngagement('');
    setMessage('Reports cleared. Check your active role and choose Refresh my access from the account menu.');
  }, [clear]);
  const reportFailure = (run: number, error: unknown, fallback: string) => {
    if (generation.current !== run) return;
    if (error instanceof ApiClientError && [401, 403, 404].includes(error.status)) {
      clearReports();
      if (error.status !== 404) window.dispatchEvent(new Event('workos:billing-report-access-denied'));
      return;
    }
    setMessage(fallback);
  };
  const reportContext = () => {
    if (current.current) {
      if (isRateContextCurrent(current.current)) return current.current;
      clear();
    }
    const context: RateContext | null = captureRateContext(() => current.current === context);
    current.current = context;
    return context;
  };
  useEffect(() => {
    const check = () => {
      if (current.current && !isRateContextCurrent(current.current)) clear();
    };
    window.addEventListener('workos:billing-register-access-denied', clearReports);
    window.addEventListener('workos:organization-scope-switch-requested', clear);
    window.addEventListener('workos:organization-scope-changed', clear);
    window.addEventListener('focus', check);
    window.addEventListener('storage', check);
    return () => {
      generation.current++;
      current.current = null;
      window.removeEventListener('workos:billing-register-access-denied', clearReports);
      window.removeEventListener('workos:organization-scope-switch-requested', clear);
      window.removeEventListener('workos:organization-scope-changed', clear);
      window.removeEventListener('focus', check);
      window.removeEventListener('storage', check);
    };
  }, [clear, clearReports]);
  const allowed = canViewInvoiceWorkspace('export');
  const loadPortfolio = async (agingAfter?: string) => {
    const context = reportContext();
    const run = ++generation.current;
    setPortfolio(null);
    setMessage('');
    if (!context) {
      setMessage('An active scope is required.');
      return;
    }
    setBusy(true);
    try {
      const value = await invoiceDrafts.portfolio(
        start, end, source, context, agingAfter, compareCurrency ? currencyInput : undefined,
      );
      if (generation.current === run) {
        setPortfolioCheck(null);
        setPortfolio(value);
      }
    } catch (error) {
      reportFailure(run, error, 'Portfolio reconciliation could not be confirmed. Check access and reload.');
    } finally {
      if (generation.current === run) setBusy(false);
    }
  };
  const load = async () => {
    const context = reportContext();
    const run = ++generation.current;
    if (!context || !engagement) {
      setReport(null); setBalances(null);
      setMessage('Choose an engagement and an active scope.');
      return;
    }
    setBusy(true);
    setReport(null); setBalances(null);
    setMessage('');
    try {
      if (selected?.source) {
        const rows=await invoiceDrafts.chargeReport(selected.id,context,selected.source);
        if (generation.current===run) setBalances(rows);
        return;
      }
      const result = await invoiceDrafts.reconciliation(engagement, context);
      if (generation.current === run) {
        setEngagementCheck(null);
        setReport(result);
      }
    } catch (error) {
      reportFailure(run, error, 'The scoped reconciliation could not be confirmed. Check access or report size and reload.');
    } finally {
      if (generation.current === run) setBusy(false);
    }
  };
  const exportReport = async (selected: Report | Portfolio, exportReason: string) => {
    const context = current.current,
      run = generation.current;
    if (!context || !isRateContextCurrent(context)) { clear(); return; }
    if (exportReason.trim().length < 3) return;
    setBusy(true);
    setMessage('');
    let requestId: string | undefined;
    try {
      requestId = crypto.randomUUID();
      const result = await invoiceDrafts.exportReconciliation(
        selected,
        requestId,
        exportReason.trim(),
        context,
      ).catch((error: unknown) => {
        if (error instanceof ApiClientError && error.status === 409 && error.code === 'BILLING_REPORT_STALE') return null;
        throw error;
      });
      if (generation.current !== run) return;
      if (result === null) {
        // Both reports can include the changed item. Keep the filters for a deliberate reload.
        setPortfolio(null);
        setReport(null);
        setBalances(null);
        setReason('');
        setPortfolioReason('');
        setMessage({reload: 'source' in selected ? 'portfolio' : 'engagement'});
        return;
      }
      const url = URL.createObjectURL(new Blob([result.csv], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `${result.version === 'workos.portfolio-reconciliation/1' ? 'portfolio' : result.version === 'workos.milestone-reconciliation/1' ? 'milestone' : 'tm'}-billing-reconciliation-${result.requestId}.csv`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMessage(`Report export recorded. Reference ${result.requestId}; SHA-256 ${result.sha256}.`);
    } catch (error) {
      if (generation.current !== run) return;
      if (!requestId || (error instanceof ApiClientError && [401, 403, 404].includes(error.status))) {
        reportFailure(run, error, 'Could not start the export. Reload the page and try again.');
        return;
      }
      if (!isRateContextCurrent(context)) { clear(); return; }
      const check = { requestId, recorded: error instanceof ApiClientError &&
        error.status === 409 && error.code === 'BILLING_REPORT_ALREADY_RECORDED' };
      if ('source' in selected) {
        setPortfolioReason('');
        setPortfolioCheck(check);
      } else {
        setReason('');
        setEngagementCheck(check);
      }
    } finally {
      if (generation.current === run) setBusy(false);
    }
  };
  return (
    <section id={sectionId} tabIndex={sectionId ? -1 : undefined} aria-label="Billing reconciliation" className="billing-review my-4 min-w-0 rounded-2xl border border-border-light bg-white text-sm shadow-sm">
      <header className="border-b border-border-light p-4 sm:p-6">
        <h2 className="mb-1 text-xl">Billing reconciliation</h2>
        <p>Check control totals across a portfolio or trace individual items by engagement. Amounts are shown in their native currency.</p>
      </header>
      {!allowed ? (
        <p role="status" className="p-4">Scoped invoice and export view access are required.</p>
      ) : (
        <>
          <div className="space-y-4 p-4 sm:p-6">
          <fieldset disabled={busy} className="min-w-0">
            <legend>Portfolio reconciliation</legend>
            <p id={eligibilityHint} className="mb-3">
              Choose the dates when items became eligible for billing. Work completed in one week can become eligible in a later week.
            </p>
            <div className="billing-fields">
            <label>
              Eligible from{' '}
              <input
                type="date"
                aria-describedby={eligibilityHint}
                value={start}
                onChange={(e) => {
                  setPortfolio(null);
                  setStart(e.target.value);
                }}
              />
            </label>
            <label>
              Eligible through{' '}
              <input
                type="date"
                aria-describedby={eligibilityHint}
                value={end}
                onChange={(e) => {
                  setPortfolio(null);
                  setEnd(e.target.value);
                }}
              />
            </label>
            <label>
              Portfolio sources{' '}
              <select
                value={source}
                onChange={(e) => {
                  setPortfolio(null);
                  setSource(e.target.value as Portfolio['source']);
                }}
              >
                {canReadPortfolioSource('all') && <option value="all">All billing sources</option>}
                {(Object.keys(reconciliationGrants) as ChargeReportSource[]).filter(canReadChargeReport).map(key=>
                  <option key={key} value={key}>{billingSourceLabel[key]}</option>)}
                <option value="time_and_materials">Time and materials</option>
                {hasRatePermission('commercial.milestone_billing.view') && (
                  <>
                    <option value="milestone">Accepted milestones</option>
                    <option value="both">Time and materials and accepted milestones</option>
                  </>
                )}
              </select>
            </label>
            </div>
            {start && end && start > end && (
              <p role="status" className="mt-2 text-red-800">Choose an end date on or after the start date.</p>
            )}
            {canCompareCurrency && (
              <label className="mt-3 flex min-h-11 items-center gap-2">
                <input type="checkbox" checked={showBaseCurrency} onChange={event => {
                  setPortfolio(null);
                  setShowBaseCurrency(event.target.checked);
                }} />{' '}
                Compare in organization base currency
              </label>
            )}
            {compareCurrency && (
              <div className="billing-fields rounded-lg bg-bg-secondary p-3">
                <label>FX rate date{' '}
                  <input type="date" value={currencyInput.fxRateOn}
                    onChange={event => changeCurrencyInput({fxRateOn: event.target.value})} />
                </label>
                <label>Decimal places{' '}
                  <select value={currencyInput.fxPrecision} onChange={event =>
                    changeCurrencyInput({fxPrecision: event.target.value as PortfolioCurrencyInput['fxPrecision']})}>
                    {['0', '1', '2', '3', '4'].map(value => <option key={value}>{value}</option>)}
                  </select>
                </label>
                <label>Rounding method{' '}
                  <select value={currencyInput.fxRounding} onChange={event =>
                    changeCurrencyInput({fxRounding: event.target.value as PortfolioCurrencyInput['fxRounding']})}>
                    <option value="HALF_UP">Half up</option>
                    <option value="HALF_EVEN">Half even</option>
                    <option value="DOWN">Toward zero</option>
                  </select>
                </label>
              </div>
            )}
            <button
              ref={portfolioButton}
              type="button"
              className="mt-4"
              disabled={!start || !end || start > end || (compareCurrency && !currencyInput.fxRateOn)}
              onClick={() => void loadPortfolio()}
            >
              Load portfolio reconciliation
            </button>
            {reload === 'portfolio' && (
              <p role="alert" className="billing-issues mt-3">
                Billing records changed. No CSV was downloaded. Reload the portfolio and review the new totals before exporting.
              </p>
            )}
          </fieldset>
          {portfolioCheck && <ExportNotice check={portfolioCheck} report="Portfolio" />}
          {portfolio && (!portfolio.baseCurrency || canCompareCurrency) && (
            <section aria-label="Portfolio reconciliation results" className="space-y-4">
              <h3>
                Portfolio reconciliation · {reportDay.format(new Date(portfolio.start))}
                {portfolio.start !== portfolio.end && <> to {reportDay.format(new Date(portfolio.end))}</>}
              </h3>
              <p className={portfolio.exceptionCount ? 'billing-issues' : 'billing-status'}>
                As of <ReportTime value={portfolio.asOf} />. Control exceptions: {portfolio.exceptionCount}.
              </p>
              {portfolio.source==='all' && <p>All six billing sources. Control totals are grouped by source and currency.</p>}
              <PortfolioBalances report={portfolio} />
              {baseCurrency && (
                <section aria-label="Organization base currency comparison" className="space-y-2">
                  <h4>Organization base currency comparison</h4>
                  <p>{baseCurrency.target ?? 'Base currency unconfigured'} · Rate date {baseCurrency.fxRateOn} ·{' '}
                    {baseCurrency.fxPrecision} decimal places ·{' '}
                    {{HALF_UP: 'Half up', HALF_EVEN: 'Half even', DOWN: 'Toward zero'}[baseCurrency.fxRounding]}</p>
                  {!baseCurrency.available && (
                    <p role="status">{baseCurrency.target
                      ? 'Add the required rates for ' + baseCurrency.missingCurrencies.join(', ') + ' to enable comparison and export.'
                      : 'Configure an organization base currency for the selected rate date.'}</p>
                  )}
                  {baseCurrency.rates.length > 0 && <details>
                    <summary>Rate evidence</summary>
                    <ul>{baseCurrency.rates.map(rate => (
                      <li key={rate.currency}>{rate.currency} to {baseCurrency.target} at {rate.rate}{' '}
                        {rate.rateId ? '· Revision ' + rate.revision + ' · ' + rate.sourceReference : '· Same currency'}
                      </li>
                    ))}</ul>
                  </details>}
                </section>
              )}
              <UnbatchedBillingAging dayFormat={reportDay} aging={portfolio.aging} choices={choices} busy={busy} load={loadPortfolio} />
              {portfolio.exceptionCount > 0 && (
                <p>Ask the finance owner to inspect the affected engagements for this source and date range before exporting.</p>
              )}
              {portfolio.controls.length === 0 ? (
                <p role="status">
                  No visible items became eligible in this period. Check the selected sources and dates.
                  {portfolio.source === 'time_and_materials' && ' For an individual item, check its eligibility date under Engagement reconciliation below.'}
                </p>
              ) : (
                <details className="portfolio-evidence" open={portfolio.exceptionCount > 0}>
                  <summary>Control totals and register states</summary>
                  <p className="mb-3">Reserved items belong to an invoice batch. Manual confirmation records billing, not payment.</p>
                  <div className="portfolio-controls">
                    <label className="portfolio-wide">
                      <input type="checkbox" /> Use wide table
                    </label>
                    <dl aria-label="Portfolio billing control totals" className="portfolio-compact">
                      {portfolio.controls.map((row, index) => {
                        const source = 'billingSource' in row ? row.billingSource : null;
                        return (
                          <div key={`${source}/${row.currency}/${row.boundary}`}>
                            <dt>
                              {source && <span>{billingSourceLabel[source]}</span>}
                              {stateLabel(row.boundary)}
                            </dt>
                            <dd>
                              <strong>{row.currency} {formatNativeAmount(row.currency, row.amount)}</strong>
                              {baseCurrency?.available && (
                                <span>{baseCurrency.target} equivalent {baseCurrency.controls[index]}</span>
                              )}
                              <span>Observed records {row.lineCount}</span>
                              {'expected' in row && <span>Expected records {row.expected}</span>}
                              {'exceptions' in row && <span>Exceptions {row.exceptions}</span>}
                            </dd>
                          </div>
                        );
                      })}
                    </dl>
                    <ControlTable label="Portfolio control table">
                      <caption>Portfolio billing control totals</caption>
                      <thead>
                        <tr>
                          {portfolio.source==='all' && <th>Billing source</th>}
                          <th>Currency</th>
                          <th>Boundary</th>
                          {(portfolio.source==='all' || portfolio.source in reconciliationGrants) && <th>Expected records</th>}
                          <th>Observed records</th>
                          <th>Amount</th>
                          {baseCurrency?.available && <th>{baseCurrency.target} equivalent</th>}
                          {(portfolio.source==='all' || portfolio.source in reconciliationGrants) && <th>Exceptions</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {portfolio.controls.map((x, index) => {
                          const billingSource = 'billingSource' in x ? x.billingSource : null;
                          return <tr key={`${billingSource}/${x.currency}/${x.boundary}`}>
                            {billingSource && <td>{billingSourceLabel[billingSource]}</td>}
                            <td>{x.currency}</td>
                            <th scope="row">{stateLabel(x.boundary)}</th>
                            {'expected' in x ? <td>{x.expected}</td> : billingSource && <td>—</td>}
                            <td>{x.lineCount}</td>
                            <td>{formatNativeAmount(x.currency, x.amount)}</td>
                            {baseCurrency?.available && <td>{baseCurrency.controls[index]}</td>}
                            {'exceptions' in x ? <td>{x.exceptions}</td> : billingSource && <td>—</td>}
                          </tr>;
                        })}
                      </tbody>
                    </ControlTable>
                  </div>
                  {portfolio.totals.length > 0 && (
                    <ul aria-label="Portfolio register states" className="billing-totals">
                      {portfolio.totals.map((x, index) => {
                        const billingSource = 'billingSource' in x ? x.billingSource : null;
                        return <li key={`${billingSource}/${x.currency}/${x.status}`}>
                          <strong>{x.currency} {formatNativeAmount(x.currency, x.amount)}</strong>
                          {billingSource && `${billingSourceLabel[billingSource]} · `}{x.status === 'OCCUPIED' ? 'reserved in a batch' : stateLabel(x.status)} · {x.lineCount} {x.lineCount === 1 ? 'item' : 'items'}
                          {baseCurrency?.available && <span className="block">{baseCurrency.target} equivalent {baseCurrency.totals[index]}</span>}
                        </li>;
                      })}
                    </ul>
                  )}
                </details>
              )}
              {hasRatePermission(reportExportKey) && (
                <div className="billing-actions">
                  <ExportReason label="Portfolio export reason" value={portfolioReason} disabled={busy || !!portfolioCheck} onChange={setPortfolioReason} />
                  <button
                    type="button"
                    disabled={busy || !!portfolioCheck || portfolioReason.trim().length < 3 || portfolio.exceptionCount > 0 ||
                      (baseCurrency !== undefined && !baseCurrency.available)}
                    onClick={() => void exportReport(portfolio, portfolioReason)}
                  >
                    Download audited portfolio CSV
                  </button>
                </div>
              )}
            </section>
          )}
          </div>
          <div className="space-y-4 border-t border-border-light p-4 sm:p-6">
          <h3>Engagement reconciliation</h3>
          <div className="billing-actions">
          <label>
            Reconciliation engagement{' '}
            <select
              aria-label="Reconciliation engagement"
              value={engagement}
              disabled={busy}
              onChange={(e) => {
                generation.current++;
                setEngagement(e.target.value);
                setReport(null); setBalances(null);
                setReason('');
                setMessage('');
              }}
            >
              <option value="">Choose an engagement</option>
              {choices.map((c) => (
                <option key={c.selectionId ?? c.id} value={c.selectionId ?? c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <button ref={engagementButton} type="button" disabled={busy || !engagement} onClick={() => void load()}>
            Load billing reconciliation
          </button>
          </div>
          {engagementCheck && <ExportNotice check={engagementCheck} report="Engagement" />}
          {reload === 'engagement' && (
            <p role="alert" className="billing-issues">
              Billing records changed. No CSV was downloaded. Reload the engagement and review the new totals before exporting.
            </p>
          )}
          {balances && selected?.source && canReadChargeReport(selected.source) && <section aria-label={chargeLabel+' billing balances'} className="space-y-4">
            <h3>Registered {selected.source==='fixed-fee'?'installments':'charges'} and credits</h3>
            {balances.balances.length ? (
              <div className="portfolio-controls">
                <label className="portfolio-wide">
                  <input type="checkbox" /> Use wide balance table
                </label>
                <dl aria-label="Register balances" className="portfolio-compact">
                  {balances.balances.map(row => (
                    <div key={row.currency + row.status}>
                      <dt>
                        {row.status}
                        <span>{selected.source === 'fixed-fee' ? 'Installments' : 'Charges'} {row.charges}</span>
                        <span>Credits {row.credits}</span>
                      </dt>
                      <dd>
                        <span>Net amount</span>
                        <strong>{row.currency} {formatNativeAmount(row.currency, row.net)}</strong>
                        <span>Gross {formatNativeAmount(row.currency, row.gross)}</span>
                        <span>Credit amount {formatNativeAmount(row.currency, row.adjustments)}</span>
                      </dd>
                    </div>
                  ))}
                </dl>
                <ControlTable label="Register balance table">
                  <caption>Current register balances by currency and billing state</caption>
                  <thead><tr>{['Currency','State',selected.source==='fixed-fee'?'Installments':'Charges','Credits','Gross charges','Credit amount','Net amount'].map(label=><th key={label} scope="col">{label}</th>)}</tr></thead>
                  <tbody>{balances.balances.map(row=><tr key={row.currency+row.status}>
                    <td>{row.currency}</td><td>{row.status}</td><td>{row.charges}</td><td>{row.credits}</td>
                    <td>{formatNativeAmount(row.currency, row.gross)}</td>
                    <td>{formatNativeAmount(row.currency, row.adjustments)}</td>
                    <td>{formatNativeAmount(row.currency, row.net)}</td>
                  </tr>)}</tbody>
                </ControlTable>
              </div>
            ) : <p>No registered charges or credits for this engagement.</p>}
            {balances.controls.length > 0 && (
              <div className="portfolio-controls">
                <label className="portfolio-wide">
                  <input type="checkbox" /> Use wide engagement control table
                </label>
                <dl aria-label={chargeLabel + ' reconciliation controls'} className="portfolio-compact">
                  {balances.controls.map(row => (
                    <div key={row.currency + row.boundary}>
                      <dt>
                        {row.boundary}
                        <span>Exceptions {row.exceptions}</span>
                      </dt>
                      <dd>
                        <strong>{row.currency} {formatNativeAmount(row.currency, row.amount)}</strong>
                        <span>Observed records {row.observed}</span>
                        <span>Expected records {row.expected}</span>
                      </dd>
                    </div>
                  ))}
                </dl>
                <ControlTable label="Engagement control table">
                  <caption>{chargeLabel} reconciliation controls by currency</caption>
                  <thead><tr>{['Currency','Boundary','Expected records','Observed records','Net amount','Exceptions'].map(label=><th key={label} scope="col">{label}</th>)}</tr></thead>
                  <tbody>{balances.controls.map(row=><tr key={row.currency+row.boundary}>
                    <td>{row.currency}</td><td>{row.boundary}</td><td>{row.expected}</td><td>{row.observed}</td>
                    <td>{formatNativeAmount(row.currency, row.amount)}</td><td>{row.exceptions}</td>
                  </tr>)}</tbody>
                </ControlTable>
              </div>
            )}
          </section>}
          {report && (
            <div className="space-y-3">
              <p className={report.exceptionCount ? 'billing-issues' : 'billing-status'}>
                As of <ReportTime value={report.asOf} />. Control exceptions: {report.exceptionCount}.
              </p>
              <h3>Visible control totals</h3>
              <ul aria-label="Visible control totals" className="billing-totals">
                {report.totals.map((t) => (
                  <li key={t.currency + ':' + t.status}>
                    <strong>{t.currency} {formatNativeAmount(t.currency, t.amount)}</strong>
                    {stateLabel(t.status)} · {t.lineCount} {t.lineCount === 1 ? 'item' : 'items'}
                  </li>
                ))}
              </ul>
              <h3>Reconciliation boundaries</h3>
              <p>Historical released lines are separate from current occupancy.</p>
              <ul aria-label="Reconciliation boundaries" className="billing-totals billing-boundaries">
                {report.controls.map((t) => (
                  <li key={t.currency + ':' + t.boundary}>
                    <span className="block font-semibold text-primary-strong">{stateLabel(t.boundary)}</span>
                    <strong>{t.currency} {formatNativeAmount(t.currency, t.amount)}</strong>
                    {t.lineCount} {t.lineCount === 1 ? 'line' : 'lines'}
                  </li>
                ))}
              </ul>
              {report.missingEvents.map((event) => (
                <p key={event.eventId}>
                  Eligibility event {event.eventId} has no register item.
                  Ask the finance owner to compare the source eligibility and approved-unbilled register.
                </p>
              ))}
              {hasRatePermission(reportExportKey) && (
                <div className="billing-actions">
                  <ExportReason label="Report export reason" value={reason} disabled={busy || !!engagementCheck} onChange={setReason} />
                  <button
                    type="button"
                    disabled={busy || !!engagementCheck || reason.trim().length < 3 || report.exceptionCount > 0}
                    onClick={() => void exportReport(report, reason)}
                  >
                    Download audited reconciliation CSV
                  </button>
                </div>
              )}
              <h3>Item lineage</h3>
              <ul className="billing-lineage">
                {report.items.map((item) => (
                  <li key={item.itemId}>
                    <p><strong>{item.currency} {formatNativeAmount(item.currency, item.amount)}</strong> · {stateLabel(item.status)}</p>
                    <dl>
                      <Evidence label="Register item">{item.itemId} v{item.itemVersion}</Evidence>
                      <Evidence label="Eligibility date"><time dateTime={item.eligibleOn}>{item.eligibleOn}</time></Evidence>
                      <Evidence label="Eligibility event">{item.eventId} v{item.eventVersion}</Evidence>
                      <Evidence label="Source">{'milestoneId' in item ? item.milestoneId ?? item.snapshotId : item.snapshotId}</Evidence>
                      <Evidence label="Eligibility approval">{item.eligibilityApprovalId}</Evidence>
                      <Evidence label="Decision">{item.eligibilityDecisionId}</Evidence>
                      {item.batchId && <>
                        <Evidence label="Batch">{item.batchId} ({item.batchState})</Evidence>
                        <Evidence label="Invoice line">{item.lineId}</Evidence>
                        <Evidence label="Acquisition request">{item.acquisitionRequestId}</Evidence>
                        <Evidence label="Operation">{item.acquisitionOperationId}</Evidence>
                      </>}
                      {item.artifactId && <>
                        <Evidence label="Retained export">{item.artifactId}</Evidence>
                        <Evidence label="SHA-256">{item.artifactHash}</Evidence>
                      </>}
                      {item.confirmationId && <Evidence label="Manual confirmation">{item.confirmationId}</Evidence>}
                      {item.history.length > 0 && (
                        <Evidence label="Historical lines">
                          <ul>{item.history.map(line => (
                            <li key={line.lineId}>{line.lineId} in batch {line.batchId} ({line.batchState})</li>
                          ))}</ul>
                        </Evidence>
                      )}
                    </dl>
                    {!item.controlOk && (
                      <div className="billing-issues">
                        <strong>Control exception</strong>
                        <p>Ask the finance owner to reconcile the retained evidence before exporting.</p>
                        <ul aria-label="Failed billing controls">
                          {billingControlFailures(item, report.version === 'workos.milestone-reconciliation/1').map(issue => (
                            <li key={issue.code}>
                              <strong>{issue.reason}.</strong> {issue.action}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              {report.items.length === 0 && <p>No visible items.</p>}
            </div>
          )}
          </div>
          {typeof message === 'string' && message && <p role="status" className="billing-status m-4">{message}</p>}
        </>
      )}
    </section>
  );
};
