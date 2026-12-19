import { TerminologyRevision } from '../config/RuntimeTerminology';
import React, { useContext, useState, useEffect, useMemo, useRef } from 'react';
import { ClientDeployment } from '../components/ClientDeployment';
import { MissingSubmissionReview } from '../components/MissingSubmissionReview';
import { dashboardService } from '../services/api';
import { ApiClientError, resetBackendCheck } from '../services/apiClient';
import { captureRateContext, isRateContextCurrent } from '../services/rateCandidates';
import { authService } from '../services/authService';
import type { DashboardReport, Project, WeeklyCoverage } from '../types';
import { Link } from 'react-router-dom';
import { cn } from '../lib/utils';
import {
  TrendingUp,
  Loader2,
  RefreshCcw,
  AlertCircle,
  ArrowUpRight,
  Briefcase,
  ShieldCheck,
  Users,
  UserRoundCheck,
  ClipboardList,
  ChartNoAxesColumn,
  MapPin,
} from 'lucide-react';
import { isProjectAvailableForPlanning, overlapsDateRange, getUtilizationEligibleEmployees } from '../services/calculations';

import { termPlural, termTitle } from '../config/terminology';

function StaffingSummary({staffing}: {staffing: DashboardReport['staffing']}) {
  return (
    <section aria-label="Staffing gaps" className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-border-light bg-white p-4 shadow-sm sm:p-5">
      <div className="min-w-0 flex-1 basis-64 space-y-1">
        <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold">
          <Briefcase size={17} aria-hidden="true" className="text-primary" /> Staffing gaps
          {staffing && <span className={cn('rounded-md px-2 py-0.5 text-sm tabular-nums',
            staffing.unassignedCount ? 'bg-amber-50 text-amber-900' : 'bg-emerald-50 text-emerald-900')}>
            {staffing.unassignedCount}
          </span>}
        </h2>
        <p className="text-sm leading-6 text-body">
          {staffing ? `Active ${termPlural('project')} with no active assignment visible in your scope on ${staffing.sourceDate} UTC.`
            : 'Staffing details are unavailable for this view.'}
        </p>
      </div>
      {staffing && staffing.projects.length > 0 && (
        <div className="min-w-0 flex-1 basis-72">
          <p className="text-xs font-medium text-body">Showing {staffing.projects.length} of {staffing.unassignedCount} in your portfolio</p>
          <ul className="mt-1 divide-y divide-border-light">
            {staffing.projects.map(project => (
              <li key={project.id}>
                <Link className="flex min-h-11 items-center justify-between gap-2 text-sm font-semibold text-heading hover:underline"
                  to={`/projects/${encodeURIComponent(project.id)}`}>
                  <span className="[overflow-wrap:anywhere]">{project.name}</span>
                  <ArrowUpRight className="shrink-0" aria-hidden="true" size={16} />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

const activeDirectory = (regionId: string) => regionId === 'all'
  ? '/employees?status=Active'
  : `/employees?status=Active&countryDirectorId=${encodeURIComponent(regionId)}`;

const weeklyPercent = (coverage?: WeeklyCoverage) =>
  coverage?.average == null ? 'Unavailable' : `${coverage.average}%`;

export const Dashboard = () => {
  useContext(TerminologyRevision);
  const [data, setData] = useState<Awaited<ReturnType<typeof dashboardService.getWorkspace>> | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'denied' | 'unavailable'>('loading');
  const generation = useRef(0);
  const [selectedCDId, setSelectedCDId] = useState<string>('all');
  const currentUser = authService.getCurrentUser();

  const fetchData = async () => {
    const request = ++generation.current;
    const context = captureRateContext();
    setStatus('loading');
    setData(null);
    try {
      const workspace = await dashboardService.getWorkspace();
      if (request !== generation.current) return;
      if (context && !isRateContextCurrent(context)) {
        setStatus('denied');
        return;
      }
      setData(workspace);
      if (currentUser?.role === 'CountryDirector' && currentUser.cdId) {
        setSelectedCDId(currentUser.cdId);
      } else {
        setSelectedCDId(id => workspace.directors.some(d => d.id === id) ? id : 'all');
      }
      setStatus('ready');
    } catch (error) {
      if (request !== generation.current) return;
      setStatus(error instanceof ApiClientError && [401, 403].includes(error.status) ? 'denied' : 'unavailable');
    }
  };

  useEffect(() => {
    void fetchData();
    return () => { generation.current++; };
  }, []);

  const stats = useMemo(() => {
    if (!data) return null;

    const activeEmps = data.employees.filter(e => e.status === 'Active');
    const utilizationEmps = getUtilizationEligibleEmployees(activeEmps, data.allocations, data.projects);

    // ROW 1: Global metrics (Always visible, non-filtered)
    const globalOverloaded = utilizationEmps.filter(e => e.plannedUtilization > data.settings.utilizationThresholdHigh);
    const currentDate = new Date().toISOString().split('T')[0];
    const projectsById = new Map<string, Project>(data.projects.map(project => [project.id, project]));
    const globalAvgPlanned = utilizationEmps.length > 0
      ? utilizationEmps.reduce((sum, e) => sum + e.plannedUtilization, 0) / utilizationEmps.length
      : 0;

    const globalStats = {
      totalEmployees: data.dashboardReport?.workforce.activePeople ?? activeEmps.length,
      utilizationEligibleEmployees: data.dashboardReport?.workforce.utilizationEligibleFte ?? utilizationEmps.length,
      governanceUsers: data.dashboardReport?.workforce.governanceUsers ?? activeEmps.length - utilizationEmps.length,
      avgPlanned: globalAvgPlanned,
      overloadedCount: globalOverloaded.length,
      pendingTimesheets: data.pendingTimesheets,
      dataQualityScore: data.dashboardReport?.dataQuality.score,
      dataQualityIssues: data.dashboardReport?.dataQuality.issueCount,
    };
    // ROW 2: Region stats for overview Matrix
    const regionStats = data.directors.map(cd => {
      const cdPeople = activeEmps.filter(e =>
        e.primaryCountryDirectorId === cd.id ||
        e.mappedCountryDirectorIds.includes(cd.id)
      );
      const cdEmps = getUtilizationEligibleEmployees(cdPeople, data.allocations, data.projects, currentDate);
      const cdEmployeeIds = new Set(cdEmps.map(employee => employee.id));
      const cdProjectIds = new Set<string>();
      const cdClients = new Set<string>();
      data.allocations
        .filter(allocation => allocation.status === 'Active' && cdEmployeeIds.has(allocation.employeeId) && overlapsDateRange(allocation.startDate, allocation.endDate, currentDate, currentDate))
        .forEach(allocation => {
          const project = projectsById.get(allocation.projectId);
          if (!project || !isProjectAvailableForPlanning(project, currentDate, currentDate)) return;
          cdProjectIds.add(project.id);
          cdClients.add(project.client);
        });
      const avgPlanned = cdEmps.length > 0 ? cdEmps.reduce((s, e) => s + e.plannedUtilization, 0) / cdEmps.length : 0;
      const weekly = data.dashboardReport?.weeklyActuals;
      return {
        id: cd.id,
        name: cd.name,
        region: cd.region,
        totalPeople: cdPeople.length,
        avgUtil: Math.round(avgPlanned),
        actual: weekly ? weekly.regions.find(region => region.id === cd.id)
          ?? {eligible: 0, measured: 0, average: null} : undefined,
        overCount: cdEmps.filter(e => e.plannedUtilization > data.settings.utilizationThresholdHigh).length,
        underCount: cdEmps.filter(e => e.plannedUtilization < data.settings.utilizationThresholdLow).length,
        projectCount: cdProjectIds.size,
        clientCount: cdClients.size,
      };
    });

    // FILTERED VIEW: Region-scoped operational detail
    let filteredEmployees = utilizationEmps;
    if (selectedCDId !== 'all') {
      filteredEmployees = filteredEmployees.filter(e =>
        e.primaryCountryDirectorId === selectedCDId ||
        e.mappedCountryDirectorIds.includes(selectedCDId)
      );
    }

    const filteredOverloaded = filteredEmployees.filter(e => e.plannedUtilization > data.settings.utilizationThresholdHigh);
    const filteredUnderutilized = filteredEmployees.filter(e => e.plannedUtilization < data.settings.utilizationThresholdLow && e.plannedUtilization > data.settings.benchThreshold);
    const filteredBench = filteredEmployees.filter(e => e.plannedUtilization <= data.settings.benchThreshold);

    return {
      globalStats,
      regionStats,
      filteredOverloaded,
      filteredUnderutilized,
      filteredBench,
      openProjects: data.projects.filter(project => project.status !== 'Completed').length,
    };
  }, [data, selectedCDId]);

  const selectedCD = useMemo(() => {
    if (selectedCDId === 'all') return null;
    return data?.directors.find(d => d.id === selectedCDId);
  }, [data, selectedCDId]);

  if (status === 'unavailable' || status === 'denied') {
    const denied = status === 'denied';
    return (
      <section role="alert" className="mx-auto my-16 max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <AlertCircle aria-hidden="true" size={24} className="mb-4 text-primary" />
        <h1 className="text-lg font-semibold text-heading">{denied ? 'Dashboard access restricted' : 'Dashboard unavailable'}</h1>
        <p className="mt-2 text-sm leading-6 text-body">
          {denied ? 'Check your active role and organization before trying again.' : 'We could not load the latest report. Try again to refresh all dashboard figures.'}
        </p>
        <button type="button" className="btn-primary mt-5 inline-flex items-center gap-2"
          onClick={() => { resetBackendCheck(); void fetchData(); }}>
          <RefreshCcw aria-hidden="true" size={16} /> Try again
        </button>
      </section>
    );
  }

  if (status === 'loading' || !data || !stats) {
    return (
      <div role="status" className="h-[60vh] flex items-center justify-center gap-3 text-sm text-body">
        <Loader2 aria-hidden="true" className="animate-spin text-primary" size={24} /> Loading dashboard
      </div>
    );
  }

  const sortedRegionStats = [...stats.regionStats].sort((a, b) => {
    const aRisk = a.overCount * 3 + a.underCount;
    const bRisk = b.overCount * 3 + b.underCount;
    return bRisk - aRisk || b.projectCount - a.projectCount || b.avgUtil - a.avgUtil;
  });
  const selectedRegionStats = selectedCDId === 'all'
    ? null
    : stats.regionStats.find(region => region.id === selectedCDId);
  const selectedScopeName = selectedRegionStats?.name || 'Consolidated View';
  const selectedScopeRegion = selectedRegionStats?.region || 'Global Portfolio';
  const staffing = data.dashboardReport?.staffing;
  const weekly = data.dashboardReport?.weeklyActuals;
  const selectedScopeActual = selectedCDId === 'all' ? weekly?.overall : selectedRegionStats?.actual;
  const selectedScopeRisk = selectedRegionStats?.overCount ?? stats.globalStats.overloadedCount;
  const selectedScopeTeam = selectedRegionStats?.totalPeople ?? stats.globalStats.totalEmployees;
  const selectedScopeProjects = selectedRegionStats?.projectCount ?? stats.openProjects;
  const followUps = [
    {heading: 'Overloaded', people: stats.filteredOverloaded, Icon: AlertCircle, detail: 'View profile', profile: true},
    {heading: 'Underutilized', people: [...stats.filteredUnderutilized, ...stats.filteredBench], Icon: TrendingUp, detail: 'View allocations', profile: false},
  ];
  return (
    <div className="operations-dashboard space-y-5 pb-12 text-sm text-body [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Operations Dashboard</h1>
          {data.dashboardReport && (
            <p className="mt-1 text-sm">
              Updated <time dateTime={data.dashboardReport.generatedAt}>
                {new Date(data.dashboardReport.generatedAt).toLocaleString(undefined, {dateStyle:'medium', timeStyle:'short'})}
              </time>
            </p>
          )}
        </div>
        <button onClick={fetchData} className="btn-secondary inline-flex min-h-11 items-center gap-2 px-4">
          <RefreshCcw size={16} aria-hidden="true" /> Refresh Dashboard
        </button>
      </div>

      <section aria-label="Portfolio totals" className="overflow-hidden rounded-2xl border border-border-light bg-white shadow-sm">
        <dl className="grid grid-cols-2 gap-px bg-border-light md:grid-cols-4">
          {[
            {label:'Active people', value:stats.globalStats.totalEmployees, detail:`${stats.globalStats.governanceUsers} in governance`, Icon:Users},
            {label:'Eligible people', value:stats.globalStats.utilizationEligibleEmployees, detail:'Utilization reporting', Icon:UserRoundCheck},
            {label:'Average plan', value:`${stats.globalStats.avgPlanned.toFixed(1)}%`, detail:'Planned delivery load', Icon:ChartNoAxesColumn},
            {label:'Awaiting approval', value:stats.globalStats.pendingTimesheets, detail:`Submitted ${termPlural('worklog')}`, Icon:ClipboardList},
          ].map(({label, value, detail, Icon}) => (
            <div key={label} className="min-w-0 bg-white p-4 sm:p-5">
              <dt className="metric-label flex flex-wrap items-center gap-2">
                <Icon size={17} aria-hidden="true" className="hidden shrink-0 lg:block" />{label}
              </dt>
              <dd className="mt-2 text-2xl font-semibold tabular-nums tracking-tight text-heading sm:text-3xl">{value}</dd>
              <dd className="mt-1 text-xs leading-5">{detail}</dd>
            </div>
          ))}
        </dl>
        {data.dashboardReport && (
          <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-1 border-t border-border-light bg-bg-secondary px-4 py-2 sm:px-5">
            <section aria-label="Data confidence" className="flex flex-wrap items-center gap-x-3">
              <span className="inline-flex items-center gap-2 font-semibold text-heading">
                <ShieldCheck aria-hidden="true" size={17} className="text-primary-strong" />Data confidence {stats.globalStats.dataQualityScore}%
              </span>
              <Link to="/reports/data-quality" className="inline-flex min-h-11 items-center gap-1 font-medium text-heading underline underline-offset-4">
                <span className="sr-only">Review data quality, </span>
                {stats.globalStats.dataQualityIssues} open issue{stats.globalStats.dataQualityIssues === 1 ? '' : 's'}
                <ArrowUpRight aria-hidden="true" size={15} />
              </Link>
            </section>
            {staffing?.unassignedCount === 0 && (
              <section aria-label="Staffing gaps" className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1">
                <h2 className="inline-flex items-center gap-2 text-sm font-semibold">
                  <Briefcase size={17} aria-hidden="true" className="text-primary-strong" /> Staffing gaps
                  <span className="rounded-md bg-emerald-50 px-2 py-0.5 tabular-nums text-emerald-900">0</span>
                </h2>
                <p className="text-xs leading-5">Active {termPlural('project')} in scope, checked <time className="whitespace-nowrap" dateTime={staffing.sourceDate}>{staffing.sourceDate} UTC</time></p>
                <span className="sr-only">Counts active {termPlural('project')} with no visible active assignment.</span>
              </section>
            )}
          </div>
        )}
      </section>

      {staffing?.unassignedCount !== 0 && <StaffingSummary staffing={staffing ?? null} />}

      <section aria-label="Portfolio review" className="overflow-hidden rounded-2xl border border-border-light bg-white shadow-sm">
        <div>
          <div className="grid items-center gap-x-6 gap-y-4 bg-slate-dark px-4 py-4 text-white sm:px-6 md:grid-cols-[1fr_auto] xl:grid-cols-[1fr_auto_minmax(18rem,1.25fr)]">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-xs font-medium text-white/80">
                <MapPin size={15} aria-hidden="true" className="shrink-0 text-primary-on-dark" /> {selectedScopeRegion}
              </p>
              <h2 className="mt-1 text-xl font-semibold tracking-tight text-white" aria-live="polite">{selectedScopeName}</h2>
              <div className="mt-1 flex flex-wrap gap-x-4 text-sm">
                <Link to={activeDirectory(selectedCDId)} className="inline-flex min-h-11 items-center gap-1.5 font-medium underline decoration-primary-on-dark underline-offset-4">
                  Active people <span className="font-semibold tabular-nums">{selectedScopeTeam}</span>
                </Link>
                <Link to={selectedCDId === 'all' ? '/projects' : `/projects?countryDirectorId=${encodeURIComponent(selectedCDId)}`}
                  className="inline-flex min-h-11 items-center gap-1.5 font-medium underline decoration-primary-on-dark underline-offset-4">
                  Projects <span className="font-semibold tabular-nums">{selectedScopeProjects}</span>
                </Link>
              </div>
            </div>
            <div className="flex flex-wrap gap-x-6 gap-y-3 border-y border-white/20 py-4 md:border-x md:border-y-0 md:px-6 md:py-1">
              {selectedRegionStats && (
                <div>
                  <p className="text-xs font-semibold text-primary-on-dark">Region plan</p>
                  <p className="mt-1 text-xl font-semibold tabular-nums">{selectedRegionStats.avgUtil}%</p>
                </div>
              )}
              <div>
                <p className="text-xs font-semibold text-primary-on-dark">Weekly actual</p>
                <p className={cn('mt-1 font-semibold tabular-nums', selectedScopeActual?.average == null ? 'text-base' : 'text-xl')}>
                  {weeklyPercent(selectedScopeActual)}
                </p>
                {selectedCDId === 'all' && weekly && selectedScopeActual && (
                  <Link className="inline-flex min-h-11 items-center gap-1 text-xs font-semibold underline underline-offset-4" to="/reports/utilization?lens=actual">
                    Review weekly actuals <ArrowUpRight size={14} aria-hidden="true" />
                  </Link>
                )}
              </div>
              <div>
                <p className="text-xs font-semibold text-primary-on-dark">Overloaded</p>
                <p className="mt-1 flex items-center gap-2 text-xl font-semibold tabular-nums">
                  <span className={cn('size-2 rounded-full', selectedScopeRisk ? 'bg-primary-on-dark' : 'bg-emerald-300')} />
                  {selectedScopeRisk}
                </p>
                <Link to="/allocations" className="inline-flex min-h-11 items-center gap-1 text-xs font-semibold underline underline-offset-4">
                  Review load <ArrowUpRight size={14} aria-hidden="true" />
                </Link>
              </div>
            </div>
            {weekly && selectedScopeActual ? (
              <div className="text-xs leading-5 text-white/90 md:col-span-2 xl:col-auto">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <p className="text-sm font-semibold text-white">{selectedScopeActual.measured} of {selectedScopeActual.eligible} measured</p>
                  <p>Weeks ending by {weekly.sourceDate} UTC</p>
                </div>
                {selectedScopeActual.eligible > 0 && (
                  <div className="my-2 h-1.5 overflow-hidden rounded-full bg-white/20" aria-hidden="true">
                    <div className="h-full rounded-full bg-primary-on-dark" style={{width:`${100 * selectedScopeActual.measured / selectedScopeActual.eligible}%`}} />
                  </div>
                )}
                <p>{weekly.expectedWeeklyHours > 0
                  ? `Average billable share of a ${weekly.expectedWeeklyHours}-hour week, using each person's latest approved timesheet.`
                  : 'Weekly hours must be positive to measure utilization.'}</p>
              </div>
            ) : (
              <p className="text-sm text-white/80 md:col-span-2 xl:col-auto">Weekly coverage is unavailable for this view.</p>
            )}
          </div>

          <div className="p-4 lg:p-5">
            <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3 mb-3">
              <div>
                <h3 className="font-semibold text-heading">{termTitle('regionalOwner')} portfolio</h3>
                <p className="mt-1 text-xs text-body">Select a region to review its figures. Global totals count people in multiple regions once.</p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 rounded-2xl bg-slate-50 border border-slate-100 p-1">
                <button
                  aria-pressed={selectedCDId === 'all'}
                  onClick={() => setSelectedCDId('all')}
                  className={cn(
                    "px-3 py-1.5 rounded-xl text-sm font-semibold transition-colors",
                    selectedCDId === 'all' ? "bg-primary text-white shadow-sm" : "text-body hover:text-heading"
                  )}
                >
                  All Regions
                </button>
                <Link to="/employees" className="inline-flex items-center rounded-xl px-3 text-sm font-semibold text-heading hover:underline">
                  Directory
                </Link>
              </div>
            </div>

            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,17rem),1fr))] gap-3">
              {sortedRegionStats.map(region => {
                const isSelected = selectedCDId === region.id;
                return (
                  <div
                    key={region.id}
                    className={cn(
                      "@container relative min-w-0 rounded-xl border p-4 transition-colors",
                      isSelected
                        ? "border-primary bg-primary-soft ring-1 ring-primary"
                        : "border-slate-200 bg-white hover:border-primary/40 hover:bg-slate-50"
                    )}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-medium text-body">{region.region}</p>
                        <h4 className="mt-1 text-sm font-semibold text-heading">
                          <button type="button" aria-pressed={isSelected} onClick={() => setSelectedCDId(region.id)}
                            className="text-left hover:underline after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-primary">
                            {region.name}
                          </button>
                        </h4>
                      </div>
                      <div className={cn(
                        "rounded-md px-2 py-1 text-xs font-semibold",
                        region.overCount ? "bg-amber-50 text-amber-900" : "bg-slate-100 text-heading"
                      )}>
                        {region.overCount} overloaded
                      </div>
                    </div>

                    <div className="mt-3 grid grid-cols-2 gap-3 @lg:grid-cols-4">
                      <div>
                        <p className="text-xs font-semibold text-primary-strong">Planned</p>
                        <p className="text-base font-semibold text-heading tabular-nums">{region.avgUtil}%</p>
                      </div>
                      <div>
                        <p className="text-xs font-semibold text-primary-strong">Weekly actuals</p>
                        <p className="text-base font-semibold text-heading tabular-nums">{region.actual?.average == null
                          ? <span aria-label="Unavailable">—</span> : weeklyPercent(region.actual)}</p>
                      </div>
                      <Link
                        to={activeDirectory(region.id)}
                        className="relative rounded-lg -m-1 p-1 hover:bg-white hover:shadow-sm"
                        title={`Open employees mapped to ${region.name}`}
                      >
                        <p className="text-xs font-semibold text-primary-strong">Active people</p>
                        <p className="text-base font-semibold text-heading tabular-nums underline decoration-primary/30 underline-offset-2">{region.totalPeople}</p>
                      </Link>
                      <Link
                        to={`/projects?countryDirectorId=${encodeURIComponent(region.id)}`}
                        className="relative rounded-lg -m-1 p-1 hover:bg-white hover:shadow-sm"
                        title={`Open projects associated with ${region.name}`}
                      >
                        <p className="text-xs font-semibold text-primary-strong">Projects</p>
                        <p className="text-base font-semibold text-heading tabular-nums underline decoration-primary/30 underline-offset-2">{region.projectCount}</p>
                      </Link>
                    </div>

                    <div className="mt-3 space-y-1.5">
                      <div aria-hidden="true" className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className={cn("h-full rounded-full", region.avgUtil > data.settings.utilizationThresholdHigh ? "bg-danger" : "bg-slate-dark")}
                          style={{ width: `${Math.min(region.avgUtil, 100)}%` }}
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-1 text-xs font-medium text-body">
                        <Link
                          to={`/clients?countryDirectorId=${encodeURIComponent(region.id)}`}
                          className="relative inline-flex items-center gap-1 rounded-lg -mx-1 px-1.5 py-1 text-heading underline underline-offset-4 hover:bg-white"
                          title={`Open clients associated with ${region.name}`}
                        >
                          {region.clientCount} client{region.clientCount === 1 ? '' : 's'} in scope
                          <ArrowUpRight size={11} />
                        </Link>
                        {region.actual && <span>{region.actual.measured} of {region.actual.eligible} measured</span>}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      <section aria-labelledby="follow-ups" className="rounded-2xl border border-border-light bg-white p-4 shadow-sm sm:p-5">
        <h2 id="follow-ups" className="text-lg font-semibold">Action queue</h2>
        <p className="mt-1">Planned load and weekly submissions for {selectedCD?.name ?? 'all regions'}.</p>
        <div className="mt-5 grid grid-cols-[repeat(auto-fit,minmax(min(100%,17rem),1fr))] gap-6">
          {followUps.map(({heading, people, Icon, detail, profile}) => (
            <div key={heading} className="min-w-0">
              <h3 className="flex items-center gap-2 text-sm font-semibold">
                <Icon size={16} aria-hidden="true" />
                {heading}
                <span className="rounded-md bg-slate-100 px-2 py-0.5 tabular-nums">{people.length}</span>
              </h3>
              {people.length === 0 && <p className="mt-3">No one in this group.</p>}
              {people.length > 3 && <p className="mt-2 text-xs">Showing 3 of {people.length}</p>}
              <ul className="mt-2 divide-y divide-border-light">
                {people.slice(0, 3).map(person => (
                  <li key={person.id}>
                    <Link to={profile ? `/employees/${encodeURIComponent(person.id)}` : '/allocations'}
                      className="flex items-center justify-between gap-2 rounded-lg py-3 hover:bg-bg-secondary">
                      <span className="min-w-0">
                        <span className="block font-semibold text-heading">{person.name}</span>
                        <span className="text-xs underline underline-offset-2">{detail}</span>
                      </span>
                      <span className={cn('shrink-0 font-semibold tabular-nums', profile ? 'text-rose-800' : 'text-amber-900')}>
                        {person.plannedUtilization}%
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <MissingSubmissionReview directorId={selectedCDId} />
        </div>
      </section>

      <section aria-labelledby="deployment" className="rounded-2xl border border-border-light bg-white p-4 shadow-sm sm:p-5">
        <h2 id="deployment" className="text-lg font-semibold">Client deployment</h2>
        <p className="mb-4 mt-1">Eligible planned hours by client for {selectedCD?.name ?? 'all regions'}.</p>
        <ClientDeployment directorId={selectedCDId} />
      </section>
    </div>
  );
};
