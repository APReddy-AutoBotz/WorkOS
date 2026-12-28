import {reviewId, workspaceForSignIn} from './services/teamsReturn';
import React, { Suspense } from 'react';
import {ArrowRight, LockKeyhole} from 'lucide-react';
import {lazyPage, PageLoadError} from './config/lazyPage';
import {CommercialWorkspace} from './pages/CommercialWorkspace';
import { createBrowserRouter, RouterProvider, Routes, Route, Navigate, Link, useLocation, useNavigate, useRouteError } from 'react-router-dom';
import { AppLayout } from './components/Layout/AppLayout';
import { flushSync } from 'react-dom';
import { authService, watchSessionEnd } from './services/authService';
import { getOrganizationScope, getToken } from './services/apiClient';
import { canOpenAuditWithoutOrganizationScope, hasRouteRole, ROUTE_ROLES } from './services/accessControl';
import { UserRole } from './types';
import { EnterpriseFeatureFlag, isEnterpriseFeatureEnabled, moduleReleasePending } from './config/featureFlags';
import { RuntimeTerminology } from './config/RuntimeTerminology';
import { OrganizationScopeGate } from './components/auth/OrganizationScopeGate';
import { RefreshAccess } from './components/auth/RefreshAccess';

const Dashboard = lazyPage('Dashboard', () => import('./pages/Dashboard').then(module => ({ default: module.Dashboard })));
const WorkforceDirectory = lazyPage('WorkforceDirectory', () => import('./pages/WorkforceDirectory').then(module => ({default: module.WorkforceDirectory})));
const EmployeeMaster = lazyPage('EmployeeMaster', () => import('./pages/EmployeeMaster').then(module => ({ default: module.EmployeeMaster })));
const EmployeeDetail = lazyPage('EmployeeDetail', () => import('./pages/EmployeeDetail').then(module => ({ default: module.EmployeeDetail })));
const EmployeeWorkspace = lazyPage('EmployeeWorkspace', () => import('./pages/EmployeeWorkspace').then(module => ({ default: module.EmployeeWorkspace })));
const ProjectMaster = lazyPage('ProjectMaster', () => import('./pages/ProjectMaster').then(module => ({ default: module.ProjectMaster })));
const ProjectDetail = lazyPage('ProjectDetail', () => import('./pages/ProjectDetail').then(module => ({ default: module.ProjectDetail })));
const ProjectManagerWorkspace = lazyPage('ProjectManagerWorkspace', () => import('./pages/ProjectManagerWorkspace').then(module => ({ default: module.ProjectManagerWorkspace })));
const PlanningWorkspace = lazyPage('PlanningWorkspace', () => import('./pages/PlanningWorkspace').then(module => ({ default: module.PlanningWorkspace })));
const ActionCenterHub = lazyPage('ActionCenterHub', () => import('./pages/ActionCenterHub').then(module => ({ default: module.ActionCenterHub })));
const ClientPortfolio = lazyPage('ClientPortfolio', () => import('./pages/ClientPortfolio').then(module => ({ default: module.ClientPortfolio })));
const ClientProfilesWorkspace = lazyPage('ClientProfilesWorkspace', () => import('./pages/ClientProfilesWorkspace').then(module => ({default: module.ClientProfilesWorkspace})));
const WorkCaptureModesEditor = lazyPage('WorkCaptureModesEditor', () => import('./pages/WorkCaptureModesEditor').then(module => ({default: module.WorkCaptureModesEditor})));
const WorkCapturePolicyEditor = lazyPage('WorkCapturePolicyEditor', () => import('./pages/WorkCapturePolicyEditor').then(module => ({default: module.WorkCapturePolicyEditor})));
const MyTimesheet = lazyPage('MyTimesheet', () => import('./pages/MyTimesheet').then(module => ({ default: module.MyTimesheet })));
const TimesheetApproval = lazyPage('TimesheetApproval', () => import('./pages/TimesheetApproval').then(module => ({ default: module.TimesheetApproval })));
const PlannedUtilization = lazyPage('PlannedUtilization', () => import('./pages/PlannedUtilization').then(module => ({ default: module.PlannedUtilization })));
const ActualUtilization = lazyPage('ActualUtilization', () => import('./pages/ActualUtilization').then(module => ({ default: module.ActualUtilization })));
const ForecastUtilization = lazyPage('ForecastUtilization', () => import('./pages/ForecastUtilization').then(module => ({ default: module.ForecastUtilization })));
const UtilizationReports = lazyPage('UtilizationReports', () => import('./pages/UtilizationReports').then(module => ({ default: module.UtilizationReports })));
const ReportsCenter = lazyPage('ReportsCenter', () => import('./pages/ReportsCenter').then(module => ({ default: module.ReportsCenter })));
const DataQuality = lazyPage('DataQuality', () => import('./pages/DataQuality').then(module => ({ default: module.DataQuality })));
const BRDTraceability = lazyPage('BRDTraceability', () => import('./pages/BRDTraceability').then(module => ({ default: module.BRDTraceability })));
const EnterpriseModuleShell = lazyPage('EnterpriseModuleShell', () => import('./pages/EnterpriseModuleShell').then(module => ({ default: module.EnterpriseModuleShell })));
const ESSHome = lazyPage('ESSHome', () => import('./pages/LeaveManagement').then(module => ({ default: module.ESSHome })));
const MyLeave = lazyPage('MyLeave', () => import('./pages/LeaveManagement').then(module => ({ default: module.MyLeave })));
const TeamLeaveCalendar = lazyPage('TeamLeaveCalendar', () => import('./pages/LeaveManagement').then(module => ({ default: module.TeamLeaveCalendar })));
const LeaveAdmin = lazyPage('LeaveAdmin', () => import('./pages/LeaveManagement').then(module => ({ default: module.LeaveAdmin })));
const ApprovalsWorkspace = lazyPage('ApprovalsWorkspace', () => import('./pages/ApprovalsWorkspace').then(module => ({ default: module.ApprovalsWorkspace })));
const NotificationCenter = lazyPage('NotificationCenter', () => import('./pages/NotificationCenter').then(module => ({ default: module.NotificationCenter })));
const IdentityIntegration = lazyPage('IdentityIntegration', () => import('./pages/IntegrationsWorkspace').then(module => ({ default: module.IdentityIntegration })));
const TeamsIntegration = lazyPage('TeamsIntegration', () => import('./pages/IntegrationsWorkspace').then(module => ({ default: module.TeamsIntegration })));
const TeamsActionLanding = lazyPage('TeamsActionLanding', () => import('./pages/TeamsActionLanding').then(module => ({ default: module.TeamsActionLanding })));
const EntraLoginComplete = lazyPage('EntraLoginComplete', () => import('./pages/EntraLoginComplete').then(module => ({ default: module.EntraLoginComplete })));
const ImportExport = lazyPage('ImportExport', () => import('./pages/ImportExport').then(module => ({ default: module.ImportExport })));
const AuditTrail = lazyPage('AuditTrail', () => import('./pages/AuditTrail').then(module => ({ default: module.AuditTrail })));
const WorkingCalendarInspector = lazyPage('WorkingCalendarInspector', () => import('./pages/WorkingCalendarInspector').then(module => ({ default: module.WorkingCalendarInspector })));
const TerminologyConfigurationEditor = lazyPage('TerminologyConfigurationEditor', () => import('./pages/TerminologyConfigurationEditor').then(module => ({ default: module.TerminologyConfigurationEditor })));
const RetentionPolicy = lazyPage('RetentionPolicy', () => import('./pages/RetentionPolicy').then(module => ({default:module.RetentionPolicy})));
const ModuleReleases = lazyPage('ModuleReleases', () => import('./pages/ModuleReleases').then(module => ({default:module.ModuleReleases})));
const OrganizationProfileEditor = lazyPage('OrganizationProfileEditor', () => import('./pages/OrganizationProfileEditor').then(module => ({ default: module.OrganizationProfileEditor })));
const AdminSettings = lazyPage('AdminSettings', () => import('./pages/AdminSettings').then(module => ({ default: module.AdminSettings })));
const Login = lazyPage('Login', () => import('./pages/Login').then(module => ({ default: module.Login })));

const ProtectedRoute = ({ children }: { children: React.ReactNode }) => {
  const location = useLocation();
  if (!authService.isAuthenticated()) {
    const preview = location.pathname === '/timesheets' && reviewId(location.search);
    return <Navigate to={preview ? '/login?teamsPreview='+preview : '/login'}
      state={preview ? null : workspaceForSignIn(location.pathname)} replace />;
  }
  const user = authService.getCurrentUser();
  const canUseScopeFreeAudit = canOpenAuditWithoutOrganizationScope(user);
  const auditScopeFreePath = canUseScopeFreeAudit
    && ['/', '/audit', '/audit-trail'].includes(location.pathname);
  return <OrganizationScopeGate allowAuditWithoutScope={auditScopeFreePath}>
    <RuntimeTerminology>{children}</RuntimeTerminology>
  </OrganizationScopeGate>;
};

const RoleRoute = ({ children, roles }: { children: React.ReactNode; roles: readonly UserRole[] }) => {
  const user = authService.getCurrentUser();
  if (!hasRouteRole(user, roles)) {
    return <Navigate to="/no-access" replace />;
  }
  return <>{children}</>;
};

const FeatureRoute = ({
  children,
  flag,
  roles,
}: {
  children: React.ReactNode;
  flag: EnterpriseFeatureFlag;
  roles: readonly UserRole[];
}) => {
  if (moduleReleasePending()) return <p role="status">Loading module release settings…</p>;
  if (!isEnterpriseFeatureEnabled(flag)) {
    return <Navigate to="/governance/brd-traceability" replace />;
  }
  return <RoleRoute roles={roles}>{children}</RoleRoute>;
};

const getRoleHomePath = (role: UserRole) => {
  if (role === 'Employee') return '/ess';
  if (role === 'ProjectManager') return '/pm-workspace';
  if (role === 'TeamLead') return '/timesheets/approval';
  return null;
};

const DashboardRoute = () => {
  const user = authService.getCurrentUser();
  if (!user) return <Navigate to="/login" replace />;
  if (canOpenAuditWithoutOrganizationScope(user) && !getOrganizationScope()) {
    return <Navigate to="/audit-trail" replace />;
  }
  if (!hasRouteRole(user, ROUTE_ROLES.dashboard)) {
    return <Navigate to={getRoleHomePath(user.role) || '/no-access'} replace />;
  }
  return <Dashboard />;
};

const EmployeeDetailRoute = () => {
  const user = authService.getCurrentUser();
  if (!user) return <Navigate to="/" replace />;
  return <EmployeeDetail />;
};

const ProjectDetailRoute = () => {
  const user = authService.getCurrentUser();
  if (!user) return <Navigate to="/" replace />;
  return <ProjectDetail />;
};

const NotFound = () => (
  <div className="h-[60vh] flex flex-col items-center justify-center text-center px-6">
    <h1 className="text-3xl font-black text-heading">Page not found</h1>
    <p className="text-sm text-body/60 mt-2 max-w-md">The route you opened is not part of the utilization tracker workspace.</p>
    <Link to="/" className="btn-primary py-2.5 px-6 mt-8">Return to Dashboard</Link>
  </div>
);

const landingRoles = {
  '/ess': ROUTE_ROLES.ess,
  '/pm-workspace': ROUTE_ROLES.projectManagerWorkspace,
  '/timesheets/approval': ROUTE_ROLES.timesheetApproval,
};

const NoAccess = () => {
  const user = authService.getCurrentUser();
  const home = user && getRoleHomePath(user.role);
  // A role's usual landing page may itself be the page that was denied.
  const canReturn = hasRouteRole(user, ROUTE_ROLES.dashboard) || (home && hasRouteRole(user, landingRoles[home]));
  return (
    <div className="flex min-h-[60vh] items-center justify-center py-6">
      <section aria-labelledby="denied-title" className="w-full max-w-md rounded-2xl border border-border-light bg-white p-6 shadow-sm sm:p-8">
        <div className="mb-5 flex size-11 items-center justify-center rounded-xl bg-primary-soft text-primary-strong">
          <LockKeyhole aria-hidden="true" size={22} />
        </div>
        <h1 id="denied-title" className="text-2xl font-bold tracking-tight text-heading">Access denied</h1>
        <p className="mt-2 text-base leading-6 text-body">Your active role doesn’t have access to this page.</p>
        <p className="mt-4 text-sm leading-6 text-body">
          Check your role in the account menu.{' '}
          {user && getToken() && !user.mustChangePassword
            ? <>If your permissions changed, choose <strong className="text-heading">Refresh my access</strong> there.</>
            : 'Contact your administrator if you need access.'}
        </p>
        {canReturn && (
          <Link to="/" replace className="btn-primary mt-6 inline-flex min-h-11 w-full items-center justify-center gap-2 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-heading sm:w-auto">
            Return home <ArrowRight aria-hidden="true" size={16} />
          </Link>
        )}
      </section>
    </div>
  );
};

const RouteFallback = () => (
  <div className="h-[50vh] flex items-center justify-center">
    <div className="h-8 w-8 rounded-full border-2 border-primary/20 border-t-primary animate-spin" />
  </div>
);

function ApplicationRoutes() {
  const location = useLocation();
  const [signingOut, setSigningOut] = React.useState(false);
  const navigate = useNavigate();
  const signOut = async () => {
    // Local authority clears before the server responds. Keep stale route
    // guards from overwriting the eventual revocation result during that gap.
    setSigningOut(true);
    const result = await authService.logout();
    await navigate(result.serverRevoked ? '/login' : '/login?logout=unconfirmed', {replace: true, flushSync: true});
    setSigningOut(false);
  };
  if (signingOut) return <main role="status" className="p-8 text-center">Signing out…</main>;
  // Ordinary navigation runs departure guards before retiring the previous workspace.
  if (location.pathname === '/' && location.state?.refreshAccess === true) {
    return <RefreshAccess onSignOut={signOut} />;
  }
  return (
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/auth/entra/complete" element={<EntraLoginComplete />} />

          <Route path="/*" element={
            <ProtectedRoute>
              <AppLayout onSignOut={signOut}>
                <Routes>
                  <Route path="/no-access" element={<NoAccess />} />
                  <Route path="/" element={<DashboardRoute />} />
                  <Route path="/dashboard" element={<Navigate to="/" replace />} />

                {/* Employee Routes */}
                <Route path="/workforce/directory" element={<RoleRoute roles={ROUTE_ROLES.employees}><WorkforceDirectory/></RoleRoute>} />
                <Route path="/my-workspace" element={
                  <RoleRoute roles={ROUTE_ROLES.employeeWorkspace}>
                    <EmployeeWorkspace />
                  </RoleRoute>
                } />
                <Route path="/employees" element={
                  <RoleRoute roles={ROUTE_ROLES.employees}>
                    <EmployeeMaster />
                  </RoleRoute>
                } />
                <Route path="/employees/:id" element={<EmployeeDetailRoute />} />

                {/* Project Routes */}
                <Route path="/pm-workspace" element={
                  <RoleRoute roles={ROUTE_ROLES.projectManagerWorkspace}>
                    <ProjectManagerWorkspace />
                  </RoleRoute>
                } />
                <Route path="/planning" element={
                  <FeatureRoute flag="planning" roles={ROUTE_ROLES.planningWorkspace}>
                    <PlanningWorkspace />
                  </FeatureRoute>
                } />
                <Route path="/action-center" element={
                  <RoleRoute roles={ROUTE_ROLES.actionCenter}>
                    <ActionCenterHub />
                  </RoleRoute>
                } />
                <Route path="/projects" element={
                  <RoleRoute roles={ROUTE_ROLES.projects}>
                    <ProjectMaster />
                  </RoleRoute>
                } />
                <Route path="/projects/:id" element={<ProjectDetailRoute />} />
                <Route path="/clients" element={
                  <RoleRoute roles={ROUTE_ROLES.clients}>
                    <ClientPortfolio />
                  </RoleRoute>
                } />
                <Route path="/client-profiles" element={<RoleRoute roles={ROUTE_ROLES.clientProfiles}><ClientProfilesWorkspace /></RoleRoute>} />
                <Route path="/commercial-drafting" element={
                  <RoleRoute roles={ROUTE_ROLES.commercialDrafting}>
                    <CommercialWorkspace />
                  </RoleRoute>
                } />

                <Route path="/allocations" element={
                  <RoleRoute roles={ROUTE_ROLES.allocations}>
                    <PlanningWorkspace />
                  </RoleRoute>
                } />
                <Route path="/timesheets" element={
                  <RoleRoute roles={ROUTE_ROLES.timesheets}>
                    <MyTimesheet />
                  </RoleRoute>
                } />
                <Route path="/timesheets/my" element={
                  <Navigate to="/timesheets" replace />
                } />
                <Route path="/timesheets/approval" element={
                  <RoleRoute roles={ROUTE_ROLES.timesheetApproval}>
                    <TimesheetApproval />
                  </RoleRoute>
                } />

                {/* Utilization Routes */}
                <Route path="/reports/utilization" element={
                  <RoleRoute roles={ROUTE_ROLES.utilization}>
                    <UtilizationReports />
                  </RoleRoute>
                } />
                <Route path="/reports/center" element={
                  <RoleRoute roles={ROUTE_ROLES.reportsCenter}>
                    <ReportsCenter />
                  </RoleRoute>
                } />
                <Route path="/reports/utilization/planned" element={
                  <Navigate to="/utilization/planned" replace />
                } />
                <Route path="/reports/utilization/current" element={
                  <Navigate to="/utilization/actual" replace />
                } />
                <Route path="/reports/utilization/actual" element={
                  <Navigate to="/utilization/actual" replace />
                } />
                <Route path="/reports/utilization/forecast" element={
                  <Navigate to="/utilization/forecast" replace />
                } />
                <Route path="/utilization/planned" element={
                  <RoleRoute roles={ROUTE_ROLES.utilization}>
                    <PlannedUtilization />
                  </RoleRoute>
                } />
                <Route path="/utilization/actual" element={
                  <RoleRoute roles={ROUTE_ROLES.utilization}>
                    <ActualUtilization />
                  </RoleRoute>
                } />
                <Route path="/utilization/forecast" element={
                  <RoleRoute roles={ROUTE_ROLES.utilization}>
                    <ForecastUtilization />
                  </RoleRoute>
                } />
                <Route path="/reports/data-quality" element={
                  <RoleRoute roles={ROUTE_ROLES.dataQuality}>
                    <DataQuality />
                  </RoleRoute>
                } />
                <Route path="/governance/brd-traceability" element={
                  <RoleRoute roles={ROUTE_ROLES.brdTraceability}>
                    <BRDTraceability />
                  </RoleRoute>
                } />
                <Route path="/ess" element={
                  <RoleRoute roles={ROUTE_ROLES.ess}>
                    <ESSHome />
                  </RoleRoute>
                } />
                <Route path="/leave/my" element={
                  <FeatureRoute flag="leave" roles={ROUTE_ROLES.leaveSelfService}>
                    <MyLeave />
                  </FeatureRoute>
                } />
                <Route path="/leave/team-calendar" element={
                  <FeatureRoute flag="leave" roles={ROUTE_ROLES.leaveTeam}>
                    <TeamLeaveCalendar />
                  </FeatureRoute>
                } />
                <Route path="/leave/admin" element={
                  <FeatureRoute flag="leave" roles={ROUTE_ROLES.leaveAdmin}>
                    <LeaveAdmin />
                  </FeatureRoute>
                } />
                <Route path="/approvals" element={
                  <RoleRoute roles={ROUTE_ROLES.approvals}>
                    <ApprovalsWorkspace />
                  </RoleRoute>
                } />
                <Route path="/notifications" element={
                  <FeatureRoute flag="notifications" roles={ROUTE_ROLES.notifications}>
                    <NotificationCenter />
                  </FeatureRoute>
                } />
                <Route path="/integrations/identity" element={
                  <FeatureRoute flag="entra" roles={ROUTE_ROLES.identityIntegrations}>
                    <IdentityIntegration />
                  </FeatureRoute>
                } />
                <Route path="/integrations/teams" element={
                  <FeatureRoute flag="teams" roles={ROUTE_ROLES.teamsIntegrations}>
                    <TeamsIntegration />
                  </FeatureRoute>
                } />
                <Route path="/teams/actions/:token" element={
                  <FeatureRoute flag="teams" roles={ROUTE_ROLES.teamsActions}>
                    <TeamsActionLanding />
                  </FeatureRoute>
                } />
                <Route path="/planning/resources" element={
                  <RoleRoute roles={ROUTE_ROLES.planningWorkspace}>
                    <Navigate to="/planning" replace />
                  </RoleRoute>
                } />
                <Route path="/reports/command-center" element={
                  <Navigate to="/" replace />
                } />

                {/* System Routes */}
                <Route path="/import-export" element={
                  <RoleRoute roles={ROUTE_ROLES.importExport}>
                    <ImportExport />
                  </RoleRoute>
                } />
                <Route path="/audit-trail" element={
                  <RoleRoute roles={ROUTE_ROLES.auditTrail}>
                    <AuditTrail />
                  </RoleRoute>
                } />
                <Route path="/audit" element={
                  <RoleRoute roles={ROUTE_ROLES.auditTrail}>
                    <AuditTrail />
                  </RoleRoute>
                } />
                <Route path="/admin" element={
                  <RoleRoute roles={ROUTE_ROLES.adminSettings}>
                    <AdminSettings />
                  </RoleRoute>
                } />
                <Route path="/admin/module-releases" element={<ModuleReleases/>} />
                <Route path="/admin/retention" element={<RetentionPolicy/>} />
                <Route path="/admin/organization-profile" element={
                  <RoleRoute roles={ROUTE_ROLES.adminSettings}>
                    <OrganizationProfileEditor />
                  </RoleRoute>
                } />
                <Route path="/admin/work-capture-modes" element={<RoleRoute roles={ROUTE_ROLES.adminSettings}><WorkCaptureModesEditor /></RoleRoute>} />
                <Route path="/admin/work-capture-policy" element={<RoleRoute roles={ROUTE_ROLES.adminSettings}><WorkCapturePolicyEditor /></RoleRoute>} />
                <Route path="/admin/working-calendars" element={
                  <RoleRoute roles={ROUTE_ROLES.adminSettings}>
                    <WorkingCalendarInspector />
                  </RoleRoute>
                } />
                <Route path="/admin/terminology" element={
                  <RoleRoute roles={ROUTE_ROLES.adminSettings}>
                    <TerminologyConfigurationEditor />
                  </RoleRoute>
                } />
                <Route path="/admin/settings" element={
                  <Navigate to="/admin" replace />
                } />

                {/* Catch all */}
                  <Route path="*" element={<NotFound />} />
                </Routes>
              </AppLayout>
            </ProtectedRoute>
          } />
        </Routes>
      </Suspense>
  );
}

function RouteError() {
  const unavailable = useRouteError() instanceof PageLoadError;
  return (
    <main className="mx-auto max-w-lg px-4 py-12">
      <div className="space-y-5 rounded-2xl border border-border-light bg-white p-5 shadow-sm sm:p-8">
        <div role="alert" className="space-y-3">
          <h1 className="border-l-4 border-primary pl-3 text-xl font-semibold text-heading">
            This page could not be opened
          </h1>
          {unavailable && <p className="text-sm leading-6 text-body">
            Check your connection and reload to get the latest page. If you just submitted work,
            check its status before submitting again.
          </p>}
        </div>
        <div className="page-actions flex flex-wrap gap-3">
          {unavailable && <button type="button" autoFocus className="btn-primary" onClick={() => window.location.reload()}>
            Reload page
          </button>}
          <a className="btn-secondary inline-flex items-center" href="/">Return to the dashboard</a>
        </div>
      </div>
    </main>
  );
}

// Keep one history owner for links, programmatic navigation and Back/Forward.
// Feature routes and access checks remain inside the existing route tree.
const router = createBrowserRouter([{
  path: '*',
  element: <ApplicationRoutes />,
  errorElement: <RouteError />,
}]);

export default function App() {
  const [expired, setExpired] = React.useState(false);
  React.useEffect(() => watchSessionEnd(() => {
    // Retire drafts and departure guards before navigation. An expired tab
    // cannot keep private data onscreen by cancelling a leave prompt.
    flushSync(() => setExpired(true));
    window.location.replace('/login');
  }), []);
  if (expired) return <main role="status" className="p-8 text-center">Session ended. <a href="/login">Sign in</a></main>;
  return <RouterProvider router={router} />;
}
