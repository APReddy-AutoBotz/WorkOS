import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, BarChart3, Loader2, PieChart, RefreshCw, TrendingUp } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { TerminologyRevision } from '../config/RuntimeTerminology';
import { termPlural } from '../config/terminology';
import { captureRateContext, isRateContextCurrent, type RateContext } from '../services/rateCandidates';
import { WeeklyActualExport } from '../components/WeeklyActualExport';
import { WeeklyActualRoster } from '../components/WeeklyActualRoster';
import { Card } from '../components/ui/Card';
import { utilizationReportService } from '../services/api';
import { ApiClientError, resetBackendCheck } from '../services/apiClient';
import type { UtilizationReport } from '../types';
import { formatPercent } from '../lib/format';
import { cn } from '../lib/utils';

type ReportLens = 'planned' | 'actual' | 'forecast';

const reportLenses: Array<{
  id: ReportLens;
  title: string;
  path: string;
  icon: typeof BarChart3;
  badge: string;
  metricLabel: string;
  exceptionLabel: string;
}> = [
  {
    id: 'planned',
    title: 'Planned',
    path: '/utilization/planned',
    icon: BarChart3,
    badge: 'Allocation',
    metricLabel: 'Avg planned',
    exceptionLabel: 'Overloaded',
  },
  {
    id: 'actual',
    title: 'Current',
    path: '/utilization/actual',
    icon: PieChart,
    badge: 'Weekly actual',
    metricLabel: 'Avg actual',
    exceptionLabel: 'Under / bench',
  },
  {
    id: 'forecast',
    title: 'Forecast',
    path: '/utilization/forecast',
    icon: TrendingUp,
    badge: 'Outlook',
    metricLabel: 'Projected avg',
    exceptionLabel: 'Future pressure',
  },
];

function approvedWeekRange(report: UtilizationReport) {
  if (!report.summary.actualWorkerCount || !(report.expectedWeeklyHours > 0)) return null;
  let first = '';
  let last = '';
  for (const {latestApprovedWeek: week} of [...report.rows, ...(report.unavailablePlans ?? [])]) {
    if (!week) continue;
    if (!first || week < first) first = week;
    if (week > last) last = week;
  }
  if (!first) return null;
  return first === last ? `Approved week ending ${last}` : `Approved week endings from ${first} to ${last}`;
}

const getPrimaryMetric = (lens: ReportLens, report?: UtilizationReport) => {
  if (!report || report.summary.rows === 0) return '--';
  if (lens === 'actual') return report.summary.averageActual == null ? 'Unavailable' : formatPercent(report.summary.averageActual);
  return report.summary.averagePlanned === null ? 'Unavailable' : formatPercent(report.summary.averagePlanned);
};

const getExceptionCount = (lens: ReportLens, report?: UtilizationReport) => {
  if (!report || report.summary.rows === 0) return '--';
  if (lens === 'actual') return report.summary.actualWorkerCount ? report.summary.actualBelowThreshold : 'Unavailable';
  return report.summary.overloaded;
};

type OverviewStatus = 'loading' | 'ready' | 'access' | 'unavailable' | 'error' | 'changed' | 'denied';
type OverviewResult = { status: OverviewStatus; context?: RateContext | null; reports: Partial<Record<ReportLens, UtilizationReport>> };

// Keep successful reports, normalizers and calculations on their existing service path.
export const readUtilizationOverview = async () => {
  // A retry must recheck availability after an earlier cached health failure.
  resetBackendCheck();
  const [planned, actual, forecast] = await Promise.all([
    utilizationReportService.getPlanned(),
    utilizationReportService.getActual(),
    utilizationReportService.getForecast(3),
  ]);
  if (!planned || !actual || !forecast) throw new TypeError('Report response unavailable');
  return { planned, actual, forecast };
};

export const UtilizationOverviewStatus = ({ status, retry }: {status: OverviewStatus; retry: () => void}) => {
  if (status === 'ready') return null;
  if (status === 'changed' || status === 'denied') return (
    <p id="weekly-refresh-reason" role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-heading">
      {status === 'changed' ? 'Weekly actuals changed.' : 'Access to the weekly report could not be confirmed.'}
      {' '}No file was downloaded. Refresh to review the current reports.
    </p>
  );
  if (status === 'loading') return (
    <div role="status" className="flex items-center justify-center gap-3 rounded-2xl border border-border-light bg-white p-8">
      <Loader2 aria-hidden="true" className="animate-spin text-primary" size={24} />
      <p className="text-sm font-bold text-heading">Loading utilization reports…</p>
    </div>
  );
  const message = status === 'access' ? 'Access to utilization reports could not be confirmed.'
    : status === 'unavailable' ? 'Utilization reports are unavailable.'
    : 'Utilization reports could not be loaded.';
  return (
    <div role="alert" className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50 p-5 text-heading">
      <p className="text-sm font-bold">{message}</p>
      <p className="text-sm">{status === 'access'
        ? 'Check your sign-in and report access, then retry.'
        : 'Check your connection and retry. If the problem continues, contact your administrator.'}</p>
      <button type="button" onClick={retry} className="btn-secondary px-4 py-2 text-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
        Retry utilization reports
      </button>
    </div>
  );
};

export const UtilizationReports = () => {
  useContext(TerminologyRevision);
  const { search } = useLocation();
  const requested = new URLSearchParams(search).get('lens');
  const initialLens = reportLenses.find(lens => lens.id === requested)?.id ?? 'planned';
  const [selectedLens, setSelectedLens] = useState<ReportLens>(initialLens);
  useEffect(() => { setSelectedLens(initialLens); }, [initialLens]);
  const [result, setResult] = useState<OverviewResult>({ status: 'loading', reports: {} });
  const requestVersion = useRef(0);
  const mounted = useRef(false);
  const loadReports = useCallback(() => {
    const request = ++requestVersion.current;
    setResult({ status: 'loading', reports: {} });
    const current = () => mounted.current && request === requestVersion.current;
    const context = captureRateContext(current);
    void Promise.resolve().then(() => current() ? readUtilizationOverview() : null).then(reports => {
      if (!current() || !reports) return;
      if (context && !isRateContextCurrent(context)) {
        setResult({ status: 'access', reports: {} });
        return;
      }
      setResult({ status: 'ready', reports, context });
    }).catch(error => {
      if (!current()) return;
      const status = error instanceof ApiClientError
        ? [401, 403].includes(error.status) ? 'access'
          : [404, 502, 503, 504].includes(error.status) ? 'unavailable' : 'error'
        : 'error';
      setResult({ status, reports: {} });
    });
  }, []);

  useEffect(() => {
    mounted.current = true;
    loadReports();
    const invalidate = () => {
      requestVersion.current += 1;
      setResult({status: 'loading', reports: {}});
    };
    window.addEventListener('workos:organization-scope-switch-requested', invalidate);
    window.addEventListener('workos:organization-scope-changed', loadReports);
    return () => {
      mounted.current = false;
      requestVersion.current += 1;
      window.removeEventListener('workos:organization-scope-switch-requested', invalidate);
      window.removeEventListener('workos:organization-scope-changed', loadReports);
    };
  }, [loadReports]);

  const { reports, status } = result;
  const refreshButton = useRef<HTMLButtonElement>(null);
  const needsRefresh = status === 'changed' || status === 'denied';
  useEffect(() => {
    if (needsRefresh) refreshButton.current?.focus();
  }, [needsRefresh]);
  const selectedReport = status === 'ready' ? reports[selectedLens] : undefined;
  const selectedConfig = reportLenses.find(report => report.id === selectedLens) || reportLenses[0];
  const weekRange = useMemo(() => selectedReport && approvedWeekRange(selectedReport), [selectedReport]);
  const exceptionRows = useMemo(() => {
    if (!selectedReport) return [];
    if (selectedLens === 'actual') {
      return [...selectedReport.rows,...(selectedReport.unavailablePlans ?? [])]
        .filter(row => row.latestApprovedWeek && selectedReport.expectedWeeklyHours > 0 &&
          (row.actualUtilization < selectedReport.thresholds.low || row.actualUtilization <= selectedReport.thresholds.bench))
        .sort((a, b) => a.actualUtilization - b.actualUtilization)
        .slice(0, 5)
        .map(row => ({ ...row, value: row.actualUtilization }));
    }
    return selectedReport.rows
      .filter(row => row.plannedUtilization > selectedReport.thresholds.high)
      .sort((a, b) => b.plannedUtilization - a.plannedUtilization)
      .slice(0, 5)
      .map(row => ({ ...row, value: row.plannedUtilization }));
  }, [selectedLens, selectedReport]);

  return (
    <div className="utilization-overview space-y-5 pb-12 tabular-nums [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Utilization Reports</h1>
          <p className="mt-1 text-sm">Compare planned load, approved weekly work and the three-month forecast.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button ref={refreshButton} type="button" onClick={loadReports} aria-label="Refresh utilization reports"
            aria-describedby={needsRefresh ? 'weekly-refresh-reason' : undefined}
            className="btn-secondary inline-flex min-h-11 items-center gap-2 text-sm">
            <RefreshCw aria-hidden="true" size={14} /> Refresh
          </button>
          {selectedLens === 'actual' && selectedReport && selectedReport.summary.rows > 0
            ? <button type="button" onClick={() => {
                const roster = document.getElementById('weekly-workers');
                roster?.focus({preventScroll:true});
                roster?.scrollIntoView({block:'start'});
              }} className="inline-flex min-h-11 items-center rounded-lg bg-slate-dark px-4 py-2 text-sm font-semibold text-white hover:brightness-110">
                View workers
              </button>
            : <Link to={selectedConfig.path} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-slate-dark px-4 py-2 text-sm font-semibold text-white hover:brightness-110">
                Open {selectedConfig.title} <ArrowUpRight aria-hidden="true" size={16} />
              </Link>}
        </div>
      </div>

      <UtilizationOverviewStatus status={status} retry={loadReports} />

      {status === 'ready' && <div className="grid gap-3 md:grid-cols-3" role="group" aria-label="Choose a utilization report">
        {reportLenses.map(report => {
          const Icon = report.icon;
          const data = reports[report.id];
          const isSelected = selectedLens === report.id;
          return (
            <button
              key={report.id}
              type="button"
              aria-pressed={isSelected}
              onClick={() => setSelectedLens(report.id)}
              className={cn(
                'min-w-0 rounded-xl border bg-white p-4 text-left shadow-sm transition-colors hover:border-heading focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-heading xl:p-5',
                isSelected ? 'border-primary ring-1 ring-primary' : 'border-border-light'
              )}
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className={cn('grid size-8 place-items-center rounded-lg', isSelected ? 'bg-primary text-white' : 'bg-bg-secondary text-heading')}>
                  <Icon size={17} aria-hidden="true" />
                </span>
                <h2 className="text-base font-semibold">{report.title}</h2>
                <span className="ml-auto text-xs font-medium text-slate-600">{report.badge}</span>
              </div>
              <div className="mt-4 flex flex-wrap items-end justify-between gap-2">
                <div>
                  <p className="metric-label text-xs">{report.metricLabel}</p>
                  <p className="mt-1 text-xl font-bold text-heading xl:text-2xl">{getPrimaryMetric(report.id, data)}</p>
                </div>
                <div className="text-right">
                  <p className="text-xs font-medium text-slate-600">{report.exceptionLabel}</p>
                  <p className="mt-1 text-lg font-semibold text-heading">{getExceptionCount(report.id, data)}</p>
                </div>
              </div>
            </button>
          );
        })}
      </div>}

      {Boolean(selectedReport?.unavailablePlans?.length) && <p role="status">Planned bands cover workers with complete project visibility. Unavailable worker plans: {selectedReport?.unavailablePlans?.length}.</p>}
      {selectedReport?.summary.rows === 0 && (
        <div role="status" className="rounded-2xl border border-border-light bg-white p-8 text-center text-sm font-bold text-slate-600">
          No utilization data was returned for the selected report.
        </div>
      )}

      {selectedReport && selectedReport.summary.rows > 0 && <>
        <div className="grid gap-4 xl:grid-cols-[1.15fr_1fr]">
          <Card title={`${selectedConfig.title} Snapshot`} className="min-w-0 rounded-xl">
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                { label: 'Population', value: selectedReport.summary.rows },
                { label: 'Avg Planned', value: getPrimaryMetric('planned',selectedReport) },
                { label: 'Avg Current', value: getPrimaryMetric('actual', selectedReport) },
                { label: 'Planned bench', value: selectedReport.summary.bench },
              ].map(item => (
                <div key={item.label}>
                  <dt className="text-xs font-semibold text-primary-strong">{item.label}</dt>
                  <dd className="mt-1 text-base font-bold text-heading">{item.value}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-5 space-y-2 rounded-xl bg-bg-secondary p-4 text-sm text-slate-700">
              <div className="flex flex-wrap justify-between gap-1">
                <strong className="text-heading">{selectedReport.summary.actualWorkerCount} of {selectedReport.summary.rows} measured</strong>
                <span>Weeks ending by {selectedReport.sourceDate} UTC</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-slate-200" aria-hidden="true">
                <div className="h-full rounded-full bg-slate-dark" style={{width: `${100 * selectedReport.summary.actualWorkerCount / selectedReport.summary.rows}%`}} />
              </div>
              {weekRange && <p className="font-semibold text-heading">{weekRange}</p>}
              <p>{selectedReport.expectedWeeklyHours > 0
                ? `Weekly actual averages the billable share of a ${selectedReport.expectedWeeklyHours}-hour week. Each worker contributes their latest approved week.`
                : 'Weekly hours must be positive to measure utilization.'}</p>
              {selectedLens === 'actual'
                ? <p>The monthly report averages all approved {termPlural('worklog')} in the selected period.</p>
                : <p>{selectedLens === 'forecast' ? 'Forecast' : 'Planned'} load uses allocations effective on {selectedReport.asOfDate}.</p>}
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <Link to={selectedConfig.path} className="btn-secondary inline-flex min-h-11 items-center text-sm">
                {selectedLens === 'actual' ? 'Open monthly report' : 'Open Detailed Report'}
              </Link>
              <Link to="/reports/center" className="btn-secondary inline-flex min-h-11 items-center text-sm">
                Reports Center
              </Link>
            </div>
            {selectedLens === 'actual' && <WeeklyActualExport report={selectedReport} context={result.context}
              onInvalidated={reason => {
                requestVersion.current += 1;
                setResult({ status: reason, reports: {} });
              }} />}
          </Card>

          <Card title={`${selectedConfig.title} Exceptions`} className="min-w-0 rounded-xl">
            <p className="mb-2 text-sm">
              {selectedLens === 'actual'
                ? selectedReport.thresholds.low > selectedReport.thresholds.bench
                  ? `Up to five measured workers below ${selectedReport.thresholds.low}%. Bench includes values up to ${selectedReport.thresholds.bench}%.`
                  : `Up to five measured workers at or below ${selectedReport.thresholds.bench}%.`
                : `Up to five workers above ${selectedReport.thresholds.high}% planned load.`}
            </p>
            <ul className="divide-y divide-border-light">
              {exceptionRows.map(row => (
                <li key={row.id} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 py-2">
                  <div>
                    <p className="text-sm font-semibold text-heading">{row.name}</p>
                    <p className="mt-1 text-xs text-slate-600">{row.employeeId} · {row.department}</p>
                  </div>
                  <p className="text-right text-sm font-semibold text-heading">{formatPercent(row.value)}</p>
                  <Link to={`/employees/${encodeURIComponent(row.id)}`} className="inline-flex min-h-11 items-center text-sm font-semibold text-heading underline underline-offset-4">
                    Profile
                  </Link>
                </li>
              ))}
            </ul>
            {exceptionRows.length === 0 && (
              <p className="py-6 text-center text-sm font-medium text-slate-600">{selectedLens === 'actual' && !selectedReport.summary.actualWorkerCount ? 'Current exceptions are unavailable.' : 'No exceptions in the selected report.'}</p>
            )}
          </Card>
        </div>
        {selectedLens === 'actual' && <WeeklyActualRoster report={selectedReport} />}
      </>}
    </div>
  );
};
