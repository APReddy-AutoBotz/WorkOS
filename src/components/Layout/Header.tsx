import { Search, Bell, User, Settings as SettingsIcon, LogOut, Users, BriefcaseBusiness, Building2, BarChart3, ShieldCheck, Database, KeyRound, X, ClipboardCheck, CalendarDays, CheckCircle2, MailCheck, Link as LinkIcon, Download, type LucideIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { authService } from '../../services/authService';
import { Link, useNavigate } from 'react-router-dom';
import { Menu, ChevronDown } from 'lucide-react';
import { hasRouteRole, ROUTE_ROLES } from '../../services/accessControl';
import { EnterpriseFeatureFlag, isEnterpriseFeatureEnabled } from '../../config/featureFlags';
import { useWorkspaceSearch } from '../../services/workspaceSearch';
import type { UserRole } from '../../types';

import { productConfig } from '../../config/productConfig';
import { term, termPluralTitle, termTitle } from '../../config/terminology';
import { readOrganizationScopes, getOrganizationScope, selectOrganizationScope, type OrganizationScope } from '../../services/apiClient';
type SearchResult = {
  id: string;
  title: string;
  subtitle: string;
  path: string;
  icon: LucideIcon;
};



interface HeaderProps {
  onOpenNavigation?: () => void;
  onSignOut?: () => Promise<void>;
  navigationOpen?: boolean;
}

export const Header = ({onOpenNavigation, navigationOpen, onSignOut}: HeaderProps) => {
  const accountButton = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isPasswordOpen, setIsPasswordOpen] = useState(false);
  const passwordForm = useRef<HTMLFormElement>(null);
  const [passwordNotice, setPasswordNotice] = useState<{ type: 'success' | 'danger'; message: string } | null>(null);
  const [isChangingPassword, setIsChangingPassword] = useState(false);
  const [switchingRole, setSwitchingRole] = useState<string | null>(null);
  const [organizationScopes, setOrganizationScopes] = useState<OrganizationScope[]>([]);
  const [organizationScope, setOrganizationScopeState] = useState(getOrganizationScope());
  const [switchingScope, setSwitchingScope] = useState(false);
  const [scopeError, setScopeError] = useState('');
  const scopeRequest = useRef(0);
  const user = authService.getCurrentUser();
  const navigate = useNavigate();
  const isPasswordChangeRequired = Boolean(user?.mustChangePassword);
  const {results: entityMatches, status: searchStatus} = useWorkspaceSearch(searchQuery.trim(),
    isSearchOpen && !switchingRole && !switchingScope && !isPasswordChangeRequired);

  useEffect(() => {
    const version = ++scopeRequest.current;
    const current = () => version === scopeRequest.current;
    void readOrganizationScopes(current).then(scopes => {
      if (current() && scopes) setOrganizationScopes(scopes);
    }).catch(() => {
      if (current()) setScopeError('Could not load the available workspaces.');
    });
    return () => { ++scopeRequest.current; };
  }, []);

  useEffect(() => {
    if (isPasswordChangeRequired) {
      resetPasswordForm();
      setPasswordNotice({ type: 'danger', message: 'You must change your temporary password before continuing.' });
      setIsPasswordOpen(true);
    }
  }, [isPasswordChangeRequired]);

  const handleLogout = onSignOut ?? (async () => {
    const result = await authService.logout();
    navigate(result.serverRevoked ? '/login' : '/login?logout=unconfirmed');
  });

  const getInitials = (name: string) => {
    return name.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2);
  };

  const canAccess = (roles?: readonly UserRole[]) => !roles || hasRouteRole(user, roles);

  const searchResults = useMemo<SearchResult[]>(() => {
    const query = searchQuery.trim().toLowerCase();
    const pages: Array<SearchResult & {keywords: string; feature?: EnterpriseFeatureFlag; roles?: readonly UserRole[]}> = [
      { id: 'page-dashboard', title: 'Overview Dashboard', subtitle: 'Company and regional utilization command center', path: '/', icon: BarChart3, keywords: 'dashboard overview kpi country director clients operations', roles: ROUTE_ROLES.dashboard },
      { id: 'page-pm-workspace', title: 'PM Workspace', subtitle: 'Managed projects, team allocation, approvals, and risks', path: '/pm-workspace', icon: BriefcaseBusiness, keywords: 'pm workspace project manager team allocation approvals risks', roles: ROUTE_ROLES.projectManagerWorkspace },
      { id: 'page-planning-workspace', title: 'Planning Workspace', subtitle: 'Capacity signals and embedded allocation controls', path: '/planning', icon: ClipboardCheck, keywords: 'planning workspace resource allocation capacity availability bench roll off overload underload', roles: ROUTE_ROLES.planningWorkspace, feature: 'planning' },
      { id: 'page-work-entry', title: `My ${termTitle('worklog')}`, subtitle: 'Record and submit work', path: '/timesheets', icon: CalendarDays, keywords: 'timesheet hours worklog', roles: ROUTE_ROLES.timesheets },
      { id: 'page-work-approval', title: `${termTitle('worklog')} Approval`, subtitle: 'Review submitted work', path: '/timesheets/approval', icon: ClipboardCheck, keywords: 'timesheet approve worklog', roles: ROUTE_ROLES.timesheetApproval },
      { id: 'page-action-center', title: 'Action Center', subtitle: 'Timesheets, approvals, governance actions, and notifications', path: '/action-center', icon: CheckCircle2, keywords: 'action center timesheets approvals notifications workflow', roles: ROUTE_ROLES.actionCenter },
      { id: 'page-ess', title: `My ${productConfig.productName} Hub`, subtitle: 'Employee self-service profile, work, timesheet, leave, and notifications hub', path: '/ess', icon: Users, keywords: 'ess my workos hub employee self service profile work assignments utilization timesheet leave notifications', roles: ROUTE_ROLES.ess },
      { id: 'page-my-leave', title: 'My Leave', subtitle: 'Leave requests, balances, and approval status', path: '/leave/my', icon: CalendarDays, keywords: 'leave request balance holiday calendar availability', roles: ROUTE_ROLES.leaveSelfService, feature: 'leave' },
      { id: 'page-team-leave-calendar', title: 'Team Leave Calendar', subtitle: 'Scoped team availability and holiday-aware planning', path: '/leave/team-calendar', icon: CalendarDays, keywords: 'team leave calendar availability holidays manager country director', roles: ROUTE_ROLES.leaveTeam, feature: 'leave' },
      { id: 'page-leave-admin', title: 'Leave Administration', subtitle: 'Leave policies, holiday calendars, and balances', path: '/leave/admin', icon: SettingsIcon, keywords: 'leave admin policies holidays balances', roles: ROUTE_ROLES.leaveAdmin, feature: 'leave' },
      { id: 'page-approvals', title: 'Approvals Inbox', subtitle: 'Shared approvals for timesheets, leave, allocations, and workflow items', path: '/approvals', icon: CheckCircle2, keywords: 'approvals inbox history delegation sla timesheet leave allocation action center', roles: ROUTE_ROLES.approvals },
      { id: 'page-notifications', title: 'Notifications', subtitle: 'In-app notifications, preferences, and delivery monitoring', path: '/notifications', icon: MailCheck, keywords: 'notifications inbox preferences templates email teams delivery', roles: ROUTE_ROLES.notifications, feature: 'notifications' },
      { id: 'page-employees', title: `${termTitle('employee')} Directory`, subtitle: `${termTitle('employee')} master, roles, ${termPluralTitle('regionalOwner')}, utilization, and workforce profile data`, path: '/employees', icon: Users, keywords: 'employees resources people consultants hr directory master', roles: ['Admin', 'HR', 'CountryDirector', 'TeamLead'] },
      { id: 'page-projects', title: `${termTitle('project')} Master`, subtitle: `Processes, clients, ${term('project')} ${termPluralTitle('manager').toLowerCase()}, resources`, path: '/projects', icon: BriefcaseBusiness, keywords: 'projects processes clients pm delivery', roles: ROUTE_ROLES.projects },
      { id: 'page-clients', title: 'Client Portfolio', subtitle: 'Client, project, and resource coverage', path: '/clients', icon: Building2, keywords: 'clients portfolio accounts customer distribution', roles: ['Admin', 'HR', 'CountryDirector'] },
      { id: 'page-allocations', title: 'Allocation Control', subtitle: 'Review resource demand and manage assignments', path: '/allocations', icon: LinkIcon, keywords: 'allocation control assignments staffing percentage dates planning workspace', roles: ROUTE_ROLES.allocations },
      { id: 'page-utilization-reports', title: 'Utilization Reports', subtitle: 'Single entry point for planned, actual, and forecast utilization', path: '/reports/utilization', icon: BarChart3, keywords: 'utilization reports planned actual forecast capacity analytics', roles: ROUTE_ROLES.utilization },
      { id: 'page-reports-center', title: 'Reports Center', subtitle: 'Download operational, planning, delivery, time, and governance reports', path: '/reports/center', icon: Download, keywords: 'reports center downloads export csv operational planning delivery governance', roles: ROUTE_ROLES.reportsCenter },
      { id: 'page-planned', title: 'Planned Utilization', subtitle: 'Allocation-derived capacity view', path: '/utilization/planned', icon: BarChart3, keywords: 'planned allocation utilization capacity', roles: ['Admin', 'HR', 'CountryDirector', 'ProjectManager', 'TeamLead'] },
      { id: 'page-actual', title: 'Actual Utilization', subtitle: 'Approved timesheet reconciliation', path: '/utilization/actual', icon: BarChart3, keywords: 'actual utilization timesheet approved reconciliation', roles: ['Admin', 'HR', 'CountryDirector', 'ProjectManager', 'TeamLead'] },
      { id: 'page-forecast', title: 'Forecast Utilization', subtitle: 'Forward allocation outlook', path: '/utilization/forecast', icon: BarChart3, keywords: 'forecast future utilization pipeline', roles: ['Admin', 'HR', 'CountryDirector', 'ProjectManager', 'TeamLead'] },
      { id: 'page-data-quality', title: 'Data Quality', subtitle: 'Production handover checks and data confidence', path: '/reports/data-quality', icon: ShieldCheck, keywords: 'data quality confidence production handover missing manager capacity teams identity', roles: ROUTE_ROLES.dataQuality },
      { id: 'page-brd-traceability', title: 'BRD Traceability', subtitle: 'BRD scope, UI, API, completed, pending, and future roadmap cross-check', path: '/governance/brd-traceability', icon: ClipboardCheck, keywords: 'brd traceability source truth roadmap completed pending ui api production core future leave teams entra', roles: ROUTE_ROLES.brdTraceability },
      { id: 'page-identity-integration', title: 'Identity Mapping', subtitle: 'Entra-ready identity provider links and role mapping', path: '/integrations/identity', icon: ShieldCheck, keywords: 'identity mapping entra sso group role provider integration', roles: ROUTE_ROLES.identityIntegrations, feature: 'entra' },
      { id: 'page-teams-integration', title: 'Teams Mapping', subtitle: 'Teams-ready user mapping and deterministic action foundation', path: '/integrations/teams', icon: LinkIcon, keywords: 'teams mapping adaptive cards action tokens deterministic approvals', roles: ROUTE_ROLES.teamsIntegrations, feature: 'teams' },
      { id: 'page-import', title: 'Import / Export', subtitle: 'CSV imports, exports, history', path: '/import-export', icon: Database, keywords: 'import export csv data bulk', roles: ['Admin'] },
      { id: 'page-audit', title: 'Audit Trail', subtitle: 'System activity and traceability', path: '/audit-trail', icon: ShieldCheck, keywords: 'audit logs history traceability', roles: ROUTE_ROLES.auditTrail },
      { id: 'page-admin', title: 'Admin Settings', subtitle: 'Roles, directors, thresholds, policies', path: '/admin', icon: SettingsIcon, keywords: 'admin settings roles country directors thresholds', roles: ['Admin', 'HR'] },
    ];

    const visiblePages = pages.filter(page => (page.id !== 'page-work-entry' || user?.role !== 'CountryDirector') && canAccess(page.roles) && (!page.feature || isEnterpriseFeatureEnabled(page.feature)));
    if (!query) return visiblePages.slice(0, 6);
    const filteredPages = visiblePages.filter(page => [page.title, page.subtitle, page.keywords].some(text => text.toLowerCase().includes(query)));
    const records = entityMatches.map(match => {
      const id = encodeURIComponent(match.id);
      const targets = {
        worker: {path: `/employees/${id}`, icon: Users},
        project: {path: `/projects/${id}`, icon: BriefcaseBusiness},
        client: {path: `/clients?client=${encodeURIComponent(match.title)}`, icon: Building2},
        director: {path: `/employees?countryDirectorId=${id}`, icon: Users},
      };
      return {...targets[match.kind], id: `${match.kind}-${match.id}`, title: match.title,
        subtitle: match.kind === 'director' ? `${match.subtitle} ${term('regionalOwner').toLowerCase()} scope` : match.subtitle};
    });
    return [...filteredPages, ...records].slice(0, 8);
  }, [searchQuery, user, entityMatches]);

  const goToResult = (path: string) => {
    setSearchQuery('');
    setIsSearchOpen(false);
    navigate(path);
  };

  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && searchResults[0]) {
      goToResult(searchResults[0].path);
    }
    if (event.key === 'Escape') {
      setIsSearchOpen(false);
    }
  };

  const resetPasswordForm = () => {
    passwordForm.current?.reset();
    setPasswordNotice(null);
    setIsChangingPassword(false);
  };

  const closePasswordModal = () => {
    if (isPasswordChangeRequired) {
      setPasswordNotice({ type: 'danger', message: 'Change your temporary password before continuing, or sign out.' });
      return;
    }
    setIsPasswordOpen(false);
  };

  const submitPasswordChange = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isChangingPassword) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const currentPassword = String(values.get('currentPassword') ?? '');
    const newPassword = String(values.get('newPassword') ?? '');
    const confirmPassword = String(values.get('confirmPassword') ?? '');
    if (newPassword !== confirmPassword) {
      setPasswordNotice({ type: 'danger', message: 'New password and confirmation do not match.' });
      return;
    }
    if (newPassword.length < 6) {
      setPasswordNotice({ type: 'danger', message: 'New password must be at least 6 characters.' });
      return;
    }
    setIsChangingPassword(true);
    const ok = await authService.changePassword(currentPassword, newPassword);
    setIsChangingPassword(false);
    if (!ok) {
      setPasswordNotice({ type: 'danger', message: 'Password change failed. Check your current password and policy requirements.' });
      return;
    }
    setPasswordNotice({ type: 'success', message: 'Password changed successfully.' });
    form.reset();
    setIsPasswordOpen(false);
  };

  const handleRoleSwitch = async (role: string) => {
    if (!user || role === user.role) return;
    setIsSearchOpen(false);
    setSwitchingRole(role);
    const next = await authService.switchRole(role as UserRole);
    setSwitchingRole(null);
    if (next) {
      setIsProfileOpen(false);
      window.location.href = '/';
    }
  };

  return (
    <>
      <header className="relative z-10 flex min-h-16 shrink-0 flex-wrap items-center gap-2 border-b border-border-light bg-white px-3 py-2 sm:gap-4 sm:px-5 lg:px-6 xl:px-8">
      {onOpenNavigation && <button type="button" aria-expanded={navigationOpen} aria-controls="workspace-drawer"
        aria-label="Open navigation" onClick={onOpenNavigation} className="shell-action text-heading hover:bg-bg-secondary lg:hidden">
        <Menu size={21} aria-hidden="true" />
      </button>}
      <div className="flex min-w-0 flex-1 items-center">
        <div
          className="w-full max-w-lg lg:relative"
          onKeyDown={event => {
            if (event.key === 'Escape') {
              searchInput.current?.focus();
              setIsSearchOpen(false);
            }
          }}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
              setIsSearchOpen(false);
            }
          }}
        >
          <div className="relative">
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-body" size={17} />
          <input
            ref={searchInput}
            aria-label="Search workspace"
            type="text"
            placeholder="Search"
            maxLength={120}
            value={searchQuery}
            onChange={(event) => {
              setSearchQuery(event.target.value);
              setIsSearchOpen(true);
            }}
            onFocus={() => setIsSearchOpen(true)}
            onKeyDown={handleSearchKeyDown}
            className="h-11 w-full min-w-0 rounded-xl border border-border-light bg-bg-secondary pl-10 pr-3 text-base text-heading placeholder:text-body focus:bg-white sm:text-sm"
          />
          </div>
          {isSearchOpen && (
            <div className="absolute inset-x-2 top-full z-50 mt-1 max-h-[min(30rem,60dvh)] overflow-y-auto overscroll-contain rounded-2xl border border-border-light bg-white p-2 shadow-xl lg:inset-x-0">
              {searchResults.length > 0 ? (
                <div className="space-y-1">
                  {searchResults.map(result => {
                    const Icon = result.icon;
                    return (
                      <button
                        key={result.id}
                        onMouseDown={event => event.preventDefault()}
                        onClick={() => goToResult(result.path)}
                        className="w-full flex items-center gap-3 p-3 rounded-xl hover:bg-primary-soft text-left transition-colors group/result"
                      >
                        <span className="w-9 h-9 rounded-xl bg-bg-secondary text-primary flex items-center justify-center group-hover/result:bg-primary group-hover/result:text-white transition-colors">
                          <Icon size={16} />
                        </span>
                        <span className="min-w-0">
                          <span className="block text-xs font-bold text-heading truncate">{result.title}</span>
                          <span className="block text-[10px] font-medium text-body/60 truncate mt-0.5">{result.subtitle}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : searchStatus === 'idle' || searchStatus === 'available' ? (
                <div className="p-5 text-center">
                  <p className="text-xs font-bold text-heading">No matching workspace item</p>
                  <p className="text-[10px] text-body/50 mt-1">Try an employee, project, client, director, or page name.</p>
                </div>
              ) : null}
              {searchStatus === 'loading' && <p role="status" className="p-3 text-xs text-body">Searching workspace…</p>}
              {searchStatus === 'unavailable' && <p role="status" className="p-3 text-xs text-body">Workspace search is unavailable.</p>}
            </div>
          )}
        </div>
      </div>

        {organizationScopes.length > 1 && <select aria-label="Organization context" disabled={switchingScope}
          value={organizationScope ? `${organizationScope.organizationId}:${organizationScope.legalEntityId}` : ''}
          onChange={async event => {
            const next = organizationScopes.find(scope => `${scope.organizationId}:${scope.legalEntityId}` === event.target.value);
            if (!next || switchingScope) return;
            const version = ++scopeRequest.current;
            const current = () => version === scopeRequest.current;
            setScopeError('');
            setIsSearchOpen(false);
            setSwitchingScope(true);
            try {
              const verified = await selectOrganizationScope(next, current);
              if (!current()) return;
              if (!verified) {
                setScopeError('Your session changed while checking access.');
                return;
              }
              setOrganizationScopeState(verified);
              window.location.reload();
            } catch {
              if (current()) setScopeError('Could not switch workspaces. Check recent actions before trying again.');
            } finally {
              if (current()) setSwitchingScope(false);
            }
          }}
          className="order-last min-h-11 w-full min-w-0 rounded-lg border border-border-light bg-white px-3 text-sm text-heading md:order-none md:w-48 xl:w-64">
          <option value="" disabled>Select organization</option>{organizationScopes.map(scope=><option key={`${scope.organizationId}:${scope.legalEntityId}`} value={`${scope.organizationId}:${scope.legalEntityId}`}>{scope.organizationName || scope.organizationId} / {scope.legalEntityName || scope.legalEntityId}</option>)}
        </select>}
      <div className="flex items-center gap-1 sm:gap-3">
        {isEnterpriseFeatureEnabled('notifications') && hasRouteRole(user, ROUTE_ROLES.notifications) &&
          <Link className="shell-action text-heading hover:bg-bg-secondary" aria-label="Notifications" to="/notifications">
            <Bell size={19} aria-hidden="true" />
          </Link>}
        <div className="relative"
          onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsProfileOpen(false);
          }}
          onKeyDown={event => {
            if (event.key === 'Escape') {
              setIsProfileOpen(false);
              accountButton.current?.focus();
            }
          }}>
          <button
            ref={accountButton}
            type="button"
            aria-label={`Account menu for ${user?.name || 'Guest User'}`}
            aria-expanded={isProfileOpen}
            onClick={() => setIsProfileOpen(!isProfileOpen)}
            className="flex min-h-11 min-w-11 items-center justify-center gap-3 rounded-lg text-heading hover:bg-bg-secondary sm:px-2"
          >
            <div className="hidden max-w-40 text-right lg:block">
              <div className="truncate text-sm font-semibold">{user?.name || 'Guest User'}</div>
              <div className="truncate text-xs text-body">{user?.role || 'User'}</div>
            </div>
            <div className="grid size-9 place-items-center rounded-full bg-slate-dark text-xs font-semibold text-white">
               {user ? getInitials(user.name) : '??'}
            </div>
            <ChevronDown className="hidden lg:block" size={15} aria-hidden="true" />
          </button>

          {isProfileOpen && (
            <div className="absolute right-0 top-12 z-50 max-h-[calc(100dvh-5rem)] w-64 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-xl border border-border-light bg-white py-2 shadow-xl">
              <div className="px-4 py-2 border-b border-border-light mb-1">
                <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-1">Signed in as</p>
                <p className="text-xs font-bold text-heading truncate">{user?.email}</p>
              </div>
              {user && user.availableRoles.length > 1 && (
                <div className="border-b border-border-light px-4 py-3">
                  <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-gray-400">Active Role</p>
                  <div className="space-y-1">
                    {user.availableRoles.map(role => (
                      <button
                        key={role}
                        type="button"
                        onClick={() => handleRoleSwitch(role)}
                        disabled={switchingRole !== null || role === user.role}
                        className={`w-full rounded-lg px-3 py-2 text-left text-[11px] font-bold transition-colors ${role === user.role ? 'bg-primary-soft text-primary-strong' : 'text-heading hover:bg-bg-secondary'} disabled:cursor-not-allowed disabled:opacity-70`}
                      >
                        {switchingRole === role ? 'Switching...' : role}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <button
                onClick={() => {
                  setIsProfileOpen(false);
                  if (user) navigate(`/employees/${user.id}`);
                }}
                className="w-full px-4 py-2 text-left text-xs text-heading hover:bg-bg-secondary flex items-center gap-2 transition-colors"
              >
                <User size={14} /> My Profile
              </button>
              <button
                onClick={() => {
                  setIsProfileOpen(false);
                  resetPasswordForm();
                  setIsPasswordOpen(true);
                }}
                className="w-full px-4 py-2 text-left text-xs text-heading hover:bg-bg-secondary flex items-center gap-2 transition-colors"
              >
                <KeyRound size={14} /> Change Password
              </button>
              {hasRouteRole(user, ROUTE_ROLES.adminSettings) && (
                <button
                  onClick={() => {
                    setIsProfileOpen(false);
                    navigate('/admin');
                  }}
                  className="w-full px-4 py-2 text-left text-xs text-heading hover:bg-bg-secondary flex items-center gap-2 transition-colors"
                >
                  <SettingsIcon size={14} /> System Preferences
                </button>
              )}
              <div className="h-px bg-border-light my-1 mx-2"></div>
              <button
                onClick={handleLogout}
                className="w-full px-4 py-2 text-left text-xs text-danger hover:bg-danger-bg flex items-center gap-2 transition-colors"
              >
                <LogOut size={14} /> Secure Sign Out
              </button>
            </div>
          )}
        </div>
        </div>
        {scopeError && (
          <div role="alert" className="order-last flex w-full flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
            <p className="min-w-0 flex-1 basis-72">{scopeError} Reload to verify access. Unsaved changes may be lost.</p>
            <button type="button" className="btn-secondary min-h-11" onClick={() => window.location.reload()}>Reload workspace</button>
          </div>
        )}
      </header>
      {isPasswordOpen && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-dark/60 p-4 backdrop-blur-sm">
          <form ref={passwordForm} onSubmit={submitPasswordChange} className="w-full max-w-md overflow-hidden rounded-3xl border border-border-light bg-white shadow-2xl animate-in zoom-in-95 duration-200">
            <div className="flex items-start justify-between gap-4 border-b border-slate-100 p-6">
              <div className="flex items-start gap-4">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-primary-soft text-primary-strong">
                  <KeyRound size={20} />
                </div>
                <div>
                  <h3 className="text-base font-black text-heading">Change Password</h3>
                  <p className="mt-2 text-xs font-medium leading-relaxed text-slate-500">Update your account password. Your current session will remain active.</p>
                </div>
              </div>
              <button
                type="button"
                onClick={closePasswordModal}
                className="rounded-xl p-2 text-slate-300 transition-colors hover:bg-slate-50 hover:text-heading"
                aria-label="Close change password"
              >
                <X size={18} />
              </button>
            </div>
            <div className="space-y-4 p-6">
              {passwordNotice && (
                <div className={`rounded-2xl border px-4 py-3 text-xs font-bold ${passwordNotice.type === 'success' ? 'border-green-100 bg-green-50 text-green-800' : 'border-red-100 bg-red-50 text-red-800'}`}>
                  {passwordNotice.message}
                </div>
              )}
              <label className="block">
                <span className="mb-2 block text-[10px] font-black uppercase tracking-widest text-slate-400">Current Password</span>
                <input
                  type="password"
                  name="currentPassword"
                  className="w-full rounded-xl border border-border-light px-4 py-3 text-sm font-medium text-heading outline-none transition-all focus:border-primary focus:ring-4 focus:ring-primary/10"
                  autoComplete="current-password"
                  required
                />
              </label>
              <label className="block">
                <span className="mb-2 block text-[10px] font-black uppercase tracking-widest text-slate-400">New Password</span>
                <input
                  type="password"
                  name="newPassword"
                  className="w-full rounded-xl border border-border-light px-4 py-3 text-sm font-medium text-heading outline-none transition-all focus:border-primary focus:ring-4 focus:ring-primary/10"
                  autoComplete="new-password"
                />
              </label>
              <label className="block">
                <span className="mb-2 block text-[10px] font-black uppercase tracking-widest text-slate-400">Confirm New Password</span>
                <input
                  type="password"
                  name="confirmPassword"
                  className="w-full rounded-xl border border-border-light px-4 py-3 text-sm font-medium text-heading outline-none transition-all focus:border-primary focus:ring-4 focus:ring-primary/10"
                  autoComplete="new-password"
                />
              </label>
            </div>
            <div className="flex items-center justify-end gap-3 bg-slate-50 px-6 py-4">
              <button
                type="button"
                onClick={isPasswordChangeRequired ? handleLogout : closePasswordModal}
                className="rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-xs font-bold text-heading transition-colors hover:bg-slate-100"
              >
                {isPasswordChangeRequired ? 'Secure Sign Out' : 'Close'}
              </button>
              <button
                type="submit"
                disabled={isChangingPassword}
                className="rounded-xl bg-primary px-5 py-2.5 text-xs font-bold text-white shadow-lg shadow-primary/15 transition-colors hover:bg-primary-strong disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isChangingPassword ? 'Updating...' : 'Update Password'}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
};
