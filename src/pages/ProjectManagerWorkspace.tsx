import { useContext, useEffect, useState } from 'react';
import { TerminologyRevision } from '../config/RuntimeTerminology';
import { Link, Navigate } from 'react-router-dom';
import { AlertCircle, ArrowUpRight, Briefcase, CheckCircle2, Clock, Loader2, Users } from 'lucide-react';
import { PageHeader } from '../components/ui/PageHeader';
import { Badge } from '../components/ui/Badge';
import { Card } from '../components/ui/Card';
import { readManagerWorkspace } from '../services/api';
import { ApiClientError, getOrganizationScope, getToken, resetBackendCheck } from '../services/apiClient';
import { authService } from '../services/authService';
import { Allocation, Employee, Project, UserSession } from '../types';
import { cn } from '../lib/utils';
import { isProjectAvailableForPlanning, overlapsDateRange } from '../services/calculations';
import { formatFte, formatHours, formatMetric, formatPercent } from '../lib/format';
import { term, termPlural, termPluralTitle, termTitle } from '../config/terminology';

const todayIso = () => new Date().toISOString().split('T')[0];

type Workspace = Awaited<ReturnType<typeof readManagerWorkspace>>;
type ReadState = {status: 'loading' | 'unavailable' | 'denied'} | {status: 'ready'; data: Workspace};

const workspaceIdentity = () => {
  const user = authService.getCurrentUser();
  const scope = getOrganizationScope();
  return JSON.stringify([user?.id, user?.employeeId, user?.role, user?.permissionRole, user?.permissions,
    scope?.organizationId, scope?.legalEntityId]);
};

export const ProjectManagerWorkspace = () => {
  // A new workspace can remount while the shell is verifying the scope.
  // Wait for its initial labels, but keep the page usable if that read stalls.
  const revision = useContext(TerminologyRevision);
  const [started, setStarted] = useState(false);
  useEffect(() => {
    if (revision || started) return;
    const timer = window.setTimeout(() => setStarted(true), 1000);
    return () => window.clearTimeout(timer);
  }, [revision, started]);
  const user = authService.getCurrentUser();
  if (!user) return <Navigate to="/login" replace />;
  if (!revision && !started) return <ManagerLoading />;
  const identity = workspaceIdentity();
  return <div key={identity}><ManagerRead identity={identity} user={user} /></div>;
};

function ManagerLoading() {
  return <div role="status" className="flex min-h-64 items-center justify-center gap-3 text-sm text-body">
    <Loader2 aria-hidden="true" className="size-5 animate-spin text-primary motion-reduce:animate-none" />
    Loading PM Workspace…
  </div>;
}

function ManagerRead({identity, user}: {identity: string; user: UserSession}) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<ReadState>({status:'loading'});
  useEffect(() => {
    const controller = new AbortController();
    const token = getToken();
    const publish = (result: ReadState) => {
      if (controller.signal.aborted) return;
      setState(token === getToken() && identity === workspaceIdentity() ? result : {status:'denied'});
    };
    // Let the loading state paint and cancel work for discarded mounts.
    const frame = requestAnimationFrame(() => {
      if (token !== getToken() || identity !== workspaceIdentity()) return publish({status:'denied'});
      void readManagerWorkspace(controller.signal).then(data => publish({status:'ready', data}), error => {
        const denied = error instanceof ApiClientError && [401, 403].includes(error.status);
        publish({status:denied ? 'denied' : 'unavailable'});
      });
    });
    return () => {
      cancelAnimationFrame(frame);
      controller.abort();
    };
  }, [identity, attempt]);

  if (state.status === 'loading') return <ManagerLoading />;
  if (state.status === 'ready') return <ManagerOverview user={user} data={state.data} />;
  const denied = state.status === 'denied';
  return (
    <section role="alert" className="mx-auto mt-8 max-w-lg rounded-2xl border border-border-light bg-white p-6">
      <h1 className="text-lg font-semibold text-heading">{denied ? 'Workspace access restricted' : 'Workspace unavailable'}</h1>
      <p className="mt-2 text-sm leading-6 text-body">{denied
        ? 'Check your active role and organization before trying again.'
        : 'We could not load all the information for this workspace. Try again to refresh it.'}</p>
      <button type="button" className="btn-secondary mt-5" onClick={() => {
        resetBackendCheck();
        setState({status:'loading'});
        setAttempt(value => value + 1);
      }}>Try again</button>
    </section>
  );
}

function ManagerOverview({user, data}: {user: UserSession; data: Workspace}) {
  const {employees, settings} = data;
  const projects = data.projects.filter(project =>
    project.managerId === user.id || project.managerId === user.employeeId || project.managerName === user.name
  );
  const managedIds = new Set(projects.map(project => project.id));
  const allocations = data.allocations.filter(allocation => managedIds.has(allocation.projectId));
  const timesheets = data.timesheets.filter(sheet => sheet.entries.some(entry =>
    entry.projectId && managedIds.has(entry.projectId)));

  const currentDate = todayIso();
  const projectById = new Map(projects.map(project => [project.id, project]));
  const employeeById = new Map(employees.map(employee => [employee.id, employee]));

  const currentAllocations = allocations.filter(allocation => {
    const project = projectById.get(allocation.projectId);
    return allocation.status === 'Active' &&
      !!project &&
      isProjectAvailableForPlanning(project, currentDate, currentDate) &&
      overlapsDateRange(allocation.startDate, allocation.endDate, currentDate, currentDate);
  });
  const activeProjects = projects.filter(project => project.status === 'Active' && isProjectAvailableForPlanning(project, currentDate, currentDate));
  const staffedProjectIds = new Set(currentAllocations.map(allocation => allocation.projectId));
  const staffingGaps = activeProjects.filter(project => !staffedProjectIds.has(project.id));
  const teamIds = new Set(currentAllocations.map(allocation => allocation.employeeId));
  const team = Array.from(teamIds)
    .map(employeeId => employeeById.get(employeeId))
    .filter(Boolean) as Employee[];
  const pendingTimesheets = timesheets.filter(timesheet => timesheet.status === 'Submitted');
  const allocatedFte = currentAllocations.reduce((sum, allocation) => sum + allocation.percentage / 100, 0);
  const overloadedTeam = team.filter(employee => employee.plannedUtilization > settings.utilizationThresholdHigh);
  const endingSoon = currentAllocations.filter(allocation => {
    const days = (new Date(allocation.endDate).getTime() - new Date(currentDate).getTime()) / (1000 * 60 * 60 * 24);
    return days >= 0 && days <= 30;
  });

  const getProjectRows = (project: Project) => currentAllocations
    .filter(allocation => allocation.projectId === project.id)
    .map(allocation => {
      const employee = employeeById.get(allocation.employeeId);
      return employee ? { allocation, employee } : null;
    })
    .filter(Boolean)
    .sort((a, b) => b!.allocation.percentage - a!.allocation.percentage || a!.employee.name.localeCompare(b!.employee.name)) as {
      allocation: Allocation;
      employee: Employee;
    }[];

  return (
    <div className="animate-in fade-in duration-500 pb-12">
      <PageHeader
        title="PM Workspace"
        subtitle={`Managed ${termPlural('project')}, ${term('teamLead')} allocation, pending approvals, and staffing risks.`}
        breadcrumb={['Operations', user.name]}
        actions={(
          <div className="flex items-center gap-2">
            <Link to="/projects" className="btn-secondary py-2.5 px-5 flex items-center gap-2">
              <Briefcase size={14} /> {termTitle('project')} Master
            </Link>
            <Link to="/timesheets/approval" className="btn-primary py-2.5 px-5 flex items-center gap-2 shadow-lg shadow-primary/20">
              <CheckCircle2 size={14} /> Approvals
            </Link>
          </div>
        )}
      />

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4 mb-8">
        {[
          { label: `Managed ${termPluralTitle('project')}`, value: projects.length, sub: `${activeProjects.length} active today`, icon: Briefcase },
          { label: 'Current Team', value: team.length, sub: `Visible ${termPlural('employee')}`, icon: Users },
          { label: 'Allocated FTE', value: formatMetric(allocatedFte), sub: 'Across active projects', icon: Users },
          { label: 'Pending Approvals', value: pendingTimesheets.length, sub: `Submitted ${termPlural('worklog')}`, icon: Clock },
          { label: 'Staffing Risks', value: staffingGaps.length + overloadedTeam.length, sub: `${staffingGaps.length} gaps, ${overloadedTeam.length} overloads`, icon: AlertCircle },
        ].map(item => (
          <div key={item.label} className="bg-white border border-border-light rounded-2xl p-4 shadow-sm">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">{item.label}</p>
                <p className="text-2xl font-black text-heading mt-2 tabular-nums">{item.value}</p>
                <p className="text-[10px] font-bold text-slate-400 mt-1">{item.sub}</p>
              </div>
              <div className="w-9 h-9 rounded-xl bg-orange-50 text-primary flex items-center justify-center">
                <item.icon size={16} />
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-8">
        <div className="xl:col-span-8 space-y-8">
          <Card title="Managed Project Load" subtitle="Current active staffing by project." headerVariant="secondary">
            <div className="space-y-3">
              {projects.slice(0, 8).map(project => {
                const rows = getProjectRows(project);
                const fte = rows.reduce((sum, row) => sum + row.allocation.percentage / 100, 0);
                return (
                  <Link
                    key={project.id}
                    to={`/projects/${project.id}`}
                    className="block rounded-2xl border border-slate-100 bg-slate-50 p-4 hover:border-primary/30 hover:bg-orange-50/60 transition-all"
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="text-sm font-bold text-heading truncate">{project.name}</p>
                          <Badge variant={project.status === 'Active' ? 'success' : project.status === 'Proposed' ? 'neutral' : 'warning'}>{project.status}</Badge>
                        </div>
                        <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400 mt-1">{project.projectCode} | {project.client}</p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-lg font-black text-heading tabular-nums">{formatFte(fte)}</p>
                        <p className="text-[9px] font-bold uppercase tracking-widest text-slate-400">{rows.length} resource{rows.length === 1 ? '' : 's'}</p>
                      </div>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {rows.slice(0, 4).map(({ allocation, employee }) => (
                        <span key={allocation.id} className="rounded-xl border border-slate-100 bg-white px-2.5 py-1 text-[10px] font-bold text-heading">
                          {employee.name} <span className="text-primary tabular-nums">{allocation.percentage}%</span>
                        </span>
                      ))}
                      {rows.length === 0 && (
                        <span className="rounded-xl border border-dashed border-slate-200 px-3 py-1 text-[10px] font-bold uppercase tracking-widest text-slate-400">
                          No current resources
                        </span>
                      )}
                    </div>
                  </Link>
                );
              })}
              {projects.length === 0 && (
                <div className="rounded-2xl border border-dashed border-slate-200 p-8 text-center">
                  <p className="text-sm font-bold text-heading">No managed projects in this scope.</p>
                  <p className="text-xs text-slate-400 mt-2">Projects appear here when the project manager mapping matches your user.</p>
                </div>
              )}
            </div>
          </Card>

          <Card title="Team Allocation" subtitle="People currently assigned to your active projects." headerVariant="secondary">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {team
                .sort((a, b) => b.plannedUtilization - a.plannedUtilization || a.name.localeCompare(b.name))
                .slice(0, 8)
                .map(employee => (
                  <Link
                    key={employee.id}
                    to={`/employees/${employee.id}`}
                    className="flex items-center justify-between gap-3 rounded-2xl border border-slate-100 bg-slate-50 px-4 py-3 hover:border-primary/30 hover:bg-orange-50/60 transition-all"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-heading truncate">{employee.name}</p>
                      <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400 mt-1">{employee.employeeId} | {employee.designation}</p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className={cn(
                        'text-sm font-black tabular-nums',
                        employee.plannedUtilization > settings.utilizationThresholdHigh ? 'text-danger' : 'text-primary'
                      )}>
                        P {formatPercent(employee.plannedUtilization)}
                      </p>
                      <p className="mt-1 text-[9px] font-bold uppercase tracking-widest text-slate-400 tabular-nums">
                        A {formatPercent(employee.actualUtilization)}
                      </p>
                    </div>
                  </Link>
                ))}
              {team.length === 0 && (
                <div className="md:col-span-2 rounded-2xl border border-dashed border-slate-200 p-8 text-center">
                  <p className="text-xs font-bold text-slate-400">No current team allocation to show.</p>
                </div>
              )}
            </div>
          </Card>
        </div>

        <div className="xl:col-span-4 space-y-8">
          <Card
            title="Pending Approvals"
            headerVariant="secondary"
            headerAction={<Link to="/timesheets/approval" className="text-[10px] font-bold uppercase tracking-widest text-primary">Open</Link>}
          >
            <div className="space-y-3">
              {pendingTimesheets.slice(0, 5).map(timesheet => (
                <Link
                  key={`${timesheet.employeeId}:${timesheet.weekEnding}`}
                  to="/timesheets/approval"
                  className="flex items-center justify-between gap-3 rounded-2xl border border-slate-100 bg-slate-50 px-4 py-3 hover:border-primary/30 hover:bg-orange-50/60 transition-all"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-heading truncate">{timesheet.employeeName}</p>
                    <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400 mt-1">{timesheet.weekEnding}</p>
                  </div>
                  <span className="text-xs font-black text-primary tabular-nums">{formatHours(timesheet.totalHours)}</span>
                </Link>
              ))}
              {pendingTimesheets.length === 0 && (
                <p className="text-xs font-bold text-slate-400 py-4">No submitted timesheets are pending in your project scope.</p>
              )}
            </div>
          </Card>

          <Card title="Risk Queue" headerVariant="secondary">
            <div className="space-y-4">
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-rose-500 mb-2">Staffing Gaps</p>
                <div className="space-y-2">
                  {staffingGaps.slice(0, 3).map(project => (
                    <Link key={project.id} to={`/projects/${project.id}`} className="flex items-center justify-between gap-3 rounded-xl border border-rose-100 bg-rose-50 px-3 py-2">
                      <span className="text-xs font-bold text-heading truncate">{project.name}</span>
                      <ArrowUpRight size={13} className="text-rose-500 shrink-0" />
                    </Link>
                  ))}
                  {staffingGaps.length === 0 && <p className="text-[10px] font-bold text-slate-400">No active staffing gaps.</p>}
                </div>
              </div>
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-primary mb-2">Ending Soon</p>
                <div className="space-y-2">
                  {endingSoon.slice(0, 3).map(allocation => (
                    <Link key={allocation.id} to={`/projects/${allocation.projectId}`} className="flex items-center justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50 px-3 py-2">
                      <span className="text-xs font-bold text-heading truncate">{allocation.projectName}</span>
                      <span className="text-[10px] font-bold text-slate-400">{allocation.endDate}</span>
                    </Link>
                  ))}
                  {endingSoon.length === 0 && <p className="text-[10px] font-bold text-slate-400">No allocations ending in the next 30 days.</p>}
                </div>
              </div>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
