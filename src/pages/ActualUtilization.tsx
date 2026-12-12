import {GovernedActualWork} from '../components/GovernedActualWork';
import { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { PageHeader } from '../components/ui/PageHeader';
import { KPIStrip } from '../components/ui/KPIStrip';
import { Badge } from '../components/ui/Badge';
import { timesheetService, adminService, utilizationReportService, type ActualWorklogFilters } from '../services/api';
import type { Employee, TimesheetSummary, KPIData, SystemSettings, UtilizationReport } from '../types';
import { ApiClientError, resetBackendCheck } from '../services/apiClient';
import {Download, Loader2, RefreshCw} from 'lucide-react';
import {ActualComparison} from '../components/reports/ActualComparison';
import {ReportPagination, reportPageSize} from '../components/reports/ReportPagination';
import {termTitle} from '../config/terminology';
import {validCapabilityDate} from '../../shared/workforce-capabilities.mjs';
import { getUtilizationEligibleEmployees } from '../services/calculations';
import { formatHours, formatMetric, formatPercent, roundMetric } from '../lib/format';
import { downloadAuditedCsv } from '../lib/reportExport';
import { downloadCsvText } from '../lib/csv';
import { captureRateContext, hasRatePermission, isRateContextCurrent, type RateContext } from '../services/rateCandidates';
import {
  actualWorklogFilename, actualWorklogSelection, approvedWorklogPercent as approvedPercent,
  matchesWorklogMonth, matchesWorklogSearch, matchesWorklogStatus, worklogPercent as logPercent,
  worklogPercentLabel as logPercentLabel,
} from '../../shared/actual-worklog-report.mjs';

function MissingLogWorkers({ workers }: { workers: Pick<Employee,'id'|'name'>[] }) {
  const [page, setPage] = useState<number | null>(null);
  const pageSize = 25;
  if (!workers.length) return null;
  return <section aria-label="Workers without logs" className="min-w-0 max-w-full text-sm [overflow-wrap:anywhere]">
    <button type="button" className="btn-secondary min-h-11 max-w-full" aria-expanded={page !== null}
      onClick={() => setPage(page === null ? 0 : null)}>Review workers without logs ({workers.length})</button>
    {page !== null && <div className="mt-3 rounded-xl border border-border-light p-4">
      <p>Eligible workers with no timesheet in the selected period, across all review statuses.</p>
      <ul className="my-3">{workers.slice(page * pageSize, (page + 1) * pageSize).map(worker =>
        <li key={worker.id}>{worker.name}</li>)}</ul>
      {workers.length > pageSize && <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn-secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous workers</button>
        <span aria-live="polite">Page {page + 1} of {Math.ceil(workers.length / pageSize)}</span>
        <button type="button" className="btn-secondary" disabled={(page + 1) * pageSize >= workers.length} onClick={() => setPage(page + 1)}>Next workers</button>
      </div>}
    </div>}
  </section>;
}

type ActualStatus = 'loading' | 'ready' | 'access' | 'unavailable' | 'error';
type ActualSnapshot = {
  employees: Employee[];
  timesheets: TimesheetSummary[];
  settings: SystemSettings;
  unavailablePlans: NonNullable<UtilizationReport['unavailablePlans']>;
  sourceDate: string;
  localDemo?: true;
};
type ActualResult = {
  generation: number;
} & ({ status: 'ready'; snapshot: ActualSnapshot; context: RateContext | null }
  | { status: Exclude<ActualStatus, 'ready'>; snapshot: null });

// Keep the existing report, timesheet (including employee names) and settings readers.
export const readActualUtilization = async (): Promise<ActualSnapshot> => {
  // Retry must recover a cached failed backend availability check as well.
  resetBackendCheck();
  const [report, timesheets, settings] = await Promise.all([
    utilizationReportService.getActual(),
    timesheetService.getAll(),
    adminService.getSettings(),
  ]);
  if (!report || report.mode !== 'actual' || !validCapabilityDate(report.sourceDate)
    || report.sourceDate !== report.asOfDate || !Array.isArray(report.rows) || !Array.isArray(timesheets) || !settings) {
    throw new TypeError('Report response unavailable');
  }
  return { employees: report.rows, timesheets, settings, unavailablePlans: report.unavailablePlans ?? [],
    sourceDate:report.sourceDate, localDemo:report.localDemo };
};

export const ActualUtilizationStatus = ({ status, retry }: { status: ActualStatus; retry: () => void }) => {
  if (status === 'ready') return null;
  if (status === 'loading') return (
    <div role="status" className="flex items-center justify-center gap-3 rounded-2xl border border-border-light bg-white p-8">
      <Loader2 aria-hidden="true" className="animate-spin text-primary" size={24} />
      <p className="text-sm font-bold text-heading">Loading actual utilization…</p>
    </div>
  );
  const message = status === 'access' ? 'Access to actual utilization could not be confirmed.'
    : status === 'unavailable' ? 'Actual utilization is unavailable.'
    : 'Actual utilization could not be loaded.';
  return (
    <div role="alert" className="space-y-3 rounded-2xl border border-orange-200 bg-orange-50 p-5 text-heading">
      <p className="text-sm font-bold">{message}</p>
      <p className="text-sm">{status === 'access'
        ? 'Check your sign-in and report access, then retry.'
        : 'Check your connection and retry. If the problem continues, contact your administrator.'}</p>
      <button type="button" onClick={retry} className="btn-secondary px-4 py-2 text-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
        Retry actual utilization
      </button>
    </div>
  );
};

export const ActualUtilization = () => {
  const [basis,setBasis]=useState<'compatibility'|'governed'>('compatibility');
  const [result, setResult] = useState<ActualResult>({ status: 'loading', generation: 0, snapshot: null });
  const requestVersion = useRef(0);
  const mounted = useRef(false);
  const exportInFlight = useRef(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const [offset, setOffset] = useState(0);
  const loadReport = useCallback(() => {
    setOffset(0);
    // Invalidate before rerender so previously captured export callbacks also fail closed.
    const generation = ++requestVersion.current;
    setResult({ status: 'loading', generation, snapshot: null });
    setExportError('');
    const current = () => mounted.current && generation === requestVersion.current;
    const context = captureRateContext(current);
    void Promise.resolve().then(() => current() ? readActualUtilization() : null).then(snapshot => {
      if (current() && snapshot && (!context || isRateContextCurrent(context)))
        setResult({ status: 'ready', generation, snapshot, context });
    }).catch(error => {
      if (!current()) return;
      const status = error instanceof ApiClientError
        ? [401, 403].includes(error.status) ? 'access'
          : [404, 502, 503, 504].includes(error.status) ? 'unavailable' : 'error'
        : 'error';
      setResult({ status, generation, snapshot: null });
    });
  }, []);
  const { status } = result;
  const snapshot = status === 'ready' ? result.snapshot : null;
  const employees = snapshot?.employees || [];
  const timesheets = snapshot?.timesheets || [];
  const settings = snapshot?.settings || null;
  const hasData = status === 'ready' && (employees.length > 0 || timesheets.length > 0 || Boolean(snapshot?.unavailablePlans.length));
  const canExport = result.status === 'ready' && mounted.current && result.generation === requestVersion.current
    && !exporting && (result.snapshot.localDemo === true || Boolean(result.context
      && isRateContextCurrent(result.context) && hasRatePermission('reports.export')));
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedMonth, setSelectedMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [statusFilter, setStatusFilter] = useState<'Consolidated' | 'Approved Only' | 'Pending Review'>('Consolidated');

  useEffect(() => {
    mounted.current = true;
    loadReport();
    const resetFilters = () => {
      setOffset(0);
      setSelectedMonth(new Date().toISOString().slice(0, 7));
      setStatusFilter('Consolidated');
      setSearchQuery('');
    };
    const changeScope = () => { resetFilters(); loadReport(); };
    const invalidate = () => {
      resetFilters();
      const generation = ++requestVersion.current;
      setResult({status:'loading',generation,snapshot:null});
      setExportError('');
    };
    window.addEventListener('workos:organization-scope-switch-requested', invalidate);
    window.addEventListener('workos:organization-scope-changed', changeScope);
    return () => {
      window.removeEventListener('workos:organization-scope-switch-requested', invalidate);
      window.removeEventListener('workos:organization-scope-changed', changeScope);
      mounted.current = false;
      requestVersion.current += 1;
    };
  }, [loadReport]);

  const monthOptions = useMemo(() => {
    return Array.from(new Set<string>(timesheets.map(timesheet => timesheet.weekEnding.slice(0, 7))))
      .sort((a, b) => b.localeCompare(a))
      .map(value => ({
        value,
        label: new Date(`${value}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }),
      }));
  }, [timesheets]);

  useEffect(() => {
    if (monthOptions.length > 0 && selectedMonth !== 'all' && !monthOptions.some(option => option.value === selectedMonth)) {
      setSelectedMonth(monthOptions[0].value);
    }
  }, [monthOptions, selectedMonth]);

  const reportMonth = selectedMonth === 'all' || monthOptions.some(option => option.value === selectedMonth)
    ? selectedMonth : monthOptions[0]?.value ?? 'all';
  const periodTimesheets = useMemo(() => timesheets.filter(sheet => matchesWorklogMonth(sheet, reportMonth)),
    [timesheets, reportMonth]);
  const eligibleWorkers = useMemo(() => getUtilizationEligibleEmployees(employees), [employees]);
  const missingWorkers = useMemo(() => {
    const logged = new Set(periodTimesheets.map(sheet => sheet.employeeId));
    return [...eligibleWorkers,...(snapshot?.unavailablePlans ?? [])].filter(worker => !logged.has(worker.id)).sort((a,b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  }, [eligibleWorkers, periodTimesheets, snapshot]);
  const scopedTimesheets = useMemo(() => periodTimesheets.filter(sheet => matchesWorklogStatus(sheet, statusFilter)),
    [periodTimesheets, statusFilter]);

  const filteredLogs = useMemo(() => {
    return scopedTimesheets.filter(ts => matchesWorklogSearch(ts, searchQuery));
  }, [scopedTimesheets, searchQuery]);

  const latestApprovedByEmployee = useMemo(() => {
    const latest = new Map<string, TimesheetSummary>();
    for (const sheet of scopedTimesheets) {
      if (sheet.status !== 'Approved') continue;
      const prior = latest.get(sheet.employeeId);
      if (!prior || prior.weekEnding <= sheet.weekEnding) latest.set(sheet.employeeId, sheet);
    }
    return latest;
  }, [scopedTimesheets]);

  const kpis = useMemo<KPIData[]>(() => {
    if (employees.length === 0 && !snapshot?.unavailablePlans.length) return [];

    const active = eligibleWorkers;

    // Average actual utilization across approved timesheets in the current scope
    const approvedTimesheets = scopedTimesheets.filter(timesheet => timesheet.status === 'Approved');
    const totalBillableHours = approvedTimesheets.reduce((sum, ts) => sum + ts.billableHours, 0);
    const avgActual = approvedPercent(totalBillableHours, approvedTimesheets.length, settings?.expectedWeeklyHours);

    const pendingReview = scopedTimesheets.filter(t => t.status === 'Submitted').length;
    const approved = scopedTimesheets.filter(t => t.status === 'Approved').length;
    const total = scopedTimesheets.length;
    const submissionRate = total > 0 ? ((approved + pendingReview) / total * 100) : 0;
    const employeesWithApprovedScope = active.filter(employee => latestApprovedByEmployee.has(employee.id));
    const variances = employeesWithApprovedScope.flatMap(employee => {
      const actual = logPercent(latestApprovedByEmployee.get(employee.id)!, settings?.expectedWeeklyHours);
      return actual === null ? [] : [Math.abs(employee.plannedUtilization - roundMetric(actual))];
    });
    const incompleteVariance = snapshot?.unavailablePlans.some(worker=>latestApprovedByEmployee.has(worker.id));
    const loggingVariance = !incompleteVariance && variances.length ? variances.reduce((sum, gap) => sum + gap, 0) / variances.length : null;

    return [
      { title: 'Avg. Actual Util.', value: avgActual === null ? 'Unavailable' : formatPercent(avgActual), icon: 'Zap' },
      { title: 'Submission Rate', value: total ? formatPercent(submissionRate) : 'Unavailable', icon: 'CheckCircle2' },
      { title: 'Pending Review', value: pendingReview, icon: 'Timer' },
      { title: 'Approved Logs', value: approved, icon: 'FileCheck' },
      { title: 'Logging Variance', value: loggingVariance === null ? 'Unavailable' : formatMetric(loggingVariance) + ' pp', icon: 'AlertTriangle' },
      { title: 'Workers Without Logs', value: missingWorkers.length, icon: 'Clock' }
    ];
  }, [employees, eligibleWorkers, latestApprovedByEmployee, missingWorkers, scopedTimesheets, settings, snapshot]);

  const weeklyReconciliation = useMemo(() => {
    const active = eligibleWorkers;
    const activeById = new Map(active.map(employee => [employee.id, employee]));
    const eligibleIds = new Set([...activeById.keys(), ...(snapshot?.unavailablePlans.map(worker=>worker.id) ?? [])]);
    const weeks = Array.from(new Set<string>(scopedTimesheets.map(timesheet => timesheet.weekEnding)))
      .sort((a, b) => new Date(b).getTime() - new Date(a).getTime())
      .slice(0, 6);

    return weeks.map(weekEnding => {
      const weekSheets = scopedTimesheets.filter(timesheet => timesheet.weekEnding === weekEnding);
      const submittedSheets = periodTimesheets.filter(sheet => sheet.weekEnding === weekEnding && sheet.status !== 'Draft' && eligibleIds.has(sheet.employeeId));
      const approvedSheets = weekSheets.filter(timesheet => timesheet.status === 'Approved');
      const submittedEmployeeIds = new Set<string>(submittedSheets.map(timesheet => timesheet.employeeId));
      const approvedEmployeeIds = new Set<string>(approvedSheets.map(timesheet => timesheet.employeeId));
      const plannedEmployees = Array.from(approvedEmployeeIds)
        .map(employeeId => activeById.get(employeeId))
        .filter(Boolean) as Employee[];
      const planned = plannedEmployees.length > 0 && plannedEmployees.length === approvedEmployeeIds.size
        ? plannedEmployees.reduce((sum, employee) => sum + employee.plannedUtilization, 0) / plannedEmployees.length
        : null;
      const actualHours = approvedSheets.reduce((sum, timesheet) => sum + timesheet.billableHours, 0);
      const actual = approvedPercent(actualHours, approvedEmployeeIds.size, settings?.expectedWeeklyHours);

      return {
        weekEnding,
        weekLabel: new Date(`${weekEnding}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
        planned: planned === null ? null : Math.round(planned),
        actual: actual === null ? null : Math.round(actual),
        gap: actual === null || planned === null ? null : Math.round(actual - planned),
        coverage: eligibleIds.size ? Math.round((submittedEmployeeIds.size / eligibleIds.size) * 100) : null,
        pending: weekSheets.filter(timesheet => timesheet.status === 'Submitted').length,
      };
    });
  }, [eligibleWorkers, periodTimesheets, scopedTimesheets, settings, snapshot]);

  const varianceWatchlist = useMemo(() => {
    const expectedWeeklyHours = settings?.expectedWeeklyHours;
    return eligibleWorkers
      .map(employee => {
        const latestApproved = latestApprovedByEmployee.get(employee.id);
        if (!latestApproved) return null;
        const percentage = logPercent(latestApproved, expectedWeeklyHours);
        if (percentage === null) return null;
        const actual = roundMetric(percentage);
        const planned = Math.round(employee.plannedUtilization);
        return {
          employee,
          planned,
          actual,
          gap: actual - planned,
          weekEnding: latestApproved.weekEnding,
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item))
      .sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap))
      .slice(0, 5);
  }, [eligibleWorkers, latestApprovedByEmployee, settings]);

  const submittedTimesheets = scopedTimesheets.filter(timesheet => timesheet.status !== 'Draft');
  const approvalRate = submittedTimesheets.length > 0
    ? (scopedTimesheets.filter(timesheet => timesheet.status === 'Approved').length / submittedTimesheets.length) * 100
    : 0;

  const exportActualRows = async (mode: 'global' | 'visible') => {
    if (result.status !== 'ready' || !mounted.current || result.generation !== requestVersion.current || exportInFlight.current) return;
    const {context, snapshot} = result;
    if (!snapshot.localDemo && (!context || !isRateContextCurrent(context) || !hasRatePermission('reports.export'))) return;
    const base = {sourceDate:snapshot.sourceDate, month:reportMonth, status:statusFilter};
    const filters: ActualWorklogFilters = mode === 'global' ? {...base,mode} : {...base,mode,search:hasData ? searchQuery : ''};
    exportInFlight.current = true;
    setExporting(true);
    setExportError('');
    try {
      const selection = actualWorklogSelection(snapshot.timesheets, filters, snapshot.settings.expectedWeeklyHours);
      if (snapshot.localDemo) {
        await downloadAuditedCsv(actualWorklogFilename(mode), selection.rows, 'Actual Utilization');
      } else if (context) {
        const file = await utilizationReportService.exportActual(filters, selection, context);
        if (file && isRateContextCurrent(context)) downloadCsvText(file.fileName,file.csv);
      }
    } catch (error) {
      if (context && isRateContextCurrent(context)) {
        setExportError(error instanceof ApiClientError && error.status === 409
          ? 'Actual utilization changed. Refresh the report before exporting.'
          : 'Actual utilization export could not be confirmed. Check export history before retrying.');
      }
    } finally {
      exportInFlight.current = false;
      if (mounted.current) setExporting(false);
    }
  };

  const handleGlobalReport = () => void exportActualRows('global');
  const handleAuditExport = () => void exportActualRows('visible');

  const auditAction = (
    <button type="button" onClick={handleAuditExport} disabled={!canExport} aria-busy={exporting}
      className="btn-secondary inline-flex min-h-11 items-center gap-2 text-sm disabled:cursor-not-allowed disabled:opacity-50">
      <Download aria-hidden="true" size={16} /> Audit Trail
    </button>
  );
  const approvedCount = submittedTimesheets.filter(sheet => sheet.status === 'Approved').length;

  if (basis === 'governed') return (
    <div>
      <PageHeader title="Governed actual utilization" subtitle="Approved included work divided by effective eligible available capacity."
        breadcrumb={['Reports','Actual utilization']}
        actions={<button className="btn-secondary text-sm" onClick={() => { setBasis('compatibility'); loadReport(); }}>Use compatibility report</button>} />
      <GovernedActualWork mode="report" />
    </div>
  );
  return (
    <div className="@container min-w-0 space-y-5 pb-12">
      <PageHeader title="Actual Utilization"
        subtitle="Compare approved billable hours with configured weekly hours for each log."
        breadcrumb={['Reports', 'Actual utilization']}
        actions={
          <>
            <button type="button" onClick={loadReport} aria-label="Refresh actual utilization" className="btn-secondary inline-flex items-center gap-2 text-sm">
              <RefreshCw aria-hidden="true" size={16} /> Refresh
            </button>
            <button type="button" onClick={handleGlobalReport} disabled={!canExport} aria-busy={exporting}
              className="btn-primary inline-flex items-center gap-2 text-sm">
              <Download aria-hidden="true" size={16} /> Global Report
            </button>
          </>
        }
      />
      <section aria-label="Report scope" className="space-y-4 rounded-xl border border-border-light bg-white p-4 text-sm shadow-sm sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base">Monthly worklogs</h2>
            <p className="mt-1">The compatibility report uses weekly hours. The governed period uses eligible capacity.</p>
          </div>
          <button type="button" className="btn-secondary min-h-11 text-sm"
            onClick={() => { ++requestVersion.current; setBasis('governed'); }}>Use governed period</button>
        </div>
        <div className="grid min-w-0 items-end gap-3 @[32rem]:grid-cols-2 @[56rem]:grid-cols-[1fr_1fr_1.6fr]">
          <label className="min-w-0 font-medium text-heading">Period
            <select value={reportMonth} onChange={event => { setSelectedMonth(event.target.value); setOffset(0); }}
              className="report-filter" aria-label="Select actual utilization period">
              <option value="all">All Periods</option>
              {monthOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
          <label className="min-w-0 font-medium text-heading">Review status
            <select value={statusFilter} onChange={event => { setStatusFilter(event.target.value as typeof statusFilter); setOffset(0); }}
              className="report-filter" aria-label="Filter actual utilization logs">
              <option>Consolidated</option>
              <option>Approved Only</option>
              <option>Pending Review</option>
            </select>
          </label>
          {snapshot && <div className="space-y-1 tabular-nums @[32rem]:col-span-2 @[56rem]:col-span-1">
            <p className="font-semibold text-heading">{settings.expectedWeeklyHours > 0
              ? `${settings.expectedWeeklyHours} hours per approved log` : 'Weekly hours unavailable'}</p>
            <p>Plan as of <time dateTime={snapshot.sourceDate}>{snapshot.sourceDate} UTC</time></p>
          </div>}
        </div>
        {snapshot && <p>Global Report includes every log in the selected period and status. The worker search applies only to the log table and Audit Trail.</p>}
      </section>
      <ActualUtilizationStatus status={status} retry={loadReport} />
      {exportError && <p role="alert" className="rounded-lg bg-amber-50 p-4 text-sm text-amber-900">{exportError}</p>}
      {Boolean(snapshot?.unavailablePlans.length) && <p role="status" className="rounded-lg bg-amber-50 p-4 text-sm text-amber-900">
        Approved actuals remain available. Plan comparisons require complete project visibility for each worker.
      </p>}
      {status === 'ready' && !hasData && (
        <div className="space-y-4 rounded-xl border border-border-light bg-white p-6 text-center text-sm">
          <p role="status">No actual utilization data was returned.</p>
          {auditAction}
        </div>
      )}
      {hasData && <>
        <KPIStrip kpis={kpis} />
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border-light bg-white p-4 shadow-sm sm:p-5">
          <section aria-label="Approval Health" className="min-w-0 flex-1 basis-80 text-sm">
            <h2 className="text-base">Approval Health</h2>
            <div className="mt-2 flex flex-wrap justify-between gap-2 tabular-nums">
              {submittedTimesheets.length ? <>
                <span>{approvedCount} of {submittedTimesheets.length} non-draft logs approved</span>
                <strong className="text-heading">{formatPercent(approvalRate)}</strong>
              </> : <span>No non-draft logs in this selection.</span>}
            </div>
            {submittedTimesheets.length > 0 && <div aria-hidden="true" className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100">
              <div className="h-full bg-success" style={{width:`${approvalRate}%`}} />
            </div>}
            <p className="mt-2 text-xs leading-relaxed">Submission rate counts submitted and approved logs among all selected logs. Variances are in percentage points (pp).</p>
          </section>
          {missingWorkers.length > 0 && <div key={reportMonth + result.generation} className="min-w-0">
            <MissingLogWorkers workers={missingWorkers} />
          </div>}
        </div>
        <ActualComparison weeks={weeklyReconciliation} variances={varianceWatchlist} />
        <section aria-label="Service Delivery Logs" className="min-w-0 rounded-xl border border-border-light bg-white shadow-sm">
          <div className="flex flex-wrap items-end justify-between gap-3 p-4 sm:p-5">
            <div className="min-w-0 flex-1 basis-60">
              <h2 className="text-base">Service Delivery Logs</h2>
              <p className="mt-1 text-sm" aria-live="polite">
                {filteredLogs.length} of {scopedTimesheets.length} logs. Audit Trail includes matching entries across all pages.
              </p>
            </div>
            <label className="min-w-0 flex-1 basis-52 text-sm font-medium text-heading">Search by name
              <input type="search" className="report-filter" value={searchQuery} placeholder="Search worklogs"
                onChange={event => { setSearchQuery(event.target.value); setOffset(0); }} />
            </label>
            {auditAction}
          </div>
          <ReportPagination start={offset} total={filteredLogs.length} onChange={setOffset} />
          <table aria-label="Selected worklogs" className="report-roster w-full table-fixed text-left text-sm">
            <thead className="bg-bg-secondary text-xs text-body">
              <tr>
                <th scope="col" className="w-[23%]">{termTitle('employee')}</th>
                <th scope="col" className="w-[19%]">Week ending</th>
                <th scope="col" className="w-[13%]">Total hours</th>
                <th scope="col" className="w-[13%]">Billable</th>
                <th scope="col" className="w-[16%]">Actual utilization</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-light tabular-nums">
              {filteredLogs.slice(offset, offset + reportPageSize).map(ts => {
                const util = logPercent(ts, settings?.expectedWeeklyHours);
                return (
                  <tr key={ts.id} className="hover:bg-bg-secondary">
                    <td><p className="font-semibold text-heading">{ts.employeeName}</p></td>
                    <td data-label="Week ending"><time dateTime={ts.weekEnding}>{ts.weekEnding}</time></td>
                    <td data-label="Total hours">{formatHours(ts.totalHours)}</td>
                    <td data-label="Billable">{ts.totalHours > 0 ? formatPercent(ts.billableHours / ts.totalHours * 100, 0) : 'N/A'}</td>
                    <td data-label="Actual utilization" className="font-semibold text-heading">{logPercentLabel(ts, util)}</td>
                    <td data-label="Status">
                      <Badge variant={ts.status === 'Approved' ? 'success' : ts.status === 'Submitted' ? 'warning' : 'neutral'}>{ts.status}</Badge>
                    </td>
                  </tr>
                );
              })}
              {!filteredLogs.length && (
                <tr>
                  <td colSpan={6} className="text-center">
                    <p role="status">{timesheets.length === 0 ? 'No service delivery logs recorded' : 'No service delivery logs match the selected filters.'}</p>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </section>
      </>}
    </div>
  );
};
