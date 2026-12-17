import {nativeCheckpoint} from '../../shared/native-forecast.mjs';
import {
  filterForecastLedger, forecastCheckpoints, forecastCurrentPlans, forecastExportSelection, forecastLedgerRows,
  forecastUtilizationFilename,
} from '../../shared/forecast-utilization.mjs';
import {GovernedNativeForecast} from '../components/GovernedNativeForecast';
import { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { PageHeader } from '../components/ui/PageHeader';
import { KPIStrip } from '../components/ui/KPIStrip';
import { Badge } from '../components/ui/Badge';
import { employeeService, projectService, allocationService, adminService, utilizationReportService, type ForecastUtilizationFilters } from '../services/api';
import type { Allocation, Employee, Project, KPIData, SystemSettings } from '../types';
import { ApiClientError, resetBackendCheck } from '../services/apiClient';
import {Download, Loader2, RefreshCw} from 'lucide-react';
import {ForecastCapacity, pressureReviewThreshold} from '../components/reports/ForecastCapacity';
import {ReportPagination, reportPageSize} from '../components/reports/ReportPagination';
import {termTitle} from '../config/terminology';
import { cn } from '../lib/utils';
import { Link } from 'react-router-dom';
import { isProjectAvailableForPlanning, overlapsDateRange, isUtilizationEligibleEmployee } from '../services/calculations';
import { formatPercent, roundMetric } from '../lib/format';
import { downloadAuditedCsv } from '../lib/reportExport';
import { downloadCsvText } from '../lib/csv';
import { captureRateContext, hasRatePermission, isRateContextCurrent, type RateContext } from '../services/rateCandidates';

import { productConfig } from '../config/productConfig';
type ForecastStatus = 'loading' | 'ready' | 'access' | 'unavailable' | 'error';
type ForecastSnapshot = {
  employees: Employee[];
  projects: Project[];
  allocations: Allocation[];
  settings: SystemSettings;
  sourceDate: string;
  horizonDate: string;
  forecastReportEmployees: Employee[];
  unavailableCount: number;
  localDemo?: true;
};
type ForecastResult = {
  generation: number;
  horizon: string;
} & ({ status: 'ready'; snapshot: ForecastSnapshot; context: RateContext | null } | { status: Exclude<ForecastStatus, 'ready'>; snapshot: null });

// Preserve all five existing readers, including their nested and duplicate requests.
export const readForecastUtilization = async (horizonMonths: number): Promise<ForecastSnapshot> => {
  resetBackendCheck();
  const [employees, projects, allocations, settings, report] = await Promise.all([
    employeeService.getAll(),
    projectService.getAll(),
    allocationService.getAll(),
    adminService.getSettings(),
    utilizationReportService.getForecast(horizonMonths),
  ]);
  if (!Array.isArray(employees) || !Array.isArray(projects) || !Array.isArray(allocations)
    || !settings || !report || !Array.isArray(report.rows) || report.mode !== 'forecast' || report.forecastMonths !== horizonMonths
    || nativeCheckpoint(report.sourceDate, horizonMonths) !== report.asOfDate) {
    throw new TypeError('Report response unavailable');
  }
  const unavailable = new Set(report.unavailablePlans?.map(worker => worker.id));
  return { employees: employees.filter(worker => !unavailable.has(worker.id)), projects,
    allocations: allocations.filter(row => !unavailable.has(row.employeeId)), settings, sourceDate: report.sourceDate,
    horizonDate: report.asOfDate, forecastReportEmployees: report.rows, unavailableCount: unavailable.size, localDemo:report.localDemo };
};

export const ForecastUtilizationStatus = ({ status, retry }: { status: ForecastStatus; retry: () => void }) => {
  if (status === 'ready') return null;
  if (status === 'loading') return (
    <div role="status" className="flex items-center justify-center gap-3 rounded-2xl border border-border-light bg-white p-8">
      <Loader2 aria-hidden="true" className="animate-spin text-primary" size={24} />
      <p className="text-sm font-bold text-heading">Loading forecast utilization…</p>
    </div>
  );
  const message = status === 'access' ? 'Access to forecast utilization could not be confirmed.'
    : status === 'unavailable' ? 'Forecast utilization is unavailable.'
    : 'Forecast utilization could not be loaded.';
  return (
    <div role="alert" className="space-y-3 rounded-2xl border border-orange-200 bg-orange-50 p-5 text-heading">
      <p className="text-sm font-bold">{message}</p>
      <p className="text-sm">{status === 'access'
        ? 'Check your sign-in and report access, then retry.'
        : 'Check your connection and retry. If the problem continues, contact your administrator.'}</p>
      <button type="button" onClick={retry} className="btn-secondary px-4 py-2 text-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
        Retry forecast utilization
      </button>
    </div>
  );
};

export const ForecastUtilization = () => {
  const [basis,setBasis]=useState<'compatibility'|'native'>('compatibility');
  const [horizon, setHorizon] = useState('3 Months');
  const [result, setResult] = useState<ForecastResult>({ status: 'loading', generation: 0, horizon: '3 Months', snapshot: null });
  const [offset, setOffset] = useState(0);
  const requestVersion = useRef(0);
  const selectionVersion = useRef(0);
  const exportInFlight = useRef(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const selectedHorizon = useRef('3 Months');
  const mounted = useRef(false);
  const loadReport = useCallback((nextHorizon = selectedHorizon.current) => {
    if (!mounted.current) return;
    // Invalidate synchronously, before rerender, including previously captured exports.
    const generation = ++requestVersion.current;
    setOffset(0);
    selectedHorizon.current = nextHorizon;
    setResult({ status: 'loading', generation, horizon: nextHorizon, snapshot: null });
    setExportError('');
    const current = () => mounted.current && generation === requestVersion.current && nextHorizon === selectedHorizon.current;
    const context = captureRateContext(current);
    void Promise.resolve().then(() => current() ? readForecastUtilization(Number(nextHorizon.split(' ')[0])) : null).then(snapshot => {
      if (current() && snapshot && (!context || isRateContextCurrent(context)))
        setResult({ status: 'ready', generation, horizon: nextHorizon, snapshot, context });
    }).catch(error => {
      if (!current()) return;
      const status = error instanceof ApiClientError
        ? [401, 403].includes(error.status) ? 'access'
          : [404, 502, 503, 504].includes(error.status) ? 'unavailable' : 'error'
        : 'error';
      setResult({ status, generation, horizon: nextHorizon, snapshot: null });
    });
  }, []);
  const selectHorizon = (nextHorizon: string) => {
    if (!mounted.current || nextHorizon === selectedHorizon.current) return;
    loadReport(nextHorizon);
    setHorizon(nextHorizon);
  };
  const ready = result.status === 'ready' && mounted.current && result.generation === requestVersion.current
    && result.horizon === horizon && result.horizon === selectedHorizon.current;
  const status = result.status === 'ready' && !ready ? 'loading' : result.status;
  const snapshot = result.status === 'ready' && ready ? result.snapshot : null;
  const canExport = result.status === 'ready' && ready && !exporting && (result.snapshot.localDemo
    || Boolean(result.context && isRateContextCurrent(result.context) && hasRatePermission('reports.export')));
  const projects = snapshot?.projects || [];
  const allocations = snapshot?.allocations || [];
  const forecastReportEmployees = snapshot?.forecastReportEmployees || [];
  const settings = snapshot?.settings || { utilizationThresholdHigh: 100, utilizationThresholdLow: 70 };
  const [searchQuery, setSearchQuery] = useState('');
  const [deptFilter, setDeptFilter] = useState<string | null>(null);
  const observedSelection = selectionVersion.current;

  const horizonMonths = Number(horizon.split(' ')[0]);
  const sourceDate = snapshot?.sourceDate;
  const horizonDate = snapshot?.horizonDate;
  const employees = useMemo(() => snapshot
    ? snapshot.localDemo ? snapshot.employees : forecastCurrentPlans(snapshot.employees, snapshot.allocations, snapshot.projects, snapshot.sourceDate)
    : [], [snapshot]);
  const hasData = status === 'ready' && (employees.length > 0 || projects.length > 0 || allocations.length > 0 || forecastReportEmployees.length > 0);
  const filters = useMemo(() => ({
    department:hasData ? deptFilter : null,
    search:hasData ? searchQuery : '',
  }), [hasData, deptFilter, searchQuery]);
  const forecastPoints = useMemo(() => sourceDate ? forecastCheckpoints(sourceDate, horizonMonths) : [], [sourceDate, horizonMonths]);

  useEffect(() => {
    mounted.current = true;
    loadReport();
    const resetSelection = () => {
      setSearchQuery('');
      setDeptFilter(null);
      setOffset(0);
      selectionVersion.current += 1;
    };
    const invalidate = () => {
      resetSelection();
      const generation = ++requestVersion.current;
      setResult({status:'loading',generation,horizon:selectedHorizon.current,snapshot:null});
      setExportError('');
    };
    const refresh = () => {
      resetSelection();
      loadReport();
    };
    window.addEventListener('workos:organization-scope-switch-requested', invalidate);
    window.addEventListener('workos:organization-scope-changed', refresh);
    return () => {
      window.removeEventListener('workos:organization-scope-switch-requested', invalidate);
      window.removeEventListener('workos:organization-scope-changed', refresh);
      mounted.current = false;
      requestVersion.current += 1;
    };
  }, [loadReport]);

  const supplyDemandData = useMemo(() => {
    if (employees.length === 0 || snapshot?.unavailableCount) return [];
    return forecastPoints.map(point => {
      const eligibleIds = new Set(employees.filter(employee =>
        isUtilizationEligibleEmployee(employee, allocations, projects, point.iso, true)
      ).map(employee => employee.id));
      const available = projects.filter(project => isProjectAvailableForPlanning(project, point.iso, point.iso, true));
      const projectLoads = new Map<string, number>(available.map(project => [project.id, 0] as const));
      let demand = 0;
      for (const allocation of allocations) {
        const load = projectLoads.get(allocation.projectId);
        if (load === undefined || !eligibleIds.has(allocation.employeeId) || allocation.status !== 'Active'
          || !overlapsDateRange(allocation.startDate, allocation.endDate, point.iso, point.iso)) continue;
        demand += allocation.percentage;
        projectLoads.set(allocation.projectId, load + allocation.percentage);
      }
      const capacity = eligibleIds.size * 100;
      return {
        period: point.period, capacity, demand,
        pressure: capacity > 0 ? demand / capacity * 100 : null,
        projectsBelowFullAllocation: [...projectLoads.values()].filter(load => load < 100).length,
      };
    });
  }, [employees, allocations, projects, forecastPoints, snapshot?.unavailableCount]);

  const forecastRows = useMemo(() => forecastLedgerRows(employees, allocations, projects,
    forecastPoints, settings, forecastReportEmployees),
  [employees, allocations, projects, forecastPoints, settings, forecastReportEmployees]);
  const filteredFuture = useMemo(() => filterForecastLedger(forecastRows, filters), [forecastRows, filters]);

  const highPressureMonth = useMemo(() => supplyDemandData
    .flatMap(point => point.pressure === null ? [] : [{ ...point, pressure: point.pressure }])
    .sort((a,b) => b.pressure - a.pressure)[0], [supplyDemandData]);

  const kpis = useMemo<KPIData[]>(() => {
    if (!horizonDate || employees.length === 0) return [];
    const horizonForecasts = forecastRows.map(row => row.horizonLoad);
    const peakForecasts = forecastRows.map(row => row.peakLoad);
    const projectedAvg = forecastRows.length > 0 ? roundMetric(horizonForecasts.reduce((sum, value) => sum + value, 0) / forecastRows.length) : 0;
    const futureBench = horizonForecasts.filter(value => value === 0).length;
    const horizonPoint = supplyDemandData.at(-1);
    return [
      { title: 'Projected Avg. Util.', value: forecastRows.length && !snapshot?.unavailableCount ? formatPercent(projectedAvg) : 'Unavailable', icon: 'TrendingUp' },
      { title: 'Projects below 100% allocation', value: horizonPoint?.capacity ? horizonPoint.projectsBelowFullAllocation : 'Unavailable', icon: 'Users' },
      { title: 'Overload Risk', value: peakForecasts.filter(value => value > settings.utilizationThresholdHigh).length, icon: 'AlertTriangle' },
      { title: 'Future Bench', value: futureBench, icon: 'Briefcase' },
      { title: 'Demand Pressure', value: !highPressureMonth ? 'Unavailable' : highPressureMonth.pressure > pressureReviewThreshold ? 'Above threshold' : 'Within threshold', icon: 'Activity' },
      { title: 'Active Horizon', value: horizon, icon: 'Calendar' }
    ];
  }, [employees, horizon, horizonDate, forecastRows, supplyDemandData, settings, highPressureMonth, snapshot?.unavailableCount]);

  const rollOffs = useMemo(() => {
    if (!sourceDate || !horizonDate) return [];
    return allocations
      .filter(a => {
        const end = a.endDate.slice(0,10);
        return a.status === 'Active' && end >= sourceDate && end <= horizonDate;
      })
      .map(a => {
        const employee = employees.find(e => e.id === a.employeeId);
        const project = projects.find(p => p.id === a.projectId);
        if (!employee || !project) return null;
        return {
          id: a.id,
          employeeId: employee.id,
          name: employee.name,
          project: a.projectName,
          client: project.client,
          load: a.percentage,
          endTime: new Date(a.endDate).getTime(),
          date: new Date(a.endDate).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' })
        };
      })
      .filter((item): item is {
        id: string;
        employeeId: string;
        name: string;
        project: string;
        client: string;
        load: number;
        endTime: number;
        date: string;
      } => Boolean(item))
      .sort((a, b) => a.endTime - b.endTime)
      .slice(0, 5);
  }, [employees, projects, allocations, sourceDate, horizonDate]);

  const futureBenchRows = useMemo(() => {
    return forecastRows
      .filter(row => row.horizonLoad === 0)
      .sort((a, b) => b.employee.plannedUtilization - a.employee.plannedUtilization)
      .slice(0, 5);
  }, [forecastRows]);
  const futureBenchCount = useMemo(() => forecastRows.filter(row => row.horizonLoad === 0).length, [forecastRows]);

  const changeSelection = (apply: () => void) => {
    selectionVersion.current += 1;
    setExportError('');
    setOffset(0);
    apply();
  };
  const handleExport = async () => {
    if (!canExport || result.status !== 'ready' || exportInFlight.current || !sourceDate) return;
    const current = () => mounted.current && result.generation === requestVersion.current
      && result.horizon === selectedHorizon.current && observedSelection === selectionVersion.current;
    if (!current()) return;
    const context = result.context && {...result.context, isCurrent:current};
    if (!result.snapshot.localDemo && (!context || !isRateContextCurrent(context) || !hasRatePermission('reports.export'))) return;

    exportInFlight.current = true;
    setExporting(true);
    setExportError('');
    try {
      const command: ForecastUtilizationFilters = {...filters, sourceDate, horizonMonths};
      const selection = forecastExportSelection(forecastRows, command, settings);
      if (result.snapshot.localDemo) {
        await downloadAuditedCsv(forecastUtilizationFilename, selection.records, 'Forecast Utilization');
      } else if (context) {
        const file = await utilizationReportService.exportForecast(command, selection, context);
        if (file && isRateContextCurrent(context)) downloadCsvText(file.fileName,file.csv);
      }
    } catch (error) {
      if (context && isRateContextCurrent(context)) {
        setExportError(error instanceof ApiClientError && error.status === 409
          ? 'Forecast utilization changed. Refresh the report before exporting.'
          : 'Forecast export could not be confirmed. Check export history before retrying.');
      }
    } finally {
      exportInFlight.current = false;
      if (mounted.current) setExporting(false);
    }
  };

  const ledgerVisible = status === 'ready' && hasData;
  const start = offset < filteredFuture.length ? offset : 0;
  const departments = Array.from(new Set(employees.map(e => e.department)));
  const ledgerTitle = termTitle('employee') + ' Forecast Ledger';
  const forecastAction = (
    <button type="button" onClick={handleExport} disabled={!canExport} aria-busy={exporting}
      className="btn-secondary inline-flex min-h-11 items-center gap-2 text-sm disabled:cursor-not-allowed disabled:opacity-50">
      <Download aria-hidden="true" size={16} /> Forecast
    </button>
  );

  if (basis === 'native') return (
    <div className="space-y-4">
      <PageHeader title="Native percentage forecast" subtitle="Recorded assignments with explicit checkpoint and source authority."
        breadcrumb={['Reports', 'Forecast']} actions={
          <button type="button" className="btn-secondary text-sm" onClick={() => changeSelection(() => setBasis('compatibility'))}>Use compatibility forecast</button>
        } />
      <GovernedNativeForecast />
    </div>
  );
  return (
    <div className="@container min-w-0 space-y-5 pb-12">
      <PageHeader title="Forecast Utilization"
        subtitle="Compare capacity with planned demand and review upcoming changes in assignments."
        breadcrumb={['Reports', 'Forecast utilization']}
        actions={
          <>
            <button type="button" onClick={() => loadReport()} aria-label="Refresh forecast utilization"
              className="btn-secondary inline-flex items-center gap-2 text-sm">
              <RefreshCw aria-hidden="true" size={16} /> Refresh
            </button>
            <button type="button" onClick={handleExport} disabled={!canExport} aria-busy={exporting}
              className="btn-primary inline-flex items-center gap-2 text-sm">
              <Download aria-hidden="true" size={16} /> Forecast Report
            </button>
          </>
        }
      />
      <section aria-label="Forecast scope" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-light bg-white p-4 text-sm shadow-sm">
        <div className="min-w-0">
          <h2 className="text-base">Forecast horizon</h2>
          {snapshot && <p className="mt-1 tabular-nums">
            <time dateTime={sourceDate}>{sourceDate}</time> through <time dateTime={horizonDate}>{horizonDate}</time> UTC
          </p>}
        </div>
        <div role="group" aria-label="Forecast horizon" className="grid w-full grid-cols-3 gap-1 rounded-xl border border-border-light bg-bg-secondary p-1 @[32rem]:w-auto">
          {['1 Month', '2 Months', '3 Months'].map(h => (
            <button key={h} type="button" aria-pressed={horizon === h} onClick={() => selectHorizon(h)}
              className={cn('min-h-11 rounded-lg px-1 font-semibold @[32rem]:px-4',
                horizon === h ? 'bg-primary text-white shadow-sm' : 'text-heading hover:bg-white')}>{h}</button>
          ))}
        </div>
        <button type="button" className="btn-secondary min-h-11" onClick={() => changeSelection(() => setBasis('native'))}>
          Use native percentage forecast
        </button>
        {ledgerVisible && (deptFilter !== null || searchQuery) && (
          <p className="w-full border-t border-border-light pt-3 text-heading [overflow-wrap:anywhere]">
            Forecast Report includes {filteredFuture.length} of {forecastRows.length} workers matching the ledger filters.
          </p>
        )}
      </section>
      <ForecastUtilizationStatus status={status} retry={() => loadReport()} />
      {exportError && <p role="alert" className="rounded-lg bg-amber-50 p-4 text-sm text-amber-900">{exportError}</p>}
      {Boolean(snapshot?.unavailableCount) && <p role="status" className="rounded-lg bg-amber-50 p-4 text-sm text-amber-900">
        Worker forecasts and exports cover complete project visibility across this horizon. Unavailable worker plans: {snapshot?.unavailableCount}. Portfolio pressure is unavailable.
      </p>}
      {status === 'ready' && !hasData && !snapshot?.unavailableCount && (
        <div role="status" className="rounded-xl border border-border-light bg-white p-6 text-center text-sm"><p>No forecast utilization data was returned.</p></div>
      )}
      {ledgerVisible && <>
        <KPIStrip kpis={kpis} />
        <ForecastCapacity points={supplyDemandData} peak={highPressureMonth} incomplete={Boolean(snapshot?.unavailableCount)} />
        <section aria-label="Horizon Risk Analysis" className="grid gap-5 text-sm [overflow-wrap:anywhere] @[46rem]:grid-cols-2">
          <div className="min-w-0 rounded-xl border border-border-light bg-white p-4 shadow-sm sm:p-5">
            <h2 className="text-base">Upcoming Roll-offs ({horizon})</h2>
            <p className="mt-1">Next five active allocations ending in this period, including workers outside the utilization calculation.</p>
            <ul className="mt-3 divide-y divide-border-light">
              {rollOffs.map(r => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-x-3 py-2">
                  <div className="min-w-0 flex-1 basis-40">
                    <Link to={`/employees/${r.employeeId}`} className="inline-flex min-h-8 items-center font-semibold text-heading underline underline-offset-4 hover:text-primary-strong">{r.name}</Link>
                    <p>{r.client} · {r.project} · {formatPercent(r.load)}</p>
                  </div>
                  <Badge>{r.date}</Badge>
                </li>
              ))}
            </ul>
            {rollOffs.length === 0 && <p role="status" className="py-3">No roll-offs inside this horizon</p>}
          </div>
          <div className="min-w-0 rounded-xl border border-border-light bg-white p-4 shadow-sm sm:p-5">
            <h2 className="text-base">Future Bench Watch</h2>
            <p className="mt-1">Showing {futureBenchRows.length} of {futureBenchCount} with zero horizon load, highest current plans first.</p>
            <ul className="mt-3 divide-y divide-border-light">
              {futureBenchRows.map(({employee}) => (
                <li key={employee.id}>
                  <Link to={`/employees/${employee.id}`} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2 hover:bg-bg-secondary">
                    <div className="min-w-0 flex-1 basis-40">
                      <p className="flex min-h-8 items-center font-semibold text-heading underline underline-offset-4">{employee.name}</p>
                      <p>{employee.department}</p>
                    </div>
                    <Badge variant="warning">0% at horizon</Badge>
                  </Link>
                </li>
              ))}
            </ul>
            {futureBenchRows.length === 0 && <p role="status" className="py-3">No future bench cases in this horizon</p>}
          </div>
        </section>
      </>}
      {ledgerVisible ? (
        <section aria-label={ledgerTitle} className="min-w-0 rounded-xl border border-border-light bg-white text-sm shadow-sm">
          <div className="space-y-3 p-4 sm:p-5">
            <h2 className="text-base">{ledgerTitle}</h2>
            <p>Horizon load uses the reported plan. If the report omits a worker, the last checkpoint supplies that value.
              A checkpoint above {formatPercent(settings.utilizationThresholdHigh)} takes priority over future bench.
              Low demand means the future checkpoint average is below {formatPercent(settings.utilizationThresholdLow)}.</p>
            <div className="flex flex-wrap items-end gap-3">
              <label className="min-w-0 flex-1 basis-60 font-medium text-heading">Search by name or ID
                <input type="search" placeholder="Search forecast..." className="report-filter" value={searchQuery}
                  onChange={event => changeSelection(() => setSearchQuery(event.target.value))} />
              </label>
              <label className="min-w-0 flex-1 basis-52 font-medium text-heading">Department
                <select value={deptFilter === null ? '' : 'dept:' + deptFilter} className="report-filter"
                  onChange={event => changeSelection(() => setDeptFilter(event.target.value ? event.target.value.replace(/^dept:/, '') : null))}>
                  <option value="">All Departments</option>
                  {deptFilter !== null && !departments.includes(deptFilter) && (
                    <option disabled value={'dept:' + deptFilter}>{deptFilter} (unavailable)</option>
                  )}
                  {departments.map(d => <option key={d} value={'dept:' + d}>{d === 'All Departments' ? 'Department · ' + d : d || 'Unspecified'}</option>)}
                </select>
              </label>
              {forecastAction}
            </div>
            <p aria-live="polite">{filteredFuture.length} of {forecastRows.length} workers. Both downloads include all matching rows across pages.</p>
          </div>
          <ReportPagination start={start} total={filteredFuture.length} onChange={setOffset} />
          <table aria-label="Forecast checkpoints by worker" className="report-roster forecast-roster w-full table-fixed text-left text-sm">
            <thead className="bg-bg-secondary text-xs text-body">
              <tr>
                <th scope="col" className="w-[18%]">{termTitle('employee')}</th>
                <th scope="col" className="w-[15%]">Department</th>
                {forecastPoints.map(point => <th scope="col" key={point.label}>{point.label}</th>)}
                <th scope="col" className="w-[11%]">Horizon load</th>
                <th scope="col">Peak</th>
                <th scope="col" className="w-[14%]">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-light tabular-nums">
              {filteredFuture.slice(start, start + reportPageSize).map(row => (
                <tr key={row.employee.id} className="hover:bg-bg-secondary">
                  <td>
                    <Link to={`/employees/${row.employee.id}`} className="inline-flex min-h-8 items-center font-semibold text-heading underline underline-offset-4 hover:text-primary-strong">{row.employee.name}</Link>
                    <p>{row.employee.employeeId}</p>
                  </td>
                  <td data-label="Department"><p>{row.employee.department}</p><p>{row.employee.country}</p></td>
                  {row.snapshots.map(point => (
                    <td key={point.label} data-label={point.label}
                      className={point.load > settings.utilizationThresholdHigh ? 'font-semibold text-red-800' : ''}>{formatPercent(point.load)}</td>
                  ))}
                  <td data-label="Horizon load" className="font-semibold text-heading">{formatPercent(row.horizonLoad)}</td>
                  <td data-label="Peak">{formatPercent(row.peakLoad)}</td>
                  <td data-label="Status">
                    <Badge variant={row.status === 'Overload' ? 'danger' : row.status === 'Stable' ? 'success' : 'warning'}>{row.status}</Badge>
                  </td>
                </tr>
              ))}
              {filteredFuture.length === 0 && (
                <tr><td colSpan={forecastPoints.length + 5} className="text-center">
                  <span role="status">{forecastRows.length === 0 ? 'No resource forecasts were returned for this horizon.' : 'No resource forecasts match the selected filters.'}</span>
                </td></tr>
              )}
            </tbody>
          </table>
          <p className="border-t border-border-light p-4 [overflow-wrap:anywhere]">Workers with multiple {productConfig.terminology.regionalOwner} mappings appear in each mapped view.</p>
        </section>
      ) : <div className="flex justify-end">{forecastAction}</div>}
    </div>
  );
};
