import { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { PageHeader } from '../components/ui/PageHeader';
import { Link } from 'react-router-dom';
import { KPIStrip } from '../components/ui/KPIStrip';
import { Badge } from '../components/ui/Badge';
import { adminService, utilizationReportService } from '../services/api';
import type { Employee, CountryDirector, KPIData, SystemSettings } from '../types';
import { ApiClientError, resetBackendCheck } from '../services/apiClient';
import {AlertTriangle, Calendar, CheckCircle2, ChevronRight, Download, Loader2, RefreshCw} from 'lucide-react';
import {term, termTitle, termPlural, termPluralTitle} from '../config/terminology';
import {ReportPagination, reportPageSize} from '../components/reports/ReportPagination';
import {PlanComparison, type PlanGroup} from '../components/reports/PlanComparison';
import {validCapabilityDate} from '../../shared/workforce-capabilities.mjs';
import { getUtilizationEligibleEmployees } from '../services/calculations';
import { formatPercent } from '../lib/format';
import { downloadAuditedCsv } from '../lib/reportExport';
import { downloadCsvText } from '../lib/csv';
import { captureRateContext, hasRatePermission, isRateContextCurrent, type RateContext } from '../services/rateCandidates';

type PlannedStatus = 'loading' | 'ready' | 'changed' | 'exportDenied' | 'access' | 'unavailable' | 'error';
type PlannedSnapshot = {
  employees: Employee[];
  directors: CountryDirector[];
  settings: SystemSettings;
  unavailableCount: number;
  date: string;
  exportToken?: string;
  localDemo?: true;
};
type PlannedResult = {
  generation: number;
} & ({ status: 'ready'; snapshot: PlannedSnapshot; context: RateContext | null }
  | { status: Exclude<PlannedStatus, 'ready'>; snapshot: null });

// The report carries the thresholds covered by the export token. Avoid
// mixing them with settings that may have changed since the report read.
export const readPlannedUtilization = async (): Promise<PlannedSnapshot> => {
  // A retry must also recover from a cached failed backend availability check.
  resetBackendCheck();
  const [report, directors, settings] = await Promise.all([
    utilizationReportService.getPlanned(),
    adminService.getCountryDirectors(),
    adminService.getSettings(),
  ]);
  if (!report || report.mode !== 'planned' || !validCapabilityDate(report.sourceDate) || report.asOfDate !== report.sourceDate
    || !Array.isArray(report.rows) || !Array.isArray(directors) || !settings
    || !report.thresholds || ![report.thresholds.low, report.thresholds.high, report.thresholds.bench].every(Number.isFinite)) {
    throw new TypeError('Report response unavailable');
  }
  return {
    employees: report.rows, directors,
    settings: {...settings, utilizationThresholdLow: report.thresholds.low, utilizationThresholdHigh: report.thresholds.high,
      benchThreshold: report.thresholds.bench},
    unavailableCount: report.unavailablePlans?.length ?? 0,
    date: report.sourceDate, exportToken: report.exportToken, localDemo: report.localDemo,
  };
};

export const PlannedUtilizationStatus = ({ status, retry }: { status: PlannedStatus; retry: () => void }) => {
  if (status === 'ready') return null;
  if (status === 'loading') return (
    <div role="status" className="flex items-center justify-center gap-3 rounded-2xl border border-border-light bg-white p-8">
      <Loader2 aria-hidden="true" className="animate-spin text-primary" size={24} />
      <p className="text-sm font-bold text-heading">Loading planned utilization…</p>
    </div>
  );
  if (status === 'changed' || status === 'exportDenied') return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-orange-200 bg-orange-50 p-5 text-heading">
      <div className="space-y-1">
        <p className="text-sm font-bold">{status === 'changed' ? 'The workforce plan has changed.' : 'Export access could not be confirmed.'}</p>
        <p className="text-sm">Reload the report to see the people you can view. Check your filters before exporting again.</p>
      </div>
      <button type="button" onClick={retry} className="btn-secondary inline-flex items-center gap-2 text-sm">
        <RefreshCw aria-hidden="true" size={16} /> Reload report
      </button>
    </div>
  );
  const message = status === 'access' ? 'Access to planned utilization could not be confirmed.'
    : status === 'unavailable' ? 'Planned utilization is unavailable.'
    : 'Planned utilization could not be loaded.';
  return (
    <div role="alert" className="space-y-3 rounded-2xl border border-orange-200 bg-orange-50 p-5 text-heading">
      <p className="text-sm font-bold">{message}</p>
      <p className="text-sm">{status === 'access'
        ? 'Check your sign-in and report access, then retry.'
        : 'Check your connection and retry. If the problem continues, contact your administrator.'}</p>
      <button type="button" onClick={retry} className="btn-secondary px-4 py-2 text-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
        Retry planned utilization
      </button>
    </div>
  );
};

export const PlannedUtilization = () => {
  const [result, setResult] = useState<PlannedResult>({ status: 'loading', generation: 0, snapshot: null });
  const requestVersion = useRef(0);
  const mounted = useRef(false);
  const exportInFlight = useRef(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const [offset, setOffset] = useState(0);
  const loadReport = useCallback(() => {
    setOffset(0);
    // Invalidate synchronously, including callbacks captured before React rerenders.
    const generation = ++requestVersion.current;
    setResult({ status: 'loading', generation, snapshot: null });
    setExportError('');
    const current = () => mounted.current && generation === requestVersion.current;
    const context = captureRateContext(current);
    void Promise.resolve().then(() => current() ? readPlannedUtilization() : null).then(snapshot => {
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
  const directors = snapshot?.directors || [];
  const settings: Partial<SystemSettings> = snapshot?.settings || {};
  const canExport = result.status === 'ready' && mounted.current && result.generation === requestVersion.current
    && !exporting && (result.snapshot.localDemo === true || Boolean(result.snapshot.exportToken
      && result.context && isRateContextCurrent(result.context) && hasRatePermission('reports.export')));

  const [searchQuery, setSearchQuery] = useState('');
  const [deptFilter, setDeptFilter] = useState('All Departments');
  const [cdFilter, setCdFilter] = useState('All Directors');
  const [bandFilter, setBandFilter] = useState('All Bands');

  const resetFilters = useCallback(() => {
    setSearchQuery('');
    setDeptFilter('All Departments');
    setCdFilter('All Directors');
    setBandFilter('All Bands');
    setOffset(0);
  }, []);

  useEffect(() => {
    mounted.current = true;
    loadReport();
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
  }, [loadReport, resetFilters]);

  const eligible = useMemo(() => getUtilizationEligibleEmployees(employees, [], [], snapshot?.date), [employees, snapshot?.date]);
  const hasData = status === 'ready' && eligible.length > 0;
  const limitedVisibility = Boolean(snapshot?.unavailableCount);
  const bandInput = useRef<HTMLSelectElement>(null);
  const filteredEmployees = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return eligible.filter(emp => {
      if (!emp.name.toLowerCase().includes(query) && !emp.employeeId.toLowerCase().includes(query)) return false;
      if (deptFilter !== 'All Departments' && emp.department !== deptFilter) return false;
      if (cdFilter !== 'All Directors' && emp.primaryCountryDirectorId !== cdFilter &&
          !emp.mappedCountryDirectorIds?.includes(cdFilter)) return false;
      if (bandFilter === 'above') return emp.plannedUtilization > settings.utilizationThresholdHigh;
      if (bandFilter === 'within') return emp.plannedUtilization >= settings.utilizationThresholdLow && emp.plannedUtilization <= settings.utilizationThresholdHigh;
      if (bandFilter === 'below') return emp.plannedUtilization < settings.utilizationThresholdLow;
      return true;
    });
  }, [eligible, searchQuery, deptFilter, cdFilter, bandFilter, settings]);

  const {departments, owners, scale, overAllocated, kpis} = useMemo(() => {
    type Tally = {count: number; total: number};
    const byDepartment = new Map<string, Tally>();
    const byOwner = new Map<string, Tally>();
    const add = (map: Map<string, Tally>, id: string, load: number) => {
      const tally = map.get(id) ?? {count: 0, total: 0};
      tally.count++;
      tally.total += load;
      map.set(id, tally);
    };
    const group = (id: string, name: string, tally: Tally): PlanGroup => ({
      id, name, count: tally.count, average: Math.round(tally.total / tally.count),
    });

    let total = 0;
    let bench = 0;
    let underutilized = 0;
    const exceptions: Employee[] = [];
    for (const person of eligible) {
      const load = person.plannedUtilization;
      total += load;
      if (load > settings.utilizationThresholdHigh) exceptions.push(person);
      if (load <= settings.benchThreshold) bench++;
      else if (load < settings.utilizationThresholdLow) underutilized++;
      add(byDepartment, person.department, load);
      for (const owner of new Set([person.primaryCountryDirectorId, ...(person.mappedCountryDirectorIds ?? [])])) {
        if (owner) add(byOwner, owner, load);
      }
    }
    const departments = Array.from(byDepartment, ([id, tally]) => group(id, id || 'Unassigned', tally))
      .sort((a, b) => b.average - a.average);
    const owners = directors.flatMap(owner => {
      const tally = byOwner.get(owner.id);
      return tally ? [group(owner.id, owner.name, tally)] : [];
    });
    const scale = owners.reduce((max, owner) => Math.max(max, owner.average), Math.max(100, departments[0]?.average ?? 0));
    const overAllocated = exceptions.sort((a,b) => b.plannedUtilization - a.plannedUtilization).slice(0, 4);
    const complete = !snapshot?.unavailableCount && eligible.length > 0;
    const kpis: KPIData[] = [
      {title:'Average planned', value:complete ? formatPercent(total / eligible.length) : 'Unavailable', icon:'Target'},
      {title:'Overloaded', value:exceptions.length, icon:'AlertTriangle'},
      {title:'Underutilized', value:underutilized, icon:'ArrowDownRight'},
      {title:'On bench', value:bench, icon:'Users'},
      {title:'Overload share', value:complete ? formatPercent(exceptions.length / eligible.length * 100, 0) : 'Unavailable', icon:'Activity'},
      {title:'Measured plans', value:eligible.length, icon:'FileCheck'},
    ];
    return {departments, owners, scale, overAllocated, kpis};
  }, [eligible, directors, settings, snapshot?.unavailableCount]);

  const handleExport = async () => {
    if (result.status !== 'ready' || !mounted.current || result.generation !== requestVersion.current || exportInFlight.current) return;
    const {context, snapshot} = result;
    if (!snapshot.localDemo && (!snapshot.exportToken || !context || !isRateContextCurrent(context) || !hasRatePermission('reports.export'))) return;
    exportInFlight.current = true;
    setExporting(true);
    setExportError('');
    try {
      if (snapshot.localDemo) {
        await downloadAuditedCsv('planned-utilization-export.csv', filteredEmployees.map(emp => ({
          employeeId: emp.employeeId,
          name: emp.name,
          department: emp.department,
          country: emp.country,
          countryDirector: directors.find(director => director.id === emp.primaryCountryDirectorId)?.name || emp.primaryCountryDirectorId,
          plannedUtilization: emp.plannedUtilization,
          actualUtilization: emp.actualUtilization,
          activeProjectCount: emp.activeProjectCount,
          status: emp.status,
          utilizationEligible: 'Yes',
        })), 'Planned Utilization');
      } else if (context && snapshot.exportToken) {
        const file = await utilizationReportService.exportPlanned({
          date:snapshot.date, expectedToken:snapshot.exportToken, workerIds:filteredEmployees.map(employee => employee.id),
        },context);
        if (isRateContextCurrent(context)) downloadCsvText(file.fileName,file.csv);
      }
    } catch (error) {
      if (context && isRateContextCurrent(context)) {
        if (error instanceof ApiClientError && [401, 403, 409].includes(error.status)) {
          // Even in the same session a transfer can invalidate a visible roster.
          const generation = ++requestVersion.current;
          resetFilters();
          setResult({ status: error.status === 409 ? 'changed' : 'exportDenied', generation, snapshot: null });
        } else {
          setExportError('Planned utilization export could not be confirmed. Check export history before retrying.');
        }
      }
    } finally {
      exportInFlight.current = false;
      if (mounted.current) setExporting(false);
    }
  };

  return (
    <div className="@container min-w-0 space-y-5 pb-12">
      <PageHeader
        title="Planned Utilization"
        subtitle="Compare assigned workload across the selected scope. Each eligible person counts once in the overall average."
        breadcrumb={['Reports', 'Planned utilization']}
        actions={
          <>
            <button type="button" onClick={loadReport} aria-label="Refresh planned utilization" className="btn-secondary inline-flex items-center gap-2 text-sm">
              <RefreshCw aria-hidden="true" size={16} /> Refresh
            </button>
            <button type="button" onClick={handleExport} aria-busy={exporting} disabled={!canExport} className="btn-primary inline-flex items-center gap-2 text-sm">
              <Download aria-hidden="true" size={16} /> Export Plan
            </button>
          </>
        }
      />
      <PlannedUtilizationStatus status={status} retry={loadReport} />
      {exporting && <p role="status" className="text-sm">Preparing the selected plans for download…</p>}
      {exportError && <p role="alert" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">{exportError}</p>}
      {snapshot && (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm font-medium text-heading">
          <span className="inline-flex flex-wrap items-center gap-2">
            <Calendar aria-hidden="true" size={16} />
            <time dateTime={snapshot.date}>As of {snapshot.date} UTC</time>
          </span>
          <span>{settings.utilizationThresholdLow}–{settings.utilizationThresholdHigh}% planning band</span>
          <span>Bench at or below {settings.benchThreshold}%</span>
        </div>
      )}
      {limitedVisibility && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
        {snapshot?.unavailableCount} unavailable due to incomplete project visibility.{' '}
        {hasData ? 'Counts, group averages and exports cover visible plans only.'
          : 'No eligible plans are visible. Allocation and overload cannot be assessed.'}
      </p>}
      {status === 'ready' && !hasData && !snapshot?.unavailableCount && (
        <p role="status" className="rounded-xl border border-border-light bg-white p-8 text-center text-sm text-body">
          No planned utilization data was returned.
        </p>
      )}
      {hasData && <>
        <KPIStrip kpis={kpis} />
        <section aria-label="Average planned load" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg">Average planned load</h2>
            <p className="inline-flex items-center gap-2 text-sm">
              <span aria-hidden="true" className="h-3.5 w-0.5 bg-primary" />100% allocation
            </p>
          </div>
          <div className="grid min-w-0 gap-4 @[42rem]:grid-cols-2">
            <PlanComparison title="By department" description="Highest average first. Percentages are rounded to whole numbers."
              groups={departments} scale={scale} limitedVisibility={limitedVisibility} />
            <PlanComparison title={`By ${term('regionalOwner')}`} description="Each plan counts once per primary or mapped group. Groups may overlap."
              groups={owners} scale={scale} limitedVisibility={limitedVisibility} />
          </div>
        </section>

        <section aria-label="Overload review" className="rounded-xl border border-border-light bg-white p-4 shadow-sm sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-base">
                {overAllocated.length || limitedVisibility ? <AlertTriangle aria-hidden="true" className="text-primary-strong" size={18} />
                  : <CheckCircle2 aria-hidden="true" className="text-emerald-800" size={18} />}
                Above {settings.utilizationThresholdHigh}% allocation
              </h2>
              <p className="mt-1 text-sm">{overAllocated.length
                ? 'Up to four highest loads across measured plans.'
                : limitedVisibility ? 'No overload among visible plans.' : 'No critical overload'}</p>
            </div>
            {overAllocated.length > 0 && <button type="button" className="btn-secondary inline-flex min-h-11 items-center gap-2 text-sm"
              onClick={() => { setBandFilter('above'); setOffset(0); bandInput.current?.focus(); }}>
              Filter by overload <ChevronRight size={16} aria-hidden="true" />
            </button>}
          </div>
          {overAllocated.length > 0 && <ol className="mt-3 grid gap-3 @[34rem]:grid-cols-2 @[65rem]:grid-cols-4">
            {overAllocated.map(person => (
              <li key={person.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-bg-secondary p-3 text-sm">
                <span className="min-w-0 font-medium text-heading [overflow-wrap:anywhere]">{person.name}</span>
                <Badge variant="danger" className="tabular-nums">{formatPercent(person.plannedUtilization)}</Badge>
              </li>
            ))}
          </ol>}
        </section>
        <section aria-label="Plan details" className="min-w-0 rounded-xl border border-border-light bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
            <div className="min-w-0 [overflow-wrap:anywhere]">
              <h2 className="text-base">{termTitle('employee')} plans</h2>
              <p className="mt-1 text-sm" aria-live="polite">{filteredEmployees.length} of {eligible.length} plans. Both exports include all matching rows across pages.</p>
            </div>
            <button type="button" onClick={handleExport} aria-busy={exporting} disabled={!canExport}
              className="btn-secondary inline-flex min-h-11 items-center gap-2 text-sm disabled:cursor-not-allowed disabled:opacity-50">
              <Download size={16} aria-hidden="true" /> CSV
            </button>
          </div>
          <div onChange={() => setOffset(0)} className="grid min-w-0 gap-3 px-4 pb-4 text-sm font-medium text-heading sm:px-5 sm:pb-5 @[32rem]:grid-cols-2 @[58rem]:grid-cols-4">
            <label className="min-w-0">Name or ID
              <input type="search" value={searchQuery} onChange={event => setSearchQuery(event.target.value)}
                className="report-filter" placeholder="Search plans" />
            </label>
            <label className="min-w-0">Department
              <select value={deptFilter} onChange={event => setDeptFilter(event.target.value)} className="report-filter">
                <option>All Departments</option>
                {deptFilter !== 'All Departments' && !departments.some(group => group.id === deptFilter) &&
                  <option value={deptFilter}>Unavailable department</option>}
                {departments.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
              </select>
            </label>
            <label className="min-w-0 [overflow-wrap:anywhere]">{termTitle('regionalOwner')}
              <select value={cdFilter} onChange={event => setCdFilter(event.target.value)} className="report-filter">
                <option value="All Directors">All {termPlural('regionalOwner')}</option>
                {cdFilter !== 'All Directors' && !directors.some(owner => owner.id === cdFilter) &&
                  <option value={cdFilter}>Unavailable {term('regionalOwner')}</option>}
                {directors.map(owner => <option key={owner.id} value={owner.id}>{owner.name}</option>)}
              </select>
            </label>
            <label className="min-w-0">Planned load
              <select ref={bandInput} value={bandFilter} onChange={event => setBandFilter(event.target.value)} className="report-filter">
                <option>All Bands</option>
                <option value="above">Over {settings.utilizationThresholdHigh}%</option>
                <option value="within">{settings.utilizationThresholdLow}–{settings.utilizationThresholdHigh}%</option>
                <option value="below">Under {settings.utilizationThresholdLow}%</option>
              </select>
            </label>
          </div>
          <ReportPagination start={offset} total={filteredEmployees.length} onChange={setOffset} />
          <table aria-label="Filtered plans" className="report-roster w-full table-fixed text-left text-sm">
            <thead className="bg-bg-secondary text-xs font-semibold text-body">
              <tr>
                <th scope="col" className="w-[32%]">{termTitle('employee')}</th>
                <th scope="col" className="w-[24%]">Department</th>
                <th scope="col" className="w-[22%]">Planned load</th>
                <th scope="col">{termPluralTitle('project')}</th>
              </tr>
            </thead>
            <tbody>
              {filteredEmployees.slice(offset, offset + reportPageSize).map(emp => (
                <tr key={emp.id} className="border-t border-border-light hover:bg-bg-secondary">
                  <td>
                    <Link to={`/employees/${emp.id}`} aria-label={`View profile for ${emp.name}`}
                      className="inline-flex min-h-11 max-w-full flex-col justify-center rounded text-heading">
                      <span className="font-semibold underline underline-offset-4">{emp.name}</span>
                      <span className="mt-1 text-xs text-body">{emp.employeeId}</span>
                    </Link>
                  </td>
                  <td>
                    <span className="report-label" aria-hidden="true">Department</span>
                    <span className="block text-heading">{emp.department}</span>
                    <span className="text-xs">{emp.country}</span>
                  </td>
                  <td>
                    <span className="report-label" aria-hidden="true">Planned load</span>
                    <span className="font-semibold tabular-nums text-heading">{formatPercent(emp.plannedUtilization)}</span>
                    {emp.plannedUtilization > settings.utilizationThresholdHigh && <span className="block text-xs font-medium text-red-800">Over band</span>}
                  </td>
                  <td>
                    <span className="report-label" aria-hidden="true">{termPluralTitle('project')}</span>
                    <span className="tabular-nums text-heading">{emp.activeProjectCount} active</span>
                  </td>
                </tr>
              ))}
              {!filteredEmployees.length && (
                <tr><td colSpan={4} className="text-center"><span role="status">No plans match these filters.</span></td></tr>
              )}
            </tbody>
          </table>
        </section>
      </>}
    </div>
  );
};
