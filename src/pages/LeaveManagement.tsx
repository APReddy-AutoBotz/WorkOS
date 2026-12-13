import {useRejectionReview} from '../components/RejectionReview';
import {LeaveApprovalInbox} from '../components/GovernedLeaveApprovals';
import {useCalendarLeaveRequest,CalendarLeaveSummary,CalendarLeaveHistory} from '../components/CalendarLeave';
import {OwnWorkPlanning} from '../components/OwnWorkPlanning';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowUpRight,
  Bell,
  Briefcase,
  CalendarDays,
  CheckCircle2,
  Clock,
  ShieldCheck,
  Target,
  TrendingUp,
  UserRound,
  XCircle,
} from 'lucide-react';
import { PageHeader } from '../components/ui/PageHeader';
import { Card } from '../components/ui/Card';
import { Badge } from '../components/ui/Badge';
import { authService } from '../services/authService';
import { getOrganizationScope, getToken } from '../services/apiClient';
import {
  adminService,
  allocationService,
  approvalService,
  employeeService,
  leaveService,
  notificationService,
  projectService,
  timesheetService,
} from '../services/api';
import { isEnterpriseFeatureEnabled } from '../config/featureFlags';
import { isProjectAvailableForPlanning, overlapsDateRange } from '../services/calculations';
import { describeEmployeeActual, useEmployeeActual } from '../services/employeeActual';
import { useOwnPlannedLoad } from '../services/ownPlannedLoad';
import { canonicalHours } from '../../shared/work-hours.mjs';
import { savedWorkWeekPath, useOwnWorkActions, type CurrentWorkWeek } from '../services/ownWorkActions';
import type {
  Allocation,
  ApprovalRecord,
  CountryDirector,
  Employee,
  HolidayCalendar,
  LeaveAvailabilityEntry,
  LeaveBalance,
  LeavePolicy,
  LeaveRequest,
  LeaveType,
  NotificationEvent,
  Project,
  SystemSettings,
  TimesheetSummary,
} from '../types';
import { formatHours, formatPercent } from '../lib/format';
import { cn } from '../lib/utils';

import { productConfig } from '../config/productConfig';
type EssSection = 'overview' | 'work' | 'leave';
type EssActionSeverity = 'warning' | 'danger' | 'info';
type PlannedLoadSummary = { value: string; detail: string; percentage: number | null };
type EssActionItem = {
  id: string;
  title: string;
  detail: string;
  href: string;
  severity: EssActionSeverity;
  tag: string;
};

type LeaveViewState = {
  employees: Employee[];
  directors: CountryDirector[];
  projects: Project[];
  allocations: Allocation[];
  timesheets: TimesheetSummary[];
  assignmentsAvailable: boolean;
  timesheetsAvailable: boolean;
  settings: SystemSettings;
  types: LeaveType[];
  policies: LeavePolicy[];
  calendars: HolidayCalendar[];
  balances: LeaveBalance[];
  requests: LeaveRequest[];
  availability: LeaveAvailabilityEntry[];
  approvals: ApprovalRecord[];
  notifications: NotificationEvent[];
};

const emptyState: LeaveViewState = {
  employees: [],
  directors: [],
  projects: [],
  allocations: [],
  timesheets: [],
  assignmentsAvailable: false,
  timesheetsAvailable: false,
  settings: {
    utilizationThresholdHigh: 100,
    utilizationThresholdLow: 80,
    timesheetPolicyMaxHours: 40,
    expectedWeeklyHours: 40,
    benchThreshold: 20,
    currency: 'GBP',
  },
  types: [],
  policies: [],
  calendars: [],
  balances: [],
  requests: [],
  availability: [],
  approvals: [],
  notifications: [],
};

const todayIso = () => new Date().toISOString().slice(0, 10);

const leaveFeatureEnabled = () => isEnterpriseFeatureEnabled('leave');
const notificationsFeatureEnabled = () => isEnterpriseFeatureEnabled('notifications');
const identityFeatureEnabled = () => isEnterpriseFeatureEnabled('entra') || isEnterpriseFeatureEnabled('teams');

const loadLeaveViewState = async (personal: boolean): Promise<LeaveViewState> => {
  const readWorkList = <T,>(read: Promise<T[]>): Promise<T[] | null> => personal ? read.catch(() => null) : read;
  const leaveEnabled = leaveFeatureEnabled();
  const notificationsEnabled = notificationsFeatureEnabled();
  const [
    employees,
    directors,
    projects,
    allocations,
    timesheets,
    settings,
    types,
    policies,
    calendars,
    balances,
    requests,
    availability,
    approvals,
    notifications,
  ] = await Promise.all([
    personal ? employeeService.getDirectory() : employeeService.getAll(),
    adminService.getCountryDirectors(),
    readWorkList(projectService.getAll()),
    readWorkList(allocationService.getAll()),
    readWorkList(timesheetService.getAll()),
    adminService.getSettings(),
    leaveEnabled ? leaveService.getTypes().catch(() => []) : Promise.resolve([]),
    leaveEnabled ? leaveService.getPolicies().catch(() => []) : Promise.resolve([]),
    leaveEnabled ? leaveService.getHolidayCalendars().catch(() => []) : Promise.resolve([]),
    leaveEnabled ? leaveService.getBalances().catch(() => []) : Promise.resolve([]),
    leaveEnabled ? leaveService.getRequests().catch(() => []) : Promise.resolve([]),
    leaveEnabled ? leaveService.getAvailability().catch(() => []) : Promise.resolve([]),
    notificationsEnabled ? approvalService.getAll().catch(() => []) : Promise.resolve([]),
    notificationsEnabled ? notificationService.getAll().catch(() => []) : Promise.resolve([]),
  ]);
  return {
    employees, directors, settings, types, policies, calendars, balances, requests, availability, approvals, notifications,
    projects: projects ?? [], allocations: projects && allocations ? allocations : [], timesheets: timesheets ?? [],
    assignmentsAvailable: projects !== null && allocations !== null, timesheetsAvailable: timesheets !== null,
  };
};

const employeeWorkspaceOwner = () => {
  const user = authService.getCurrentUser();
  const scope = getOrganizationScope();
  return JSON.stringify([getToken(), user?.id, user?.role, user?.permissionRole, scope?.organizationId, scope?.legalEntityId]);
};

const useLeaveViewState = (personal = false) => {
  const [state, setState] = useState(emptyState);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [notice, setNotice] = useState('');
  const request = useRef(0);

  const refresh = useCallback(async () => {
    const attempt = ++request.current;
    const owner = personal ? employeeWorkspaceOwner() : null;
    const isCurrent = () => attempt === request.current;
    setLoading(true);
    setLoadFailed(false);
    try {
      const data = await loadLeaveViewState(personal);
      if (!isCurrent()) return;
      if (personal && owner !== employeeWorkspaceOwner()) {
        setState(emptyState);
        setLoadFailed(true);
        return;
      }
      setState(data);
    } catch (error) {
      if (!personal) throw error;
      if (isCurrent()) {
        setState(emptyState);
        setLoadFailed(true);
      }
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [personal]);

  useEffect(() => {
    void refresh().catch(() => undefined);
    return () => { ++request.current; };
  }, [refresh]);

  return { state, loading, loadFailed, notice, setNotice, refresh };
};

const getCurrentEmployee = (employees: Employee[]) => {
  const user = authService.getCurrentUser();
  return employees.find(employee =>
    employee.id === user?.id ||
    employee.id === user?.employeeId ||
    employee.employeeId === user?.employeeId
  );
};

const belongsToEmployee = (employee: Employee | undefined, value: string | undefined) =>
  Boolean(employee && value && [employee.id, employee.employeeId].includes(value));

const getUtilLabel = (planned: number, settings: SystemSettings) => {
  if (planned > settings.utilizationThresholdHigh) return { label: 'Overloaded', variant: 'danger' as const };
  if (planned <= settings.benchThreshold) return { label: 'Bench', variant: 'neutral' as const };
  if (planned < settings.utilizationThresholdLow) return { label: 'Underutilized', variant: 'warning' as const };
  return { label: 'Balanced', variant: 'success' as const };
};

const assignmentQuantity = (allocation: Allocation) =>
  allocation.fixedHours === undefined ? formatPercent(allocation.percentage) : `${canonicalHours(allocation.fixedHours)}h total`;

function describePlannedLoad(
  state: ReturnType<typeof useOwnPlannedLoad>['state'], employeeId: string | undefined, allocations: Allocation[],
): PlannedLoadSummary {
  if (state.status === 'loading') return { value: 'Loading…', detail: 'Current planned load', percentage: null };
  if (state.status === 'demo' && allocations.every(row => row.fixedHours === undefined)) {
    const percentage = allocations.reduce((sum, allocation) => sum + allocation.percentage, 0);
    return { value: formatPercent(percentage), detail: 'Demo allocation load', percentage };
  }
  if (state.status !== 'ready' || state.load.workerId !== employeeId) {
    return { value: 'Unavailable', detail: 'Current planned load could not be confirmed.', percentage: null };
  }
  const {date,plannedHours,eligibleHours,displayPercent}=state.load;
  return {value:displayPercent===null?'Not applicable':displayPercent+'%',
    detail:`${date} UTC · ${plannedHours}h planned · ${eligibleHours}h eligible capacity`,
    percentage:displayPercent===null?null:Number(displayPercent)};
}

const daysUntil = (dateIso: string) => {
  const today = new Date(todayIso()).getTime();
  const target = new Date(dateIso).getTime();
  return Math.ceil((target - today) / 86400000);
};

const formatDate = (dateIso?: string) => dateIso || 'Not set';

const actionStyles: Record<EssActionSeverity, { wrapper: string; icon: string; tag: string }> = {
  warning: {
    wrapper: 'border-amber-100 bg-amber-50 hover:border-amber-200',
    icon: 'text-amber-600',
    tag: 'bg-amber-100 text-amber-800',
  },
  danger: {
    wrapper: 'border-red-100 bg-red-50 hover:border-red-200',
    icon: 'text-red-600',
    tag: 'bg-red-100 text-red-800',
  },
  info: {
    wrapper: 'border-blue-100 bg-blue-50 hover:border-blue-200',
    icon: 'text-blue-600',
    tag: 'bg-blue-100 text-blue-800',
  },
};

const statusVariant = (status: LeaveRequest['status']) => {
  if (status === 'Approved') return 'success';
  if (status === 'Rejected' || status === 'Cancelled') return 'danger';
  if (status === 'Submitted') return 'warning';
  return 'neutral';
};

const SummaryTile = ({ label, value, sub, icon: Icon }: { label: string; value: string | number; sub: string; icon: typeof CalendarDays }) => (
  <Card className="p-0">
    <div className="flex items-center justify-between gap-4">
      <div>
        <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">{label}</p>
        <p className="mt-2 text-2xl font-black text-heading">{value}</p>
        <p className="mt-1 text-xs font-bold text-body/60">{sub}</p>
      </div>
      <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-orange-50 text-primary">
        <Icon size={21} />
      </div>
    </div>
  </Card>
);

export const ESSHome = ({ initialSection = 'overview' }: { initialSection?: EssSection } = {}) => {
  const { state, loading, loadFailed, notice, setNotice, refresh } = useLeaveViewState(true);
  const [activeSection, setActiveSection] = useState<EssSection>(initialSection);
  const workActions = useOwnWorkActions();
  const employee = getCurrentEmployee(state.employees);
  const employeeActual = useEmployeeActual();
  const employeePlannedLoad = useOwnPlannedLoad();
  const actualUtilization = describeEmployeeActual(employeeActual.state, employee?.id);
  const manager = state.employees.find(row => row.id === employee?.reportingManagerId || row.employeeId === employee?.reportingManagerId);
  const directorById = useMemo(() => new Map(state.directors.map(director => [director.id, director])), [state.directors]);
  const primaryDirector = employee?.primaryCountryDirectorId ? directorById.get(employee.primaryCountryDirectorId) : undefined;
  const mappedDirectors = (employee?.mappedCountryDirectorIds || [])
    .map(id => directorById.get(id))
    .filter(Boolean) as CountryDirector[];
  const projectById = useMemo(() => new Map(state.projects.map(project => [project.id, project])), [state.projects]);
  const currentDate = todayIso();
  const actionPage = workActions.state.status === 'ready' ? workActions.state.page : null;
  const employeeAllocations = state.allocations.filter(allocation => belongsToEmployee(employee, allocation.employeeId));
  const employeeTimesheets = state.timesheets.filter(timesheet => belongsToEmployee(employee, timesheet.employeeId));
  const balances = state.balances.filter(balance => balance.employeeId === employee?.id);
  const requests = state.requests.filter(request => request.employeeId === employee?.id);
  const availability = state.availability.find(row => row.employeeId === employee?.id);
  const approvals = state.approvals.filter(record =>
    belongsToEmployee(employee, record.subjectEmployeeId) ||
    belongsToEmployee(employee, record.requesterId)
  );
  const notifications = state.notifications.filter(event => belongsToEmployee(employee, event.recipientEmployeeId));
  const unreadNotifications = notifications.filter(event => !event.readAt);
  const currentTimesheet = actionPage?.current;

  const currentAllocations = employeeAllocations
    .filter(allocation => {
      const project = projectById.get(allocation.projectId);
      return allocation.status === 'Active' &&
        Boolean(project) &&
        isProjectAvailableForPlanning(project!, currentDate, currentDate) &&
        overlapsDateRange(allocation.startDate, allocation.endDate, currentDate, currentDate);
    })
    .sort((a, b) => b.percentage - a.percentage || a.projectName.localeCompare(b.projectName));

  const upcomingAllocations = employeeAllocations
    .filter(allocation => allocation.status === 'Active' && daysUntil(allocation.endDate) >= 0)
    .sort((a, b) => new Date(a.endDate).getTime() - new Date(b.endDate).getTime())
    .slice(0, 4);

  const plannedLoad = describePlannedLoad(employeePlannedLoad.state, employee?.id, currentAllocations);
  const utilStatus = plannedLoad.percentage === null
    ? {label:plannedLoad.value,variant:'neutral' as const}
    : getUtilLabel(plannedLoad.percentage, state.settings);
  const availableLeaveDays = balances.reduce((sum, balance) => sum + balance.availableDays, 0);
  const startOrContinue = actionPage && (!currentTimesheet || currentTimesheet.status === 'Draft');
  const workActionCount = actionPage ? actionPage.correctionCount + Number(Boolean(startOrContinue)) : null;
  const actionItems: EssActionItem[] = [
    ...requests.filter(request => request.status === 'Rejected').slice(0, 2).map(request => ({
      id: `leave-${request.id}`,
      title: `Review rejected ${request.leaveTypeName || 'leave'} request`,
      detail: `${request.startDate} to ${request.endDate}${request.comments ? ` - ${request.comments}` : ''}`,
      href: '/leave/my',
      severity: 'danger' as const,
      tag: 'Leave',
    })),
    ...approvals.filter(record => record.status === 'Pending').slice(0, 2).map(record => ({
      id: `approval-${record.id}`,
      title: `${record.entityType} approval pending`,
      detail: record.dueAt ? `Due ${record.dueAt}` : 'Open approval item awaiting a decision.',
      href: notificationsFeatureEnabled() ? '/approvals' : '/ess',
      severity: 'warning' as const,
      tag: 'Approval',
    })),
    ...unreadNotifications.slice(0, 2).map(event => ({
      id: `notification-${event.id}`,
      title: event.title,
      detail: event.body,
      href: notificationsFeatureEnabled() ? '/notifications' : '/ess',
      severity: event.severity === 'Critical' ? 'danger' as const : event.severity === 'Warning' ? 'warning' as const : 'info' as const,
      tag: 'Notification',
    })),
    identityFeatureEnabled() && (!employee?.entraObjectId || !employee?.teamsUserId) ? {
      id: 'identity-readiness',
      title: 'Identity or Teams mapping incomplete',
      detail: `${employee?.entraObjectId ? 'Entra linked' : 'Entra not linked'} | ${employee?.teamsUserId ? 'Teams linked' : 'Teams not linked'}`,
      href: '/ess',
      severity: 'info',
      tag: 'Identity',
    } : null,
  ].filter(Boolean) as EssActionItem[];
  const sections: Array<{ id: EssSection; label: string }> = [
    { id: 'overview', label: 'Overview' },
    { id: 'work', label: 'Work & Utilization' },
    ...(leaveFeatureEnabled() ? [{ id: 'leave' as EssSection, label: 'Leave' }] : []),
  ];

  return (
    <div className="space-y-6 pb-12">
      <PageHeader
        title={`My ${productConfig.productName} Hub`}
        subtitle="Your profile, assignments, utilization, timesheets, leave, and workforce actions in one place."
        breadcrumb={['Self Service', employee?.employeeId || 'ESS']}
        actions={(
          <Link to="/timesheets" className="btn-primary flex items-center gap-2 px-5 py-2.5">
            <Clock size={14} /> Open Timesheet
          </Link>
        )}
      />
      {(activeSection==='overview'||activeSection==='work')&&<OwnWorkPlanning/>}
      {loading ? <Card>Loading employee self-service data...</Card> : loadFailed ? (
        <Card>
          <p role="alert">Employee workspace data could not be loaded for the current scope.</p>
          <button type="button" className="btn-secondary mt-3" onClick={() => void refresh()}>Retry employee workspace</button>
        </Card>
      ) : !employee ? (
        <Card>
          <div className="py-8 text-center">
            <p className="text-base font-black text-heading">Self-service profile unavailable</p>
            <p className="mt-2 text-sm font-bold text-body/60">The current login is not linked to an employee master record.</p>
          </div>
        </Card>
      ) : (
        <>
          {notice && <div className="rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm font-bold text-green-700">{notice}</div>}
          {(!state.assignmentsAvailable || !state.timesheetsAvailable) && (
            <Card>
              <p role="status">Some work records could not be loaded.</p>
              <button type="button" className="btn-secondary mt-3" onClick={() => void refresh()}>Retry employee workspace</button>
            </Card>
          )}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-6">
            <SummaryTile label="Planned Load" value={plannedLoad.value} sub={plannedLoad.detail} icon={Target} />
            <SummaryTile label="Actual Utilization" value={actualUtilization.value} sub={actualUtilization.detail} icon={TrendingUp} />
            <SummaryTile label="This Week" value={actionPage ? formatHours(Number(currentTimesheet?.totalHours ?? 0)) : '—'} sub={actionPage ? currentTimesheet?.status || 'Not started' : 'Week unavailable'} icon={Clock} />
            {leaveFeatureEnabled() && <SummaryTile label="Available Leave" value={availableLeaveDays.toFixed(1)} sub="Days across balances" icon={CalendarDays} />}
            {leaveFeatureEnabled() && <SummaryTile label="Availability" value={availability ? formatHours(availability.availabilityHours) : '-'} sub="Leave/holiday adjusted" icon={ShieldCheck} />}
            <SummaryTile label="Actions" value={workActionCount === null ? '—' : actionItems.length + workActionCount} sub="Personal follow-ups" icon={Bell} />
          </div>

          <div className="flex flex-wrap gap-2 rounded-2xl border border-border-light bg-white p-2 shadow-sm">
            {sections.map(section => (
              <button
                key={section.id}
                type="button"
                onClick={() => setActiveSection(section.id)}
                className={cn(
                  'rounded-xl px-4 py-2 text-xs font-black uppercase tracking-widest transition-colors',
                  activeSection === section.id ? 'bg-primary text-white shadow-lg shadow-orange-100' : 'text-slate-500 hover:bg-slate-50 hover:text-heading'
                )}
              >
                {section.label}
              </button>
            ))}
          </div>

          {activeSection === 'overview' && (
            <EssOverview
              employee={employee}
              managerName={manager?.name}
              primaryDirector={primaryDirector}
              mappedDirectors={mappedDirectors}
              currentAllocations={currentAllocations}
              assignmentsAvailable={state.assignmentsAvailable}
              upcomingAllocations={upcomingAllocations}
              projectById={projectById}
              plannedLoad={plannedLoad}
              reloadPlannedLoad={employeePlannedLoad.reload}
              actualUtilization={actualUtilization}
              reloadActual={employeeActual.reload}
              utilStatus={utilStatus}
              actionItems={actionItems}
              workActions={workActions}
              workActionCount={workActionCount}
            />
          )}

          {activeSection === 'work' && (
            <EssWorkPanel
              employee={employee}
              employeeTimesheets={employeeTimesheets}
              timesheetsAvailable={state.timesheetsAvailable}
              assignmentsAvailable={state.assignmentsAvailable}
              upcomingAllocations={upcomingAllocations}
              plannedLoad={plannedLoad}
              reloadPlannedLoad={employeePlannedLoad.reload}
              actualUtilization={actualUtilization}
              reloadActual={employeeActual.reload}
              utilStatus={utilStatus}
              currentTimesheet={currentTimesheet}
              currentWeekEnding={actionPage?.weekEnding}
            />
          )}

          {activeSection === 'leave' && leaveFeatureEnabled() && (
            <EmployeeLeavePanel
              employee={employee}
              balances={balances}
              requests={requests}
              types={state.types}
              availability={availability}
              setNotice={setNotice}
              refresh={async()=>{await Promise.all([refresh(),employeePlannedLoad.reload()]);}}
            />
          )}
        </>
      )}
    </div>
  );
};

const AllocationLoad = ({summary,reload}: {summary: PlannedLoadSummary; reload: () => Promise<void>}) => (
  <section aria-label="Current planned load" className="space-y-1 text-sm">
    <div className="flex justify-between gap-2">
      <h4 className="font-semibold">Planned load</h4><strong>{summary.value}</strong>
    </div>
    {summary.percentage !== null && <div className="h-2 overflow-hidden rounded-full bg-gray-100">
      <div className="h-full rounded-full bg-primary" style={{width:`${Math.min(summary.percentage,100)}%`}} />
    </div>}
    <p>{summary.detail}</p>
    <button type="button" className="text-primary underline" onClick={()=>void reload()}>Refresh planned load</button>
  </section>
);

const EmployeeActualDetails = ({summary,reload}: {
  summary: ReturnType<typeof describeEmployeeActual>;
  reload: () => Promise<void>;
}) => (
  <section aria-label="Latest approved work utilization" className="space-y-1 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h4 className="font-semibold">Actual utilization</h4><strong>{summary.value}</strong>
    </div>
    <p>{summary.detail}</p>
    {summary.result && (
      <p>Approved included work: {summary.result.includedHoursExact===null ? 'Unavailable' : summary.result.includedHoursExact+'h'}
        {' · '}Eligible available capacity: {summary.result.eligibleAvailableHoursExact===null ? 'Unavailable' : summary.result.eligibleAvailableHoursExact+'h'}</p>
    )}
    <button type="button" className="text-primary underline" onClick={()=>void reload()}>Refresh actual utilization</button>
  </section>
);

const EssOverview = ({
  employee,
  managerName,
  primaryDirector,
  mappedDirectors,
  currentAllocations,
  assignmentsAvailable,
  upcomingAllocations,
  projectById,
  plannedLoad,
  reloadPlannedLoad,
  actualUtilization,
  reloadActual,
  utilStatus,
  actionItems,
  workActions,
  workActionCount,
}: {
  employee: Employee;
  managerName?: string;
  primaryDirector?: CountryDirector;
  mappedDirectors: CountryDirector[];
  currentAllocations: Allocation[];
  assignmentsAvailable: boolean;
  upcomingAllocations: Allocation[];
  projectById: Map<string, Project>;
  plannedLoad: PlannedLoadSummary;
  reloadPlannedLoad: () => Promise<void>;
  actualUtilization: ReturnType<typeof describeEmployeeActual>;
  reloadActual: () => Promise<void>;
  utilStatus: ReturnType<typeof getUtilLabel>;
  actionItems: EssActionItem[];
  workActions: ReturnType<typeof useOwnWorkActions>;
  workActionCount: number | null;
}) => (
  <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1.2fr_0.8fr]">
    <div className="space-y-6">
      <Card title="Today at a Glance" subtitle="Allocation, timesheet, and availability signals derived from the source records." headerVariant="secondary">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="rounded-2xl border border-slate-100 bg-slate-50 p-4">
            <div className="flex items-center justify-between">
              <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Utilization State</p>
              <Badge variant={utilStatus.variant}>{utilStatus.label}</Badge>
            </div>
            <div className="mt-5 space-y-4">
              <AllocationLoad summary={plannedLoad} reload={reloadPlannedLoad} />
              <EmployeeActualDetails summary={actualUtilization} reload={reloadActual} />
            </div>
          </div>
          <div className="rounded-2xl border border-slate-100 bg-slate-50 p-4">
            <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Current Assignment</p>
            <p className="mt-3 text-2xl font-black text-heading">{assignmentsAvailable ? currentAllocations.length : '—'}</p>
            {assignmentsAvailable && <>
              <p className="mt-1 text-xs font-bold text-body/60">Active project{currentAllocations.length === 1 ? '' : 's'} today</p>
              <p className="mt-4 text-xs font-bold text-primary">{upcomingAllocations[0] ? `Next roll-off: ${upcomingAllocations[0].endDate}` : 'No active roll-off date'}</p>
            </>}
          </div>
          <div className="rounded-2xl border border-slate-100 bg-slate-50 p-4">
            <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Action Queue</p>
            <p className="mt-3 text-2xl font-black text-heading">{workActionCount === null ? '—' : actionItems.length + workActionCount}</p>
            <p className="mt-1 text-xs font-bold text-body/60">Items needing attention</p>
            <a href="#personal-actions" className="mt-4 inline-flex items-center gap-1 text-xs font-black text-primary">
              Review actions <ArrowUpRight size={13} />
            </a>
          </div>
        </div>
      </Card>

      <Card title="Current Work" subtitle="The projects below come directly from Allocation Control." headerVariant="secondary">
        <div className="space-y-3">
          {currentAllocations.map(allocation => {
            const project = projectById.get(allocation.projectId);
            return (
              <Link
                key={allocation.id}
                to={`/projects/${allocation.projectId}`}
                className="flex items-center justify-between gap-4 rounded-2xl border border-slate-100 bg-slate-50 px-4 py-3 transition-all hover:border-primary/30 hover:bg-orange-50/60"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-black text-heading">{allocation.projectName}</p>
                  <p className="mt-1 text-[10px] font-bold uppercase tracking-widest text-slate-400">
                    {project?.client || 'Client'} | {allocation.roleOnProject || employee.designation}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-lg font-black text-primary tabular-nums">{assignmentQuantity(allocation)}</p>
                  <p className="text-[9px] font-bold uppercase tracking-widest text-slate-400">{allocation.billable ? 'Billable' : 'Internal'}</p>
                </div>
              </Link>
            );
          })}
          {!assignmentsAvailable && <p>Current assignments could not be loaded.</p>}
          {assignmentsAvailable && currentAllocations.length === 0 && (
            <div className="rounded-2xl border border-dashed border-slate-200 p-8 text-center">
              <Briefcase className="mx-auto text-slate-300" size={28} />
              <p className="mt-3 text-sm font-bold text-heading">No current active project allocation</p>
              <p className="mt-2 text-xs text-slate-400">Assignments will appear after Allocation Control has active plans for today.</p>
            </div>
          )}
        </div>
      </Card>
    </div>

    <div className="space-y-6">
      <Card title="Personal Actions" subtitle="Actionable timesheet, leave, approval, notification, and identity follow-ups." headerVariant="secondary">
        <div id="personal-actions" className="space-y-3">
          <PersonalTimesheetActions actions={workActions} />
          {actionItems.slice(0, 6).map(action => {
            const style = actionStyles[action.severity];
            return (
              <Link
                key={action.id}
                to={action.href}
                className={cn('flex items-start gap-3 rounded-2xl border px-4 py-3 transition-colors', style.wrapper)}
              >
                <AlertTriangle className={cn('mt-0.5 shrink-0', style.icon)} size={16} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-3">
                    <span className="text-sm font-black text-heading">{action.title}</span>
                    <span className={cn('shrink-0 rounded-full px-2 py-1 text-[9px] font-black uppercase tracking-widest', style.tag)}>{action.tag}</span>
                  </span>
                  <span className="mt-1 block text-xs font-semibold leading-relaxed text-body/60">{action.detail}</span>
                </span>
                <ArrowUpRight className="mt-0.5 shrink-0 text-slate-300" size={14} />
              </Link>
            );
          })}
          {actionItems.length === 0 && workActionCount === 0 && (
            <div className="rounded-2xl border border-green-100 bg-green-50 px-4 py-5 text-center">
              <CheckCircle2 className="mx-auto text-green-600" size={24} />
              <p className="mt-2 text-sm font-black text-green-800">No personal follow-ups right now.</p>
            </div>
          )}
        </div>
      </Card>

      <Card title="Profile & Identity" headerVariant="secondary">
        <div className="grid grid-cols-1 gap-3">
          {[
            ['Employee', `${employee.name} (${employee.employeeId})`],
            ['Manager', managerName || 'Not mapped'],
            ['Primary CD', primaryDirector ? `${primaryDirector.name} (${primaryDirector.region})` : 'Not mapped'],
            ['Mapped CDs', mappedDirectors.length > 0 ? mappedDirectors.map(director => director.name).join(', ') : 'Not mapped'],
            ['Department', employee.department],
            ['Country', employee.country],
            ['Employment', `${employee.contractType || 'Not set'} | Joined ${formatDate(employee.joiningDate)}`],
            ['Exit Date', formatDate(employee.exitDate)],
            ['Capacity', `${employee.capacityType || 'Delivery'} | ${employee.standardWeeklyHours || 40}h/week | ${employee.utilizationEligible === false ? 'Not utilization eligible' : 'Utilization eligible'}`],
            ['Leave Policy', employee.leavePolicyId || 'Not mapped'],
            ...(identityFeatureEnabled() ? [
              ['Entra', employee.entraObjectId ? 'Linked' : 'Not linked'],
              ['Teams', employee.teamsUserId ? 'Linked' : 'Not linked'],
            ] : []),
          ].map(([label, value]) => (
            <div key={String(label)} className="rounded-xl border border-slate-100 bg-slate-50 p-3">
              <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">{label}</p>
              <p className="mt-1 text-sm font-bold text-heading">{value}</p>
            </div>
          ))}
        </div>
      </Card>
    </div>
  </div>
);

const PersonalTimesheetActions = ({actions}: {actions: ReturnType<typeof useOwnWorkActions>}) => {
  const {state, load} = actions;
  if (state.status === 'loading') return <p role="status">Loading your timesheet actions…</p>;
  if (state.status !== 'ready') return (
    <div>
      <p role="status">Your timesheet actions are unavailable.</p>
      <button type="button" className="text-primary underline" onClick={() => void load()}>Reload timesheet actions</button>
    </div>
  );
  const {page, before} = state;
  return (
    <section aria-label="My timesheet actions" className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-semibold">Timesheets</h4>
        <button type="button" className="text-primary underline" onClick={() => void load()}>Refresh timesheet actions</button>
      </div>
      {(!page.current || page.current.status === 'Draft') && (
        <Link className="block text-primary underline" to={page.current ? savedWorkWeekPath(page.weekEnding) : '/timesheets'}>
          {page.current ? 'Continue draft timesheet' : 'Start timesheet'} for {page.weekEnding}
        </Link>
      )}
      {page.correctionCount > 0 && <p>{page.correctionCount} timesheet {page.correctionCount === 1 ? 'correction' : 'corrections'}</p>}
      {page.corrections.length > 0 && <ul aria-label="Timesheet corrections" className="space-y-2">
        {page.corrections.map(correction => <li key={correction.weekEnding} className="break-words border-t pt-2">
          <Link className="text-primary underline" to={savedWorkWeekPath(correction.weekEnding)}>
            Correct rejected timesheet for {correction.weekEnding}
          </Link>
          {correction.reason && <p className="text-sm">{correction.reason}</p>}
        </li>)}
      </ul>}
      {before && page.corrections.length === 0 && <p>There are no corrections on this page.</p>}
      <div className="flex flex-wrap gap-4">
        {page.nextBefore && <button type="button" className="text-primary underline" onClick={() => void load(page.nextBefore, page.ownerKey)}>Older timesheet corrections</button>}
        {before && <button type="button" className="text-primary underline" onClick={() => void load(null, page.ownerKey)}>Newest timesheet corrections</button>}
      </div>
    </section>
  );
};

const EssWorkPanel = ({
  employee,
  employeeTimesheets,
  timesheetsAvailable,
  assignmentsAvailable,
  upcomingAllocations,
  plannedLoad,
  reloadPlannedLoad,
  actualUtilization,
  reloadActual,
  utilStatus,
  currentTimesheet,
  currentWeekEnding,
}: {
  employee: Employee;
  employeeTimesheets: TimesheetSummary[];
  timesheetsAvailable: boolean;
  assignmentsAvailable: boolean;
  upcomingAllocations: Allocation[];
  plannedLoad: PlannedLoadSummary;
  reloadPlannedLoad: () => Promise<void>;
  actualUtilization: ReturnType<typeof describeEmployeeActual>;
  reloadActual: () => Promise<void>;
  utilStatus: ReturnType<typeof getUtilLabel>;
  currentTimesheet?: CurrentWorkWeek | null;
  currentWeekEnding?: string;
}) => (
  <div className="grid grid-cols-1 gap-6 xl:grid-cols-[0.85fr_1.15fr]">
    <div className="space-y-6">
      <Card title="Utilization Snapshot" headerVariant="secondary">
        <div className="space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Current Role</p>
              <p className="mt-1 text-sm font-bold text-heading">{employee.designation}</p>
            </div>
            <Badge variant={utilStatus.variant}>{utilStatus.label}</Badge>
          </div>
          <AllocationLoad summary={plannedLoad} reload={reloadPlannedLoad} />
          <EmployeeActualDetails summary={actualUtilization} reload={reloadActual} />
        </div>
      </Card>

      <Card title="This Week Timesheet" headerVariant="secondary">
        {currentWeekEnding ? <div className="flex items-center justify-between gap-4">
          <div>
            <Badge variant={currentTimesheet?.status === 'Approved' ? 'success' : currentTimesheet?.status === 'Rejected' ? 'danger' : currentTimesheet?.status === 'Submitted' ? 'warning' : 'neutral'}>
              {currentTimesheet?.status || 'Not Started'}
            </Badge>
            <p className="mt-3 text-[10px] font-bold uppercase tracking-widest text-slate-400">Week ending {currentWeekEnding}</p>
            <p className="mt-2 text-2xl font-black text-heading tabular-nums">{formatHours(Number(currentTimesheet?.totalHours ?? 0))}</p>
          </div>
          <Link to={currentTimesheet ? savedWorkWeekPath(currentWeekEnding) : '/timesheets'} className="btn-secondary px-4 py-2.5 text-[10px] font-bold uppercase tracking-widest">
            Open timesheet
          </Link>
        </div> : <p>Current week unavailable.</p>}
      </Card>
    </div>

    <div className="space-y-6">
      <Card title="Allocation Timeline" subtitle="Nearest active assignment end dates." headerVariant="secondary">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {upcomingAllocations.map(allocation => (
            <div key={allocation.id} className="rounded-2xl border border-border-light bg-white p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-heading">{allocation.projectName}</p>
                  <p className="mt-1 text-[10px] font-bold uppercase tracking-widest text-slate-400">{allocation.startDate} to {allocation.endDate}</p>
                  <p className="mt-2 text-xs font-bold text-body/60">{Math.max(daysUntil(allocation.endDate), 0)} days to roll-off</p>
                </div>
                <Badge variant={allocation.status === 'Active' ? 'success' : 'neutral'}>{assignmentQuantity(allocation)}</Badge>
              </div>
            </div>
          ))}
          {!assignmentsAvailable && <p>Allocation timeline could not be loaded.</p>}
          {assignmentsAvailable && upcomingAllocations.length === 0 && (
            <div className="rounded-2xl border border-dashed border-slate-200 p-8 text-center md:col-span-2">
              <CalendarDays className="mx-auto text-slate-300" size={28} />
              <p className="mt-3 text-xs font-bold text-slate-400">No active allocation timeline to show.</p>
            </div>
          )}
        </div>
      </Card>

      <Card title="Recent Timesheets" subtitle="Approved weeks drive actual utilization." headerVariant="secondary">
        <div className="space-y-3">
          {employeeTimesheets.slice().sort((a, b) => b.weekEnding.localeCompare(a.weekEnding)).slice(0, 5).map(timesheet => (
            <div key={timesheet.id || `${timesheet.employeeId}-${timesheet.weekEnding}`} className="flex items-center justify-between rounded-2xl border border-slate-100 bg-slate-50 px-4 py-3">
              <div>
                <p className="text-sm font-black text-heading">Week ending {timesheet.weekEnding}</p>
                <p className="mt-1 text-[10px] font-bold uppercase tracking-widest text-slate-400">{formatHours(timesheet.totalHours)} total | {formatHours(timesheet.billableHours)} billable</p>
              </div>
              <Badge variant={timesheet.status === 'Approved' ? 'success' : timesheet.status === 'Rejected' ? 'danger' : timesheet.status === 'Submitted' ? 'warning' : 'neutral'}>{timesheet.status}</Badge>
            </div>
          ))}
          {!timesheetsAvailable && <p>Recent timesheets could not be loaded.</p>}
          {timesheetsAvailable && employeeTimesheets.length === 0 && <p className="rounded-2xl border border-dashed border-slate-200 p-6 text-center text-sm font-bold text-slate-400">No timesheets available yet.</p>}
        </div>
      </Card>
    </div>
  </div>
);

const EmployeeLeavePanel = ({
  employee,
  balances,
  requests,
  types,
  availability,
  setNotice,
  refresh,
}: {
  employee: Employee;
  balances: LeaveBalance[];
  requests: LeaveRequest[];
  types: LeaveType[];
  availability?: LeaveAvailabilityEntry;
  setNotice: (notice: string) => void;
  refresh: () => Promise<void>;
}) => {
  const defaultType = types.find(type => type.active);
  const [form, setForm] = useState({
    leaveTypeId: defaultType?.id || '',
    startDate: todayIso(),
    endDate: todayIso(),
    reason: '',
  });
  const [editingRequestId, setEditingRequestId] = useState<string | null>(null);
  const calendar=useCalendarLeaveRequest(employee.id,form.startDate,form.endDate,editingRequestId);

  useEffect(() => {
    if (!form.leaveTypeId && defaultType) {
      setForm(current => ({ ...current, leaveTypeId: defaultType.id }));
    }
  }, [defaultType, form.leaveTypeId]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!employee || !form.leaveTypeId) return;
    try {
      if(calendar.enabled){
        await calendar.save({employeeId:employee.id,leaveTypeId:form.leaveTypeId,startsOn:form.startDate,endsOn:form.endDate,reason:form.reason});
        setNotice(editingRequestId?'Leave request updated.':'Leave request submitted for approval.');
      }else if (editingRequestId) {
        await leaveService.updateRequest(editingRequestId, {
          leaveTypeId: form.leaveTypeId,
          startDate: form.startDate,
          endDate: form.endDate,
          reason: form.reason,
        });
        setNotice('Leave request updated.');
      } else {
        await leaveService.submitRequest({
          id: '',
          employeeId: employee.id,
          leaveTypeId: form.leaveTypeId,
          startDate: form.startDate,
          endDate: form.endDate,
          totalDays: 0,
          status: 'Submitted',
          reason: form.reason,
        });
        setNotice('Leave request submitted for approval.');
      }
      setForm(current => ({ ...current, reason: '' }));
      setEditingRequestId(null);
      await refresh();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Leave request could not be submitted.');
    }
  };

  const editRequest = (request: LeaveRequest) => {
    calendar.clear();
    setEditingRequestId(request.id);
    setForm({
      leaveTypeId: request.leaveTypeId,
      startDate: request.startDate,
      endDate: request.endDate,
      reason: request.reason || '',
    });
  };

  const cancelEdit = () => {
    calendar.clear();
    setEditingRequestId(null);
    setForm({
      leaveTypeId: defaultType?.id || '',
      startDate: todayIso(),
      endDate: todayIso(),
      reason: '',
    });
  };

  const cancelRequest = async (request: LeaveRequest) => {
    if (request.status !== 'Submitted' && request.status !== 'Approved') return;
    const owner = employeeWorkspaceOwner();
    try {
      const reason = request.status === 'Approved' ? 'Cancelled after approval.' : 'Cancelled before approval.';
      await leaveService.updateRequestStatus(request.id, 'Cancelled', reason, request.status);
      if (owner !== employeeWorkspaceOwner()) return;
      setNotice('Leave request cancelled.');
      if (editingRequestId === request.id) cancelEdit();
    } catch (error) {
      if (owner !== employeeWorkspaceOwner()) return;
      setNotice(error instanceof Error ? error.message : 'Leave request could not be cancelled.');
    }
    await refresh();
  };

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-[0.85fr_1.15fr]">
      <div className="space-y-6">
        <Card title="Leave Balance" subtitle={availability ? `Compatibility availability: ${formatHours(availability.availabilityHours)} after approved leave and holidays` : 'Balances by leave type'} headerVariant="secondary">
          <div className="space-y-3">
            {balances.map(balance => (
              <div key={balance.id} className="rounded-2xl border border-slate-100 bg-slate-50 p-4">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-sm font-black text-heading">{balance.leaveTypeName}</p>
                  <Badge variant="info">{balance.year}</Badge>
                </div>
                <div className="mt-4 grid grid-cols-3 gap-3 text-center">
                  <div><p className="text-xl font-black text-heading">{balance.availableDays.toFixed(1)}</p><p className="text-[10px] font-bold uppercase text-slate-400">Available</p></div>
                  <div><p className="text-xl font-black text-heading">{balance.usedDays.toFixed(1)}</p><p className="text-[10px] font-bold uppercase text-slate-400">Used</p></div>
                  <div><p className="text-xl font-black text-heading">{balance.pendingDays.toFixed(1)}</p><p className="text-[10px] font-bold uppercase text-slate-400">Pending</p></div>
                </div>
              </div>
            ))}
            {balances.length === 0 && <p className="rounded-2xl border border-dashed border-slate-200 p-6 text-center text-sm font-bold text-slate-400">No leave balances configured for your profile.</p>}
          </div>
        </Card>

        <Card title={editingRequestId ? 'Edit Leave Request' : 'New Leave Request'} headerVariant="secondary">
          <form onSubmit={submit}><fieldset className="space-y-4" disabled={calendar.enabled&&calendar.waiting}>
            <label className="block">
              <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">Leave Type</span>
              <select value={form.leaveTypeId} onChange={event => setForm({ ...form, leaveTypeId: event.target.value })} className="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-bold">
                {types.filter(type => type.active).map(type => <option key={type.id} value={type.id}>{type.name}</option>)}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">Start</span>
                <input type="date" value={form.startDate} onChange={event => {calendar.clear();setForm({ ...form, startDate: event.target.value });}} className="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-bold" />
              </label>
              <label className="block">
                <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">End</span>
                <input type="date" value={form.endDate} onChange={event => {calendar.clear();setForm({ ...form, endDate: event.target.value });}} className="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-bold" />
              </label>
            </div>
            <label className="block">
              <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">Reason</span>
              <textarea aria-label="Reason" value={form.reason} onChange={event => setForm({ ...form, reason: event.target.value })} className="mt-2 min-h-24 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium" />
            </label>
            {calendar.enabled&&<section aria-label="Request calendar authority" className="rounded border p-3 space-y-2"><button type="button" disabled={calendar.waiting} onClick={()=>void calendar.calculate()}>Calculate leave dates</button>{calendar.waiting&&<p role="status">Confirming leave calendar…</p>}{calendar.notice&&<p role="status">{calendar.notice}</p>}{calendar.quote&&<CalendarLeaveSummary quote={calendar.quote}/>}</section>}
            <div className="flex gap-2">
              {editingRequestId && (
                <button className="btn-secondary flex-1 py-2.5" type="button" onClick={cancelEdit}>Discard</button>
              )}
              <button className="btn-primary flex-1 py-2.5" type="submit" disabled={calendar.enabled&&(!calendar.ready||calendar.waiting)}>{editingRequestId ? 'Save Changes' : 'Submit Request'}</button>
            </div>
          </fieldset></form>
        </Card>
      </div>
      <LeaveRequestTable requests={requests} onEdit={editRequest} onCancel={cancelRequest} />
    </div>
  );
};

export const MyLeave = () => <><ESSHome initialSection="leave" /><LeaveApprovalInbox/></>;

const LeaveRequestTable = ({
  requests,
  onApprove,
  onReject,
  onEdit,
  onCancel,
}: {
  requests: LeaveRequest[];
  onApprove?: (request: LeaveRequest) => void;
  onReject?: (request: LeaveRequest) => void;
  onEdit?: (request: LeaveRequest) => void;
  onCancel?: (request: LeaveRequest) => void;
}) => {
  const hasActions = Boolean(onApprove || onReject || onEdit || onCancel);
  return (
  <Card title="Leave Requests" headerVariant="secondary">
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b border-slate-100 text-[10px] font-black uppercase tracking-widest text-slate-400">
            <th className="py-3 pr-4">Employee</th>
            <th className="py-3 pr-4">Type</th>
            <th className="py-3 pr-4">Dates</th>
            <th className="py-3 pr-4">Days</th>
            <th className="py-3 pr-4">Status</th>
            {hasActions && <th className="py-3 text-right">Action</th>}
          </tr>
        </thead>
        <tbody>
          {requests.map(request => {
            const canDecide = request.status === 'Submitted' && !request.approvalInstanceId;
            const canEdit = request.status === 'Submitted';
            const canCancel = request.status === 'Submitted' || request.status === 'Approved';
            return (
              <tr key={request.id} className="border-b border-slate-50">
                <td className="py-3 pr-4 font-bold text-heading">{request.employeeName || request.employeeId}</td>
                <td className="py-3 pr-4 text-body">{request.leaveTypeName || request.leaveTypeId}</td>
                <td className="py-3 pr-4 text-body">{request.startDate} to {request.endDate}</td>
                <td className="py-3 pr-4 font-black text-heading">{request.totalDays.toFixed(1)}</td>
                <td className="py-3 pr-4">
                  <Badge variant={statusVariant(request.status)}>{request.status}</Badge>
                  {request.status === 'Rejected' && request.comments && <p className="mt-1 whitespace-pre-wrap break-words text-sm text-body">{request.comments}</p>}
                </td>
                {hasActions && (
                  <td className="py-3 text-right">
                    <div className="flex justify-end gap-2">
                      {onEdit && canEdit && (
                        <button type="button" className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-[10px] font-black uppercase tracking-widest text-slate-600" onClick={() => onEdit(request)}>Edit</button>
                      )}
                      {onApprove && canDecide && (
                        <button type="button" className="rounded-lg border border-green-200 bg-green-50 p-2 text-green-700" title="Approve" onClick={() => onApprove(request)}><CheckCircle2 size={16} /></button>
                      )}
                      {onReject && canDecide && (
                        <button type="button" className="rounded-lg border border-red-200 bg-red-50 p-2 text-red-700" title="Reject" onClick={() => onReject(request)}><XCircle size={16} /></button>
                      )}
                      {onCancel && canCancel && (
                        <button type="button" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[10px] font-black uppercase tracking-widest text-amber-700" onClick={() => onCancel(request)}>Cancel</button>
                      )}
                    </div>
                    {request.approvalInstanceId&&<p className="text-xs">Configured stages: inspect leave review {request.approvalInstanceId} in Approvals.</p>}<CalendarLeaveHistory requestId={request.id} employeeId={request.employeeId}/>
                  </td>
                )}
              </tr>
            );
          })}
          {requests.length === 0 && (
            <tr><td className="py-8 text-center text-sm font-bold text-slate-400" colSpan={hasActions ? 6 : 5}>No leave requests in this scope.</td></tr>
          )}
        </tbody>
      </table>
    </div>
  </Card>
  );
};

export const TeamLeaveCalendar = () => {
  const { state, loading, notice, setNotice, refresh } = useLeaveViewState();
  const rejection = useRejectionReview(setNotice, refresh);

  const decide = async (request: LeaveRequest, status: 'Approved' | 'Rejected') => {
    if (status === 'Rejected') {
      return rejection.open({
        kind: 'leave', id: request.id, employee: request.employeeName || request.employeeId,
        source: request.leaveTypeName || request.leaveTypeId, dates: request.startDate + ' to ' + request.endDate,
      });
    }
    try {
      await leaveService.updateRequestStatus(request.id, status);
      setNotice(`${status} leave request for ${request.employeeName || request.employeeId}.`);
      await refresh();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Leave request decision failed.');
    }
  };

  const cancelRequest = async (request: LeaveRequest) => {
    try {
      await leaveService.updateRequestStatus(request.id, 'Cancelled', 'Cancelled from team calendar.');
      setNotice(`Cancelled leave request for ${request.employeeName || request.employeeId}.`);
      await refresh();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Leave request cancellation failed.');
    }
  };

  const approved = state.requests.filter(request => request.status === 'Approved');

  return (
    <div className="space-y-6 pb-12">
      <PageHeader
        title="Team Leave Calendar"
        subtitle="Scoped leave requests, approved absences, and leave-adjusted availability."
        breadcrumb={['Workforce OS', 'Leave', 'Team Calendar']}
      />
      {rejection.dialog}
      {notice && <div role="status" className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm font-bold text-blue-700">{notice}</div>}
      {loading ? <Card>Loading team leave calendar...</Card> : (
        <>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <SummaryTile label="Pending Approval" value={state.requests.filter(request => request.status === 'Submitted').length} sub="Requests requiring decision" icon={Clock} />
            <SummaryTile label="Approved Leave" value={approved.length} sub="Approved requests in scope" icon={CheckCircle2} />
            <SummaryTile label="Availability Rows" value={state.availability.length} sub="Employees with capacity view" icon={CalendarDays} />
          </div>
          <LeaveRequestTable requests={state.requests} onApprove={request => decide(request, 'Approved')} onReject={request => decide(request, 'Rejected')} onCancel={cancelRequest} />
          <Card title="Availability Timeline" headerVariant="secondary">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {state.availability.slice(0, 12).map(row => (
                <div key={row.employeeId} className="rounded-lg border border-slate-100 bg-slate-50 p-4">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-sm font-black text-heading">{row.employeeName}</p>
                    <Badge variant={row.approvedLeaveDays > 0 ? 'warning' : 'success'}>{formatHours(row.availabilityHours)}</Badge>
                  </div>
                  <p className="mt-2 text-xs font-bold text-body/60">{row.approvedLeaveDays} leave days, {row.holidayDays} holidays, {row.standardWeeklyHours}h standard week</p>
                </div>
              ))}
            </div>
          </Card>
        </>
      )}
    </div>
  );
};

export const LeaveAdmin = () => {
  const { state, loading, notice, setNotice, refresh } = useLeaveViewState();
  const [policyName, setPolicyName] = useState('Regional Leave Policy');
  const [country, setCountry] = useState('Global');
  const [allowance, setAllowance] = useState(24);

  const savePolicy = async () => {
    await leaveService.savePolicy({
      id: `leave-policy-${country.toLowerCase().replace(/[^a-z0-9]+/g, '-') || crypto.randomUUID()}`,
      name: policyName,
      country,
      annualAllowanceDays: allowance,
      carryForwardDays: 5,
      accrualMethod: 'Annual',
      status: 'Active',
      leaveTypeIds: state.types.filter(type => type.active).map(type => type.id),
    });
    setNotice('Leave policy saved with audit coverage.');
    await refresh();
  };

  const balanceRows = useMemo(() => state.balances.slice(0, 20), [state.balances]);

  return (
    <div className="space-y-6 pb-12">
      <PageHeader
        title="Leave Administration"
        subtitle="Policies, leave types, balances, holiday calendars, and leave reporting."
        breadcrumb={['Workforce OS', 'Leave', 'Administration']}
      />
      {notice && <div className="rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm font-bold text-green-700">{notice}</div>}
      {loading ? <Card>Loading leave administration...</Card> : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[0.9fr_1.1fr]">
          <div className="space-y-6">
            <Card title="Policy Setup" headerVariant="secondary">
              <div className="space-y-4">
                <input value={policyName} onChange={event => setPolicyName(event.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-bold" />
                <div className="grid grid-cols-2 gap-3">
                  <input value={country} onChange={event => setCountry(event.target.value)} className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-bold" />
                  <input type="number" value={allowance} onChange={event => setAllowance(Number(event.target.value))} className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-bold" />
                </div>
                <button type="button" onClick={savePolicy} className="btn-primary w-full py-2.5">Save Policy</button>
              </div>
            </Card>
            <Card title="Holiday Calendars" headerVariant="secondary">
              <div className="space-y-3">
                {state.calendars.map(calendar => (
                  <div key={calendar.id} className="rounded-lg border border-slate-100 bg-slate-50 p-4">
                    <div className="flex items-center justify-between">
                      <p className="font-black text-heading">{calendar.name}</p>
                      <Badge variant={calendar.status === 'Active' ? 'success' : 'neutral'}>{calendar.status}</Badge>
                    </div>
                    <p className="mt-1 text-xs font-bold text-body/60">{calendar.country} | {calendar.year} | {calendar.holidays.length} holidays</p>
                  </div>
                ))}
              </div>
            </Card>
          </div>
          <div className="space-y-6">
            <Card title="Leave Policies" headerVariant="secondary">
              <div className="space-y-3">
                {state.policies.map(policy => (
                  <div key={policy.id} className="rounded-lg border border-slate-100 bg-white p-4">
                    <div className="flex items-center justify-between gap-3">
                      <p className="text-sm font-black text-heading">{policy.name}</p>
                      <Badge variant={policy.status === 'Active' ? 'success' : 'neutral'}>{policy.status}</Badge>
                    </div>
                    <p className="mt-1 text-xs font-bold text-body/60">{policy.country} | {policy.annualAllowanceDays} days | carry forward {policy.carryForwardDays}</p>
                  </div>
                ))}
              </div>
            </Card>
            <Card title="Leave Reports" headerVariant="secondary">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-100 text-[10px] font-black uppercase tracking-widest text-slate-400">
                      <th className="py-3 pr-4">Employee</th>
                      <th className="py-3 pr-4">Type</th>
                      <th className="py-3 pr-4">Available</th>
                      <th className="py-3 pr-4">Used</th>
                      <th className="py-3 pr-4">Pending</th>
                    </tr>
                  </thead>
                  <tbody>
                    {balanceRows.map(balance => (
                      <tr key={balance.id} className="border-b border-slate-50">
                        <td className="py-3 pr-4 font-bold text-heading">{balance.employeeName || balance.employeeId}</td>
                        <td className="py-3 pr-4">{balance.leaveTypeName || balance.leaveTypeId}</td>
                        <td className="py-3 pr-4 font-black">{balance.availableDays.toFixed(1)}</td>
                        <td className="py-3 pr-4">{balance.usedDays.toFixed(1)}</td>
                        <td className="py-3 pr-4">{balance.pendingDays.toFixed(1)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
};
