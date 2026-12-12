import React, { useState, useMemo } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  Users,
  Briefcase,
  Building2,
  CalendarDays,
  CheckCircle2,
  Link as LinkIcon,
  ShieldCheck,
  ClipboardCheck,
  BarChart3,
  Download,
  FileUp,
  History,
  Settings,
  ChevronLeft,
  ChevronRight,
  Clock3,
  ListChecks,
  X,
  LogOut
} from 'lucide-react';
import { cn } from '../../lib/utils';
import { authService } from '../../services/authService';
import { hasRouteRole, ROUTE_ROLES } from '../../services/accessControl';
import { EnterpriseFeatureFlag, isEnterpriseFeatureEnabled } from '../../config/featureFlags';
import { productConfig } from '../../config/productConfig';
import { termPluralTitle, termTitle } from '../../config/terminology';
import { UserRole } from '../../types';

interface SidebarItem {
  name: string;
  path: string;
  icon: React.ElementType;
  roles?: readonly UserRole[];
  navRoles?: readonly UserRole[];
  feature?: EnterpriseFeatureFlag;
}

interface SidebarGroup {
  group: string;
  items: SidebarItem[];
}

export const Sidebar = ({onDismiss}: {onDismiss?: () => void}) => {
  const mobile = Boolean(onDismiss);
  const [isCollapsed, setIsCollapsed] = useState(false);
  const navigate = useNavigate();
  const user = authService.getCurrentUser();

  const sidebarGroups: SidebarGroup[] = useMemo(() => [
    {
      group: 'Home',
      items: [
        { name: 'Overview Dashboard', path: '/', icon: LayoutDashboard, roles: ROUTE_ROLES.dashboard },
        { name: `My ${productConfig.productName} Hub`, path: '/ess', icon: LayoutDashboard, roles: ROUTE_ROLES.employeeWorkspace, navRoles: ['Employee'] },
        { name: 'PM Workspace', path: '/pm-workspace', icon: LayoutDashboard, roles: ROUTE_ROLES.projectManagerWorkspace },
      ]
    },
    {
      group: 'Work and approvals',
      items: [
        { name: `My ${termTitle('worklog')}`, path: '/timesheets', icon: Clock3, roles: ROUTE_ROLES.timesheets, navRoles: ['Employee', 'TeamLead', 'ProjectManager', 'HR', 'Admin'] },
        { name: `${termTitle('worklog')} Approval`, path: '/timesheets/approval', icon: ListChecks, roles: ROUTE_ROLES.timesheetApproval },
        { name: 'Approvals Inbox', path: '/approvals', icon: ClipboardCheck, roles: ROUTE_ROLES.approvals },
        { name: 'Action Center', path: '/action-center', icon: CheckCircle2, roles: ROUTE_ROLES.actionCenter },
      ]
    },
    {
      group: 'Workforce',
      items: [
        { name: 'Scoped workforce directory', path: '/workforce/directory', icon: Users, roles: ROUTE_ROLES.employees },
        { name: `${termTitle('employee')} Directory`, path: '/employees', icon: Users, roles: ROUTE_ROLES.employees, navRoles: ['Admin', 'HR', 'CountryDirector', 'TeamLead'] },
        { name: 'My Leave', path: '/leave/my', icon: CalendarDays, roles: ROUTE_ROLES.leaveSelfService, navRoles: ['Employee'], feature: 'leave' },
        { name: 'Team Leave Calendar', path: '/leave/team-calendar', icon: CalendarDays, roles: ROUTE_ROLES.leaveTeam, navRoles: ['Admin', 'HR', 'CountryDirector', 'ProjectManager', 'TeamLead'], feature: 'leave' },
        { name: 'Leave Administration', path: '/leave/admin', icon: Settings, roles: ROUTE_ROLES.leaveAdmin, feature: 'leave' },
      ]
    },
    {
      group: 'Delivery',
      items: [
        { name: `${termTitle('project')} Master`, path: '/projects', icon: Briefcase, roles: ROUTE_ROLES.projects },
        { name: 'Client Portfolio', path: '/clients', icon: Building2, roles: ROUTE_ROLES.clients },
        { name: 'Client profiles', path: '/client-profiles', icon: Building2, roles: ROUTE_ROLES.clientProfiles },
        { name: 'Commercial Drafting', path: '/commercial-drafting', icon: Briefcase, roles: ROUTE_ROLES.commercialDrafting },
      ]
    },
    {
      group: 'Planning',
      items: [
        isEnterpriseFeatureEnabled('planning')
          ? { name: 'Planning Workspace', path: '/planning', icon: ClipboardCheck, roles: ROUTE_ROLES.planningWorkspace }
          : { name: 'Allocation Control', path: '/allocations', icon: ClipboardCheck, roles: ROUTE_ROLES.allocations },
      ]
    },
    {
      group: 'Reports',
      items: [
        { name: 'Utilization Reports', path: '/reports/utilization', icon: BarChart3, roles: ROUTE_ROLES.utilization },
        { name: 'Reports Center', path: '/reports/center', icon: Download, roles: ROUTE_ROLES.reportsCenter },
      ]
    },
    {
      group: 'Governance',
      items: [
        { name: 'Data Quality', path: '/reports/data-quality', icon: ShieldCheck, roles: ROUTE_ROLES.dataQuality },
        { name: 'Audit Trail', path: '/audit-trail', icon: History, roles: ROUTE_ROLES.auditTrail },
        { name: 'BRD Traceability', path: '/governance/brd-traceability', icon: ClipboardCheck, roles: ROUTE_ROLES.brdTraceability },
      ]
    },
    {
      group: 'Admin',
      items: [
        { name: 'Import / Export', path: '/import-export', icon: FileUp, roles: ROUTE_ROLES.importExport },
        { name: 'Identity Mapping', path: '/integrations/identity', icon: ShieldCheck, roles: ROUTE_ROLES.identityIntegrations, feature: 'entra' },
        { name: 'Teams Mapping', path: '/integrations/teams', icon: LinkIcon, roles: ROUTE_ROLES.teamsIntegrations, feature: 'teams' },
        { name: 'Governance Settings', path: '/admin', icon: Settings, roles: ROUTE_ROLES.adminSettings },
        { name: 'Work Capture Modes', path: '/admin/work-capture-modes', icon: Settings, roles: ROUTE_ROLES.adminSettings },
        { name: 'Work Capture Policy', path: '/admin/work-capture-policy', icon: Settings, roles: ROUTE_ROLES.adminSettings },
        { name: 'Working Calendars', path: '/admin/working-calendars', icon: Settings, roles: ROUTE_ROLES.adminSettings },
        { name: 'Terminology', path: '/admin/terminology', icon: Settings, roles: ROUTE_ROLES.adminSettings },
        { name: 'Organization Profile', path: '/admin/organization-profile', icon: Settings, roles: ROUTE_ROLES.adminSettings },
      ]
    },
  ], [user?.role, productConfig.productName, productConfig.terminology.employee, productConfig.terminology.project,
    productConfig.terminology.worklog, isEnterpriseFeatureEnabled('planning')]);

  const filteredGroups = useMemo(() => {
    if (!user) return [];
    return sidebarGroups.map(group => ({
      ...group,
      items: group.items.filter(item =>
        (!item.feature || isEnterpriseFeatureEnabled(item.feature)) &&
        (!item.navRoles || item.navRoles.includes(user.role)) &&
        (!item.roles || hasRouteRole(user, item.roles))
      )
    })).filter(group => group.items.length > 0);
  }, [user, sidebarGroups]);

  const handleLogout = async () => {
    const result = await authService.logout();
    navigate(result.serverRevoked ? '/login' : '/login?logout=unconfirmed');
  };

  const getInitials = (name: string) => {
    return name.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2);
  };

  if (!user) return null;

  return (
    <aside aria-label="Workspace" className={cn(
      "workspace-navigation h-full min-h-0 shrink-0 flex-col bg-slate-dark text-white",
      mobile ? "flex w-full" : "hidden lg:flex", !mobile && (isCollapsed ? "w-[4.5rem]" : "w-64")
    )}>
      <div className={cn("flex h-16 shrink-0 items-center gap-3 border-b border-white/15", isCollapsed ? "justify-center" : "px-4")}>
        <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-white p-1.5">
          <img src={isCollapsed ? productConfig.compactMarkUrl : productConfig.logoUrl}
            alt={isCollapsed ? productConfig.productName : ''} className="size-full object-contain" />
        </div>
        {!isCollapsed && <span className="min-w-0 flex-1 truncate text-base font-semibold tracking-tight" title={productConfig.productName}>
          {productConfig.productName}
        </span>}
        {mobile && <button type="button" autoFocus aria-label="Close navigation" className="shell-action hover:bg-white/10" onClick={onDismiss}>
          <X size={20} aria-hidden="true" />
        </button>}
      </div>

      <nav aria-label="Primary" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-4">
        {filteredGroups.map((group, index) => (
          <div key={group.group} className={cn("space-y-1", index > 0 && (isCollapsed ? "mt-3 border-t border-white/15 pt-3" : "mt-5"))}>
            {!isCollapsed && <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-white/70">
              {group.group}
            </p>}
            {group.items.map(item => (
              <NavLink
                key={item.path}
                to={item.path}
                end={item.path === '/timesheets'}
                aria-label={item.name}
                title={isCollapsed ? item.name : undefined}
                onClick={onDismiss}
                className={({isActive}) => cn(
                  "relative flex items-center gap-3 rounded-lg px-3 py-2 text-sm leading-5 transition-colors",
                  mobile ? "min-h-11" : "min-h-10",
                  isCollapsed && "justify-center",
                  isActive ? "bg-white/15 font-semibold text-white" : "text-white/80 hover:bg-white/10 hover:text-white"
                )}
              >
                {({isActive}) => <>
                  {isActive && <span className="absolute inset-y-2 left-0 w-1 rounded-full bg-primary" />}
                  <item.icon className="shrink-0" size={18} aria-hidden="true" />
                  {!isCollapsed && <span className="break-words">{item.name}</span>}
                </>}
              </NavLink>
            ))}
          </div>
        ))}
      </nav>

      <div className="shrink-0 border-t border-white/15 p-3">
        <div className="flex items-center justify-center gap-2">
          {!isCollapsed && <>
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-white/15 text-xs font-semibold" aria-hidden="true">{getInitials(user.name)}</span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">{user.name}</p>
              <p className="truncate text-xs text-white/75">{user.role}</p>
            </div>
          </>}
          <button type="button" onClick={handleLogout} aria-label="Sign out" title="Sign out" className="shell-action hover:bg-white/10">
            <LogOut size={17} aria-hidden="true" />
          </button>
        </div>
        {!mobile && <button type="button" onClick={() => setIsCollapsed(value => !value)}
          aria-expanded={!isCollapsed} aria-label={isCollapsed ? 'Expand navigation' : 'Collapse navigation'}
          title={isCollapsed ? 'Expand navigation' : undefined}
          className={cn("mt-2 flex min-h-10 w-full items-center gap-2 rounded-lg px-3 text-xs font-medium text-white/80 hover:bg-white/10 hover:text-white", isCollapsed && "justify-center")}>
          {isCollapsed ? <ChevronRight size={18} /> : <><ChevronLeft size={18} /> Collapse navigation</>}
        </button>}
      </div>
    </aside>
  );
};
