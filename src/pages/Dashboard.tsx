import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Card } from '../components/ui/Card';
import { ClientDeployment } from '../components/ClientDeployment';
import { MissingSubmissionReview } from '../components/MissingSubmissionReview';
import { dashboardService } from '../services/api';
import { ApiClientError, resetBackendCheck } from '../services/apiClient';
import { captureRateContext, isRateContextCurrent } from '../services/rateCandidates';
import { authService } from '../services/authService';
import type { Allocation, Employee, Project, WeeklyCoverage } from '../types';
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
  MapPin,
} from 'lucide-react';
import { isProjectAvailableForPlanning, overlapsDateRange, getUtilizationEligibleEmployees } from '../services/calculations';

import { productConfig } from '../config/productConfig';

const weeklyPercent = (coverage?: WeeklyCoverage) =>
  coverage?.average == null ? 'Unavailable' : `${coverage.average}%`;

export const Dashboard = () => {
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
    const globalUnderutilized = utilizationEmps.filter(e => e.plannedUtilization < data.settings.utilizationThresholdLow && e.plannedUtilization > data.settings.benchThreshold);
    const globalBench = utilizationEmps.filter(e => e.plannedUtilization <= data.settings.benchThreshold);
    const currentDate = new Date().toISOString().split('T')[0];
    const projectsById = new Map<string, Project>(data.projects.map(project => [project.id, project]));
    const currentStaffedProjectIds = new Set(data.allocations
      .filter(allocation => {
        const project = projectsById.get(allocation.projectId);
        return allocation.status === 'Active' &&
          project?.status === 'Active' &&
          isProjectAvailableForPlanning(project, currentDate, currentDate) &&
          overlapsDateRange(allocation.startDate, allocation.endDate, currentDate, currentDate);
      })
      .map(allocation => allocation.projectId));
    const globalProjectsAtRisk = data.projects.filter(p =>
      p.status === 'On Hold' ||
      (p.status === 'Active' && isProjectAvailableForPlanning(p, currentDate, currentDate) && !currentStaffedProjectIds.has(p.id))
    );

    const globalAvgPlanned = utilizationEmps.length > 0
      ? utilizationEmps.reduce((sum, e) => sum + e.plannedUtilization, 0) / utilizationEmps.length
      : 0;

    const globalStats = {
      totalEmployees: data.dashboardReport?.workforce.activePeople ?? activeEmps.length,
      utilizationEligibleEmployees: data.dashboardReport?.workforce.utilizationEligibleFte ?? utilizationEmps.length,
      governanceUsers: data.dashboardReport?.workforce.governanceUsers ?? activeEmps.length - utilizationEmps.length,
      avgPlanned: globalAvgPlanned,
      overloadedCount: globalOverloaded.length,
      underutilizedCount: globalUnderutilized.length + globalBench.length,
      pendingTimesheets: data.pendingTimesheets,
      projectsAtRisk: data.dashboardReport?.projectStaffingRisks ?? globalProjectsAtRisk.length,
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
        teamSize: cdEmps.length,
        totalPeople: cdPeople.length,
        governanceUsers: cdPeople.length - cdEmps.length,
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

    // Project Health (Row 5)
    let filteredProjects = data.projects;
    if (selectedCDId !== 'all') {
      const filteredEmpIds = new Set(filteredEmployees.map(e => e.id));
      const filteredAllocations = data.allocations.filter(a =>
        filteredEmpIds.has(a.employeeId) &&
        a.status === 'Active' &&
        overlapsDateRange(a.startDate, a.endDate, currentDate, currentDate)
      );
      const activeProjIds = new Set(filteredAllocations.map(a => a.projectId));
      filteredProjects = data.projects.filter(p => activeProjIds.has(p.id) && isProjectAvailableForPlanning(p, currentDate, currentDate));
    }

    const avgPlanned = filteredEmployees.length > 0
      ? filteredEmployees.reduce((sum, e) => sum + e.plannedUtilization, 0) / filteredEmployees.length
      : 0;

    return {
      globalStats,
      regionStats,
      filteredEmployees,
      filteredOverloaded,
      filteredUnderutilized,
      filteredBench,
      filteredProjects,
      avgPlanned,
      activeProjectsCount: filteredProjects.length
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
  const selectedScopeUtil = selectedRegionStats?.avgUtil ?? Math.round(stats.globalStats.avgPlanned);
  const weekly = data.dashboardReport?.weeklyActuals;
  const selectedScopeActual = selectedCDId === 'all' ? weekly?.overall : selectedRegionStats?.actual;
  const selectedScopeRisk = selectedRegionStats?.overCount ?? stats.globalStats.overloadedCount;
  const selectedScopeTeam = selectedRegionStats?.teamSize ?? stats.globalStats.totalEmployees;
  const selectedScopeProjects = selectedRegionStats?.projectCount ?? stats.filteredProjects.filter(project => project.status !== 'Completed').length;
  const selectedScopeHealth = selectedScopeRisk > 3
    ? 'Needs Action'
    : selectedScopeRisk > 0 || selectedScopeUtil < data.settings.utilizationThresholdLow
      ? 'Watch'
      : 'Healthy';
  const dashboardDate = new Date().toISOString().split('T')[0];
  const dashboardEmployeesById = new Map(data.employees.map(employee => [employee.id, employee]));
  const getProjectResourceRows = (project: Project) => {
    if (!isProjectAvailableForPlanning(project, dashboardDate, dashboardDate)) return [];

    return data.allocations
      .filter(allocation =>
        allocation.projectId === project.id &&
        allocation.status === 'Active' &&
        overlapsDateRange(allocation.startDate, allocation.endDate, dashboardDate, dashboardDate)
      )
      .map(allocation => {
        const employee = dashboardEmployeesById.get(allocation.employeeId);
        return employee ? { allocation, employee } : null;
      })
      .filter(Boolean)
      .sort((a, b) => b!.allocation.percentage - a!.allocation.percentage || a!.employee.name.localeCompare(b!.employee.name)) as {
        allocation: Allocation;
        employee: Employee;
      }[];
  };
  const staffingGapProjects = stats.filteredProjects.filter(project => getProjectResourceRows(project).length === 0);

  return (
    <div className="space-y-5 pb-20">
      {/* HEADER SECTION */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-heading">Operations Dashboard</h1>
          <p className="text-xs text-body opacity-60">Connected as {currentUser?.name} • {currentUser?.role}</p>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={fetchData}
            className="flex items-center gap-2 px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-[10px] font-bold text-heading hover:bg-slate-50 transition-all"
          >
            <RefreshCcw size={14} /> Refresh Dashboard
          </button>
        </div>
      </div>

      {data.dashboardReport && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-5 py-3">
          <div>
            <p className="text-[10px] font-black uppercase tracking-widest text-primary">Production Evidence</p>
            <p className="mt-1 text-xs font-bold text-heading">
              Data confidence {stats.globalStats.dataQualityScore ?? 0}% with {stats.globalStats.dataQualityIssues ?? 0} open issue{stats.globalStats.dataQualityIssues === 1 ? '' : 's'}.
              {' '}Generated {new Date(data.dashboardReport.generatedAt).toLocaleString()}.
            </p>
          </div>
          <Link to="/reports/data-quality" className="btn-primary flex items-center gap-2 px-4 py-2.5 text-xs">
            <ShieldCheck size={14} /> Data Quality
          </Link>
        </div>
      )}

      {/* ROW 1 — GLOBAL COMPANY METRICS */}
      <section>
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-4">
          {[
            { label: 'Active People', value: stats.globalStats.totalEmployees, sub: `${stats.globalStats.governanceUsers} governance`, color: 'slate' },
            { label: 'Delivery people', value: stats.globalStats.utilizationEligibleEmployees, sub: 'Utilization population', color: 'slate' },
            { label: 'Avg Planned', value: `${stats.globalStats.avgPlanned.toFixed(1)}%`, sub: 'Delivery load', color: 'slate' },
            { label: 'Pending Logs', value: stats.globalStats.pendingTimesheets, sub: 'Timesheets needing action', color: 'orange' },
            { label: 'Staffing Gaps', value: stats.globalStats.projectsAtRisk, sub: 'Projects without staff', color: 'rose' }
          ].map((kpi, i) => (
            <div key={i} className="bg-white border border-slate-200 p-4 rounded-xl shadow-sm">
              <p className="mb-1 text-xs font-medium text-body">{kpi.label}</p>
              <h3 className={cn(
                "text-2xl font-black tabular-nums",
                (kpi.color === 'rose' || kpi.color === 'orange') && kpi.value > 0 ? "text-rose-600" : "text-heading"
              )}>{kpi.value}</h3>
              <p className="mt-1 text-xs text-body">{kpi.sub}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ROW 2 - REGION / COUNTRY DIRECTOR VIEW */}
      <section className="bg-white border border-slate-200 rounded-3xl shadow-sm overflow-hidden">
        <div>
          <div className="grid items-center gap-6 bg-slate-dark p-5 text-white xl:grid-cols-[1fr_1.45fr_1.25fr] xl:p-6">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-xs font-medium text-white/80">
                <MapPin size={15} aria-hidden="true" /> {selectedScopeRegion}
              </p>
              <h2 className="mt-2 break-words text-xl font-semibold tracking-tight">{selectedScopeName}</h2>
              <div className="mt-3 flex flex-wrap items-center gap-4 text-xs">
                <span className="inline-flex items-center gap-2">
                  <span className={cn("size-2 rounded-full", selectedScopeHealth === 'Healthy' ? "bg-success" : selectedScopeHealth === 'Watch' ? "bg-primary" : "bg-danger")} />
                  {selectedScopeHealth}
                </span>
                <Link to="/allocations" className="inline-flex items-center gap-1 font-semibold underline underline-offset-4">
                  Review load <ArrowUpRight size={14} aria-hidden="true" />
                </Link>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
                {[
                  { label: 'Planned', value: `${selectedScopeUtil}%`, href: null },
                  { label: 'Weekly actual', value: weeklyPercent(selectedScopeActual), href: null },
                  { label: 'People', value: selectedScopeTeam, href: selectedCDId === 'all' ? '/employees' : `/employees?countryDirectorId=${selectedCDId}` },
                  { label: 'Projects', value: selectedScopeProjects, href: selectedCDId === 'all' ? '/projects' : `/projects?countryDirectorId=${selectedCDId}` },
                ].map(metric => {
                  const content = (
                    <>
                      <p className="text-xs font-medium text-white/80">{metric.label}</p>
                      <p className={cn(
                        "font-bold mt-0.5 tabular-nums", metric.value === 'Unavailable' ? "text-sm" : "text-xl",
                        metric.href && "underline decoration-primary/40 underline-offset-4"
                      )}>{metric.value}</p>
                    </>
                  );
                  return metric.href ? (
                    <Link
                      key={metric.label}
                      to={metric.href}
                      className="rounded-xl border border-white/10 bg-white/[0.04] p-3 transition-all hover:border-primary/50 hover:bg-white/[0.08] focus:outline-none focus:ring-2 focus:ring-primary/30"
                      title={`Open ${metric.label.toLowerCase()} for ${selectedScopeName}`}
                    >
                      {content}
                    </Link>
                  ) : (
                    <div key={metric.label} className="rounded-xl border border-white/10 bg-white/[0.04] p-3">
                      {content}
                    </div>
                  );
                })}
            </div>
            {weekly && selectedScopeActual ? (
              <div className="text-xs leading-5 text-white/80">
                <p className="mb-1 font-semibold text-white">{selectedScopeActual.measured} of {selectedScopeActual.eligible} measured</p>
                <p>{weekly.expectedWeeklyHours > 0
                  ? `Average billable share of a ${weekly.expectedWeeklyHours}-hour week, using each person's latest approved timesheet.`
                  : 'Weekly hours must be positive to measure utilization.'}</p>
                <p>Weeks ending by {weekly.sourceDate} UTC</p>
                {selectedCDId === 'all' && <Link className="mt-2 inline-flex items-center gap-1 font-semibold text-white underline underline-offset-4" to="/reports/utilization/actual">
                  Review weekly actuals <ArrowUpRight size={14} aria-hidden="true" />
                </Link>}
              </div>
            ) : (
              <p className="text-sm text-white/80">Weekly coverage is unavailable for this view.</p>
            )}
          </div>

          <div className="p-4 lg:p-5">
            <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3 mb-3">
              <div>
                <h3 className="font-semibold text-heading">{productConfig.terminology.regionalOwner} portfolio</h3>
                <p className="mt-1 text-xs text-body">Select a region to review its figures. Global totals count people in multiple regions once.</p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5 rounded-2xl bg-slate-50 border border-slate-100 p-1">
                <button
                  aria-pressed={selectedCDId === 'all'}
                  onClick={() => setSelectedCDId('all')}
                  className={cn(
                    "px-3 py-1.5 rounded-xl text-xs font-semibold transition-all",
                    selectedCDId === 'all' ? "bg-white text-primary shadow-sm" : "text-slate-400 hover:text-heading"
                  )}
                >
                  All Regions
                </button>
                <Link to="/employees" className="px-3 py-1.5 rounded-xl text-xs font-semibold text-slate-400 hover:text-heading">
                  Directory
                </Link>
              </div>
            </div>

            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,17rem),1fr))] gap-3">
              {sortedRegionStats.map(region => {
                const isSelected = selectedCDId === region.id;
                const health = region.overCount > 2 ? 'Needs Action' : region.overCount > 0 || region.avgUtil < data.settings.utilizationThresholdLow ? 'Watch' : 'Healthy';
                return (
                  <div
                    key={region.id}
                    className={cn(
                      "group relative rounded-xl border p-4 transition-all",
                      isSelected
                        ? "border-primary bg-orange-50/70 shadow-sm"
                        : "border-slate-200 bg-white hover:border-primary/40 hover:bg-slate-50"
                    )}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-xs font-medium text-body">{region.region}</p>
                        <h4 className="mt-1 text-sm font-semibold text-heading">
                          <button type="button" aria-pressed={isSelected} onClick={() => setSelectedCDId(region.id)}
                            className="text-left after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-primary">
                            {region.name}
                          </button>
                        </h4>
                      </div>
                      <div className={cn(
                        "rounded-full px-2 py-0.5 text-xs font-semibold",
                        health === 'Healthy' ? "bg-green-50 text-success" : health === 'Watch' ? "bg-orange-50 text-primary" : "bg-rose-50 text-danger"
                      )}>
                        {health}
                      </div>
                    </div>

                    <div className="mt-4 grid grid-cols-[1fr_1.5fr_1fr_1fr] gap-2">
                      <div>
                        <p className="text-xs font-medium text-body">Plan</p>
                        <p className="text-sm font-black text-heading tabular-nums">{region.avgUtil}%</p>
                      </div>
                      <div>
                        <p className="text-xs font-medium text-body">Actual</p>
                        <p className="text-sm font-bold text-heading tabular-nums">{region.actual?.average == null
                          ? <span aria-label="Unavailable">—</span> : weeklyPercent(region.actual)}</p>
                      </div>
                      <Link
                        to={`/employees?countryDirectorId=${region.id}`}
                        className="relative rounded-lg -m-1 p-1 hover:bg-white hover:shadow-sm transition-all focus:outline-none focus:ring-2 focus:ring-primary/20"
                        title={`Open employees mapped to ${region.name}`}
                      >
                        <p className="text-xs font-medium text-body group-hover:text-primary">People</p>
                        <p className="text-sm font-black text-heading tabular-nums underline decoration-primary/30 underline-offset-2">{region.teamSize}</p>
                      </Link>
                      <Link
                        to={`/projects?countryDirectorId=${region.id}`}
                        className="relative rounded-lg -m-1 p-1 hover:bg-white hover:shadow-sm transition-all focus:outline-none focus:ring-2 focus:ring-primary/20"
                        title={`Open projects associated with ${region.name}`}
                      >
                        <p className="text-xs font-medium text-body group-hover:text-primary">Projects</p>
                        <p className="text-sm font-black text-heading tabular-nums underline decoration-primary/30 underline-offset-2">{region.projectCount}</p>
                      </Link>
                    </div>

                    <div className="mt-3 space-y-1.5">
                      <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className={cn("h-full rounded-full", region.avgUtil > data.settings.utilizationThresholdHigh ? "bg-danger" : "bg-primary")}
                          style={{ width: `${Math.min(region.avgUtil, 100)}%` }}
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-1 text-xs font-medium text-body">
                        <Link
                          to={`/clients?countryDirectorId=${region.id}`}
                          className="relative inline-flex items-center gap-1 rounded-lg -mx-1 px-1.5 py-1 text-primary hover:bg-white hover:shadow-sm transition-all focus:outline-none focus:ring-2 focus:ring-primary/20"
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

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* ROW 3 — ACTION QUEUE */}
        <div className="lg:col-span-12">
          <Card
            title="Action Queue"
            subtitle={selectedCD ? `People and delivery follow-ups for ${selectedCD.region}` : "People and delivery follow-ups for All Regions"}
          >
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mt-4">
              {/* Overloaded */}
              <div className="space-y-3">
                <p className="text-[10px] font-extrabold text-rose-500 uppercase tracking-widest flex items-center gap-1.5 border-b border-rose-100 pb-2">
                  <AlertCircle size={12} /> Overloaded
                </p>
                {stats.filteredOverloaded.slice(0, 3).map(e => (
                  <div key={e.id} className="p-3 bg-white border border-slate-100 rounded-xl flex items-center justify-between">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-heading truncate">{e.name}</p>
                      <p className="text-[9px] font-bold text-rose-600">{e.plannedUtilization}% Load</p>
                    </div>
                    <Link to={`/employees/${e.id}`} className="text-[9px] font-bold text-rose-600 hover:underline">REASSIGN</Link>
                  </div>
                ))}
                {stats.filteredOverloaded.length === 0 && <p className="text-[10px] italic text-slate-300">Clear.</p>}
              </div>

              {/* Underutilized */}
              <div className="space-y-3">
                <p className="text-[10px] font-extrabold text-orange-500 uppercase tracking-widest flex items-center gap-1.5 border-b border-orange-100 pb-2">
                  <TrendingUp size={12} /> Underutilized
                </p>
                {[...stats.filteredUnderutilized, ...stats.filteredBench].slice(0, 3).map(e => (
                  <div key={e.id} className="p-3 bg-white border border-slate-100 rounded-xl flex items-center justify-between">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-heading truncate">{e.name}</p>
                      <p className="text-[9px] font-bold text-orange-600">{e.plannedUtilization}% Util</p>
                    </div>
                    <Link to={`/allocations`} className="text-[9px] font-bold text-orange-600 hover:underline">ALLOCATE</Link>
                  </div>
                ))}
              </div>

              {/* Staffing Gaps */}
              <div className="space-y-3">
                <p className="text-[10px] font-extrabold text-blue-500 uppercase tracking-widest flex items-center gap-1.5 border-b border-blue-100 pb-2">
                  <Briefcase size={12} /> Staffing Gaps
                </p>
                {staffingGapProjects.slice(0, 3).map(p => (
                  <div key={p.id} className="p-3 bg-white border border-slate-100 rounded-xl flex items-center justify-between">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-heading truncate">{p.name}</p>
                      <p className="text-[9px] font-bold text-blue-600">No resources</p>
                    </div>
                    <Link to={`/projects/${p.id}`} className="text-[9px] font-bold text-blue-600 hover:underline">VIEW</Link>
                  </div>
                ))}
              </div>

                <MissingSubmissionReview directorId={selectedCDId}/>
            </div>
          </Card>
        </div>

        <div className="lg:col-span-12">
          <Card
            title="Client Deployment"
            subtitle="Eligible planned hours by client">
            <ClientDeployment directorId={selectedCDId}/>
          </Card>
        </div>

      </div>
    </div>
  );
};
