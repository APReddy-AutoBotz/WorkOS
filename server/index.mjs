import {saveDeploymentSettings} from './modules/deployment-settings.mjs';
import {compareHours} from '../shared/work-hours.mjs';
import {annualPlanningAvailability} from './modules/planning/annual-availability.mjs';
import {rollsOffSoon} from '../shared/planning-roll-off.mjs';
import {validFixedHours} from '../shared/assignment-version.mjs';
import {assignmentPlannedPercentage} from './modules/planning/assignment-planned-load.mjs';
import {startOverdueWorkWorker} from './modules/approvals/overdue-work.mjs';
import {createRuntimeShutdown} from './runtime-lifecycle.mjs';
import { commercialPermissionOptions, canEditCommercialOptIn } from './modules/identity-access/commercial-permissions.mjs';
import { permissionPreview } from './modules/identity-access/permission-preview.mjs';
import {processMonthEndMarginAlerts} from './modules/commercial-drafting/month-end-margin-alerts.mjs';
import {startRetainerRiskWorker} from './modules/commercial-drafting/retainer-risk-worker.mjs';
import {startPurchaseOrderRiskWorker} from './modules/commercial-drafting/purchase-order-risk-worker.mjs';
import {startFixedFeeWarningWorker} from './modules/commercial-drafting/fixed-fee-risk-worker.mjs';
import {createMilestoneBillingRouter} from './modules/milestone-billing/router.mjs';
import {createInvoiceActionRouter} from './modules/invoice-action/router.mjs';
import {createInvoiceNoticeConfigRouter} from './modules/invoice-export/notice-config-router.mjs';
import {startInvoiceOperationalAlertWorker} from './modules/invoice-export/operational-alert-worker.mjs';
import {createInvoiceCsvRouter} from './modules/invoice-export/router.mjs';
import {createFinanceExportProvider} from './modules/invoice-export/finance-provider.mjs';
import {createOperationalAlertRoute} from './modules/integrations/operational-alert-route.mjs';
import {createIntegrationAlertRouter} from './modules/integrations/integration-alert-router.mjs';
import {startIntegrationAlertWorker} from './modules/integrations/integration-alert-service.mjs';
import {teamsActionAuditReason, teamsActionAuditState} from './modules/integrations/teams-action-audit.mjs';
import {createManualTeamsActionSendHandler} from './modules/integrations/manual-teams-action-send.mjs';
import {createInvoiceBatchApprovalRouter} from './modules/invoice-approval/router.mjs';
import {createInvoiceDraftRouter} from './modules/invoice-drafts/router.mjs';
import {createGovernedTmRouter} from './modules/commercial-tm/router.mjs';
import {createRateAdoptionRouter} from './modules/commercial-rates/adoption-router.mjs';
import {createCommercialCandidateApprovalRouter} from './modules/commercial-rates/approval-router.mjs';
import {createTmBillingRouter} from './modules/tm-billing/router.mjs';
import {createRateCandidateRouter} from './modules/commercial-rates/router.mjs';
import {createWorkforceDirectoryRouter} from './modules/workforce/directory-router.mjs';
import {legacyApprovalScope} from './modules/approvals/legacy-approval-scope.mjs';
import {currentApprovalRecord, saveApprovalRequest} from './modules/approvals/approval-request.mjs';
import {registerLegacyDelegationRoutes} from './modules/approvals/legacy-delegation-router.mjs';

import {safeNotificationMetadata, notificationFailureCode} from './modules/notifications/delivery-diagnostics.mjs';
import {deliverToLinkedTeamsUser} from './modules/notifications/linked-teams-delivery.mjs';
import {createNotificationProviders, graphTransportFailureCode} from './modules/notifications/notification-providers.mjs';
import {recordLegacyNotification, renderNotificationText} from './modules/notifications/legacy-channel-delivery.mjs';
import {startNotificationChannelWorkers} from './modules/notifications/protected-approval-channel-worker.mjs';
import {mountPersonalTeams} from './modules/integrations/personal-teams.mjs';
import {startWorkPeriodNoticeWorker} from './modules/notifications/work-period-notice-worker.mjs';
import {startAssignmentEffectiveNoticeWorker} from './modules/notifications/assignment-effective-service.mjs';
import {assertSessionLifetime} from './modules/identity-access/session-policy.mjs';
import {createSessionLogoutHandler} from './modules/identity-access/session-lifecycle.mjs';
import {assertIndependentLeaveDecision, sendLeaveDecisionError} from './modules/leave/decision-independence.mjs';
import {requireLocalLoginEnabled} from './modules/identity-access/login-rate-limit.mjs';
import {createPersistentLoginRateLimit} from './modules/identity-access/persistent-login-rate-limit.mjs';
import {assertLegacyLeaveApproval} from './modules/approvals/leave-approval-service.mjs';
import {createWorkApprovalRouter} from './modules/approvals/work-approval-router.mjs';
import {startWorkApproval,assertLegacyWorkApproval} from './modules/approvals/work-approval-service.mjs';
import {assertCalendarLeaveDecision,calendarLeaveError} from './modules/leave/calendar-leave-service.mjs';
import {createNativeForecastRouter} from './modules/planning/native-forecast-router.mjs';
import {createActualWorkRouter} from './modules/planning/actual-work-router.mjs';
import {createProjectContributionRouter} from './modules/planning/project-contribution-router.mjs';
import {createWorkCategoryRouter} from './modules/work-capture/work-category-router.mjs';
import {categoryCodeInput,applyWorkCategories,categoryEntryProjection} from './modules/work-capture/work-category.mjs';
import {createAssignmentOverlapRouter} from './modules/planning/assignment-overlap-router.mjs';
import {retainedOverlapEvidence} from './modules/planning/assignment-overlap-policy.mjs';
import {createOwnWorkPlanningRouter} from './modules/planning/own-work-planning-router.mjs';
import {createAssignmentVersionRouter} from './modules/planning/assignment-version-router.mjs';
import {setAssignmentVersionContext} from './modules/planning/assignment-version-context.mjs';
import {createWorkerCapacityRouter} from './modules/planning/worker-capacity-router.mjs';
import {createResourceDemandRouter} from './modules/planning/resource-demand-router.mjs';
import {createWorkforceCapabilitiesRouter} from './modules/workforce/capabilities-router.mjs';
import {workSourceIdentityInput,validateWorkSourceReplacement} from './modules/work-capture/work-source-identity.mjs';
import {createSubmissionDeadlineRouter} from './modules/work-capture/submission-deadline.mjs';
import {authorizeDirectReportReview} from './modules/work-capture/timesheet-read-scope.mjs';
import {
  approvalDeskStatuses,createTimesheetApprovalDeskHandler,createTimesheetListHandler,requireApprovalDeskAccess,timesheetListQuery,
} from './modules/work-capture/timesheet-approval-desk.mjs';
import {createApprovalPageHandler} from './modules/work-capture/timesheet-approval-page.mjs';
import {timesheetApprovalExport} from './modules/work-capture/timesheet-approval-export.mjs';
import {createTimesheetOverviewHandler} from './modules/work-capture/timesheet-overview.mjs';
import {createWorkHistoryRouter} from './modules/work-capture/work-history-router.mjs';
import {workReferenceInput} from './modules/work-capture/work-reference.mjs';
import {evidenceUrlInput, resolveWorkEntryMetadataReplacement, readWorkEntryAudit, workEntryAudit} from './modules/work-capture/work-evidence.mjs';
import {createCaptureModesRouter} from './modules/work-capture/capture-modes-router.mjs';
import {captureModeWriteFields,refineCaptureModeWrite,assertCaptureModeWrite,assertReviewedWorkVersion} from './modules/work-capture/capture-modes.mjs';
import {createCapturePolicyRouter} from './modules/work-capture/capture-policy-router.mjs';
import {validateCapturePolicy,captureHoursInput,assertCaptureReplacementPeriods} from './modules/work-capture/capture-policy.mjs';
import {canonicalHours,sumHours} from './modules/work-capture/work-hours.mjs';
import {lockWorkPolicy,validateAssignmentPolicy,validateWorkEntries,assertWorkActorScope,assertTimesheetEditable,retainWorkSubmission,assertWorkDecisionAllowed,workPolicyError} from './modules/work-capture/assignment-work-policy.mjs';
import {applyTimesheetDecision} from './modules/work-capture/timesheet-decision.mjs';
import {assertLegacyProjectMutationAllowed,lockCommercialLifecycle,sendGovernedProjectConflict} from './modules/commercial-drafting/project-mutation.mjs';
import 'dotenv/config';
import crypto from 'node:crypto';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express from 'express';
import pg from 'pg';
import {databaseConnectionOptions, runtimePoolLimits} from './database-connection.mjs';
import { z } from 'zod';
import {fetchBoundedJson, getGovernedAppUrls, loadEntraOpenIdConfiguration} from './identity-discovery.mjs';
import {validateRuntimeEnvironment} from './environment.mjs';
import {registerHealthRoutes} from './health.mjs';
import { listAuthorizedOrganizationScopes, lockOrganizationScopeAuthority, registerOrganizationSetupRoutes, resolveOrganizationScope } from './organization-setup.mjs';
import {createRetentionPolicyRouter} from './modules/retention-policy-router.mjs';
import {createApiTrafficMetrics} from './api/traffic-metrics.mjs';
import {createRequestContextMiddleware} from './api/request-context.mjs';
import {catalogList, lockCatalogRemoval} from './modules/administration/catalog-removal.mjs';
import {versionedApiErrorHandler, versionedApiResponseContract} from './api/v1/error-contract.mjs';
import {createIdentityAccessMiddleware, readCookie, sessionEntraGroups} from './modules/identity-access/middleware.mjs';
import {assignEmployeeRoles, assertCredentialTarget, assertSecurityAdministrator, replaceEmployeeDirectorScope, synchronizeEntraBinding} from './modules/identity-access/administration.mjs';
import {createIdentityReadRouter} from './modules/identity-access/read-router.mjs';
import {createWorkspaceSearchRouter} from './modules/workspace-search/router.mjs';
import {synchronizeEntraLoginLink} from './modules/identity-access/entra-login-link.mjs';
import {effectiveReleases, moduleReleased} from './modules/module-releases.mjs';
import {recordAuditEvent} from './modules/audit/audit-record.mjs';
import {synchronizeProjectClients} from './modules/clients/synchronize-project-clients.mjs';
import {createAuditHistoryRouter} from './modules/audit/audit-history-router.mjs';
import {createOrganizationAuditRouter} from './modules/audit/organization-audit-router.mjs';
import {redactIntegrationHistoryRows} from './modules/audit/scoped-history-view.mjs';
import {attachImportErrorSourceIdentifiers, importErrorRowSchema, resolveImportApplyRowNumbers} from './modules/imports/import-error-provenance.mjs';
import {safeEmployeeImportDryRunErrors, validateEmployeeImportDryRun} from './modules/imports/employee-import-dry-run.mjs';
import {createImportHistoryRouter} from './modules/imports/import-history-router.mjs';
import {createCommercialDraftImportRouter} from './modules/imports/commercial-draft-import-router.mjs';
import {parseImportBillable} from '../shared/import-billability.mjs';
import {createProjectImportRouter} from './modules/imports/project-import-router.mjs';
import {createOperationalImportRouter} from './modules/imports/operational-import-router.mjs';
import {resolveWorklogProviderMode,worklogMappingCodes} from './modules/imports/worklog-provider.mjs';
import {recordAppliedImportBatch} from './modules/imports/import-batch-audit.mjs';
import {createProjectCodeLockKey, createScopedIdempotencyLockKey, hashEmployeeImportRequest, hashImportRequest, normalizeEmployeeImportClientErrors, normalizeIdempotencyKey, redactCredentialEchoes} from './modules/imports/idempotency.mjs';
import {createIntegrationHistoryRouter} from './modules/integrations/integration-history-router.mjs';
import {createNotificationRouter} from './modules/notifications/notification-router.mjs';
import {createLeaveRouter} from './modules/leave/leave-router.mjs';
import {applyLeaveApprovalDecision} from './modules/leave/approval-source-decision.mjs';
import {createAvailabilityReportRouter} from './modules/reports/availability-report-router.mjs';
import {dataQualityExport, dataQualityIssueType} from './modules/reports/data-quality-export.mjs';
import {clientMasterExport} from './modules/reports/client-master-export.mjs';
import {worklogAuditExport} from './modules/reports/worklog-audit-export.mjs';
import {catalogDirectoryExport} from './modules/reports/catalog-directory-export.mjs';
import {allocationDirectoryQuery,employeeDirectoryQuery,employeeProfileRevision,projectDirectoryQuery} from './modules/directory-queries.mjs';
import {clientDirectoryQuery} from './modules/clients/client-directory.mjs';
import {
  plannedUtilizationExport, utilizationRosterToken, utilizationAnalysisExport,
} from './modules/reports/utilization-export.mjs';
import {actualUtilizationExport} from './modules/reports/actual-utilization-export.mjs';
import {dashboardWeeklyActuals, weeklyCoverage} from './modules/reports/weekly-actuals.mjs';
import {readDashboardStaffing} from './modules/reports/dashboard-staffing.mjs';
import {forecastUtilizationExport} from './modules/reports/forecast-utilization-export.mjs';
import {createOperationalRegisterExport} from './modules/reports/operational-register-export.mjs';
import {nativeCheckpoint} from '../shared/native-forecast.mjs';
import {dataQualityRateIssues} from './modules/reports/data-quality-rate-issues.mjs';
import {dataQualityWorkDateIssues} from './modules/reports/data-quality-work-dates.mjs';
import {dataQualityLateSubmissionIssues} from './modules/reports/data-quality-late-submissions.mjs';
import {dataQualityPendingApprovalIssues, pendingApprovalIssueType} from './modules/reports/data-quality-pending-approvals.mjs';
import {missingSubmissions} from './modules/reports/missing-submissions.mjs';
import {dataQualityMissingSubmissionIssues} from './modules/reports/data-quality-missing-submissions.mjs';
import {clientDeployment} from './modules/reports/client-deployment.mjs';
import {createCommercialDraftingRouter} from './modules/commercial-drafting/router.mjs';
import {createClientProfilesRouter} from './modules/client-profiles/router.mjs';
import { assertWorkerMayReactivate, auditLinkedWorkerAccess, disableLinkedWorkerIdentity, initializeNewWorkerLifecycle, lockLinkedWorkerAccess, synchronizeWorkerReactivation, workerHistoryClosureAudit } from './worker-lifecycle.mjs';
import { assertReportingPeriodAllows, REPORTING_PERIOD_OPERATIONS, ReportingPeriodError, sendReportingPeriodError } from './reporting-periods.mjs';

const { Pool } = pg;

const serverDir = dirname(fileURLToPath(import.meta.url));
const distDir = join(serverDir, '..', 'dist');
const runtimeEnvironment = validateRuntimeEnvironment(process.env, {purpose: 'server'});
const isProduction = runtimeEnvironment.nodeEnv === 'production';
const sessionSecret = process.env.API_SESSION_SECRET || 'dev-only-change-me';

const app = express();
if (isProduction) {
  // Protect sign-in redirects, preflight, errors and authenticated reads before
  // any middleware can finish the request. Static assets keep their own policy.
  app.use('/api', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  const contentSecurityPolicy = [
    "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:", "connect-src 'self'",
    "object-src 'none'", "base-uri 'self'", "frame-ancestors 'none'", "form-action 'self'",
  ].join('; ');
  app.use((_req, res, next) => {
    res.set({
      'Content-Security-Policy': contentSecurityPolicy,
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
    });
    next();
  });
}
const port = runtimeEnvironment.port;
const databaseOptions = databaseConnectionOptions({databaseUrl: runtimeEnvironment.databaseUrl,
  sslMode: runtimeEnvironment.pgSslMode, sslRootCert: runtimeEnvironment.pgSslRootCert});
const pool = new Pool({...databaseOptions, max: runtimePoolLimits.application});
const reportExportPool = new Pool({...databaseOptions, max: runtimePoolLimits.exports});
reportExportPool.on('error', () => console.error('Report export storage connection failed.'));
const checkSessionLifetime = async (database = pool) => {
  if (isProduction) await assertSessionLifetime(database, runtimeEnvironment.sessionTtlMs);
};
await checkSessionLifetime();
const shutdown = createRuntimeShutdown(() => Promise.all([pool.end(), authenticationThrottlePool.end(), reportExportPool.end()]));
app.use(shutdown.admit);

const round1 = (value) => Math.round((Number(value || 0) + Number.EPSILON) * 10) / 10;

const trafficMetrics = isProduction ? createApiTrafficMetrics() : null;
if (trafficMetrics) app.use('/api', trafficMetrics.observe);

const browserOrigin = isProduction ? new URL(process.env.APP_URL.trim()).origin : process.env.APP_URL || 'http://localhost:3000';
app.set('trust proxy', runtimeEnvironment.trustedProxies);
app.use(cors({
  origin: browserOrigin,
  credentials: true,
  exposedHeaders: ['X-Correlation-ID', 'X-Operation-ID'],
}));
app.use('/api', createRequestContextMiddleware());
app.use('/api/v1', versionedApiResponseContract);
if (isProduction) {
  const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);
  app.use('/api', (req, res, next) => {
    const origin = req.get('origin');
    if (origin !== undefined && origin !== browserOrigin && !safeMethods.has(req.method)) {
      return res.status(403).json({code: 'ORIGIN_FORBIDDEN', error: 'Request origin is unavailable for this operation.'});
    }
    return next();
  });
}
app.use(express.json({ limit: '1mb' }));

const signToken = (payload) => {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto.createHmac('sha256', sessionSecret).update(body).digest('base64url');
  return `${body}.${signature}`;
};

const verifyToken = (token) => {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [body, signature] = parts;
  const expected = crypto.createHmac('sha256', sessionSecret).update(body).digest('base64url');
  const signatureBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  if (signatureBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(signatureBuffer, expectedBuffer)) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!Number.isFinite(payload?.exp) || payload.exp <= Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
};

const {requireIdentity, requireAuth} = createIdentityAccessMiddleware({
  verifyToken,
  database: pool,
  resolveOrganizationScope,
  allowTestFallback: () => process.env.APP_MODE === 'test' && process.env.ALLOW_TEST_FALLBACK === 'true',
});

const authenticationThrottlePool = new Pool({...databaseOptions,
  max: runtimePoolLimits.authentication, connectionTimeoutMillis: 1500, query_timeout: 3000, idleTimeoutMillis: 10000});
authenticationThrottlePool.on('error', () => console.error('Authentication protection storage connection failed.'));
const loginRateLimit = createPersistentLoginRateLimit({pool: authenticationThrottlePool, maxAttempts: runtimeEnvironment.loginRateLimit,
  maxIpAttempts: runtimeEnvironment.loginIpRateLimit});

const requireRoles = (...roles) => (req, res, next) => {
  const activeRole = req.user?.activeRole;
  if (!roles.includes(activeRole)) {
    res.status(403).json({ error: 'Insufficient role privileges' });
    return;
  }
  next();
};

const deploymentAuditPermissionKey = 'audit.deployment.view';
const organizationAuditPermissionKey = 'audit.organization.view';
const systemRoles = ['Admin', 'HR', 'CountryDirector', 'ProjectManager', 'TeamLead', 'Employee'];
const permissionDefinitions = [
  ['dashboard.view', 'Home', 'Overview Dashboard', false],
  ['employee_workspace.view', 'Workforce', 'My Workspace', false],
  ['pm_workspace.view', 'Delivery', 'PM Workspace', false],
  ['employees.view', 'Workforce', 'Employee Directory', false],
  ['employees.manage', 'Workforce', 'Manage Employees', false],
  ['employees.password_reset', 'Admin', 'Reset Employee Passwords', false],
  ['projects.view', 'Delivery', 'Project Master', false],
  ['projects.manage', 'Delivery', 'Manage Projects', false],
  ['projects.status_update', 'Delivery', 'Update Project Status', false],
  ['clients.view', 'Delivery', 'Client Portfolio', false],
  ['clients.manage', 'Delivery', 'Manage Clients', false],
  ['commercial.clients.view', 'Commercial', 'View client profiles', false],
  ['commercial.clients.manage', 'Commercial', 'Manage client profiles', false],
  ['commercial.contracts.view', 'Commercial', 'View commercial drafts', false],
  ['commercial.contracts.manage', 'Commercial', 'Manage commercial drafts', false],
  ['commercial.lifecycle.manage', 'Commercial', 'Manage governed commercial lifecycle', false],
  ['commercial.rate_approvals.decide', 'Commercial', 'Decide billing candidate approvals', false],
  ['commercial.cost_approvals.decide', 'Commercial', 'Decide cost candidate approvals', false],
  ['commercial.tm_valuation.view', 'Commercial', 'View protected T&M valuation', false],
  ['commercial.tm_valuation.create', 'Commercial', 'Create protected T&M valuation', false],
  ['commercial.milestone_billing.view', 'Commercial', 'View milestone billing eligibility', false],
  ['commercial.milestone_billing.manage', 'Commercial', 'Manage milestone billing eligibility', false],
  ['commercial.milestone_billing.decide', 'Commercial', 'Decide milestone billing eligibility', false],
  ['commercial.invoice_approval.manage', 'Commercial', 'Manage invoice batch approvals', false],
  ['commercial.invoice_approval.decide', 'Commercial', 'Decide invoice batch approvals', false],
  ['commercial.invoice_batch.confirm', 'Commercial', 'Confirm downstream invoice billing', false],
  ['commercial.invoice_export.view', 'Commercial', 'View invoice CSV artifacts', false],
  ['commercial.invoice_export.create', 'Commercial', 'Create invoice CSV artifacts', false],
  ['commercial.invoice_export.configure', 'Commercial', 'Configure invoice export notices', false],
  ['commercial.invoice_export.recover_notices', 'Commercial', 'Recover invoice export notices', false],
  ['integrations.invoice_alert_routes.manage', 'Integrations', 'Manage invoice alert routes', false],
  ['commercial.invoice_drafts.view', 'Commercial', 'View invoice-ready drafts', false],
  ['commercial.invoice_drafts.prepare', 'Commercial', 'Prepare invoice-ready drafts', false],
  ['commercial.invoice_drafts.own', 'Commercial', 'Own invoice-ready drafts', false],
  ['commercial.invoice_drafts.cancel', 'Commercial', 'Cancel invoice-ready drafts', false],
  ['commercial.tm_billing.view', 'Commercial', 'View T&M billing eligibility', false],
  ['commercial.tm_billing.manage', 'Commercial', 'Manage T&M billing eligibility', false],
  ['commercial.tm_billing.decide', 'Commercial', 'Decide T&M billing eligibility', false],
  ['commercial.retainer_statements.decide', 'Commercial', 'Review retainer statements', false],
  ['commercial.retainer_eligibility.issue', 'Commercial', 'Register approved retainer charges', false],
  ['commercial.service_units.policy', 'Commercial', 'Configure service valuation', false],
  ['commercial.service_units.value', 'Commercial', 'Value accepted service units', false],
  ['commercial.service_units.issue', 'Commercial', 'Register accepted service units', false],
  ['commercial.service_units.decide', 'Commercial', 'Review delivered service units', false],
  ['commercial.service_units.capture', 'Commercial', 'Record managed-service units', false],
  ['commercial.retainer_statements.prepare', 'Commercial', 'Prepare retainer statements', false],
  ['commercial.rate_candidates.view', 'Commercial', 'View billing rate candidates', false],
  ['commercial.rate_candidates.manage', 'Commercial', 'Manage billing rate candidates', false],
  ['commercial.cost_candidates.view', 'Commercial', 'View cost rate candidates', false],
  ['commercial.cost_candidates.manage', 'Commercial', 'Manage cost rate candidates', false],
  ['commercial.amendments.manage', 'Commercial', 'Manage governed commercial amendments', false],
  ['allocations.view', 'Planning', 'Planning Workspace', false],
  ['allocations.manage', 'Planning', 'Manage Allocations', false],
  ['timesheets.submit', 'Timesheets', 'Submit Timesheets', false],
  ['timesheets.approve', 'Timesheets', 'Approve Timesheets', false],
  ['reports.view_utilization', 'Reports', 'Utilization Reports', false],
  ['reports.export', 'Reports', 'Reports Center', false],
  ['reports.data_quality', 'Reports', 'Data Quality', false],
  ['governance.brd_traceability', 'Governance', 'BRD Traceability', false],
  ['leave.self_service', 'Leave', 'Leave Self-Service', false],
  ['leave.team', 'Leave', 'Team Leave Calendar', false],
  ['leave.approve', 'Leave', 'Approve Leave', false],
  ['leave.admin', 'Leave', 'Leave Administration', false],
  ['approvals.view', 'Approvals', 'Approvals Inbox', false],
  ['notifications.view', 'Notifications', 'Notifications', false],
  ['notifications.manage', 'Notifications', 'Manage Notifications', false],
  ['integrations.identity', 'Integrations', 'Identity Mapping', false],
  ['integrations.teams', 'Integrations', 'Teams Mapping', false],
  ['integrations.teams_actions', 'Integrations', 'Teams Actions', false],
  ['imports.manage', 'Admin', 'Import / Export', false],
  ['audit.view', 'Admin', 'Audit Trail', true],
  [deploymentAuditPermissionKey, 'Admin', 'Deployment Audit View', true],
  [organizationAuditPermissionKey, 'Admin', 'Organization Audit View', true],
  ['settings.manage', 'Admin', 'Governance Settings', false],
  ['releases.manage', 'Admin', 'Manage module releases', true],
  ['retention.manage', 'Admin', 'Manage legal entity retention', false],
  ['retention.deployment.manage', 'Admin', 'Manage deployment retention', true],
  ['periods.financial_reopen','Admin','Reopen Financial Periods',false],
  ['timesheets.reopen_approved','Approvals','Reopen approved timesheets',true],
  ['permissions.manage', 'Admin', 'Permission Settings', true],
];
const protectedPermissionKeys = new Set(permissionDefinitions.filter(([, , , protectedCore]) => protectedCore).map(([key]) => key));
const defaultRolePermissions = {
  Admin: permissionDefinitions.filter(([key]) => !['periods.financial_reopen', 'timesheets.reopen_approved', deploymentAuditPermissionKey, organizationAuditPermissionKey, 'commercial.clients.view', 'commercial.clients.manage', 'commercial.contracts.view', 'commercial.contracts.manage', 'commercial.lifecycle.manage', 'commercial.amendments.manage', 'commercial.service_units.policy', 'commercial.service_units.value', 'commercial.service_units.issue', 'commercial.service_units.decide', 'commercial.service_units.capture', 'commercial.retainer_statements.prepare', 'commercial.retainer_statements.decide','commercial.retainer_eligibility.issue', 'commercial.rate_candidates.view', 'commercial.rate_candidates.manage', 'commercial.cost_candidates.view', 'commercial.cost_candidates.manage', 'commercial.rate_approvals.decide', 'commercial.cost_approvals.decide', 'commercial.tm_valuation.view', 'commercial.tm_valuation.create', 'commercial.tm_billing.view', 'commercial.tm_billing.manage', 'commercial.tm_billing.decide', 'commercial.invoice_drafts.view', 'commercial.invoice_drafts.prepare', 'commercial.invoice_drafts.own', 'commercial.invoice_drafts.cancel', 'commercial.milestone_billing.view', 'commercial.milestone_billing.manage', 'commercial.milestone_billing.decide', 'commercial.invoice_approval.manage', 'commercial.invoice_approval.decide', 'commercial.invoice_export.view', 'commercial.invoice_export.create', 'commercial.invoice_export.configure', 'commercial.invoice_export.recover_notices', 'integrations.invoice_alert_routes.manage','commercial.invoice_batch.confirm'].includes(key)).map(([key]) => key),
  HR: ['dashboard.view', 'employees.view', 'employees.manage', 'employees.password_reset', 'projects.view', 'projects.manage', 'projects.status_update', 'clients.view', 'clients.manage', 'allocations.view', 'allocations.manage', 'timesheets.submit', 'reports.view_utilization', 'reports.export', 'reports.data_quality', 'governance.brd_traceability', 'leave.self_service', 'leave.team', 'leave.approve', 'leave.admin', 'approvals.view', 'notifications.view', 'notifications.manage', 'integrations.identity', 'integrations.teams', 'integrations.teams_actions', 'settings.manage'],
  CountryDirector: ['dashboard.view', 'employees.view', 'projects.view', 'clients.view', 'allocations.view', 'allocations.manage', 'timesheets.submit', 'timesheets.approve', 'reports.view_utilization', 'reports.export', 'reports.data_quality', 'governance.brd_traceability', 'leave.self_service', 'leave.team', 'leave.approve', 'approvals.view', 'notifications.view', 'integrations.teams_actions'],
  ProjectManager: ['pm_workspace.view', 'employees.view', 'projects.view', 'projects.status_update', 'allocations.view', 'allocations.manage', 'timesheets.submit', 'timesheets.approve', 'reports.view_utilization', 'reports.export', 'reports.data_quality', 'governance.brd_traceability', 'leave.self_service', 'leave.team', 'leave.approve', 'approvals.view', 'notifications.view', 'integrations.teams_actions'],
  TeamLead: ['employees.view', 'projects.view', 'allocations.view', 'timesheets.submit', 'timesheets.approve', 'reports.view_utilization', 'reports.export', 'reports.data_quality', 'governance.brd_traceability', 'leave.self_service', 'leave.team', 'leave.approve', 'approvals.view', 'notifications.view', 'integrations.teams_actions'],
  Employee: ['employee_workspace.view', 'employees.view', 'projects.view', 'timesheets.submit', 'leave.self_service', 'notifications.view'],
};

const permissionPayloadDefinitions = () => permissionDefinitions.map(([key, module, label, protectedCore]) => ({
  key,
  module,
  label,
  description: key === deploymentAuditPermissionKey
    ? 'Read null-scope deployment audit records through an explicit individual user grant.'
    : key === organizationAuditPermissionKey
      ? 'Read organization-scoped audit records through an explicit per-organization user grant.'
      : label,
  protected: Boolean(protectedCore),
}));

const getDefaultPermissionsForRole = (roleName) => defaultRolePermissions[roleName] || [];

const getEffectivePermissionsForUser = async (client, userId, activeRole) => {
  try {
    const roleResult = await client.query(
      'select permission_key, enabled from role_permissions where role_name = $1',
      [activeRole],
    );
    const rolePermissions = roleResult.rows.length > 0
      ? roleResult.rows.filter(row => row.enabled).map(row => row.permission_key)
      : getDefaultPermissionsForRole(activeRole);
    const grantResult = await client.query(
      'select permission_key from user_permission_grants where user_id = $1',
      [userId],
    );
    const effectivePermissions = [...new Set([...rolePermissions, ...grantResult.rows.map(row => row.permission_key)])];
    try {
      const organizationAuditGrant = await client.query(
        'select 1 from organization_audit_grants where user_id = $1 limit 1',
        [userId],
      );
      if (organizationAuditGrant.rowCount > 0) effectivePermissions.push(organizationAuditPermissionKey);
    } catch (error) {
      if (error?.code !== '42P01') throw error;
    }
    return [...new Set(effectivePermissions)].filter(key => key !== 'permissions.manage' || activeRole === 'Admin');
  } catch (error) {
    if (error?.code === '42P01') return getDefaultPermissionsForRole(activeRole);
    throw error;
  }
};

const requirePermission = (permissionKey) => async (req, res, next) => {
  try {
    const permissions = await getEffectivePermissionsForUser(pool, req.user.sub, req.user.activeRole);
    if (!permissions.includes(permissionKey)) {
      res.status(403).json({ error: 'Insufficient permission privileges' });
      return;
    }
    req.user.permissions = permissions;
    next();
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Permission check failed' });
  }
};

const hasActiveAssignedRole = async (client, userId, activeRole) => {
  const result = await client.query(`select 1 from users u
    join user_roles ur on ur.user_id=u.id
    join roles r on r.id=ur.role_id
    where u.id=$1 and u.status='Active' and r.name=$2`, [userId, activeRole]);
  return result.rowCount > 0;
};

const verifyPassword = async (password, passwordHash) => {
  if (!passwordHash) return false;
  const [scheme, salt, key] = passwordHash.split('$');
  if (scheme !== 'scrypt' || !salt || !key) return false;
  const derived = await new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (error, result) => error ? reject(error) : resolve(result.toString('hex')));
  });
  return crypto.timingSafeEqual(Buffer.from(derived, 'hex'), Buffer.from(key, 'hex'));
};

const scryptHash = async (value) => {
  const salt = crypto.randomBytes(16).toString('hex');
  const key = await new Promise((resolve, reject) => {
    crypto.scrypt(value, salt, 64, (error, result) => error ? reject(error) : resolve(result.toString('hex')));
  });
  return `scrypt$${salt}$${key}`;
};

const getPasswordMinLength = () => {
  const configured = Number(process.env.PASSWORD_MIN_LENGTH || 6);
  return Number.isFinite(configured) && configured >= 6 ? configured : 6;
};

const getSessionCookieOptions = (expiresAt) => ({
  httpOnly: true,
  sameSite: 'lax',
  secure: isProduction,
  maxAge: Math.max(0, expiresAt - Date.now()),
});

const validateNewPassword = (password, identityValues = []) => {
  const minLength = getPasswordMinLength();
  if (typeof password !== 'string' || password.length < minLength) {
    return `Password must be at least ${minLength} characters.`;
  }
  const normalized = password.toLowerCase();
  const identityHit = identityValues
    .filter(Boolean)
    .map(value => String(value).toLowerCase())
    .some(value => value.length >= 3 && normalized.includes(value));
  if (identityHit) return 'Password must not contain the username, employee ID, or email.';
  return null;
};

const generateTemporaryPassword = () => {
  return `WOS-${crypto.randomBytes(9).toString('base64url')}`;
};

const isGlobalRole = (req) => ['Admin', 'HR'].includes(req.user?.activeRole);

const requireDatabase = (req, res, next) => {
  if (!process.env.DATABASE_URL) {
    res.status(503).json({ error: 'DATABASE_URL is not configured' });
    return;
  }
  next();
};

const run = async (res, query, params = [], projectRows = rows => rows) => {
  try {
    const result = await pool.query(query, params);
    res.json(projectRows(result.rows));
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Database operation failed' });
  }
};

const isoDatePattern = /^\d{4}-\d{2}-\d{2}$/;
const isStrictIsoDate = (dateValue) => {
  if (typeof dateValue !== 'string' || !isoDatePattern.test(dateValue)) return false;
  const [year, month, day] = dateValue.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year
    && parsed.getUTCMonth() === month - 1
    && parsed.getUTCDate() === day;
};
const strictIsoDateSchema = z.string()
  .regex(isoDatePattern, 'Date must be in YYYY-MM-DD format')
  .refine(isStrictIsoDate, 'Date must be a valid calendar date');
const optionalImportIsoDateSchema = z.union([strictIsoDateSchema, z.literal('')]).optional();
const todayIso = () => new Date().toISOString().slice(0, 10);
const isAfterToday = (dateValue) => dateValue > todayIso();
const toIsoDate = (dateValue) => dateValue instanceof Date ? dateValue.toISOString().slice(0, 10) : String(dateValue).slice(0, 10);
const addDaysIso = (dateValue, days) => {
  const [year, month, day] = String(dateValue).slice(0, 10).split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};
const isWorkDateInsideWeek = (workDate, weekEnding) => workDate >= addDaysIso(weekEnding, -6) && workDate <= weekEnding;

const parsePercent = (value) => Number(value || 0);
const parseBoolean = (value, fallback = false) => {
  if (typeof value === 'boolean') return value;
  if (value === undefined || value === null || value === '') return fallback;
  return ['true', '1', 'yes', 'y'].includes(String(value).trim().toLowerCase());
};
const splitPipeList = (value) => {
  if (Array.isArray(value)) return value.map(String).filter(Boolean);
  return String(value || '').split('|').map(item => item.trim()).filter(Boolean);
};
const normalizeImportKey = (value) => String(value || '').trim().toLowerCase();
const collectDuplicateImportRows = (rows, getKeys, getRowNumber = index => index + 2) => {
  const seen = new Map();
  const duplicateRowNumbers = new Set();
  const errors = [];
  rows.forEach((row, index) => {
    const rowNumber = getRowNumber(index);
    for (const { field, value, label } of getKeys(row)) {
      const normalizedValue = normalizeImportKey(value);
      if (!normalizedValue) continue;
      const key = `${field}:${normalizedValue}`;
      if (seen.has(key)) {
        duplicateRowNumbers.add(rowNumber);
        errors.push({
          rowNumber,
          field,
          message: `Duplicate ${label || field} also appears on row ${seen.get(key)}.`,
        });
      } else {
        seen.set(key, rowNumber);
      }
    }
  });
  return { duplicateRowNumbers, errors };
};

const buildEmployeeScopeWhere = (req, params, employeeAlias = 'e', coverage) => {
  params.push(req.organizationScope.organizationId, req.organizationScope.legalEntityId);
  const ownership = `${employeeAlias}.organization_id = $${params.length - 1} and ${employeeAlias}.legal_entity_id = $${params.length}`;
  if (req.user.activeRole === 'Employee') {
    params.push(req.user.employeeRecordId, req.user.employeeId);
    return `(${ownership}) and (${employeeAlias}.id = $${params.length - 1} or ${employeeAlias}.employee_id = $${params.length})`;
  }
  if (req.user.activeRole === 'TeamLead') {
    params.push(req.user.employeeRecordId, req.user.employeeId);
    return `(${ownership}) and (
      ${employeeAlias}.id = $${params.length - 1}
      or ${employeeAlias}.employee_id = $${params.length}
      or ${employeeAlias}.reporting_manager_id = $${params.length - 1}
      or ${employeeAlias}.reporting_manager_id = $${params.length}
      or ${employeeAlias}.id in (
        with recursive reporting_chain as (
          select id from employees where organization_id = $${params.length - 3} and legal_entity_id = $${params.length - 2}
            and (reporting_manager_id = $${params.length - 1} or reporting_manager_id = $${params.length})
          union
          select e.id
          from employees e
          join reporting_chain chain on e.reporting_manager_id = chain.id
          where e.organization_id = $${params.length - 3} and e.legal_entity_id = $${params.length - 2}
        )
        select id from reporting_chain
      )
    )`;
  }
  if (req.user.activeRole === 'CountryDirector') {
    params.push(req.user.countryDirectorId);
    return `(${ownership}) and (
      ${employeeAlias}.primary_country_director_id = $${params.length}
      or exists (
        select 1 from employee_country_director_map scope
        where scope.employee_id = ${employeeAlias}.id and scope.country_director_id = $${params.length}
      )
    )`;
  }
  if (req.user.activeRole === 'ProjectManager') {
    params.push(req.user.employeeRecordId, req.user.employeeId);
    return `(${ownership}) and (
      ${employeeAlias}.id = $${params.length - 1}
      or ${employeeAlias}.employee_id = $${params.length}
      or exists (
        select 1
        from project_allocations scope_pa
        join projects scope_p on scope_p.id = scope_pa.project_id
        where scope_pa.employee_id = ${employeeAlias}.id
          and (scope_p.manager_id = $${params.length - 1} or scope_p.manager_id = $${params.length})
      )
    )`;
  }
  if (coverage) coverage.entityWide = true;
  return ownership;
};

const buildProjectScopeWhere = (req, params, projectAlias = 'p') => {
  params.push(req.organizationScope.organizationId, req.organizationScope.legalEntityId);
  const ownership = `${projectAlias}.organization_id = $${params.length - 1} and ${projectAlias}.legal_entity_id = $${params.length}`;
  if (isGlobalRole(req)) return ownership;
  if (req.user.activeRole === 'Employee' || req.user.activeRole === 'TeamLead') {
    params.push(req.user.employeeRecordId, req.user.employeeId);
    return `(${ownership}) and exists (
      select 1 from project_allocations scope_pa
      where scope_pa.project_id = ${projectAlias}.id
        and (scope_pa.employee_id = $${params.length - 1} or scope_pa.employee_id = $${params.length})
    )`;
  }
  if (req.user.activeRole === 'ProjectManager') {
    params.push(req.user.employeeRecordId, req.user.employeeId);
    return `(${ownership}) and (${projectAlias}.manager_id = $${params.length - 1} or ${projectAlias}.manager_id = $${params.length})`;
  }
  if (req.user.activeRole === 'CountryDirector') {
    params.push(req.user.countryDirectorId);
    return `(${ownership}) and exists (
      select 1
      from project_allocations scope_pa
      join employees scope_e on scope_e.id = scope_pa.employee_id
      left join employee_country_director_map scope_ecdm on scope_ecdm.employee_id = scope_e.id
      where scope_pa.project_id = ${projectAlias}.id
        and (scope_e.primary_country_director_id = $${params.length} or scope_ecdm.country_director_id = $${params.length})
    )`;
  }
  return 'false';
};

const getSetting = async (key, fallback) => {
  const result = await pool.query('select value from system_settings where key = $1', [key]);
  const raw = result.rows[0]?.value;
  return raw === undefined ? fallback : raw;
};

const audit = recordAuditEvent;
const employeeAuditSnapshot = ({entra_object_id, ...profile}) => ({...profile, hasEntraSubject: Boolean(entra_object_id)});

const workerExitDependencies = async (client, employeeId, { organizationId, legalEntityId }, simulatedDirectReportIds) => {
  const directReportQuery = Array.isArray(simulatedDirectReportIds)
    ? `union all select 'direct_report',id from unnest($4::text[]) as simulated_reports(id)`
    : `union all select 'direct_report',id from employees where reporting_manager_id=$1 and organization_id=$2 and legal_entity_id=$3 and status<>'Exited'`;
  const params = Array.isArray(simulatedDirectReportIds)
    ? [employeeId, organizationId, legalEntityId, simulatedDirectReportIds]
    : [employeeId, organizationId, legalEntityId];
  return client.query(`select kind,id from (
  select 'active_assignment' kind,id from project_allocations where employee_id=$1 and organization_id=$2 and legal_entity_id=$3 and status='Active'
  union all select 'pending_approval',id::text from approval_records where subject_employee_id=$1 and status='Pending'
  union all select 'open_work',id::text from timesheets where employee_id=$1 and organization_id=$2 and legal_entity_id=$3 and status in ('Draft','Submitted')
  union all select 'project_owner',id from projects where manager_id=$1 and organization_id=$2 and legal_entity_id=$3 and status in ('Proposed','Active','On Hold')
  ${directReportQuery}
) d limit 101`, params);
};

const isoDateOnly = value => typeof value === 'string' ? value.slice(0, 10) : value.toISOString().slice(0, 10);

const assertWorkerMayExit = async (client, employee, scope, effectiveFrom, {simulatedDirectReportIds} = {}) => {
  if (!employee) return effectiveFrom;
  if (employee.status === 'Exited') {
    const terminal = (await client.query(`select effective_from::text effective_from from worker_history where employee_id=$1 and organization_id=$2 and legal_entity_id=$3 and status='Exited' order by worker_history.effective_from desc limit 1 for update`,
      [employee.id, scope.organizationId, scope.legalEntityId])).rows[0];
    if (!terminal) {
      const error = new Error('Worker exit conflicts with existing history');
      error.code = 'WORKER_VERSION_CONFLICT';
      throw error;
    }
    const authoritativeExitDate = isoDateOnly(terminal.effective_from);
    if (effectiveFrom != null && isoDateOnly(effectiveFrom) !== authoritativeExitDate) {
      const error = new Error('Worker exit conflicts with existing history');
      error.code = 'WORKER_VERSION_CONFLICT';
      throw error;
    }
    return authoritativeExitDate;
  }
  const dependencies = await workerExitDependencies(client, employee.id, scope, simulatedDirectReportIds);
  if (dependencies.rowCount) {
    const error = new Error('Worker has active dependencies');
    error.code = 'WORKER_DEPENDENCY_CONFLICT';
    error.dependencies = dependencies.rows.slice(0, 100);
    error.truncated = dependencies.rows.length > 100;
    throw error;
  }
  const latest = (await client.query(`select effective_from::text effective_from from worker_history where employee_id=$1 and organization_id=$2 and legal_entity_id=$3 order by worker_history.effective_from desc limit 1`,
    [employee.id, scope.organizationId, scope.legalEntityId])).rows[0];
  if (latest && effectiveFrom <= isoDateOnly(latest.effective_from)) {
    const error = new Error('Worker exit conflicts with existing history');
    error.code = 'WORKER_VERSION_CONFLICT';
    throw error;
  }
  return effectiveFrom;
};

const synchronizeWorkerExit = async (client, req, employee, effectiveFrom, reason, importBatchId) => {
  const scope = req.organizationScope;
  const profile = (await client.query(`select * from worker_profiles where employee_id=$1 and organization_id=$2 and legal_entity_id=$3 for update`,
    [employee.id, scope.organizationId, scope.legalEntityId])).rows[0];
  if (!profile) throw new Error('Worker profile synchronization failed');
  if (profile.lifecycle_status !== 'Exited') {
    const latest = (await client.query(`select effective_from::text effective_from from worker_history where employee_id=$1 and organization_id=$2 and legal_entity_id=$3 order by worker_history.effective_from desc limit 1 for update`,
      [employee.id, scope.organizationId, scope.legalEntityId])).rows[0];
    if (latest && effectiveFrom <= isoDateOnly(latest.effective_from)) {
      const error = new Error('Worker exit conflicts with existing history');
      error.code = 'WORKER_VERSION_CONFLICT';
      throw error;
    }
    const {rows:[closed]} = await client.query(`update worker_history set effective_to=$4::date-1
      where employee_id=$1 and organization_id=$2 and legal_entity_id=$3 and effective_to is null
      returning id::text id,status,effective_from::text effective_from,effective_to::text effective_to`,
    [employee.id, scope.organizationId, scope.legalEntityId, effectiveFrom]);
    if (closed) await audit(client, req, {
      ...workerHistoryClosureAudit(employee.id, closed, importBatchId ? 'Exited through Employee Master import' : reason),
      ...(importBatchId ? {source:'Employee Master CSV', importBatchId, sourceIdentifier:employee.employee_id, importProcessingResult:'Success'} : {}),
    });
    const snapshot = { status: 'Exited', reason, source: 'canonical-employee-exit' };
    await client.query(`insert into worker_history(employee_id,organization_id,legal_entity_id,effective_from,status,snapshot,actor_id) values($1,$2,$3,$4,'Exited',$5,$6)`,
      [employee.id, scope.organizationId, scope.legalEntityId, effectiveFrom, JSON.stringify(snapshot), req.user.sub]);
    await client.query(`update worker_profiles set lifecycle_status='Exited',effective_from=$4,updated_at=now() where employee_id=$1 and organization_id=$2 and legal_entity_id=$3`,
      [employee.id, scope.organizationId, scope.legalEntityId, effectiveFrom]);
  }
  const updated = (await client.query(`update employees set status='Exited',exit_date=coalesce(exit_date,$4),updated_at=now() where id=$1 and organization_id=$2 and legal_entity_id=$3 returning *`,
    [employee.id, scope.organizationId, scope.legalEntityId, effectiveFrom])).rows[0];
  if (!updated) throw new Error('Worker employee synchronization failed');
  await disableLinkedWorkerIdentity(client, { employeeId: employee.id, organizationId: scope.organizationId, legalEntityId: scope.legalEntityId });
  return updated;
};

const upsertApprovalRecord = async (client, req, input) => {
  const approval = await saveApprovalRequest(client, req, input);
  const {entityType, entityId, subjectEmployeeId, requesterName, status = 'Pending', suppressNotification} = input;
  if (status === 'Pending' && entityType === 'Timesheet' && await startWorkApproval(client, req, entityId, workApprovalOptions)) return approval;
  if (status === 'Pending' && !suppressNotification) {
    await recordLegacyNotification(client, req, {
      recipientEmployeeId: subjectEmployeeId,
      eventType: 'ApprovalRequested',
      title: `${entityType} approval requested`,
      body: `${requesterName || 'A user'} submitted ${entityType} for approval.`,
      entityType,
      entityId,
      severity: 'Info',
    }, audit);
  }
  return approval;
};

const decideApprovalRecord = async (client, req, { entityType, entityId, status, comments = null, suppressNotification = false }) => {
  const result = await client.query(`
    update approval_records
    set status = $3,
      comments = $4,
      approver_id = $5,
      approver_name = $6,
      approver_role = $7,
      active_role = $7,
      decided_at = now(),
      updated_at = now()
    where entity_type = $1 and entity_id = $2
    returning *
  `, [
    entityType,
    entityId,
    status,
    comments,
    req.user?.employeeRecordId || req.user?.sub || null,
    req.user?.username || 'system',
    req.user?.activeRole || 'system',
  ]);
  const next = result.rows[0] || null;
  if (next && !suppressNotification) {
    await recordLegacyNotification(client, req, {
      recipientEmployeeId: next.subject_employee_id,
      eventType: 'ApprovalDecided',
      title: `${entityType} approval ${status.toLowerCase()}`,
      body: `${entityType} ${entityId} was ${status.toLowerCase()}.`,
      entityType,
      entityId,
      severity: status === 'Rejected' ? 'Warning' : 'Info',
    }, audit);
  }
  return next;
};

const recordAllocationChangeApproval = async (client, req, { action, allocation, previous = null, employee, project }) => {
  const entityId = `allocation-change-${crypto.randomUUID()}`;
  const result = await client.query(`
    insert into approval_records (
      entity_type, entity_id, subject_employee_id, requester_id, requester_name,
      approver_id, approver_name, approver_role, active_role, status, comments, source, due_at, decided_at
    )
    values ($1,$2,$3,$4,$5,$4,$5,$6,$6,'Approved',$7,'Web',now(),now())
    returning *
  `, [
    'AllocationChange',
    entityId,
    allocation.employee_id,
    req.user?.employeeRecordId || req.user?.sub || null,
    req.user?.username || 'system',
    req.user?.activeRole || 'system',
    JSON.stringify({
      action,
      allocationId: allocation.id,
      employeeId: employee?.employee_id || allocation.employee_id,
      projectCode: project?.project_code || allocation.project_id,
      previous,
      allocation,
    }),
  ]);
  await recordLegacyNotification(client, req, {
    recipientEmployeeId: allocation.employee_id,
    eventType: 'AllocationChangeApproved',
    title: `Allocation ${action.toLowerCase()} recorded`,
    body: `${project?.project_code || 'Project'} allocation change was recorded by ${req.user?.username || 'system'}.`,
    entityType: 'AllocationChange',
    entityId,
    severity: 'Info',
  }, audit);
  return result.rows[0];
};

const notificationProviders = createNotificationProviders();

const buildAppUrl = (path = '/') => {
  const base = process.env.APP_URL || 'http://localhost:3000';
  try {
    return new URL(path, base.endsWith('/') ? base : `${base}/`).toString();
  } catch {
    return `${base.replace(/\/$/, '')}${path.startsWith('/') ? path : `/${path}`}`;
  }
};

const buildTeamsActionUrl = (token) => buildAppUrl(`/teams/actions/${encodeURIComponent(token)}`);

const credentialChecks = () => {
  const {configured, health} = notificationProviders;
  return [
    { area: 'Core', key: 'APP_URL', label: 'Application URL', configured: Boolean(process.env.APP_URL) },
    { area: 'Core', key: 'API_SESSION_SECRET', label: 'API session secret', configured: Boolean(process.env.API_SESSION_SECRET && process.env.API_SESSION_SECRET !== 'dev-only-change-me'), secret: true },
    { area: 'Identity', key: 'IDENTITY_PROVIDER', label: 'Identity provider set to Entra', configured: (process.env.IDENTITY_PROVIDER || 'local') === 'entra' },
    { area: 'Identity', key: 'ENTRA_TENANT_ID', label: 'Entra tenant ID', configured: Boolean(getEntraTenantId()) },
    { area: 'Identity', key: 'ENTRA_CLIENT_ID', label: 'Entra client ID', configured: Boolean(getEntraClientId()) },
    { area: 'Identity', key: 'ENTRA_CLIENT_SECRET', label: 'Entra client secret', configured: Boolean(getEntraClientSecret()), secret: true },
    { area: 'Identity', key: 'ENTRA_REDIRECT_URI', label: 'Registered Entra redirect URI or APP_URL fallback', configured: Boolean(process.env.ENTRA_REDIRECT_URI || process.env.APP_URL) },
    { area: 'Email', key: 'EMAIL_PROVIDER', label: 'Email provider set to Graph', configured: health.emailProvider === 'graph' },
    { area: 'Email', key: 'GRAPH_TENANT_ID', label: 'Graph tenant ID', configured: configured.tenant },
    { area: 'Email', key: 'GRAPH_CLIENT_ID', label: 'Graph client ID', configured: configured.client },
    { area: 'Email', key: 'GRAPH_CLIENT_SECRET', label: 'Graph client secret', configured: configured.secret, secret: true },
    { area: 'Email', key: 'GRAPH_SENDER_UPN', label: 'Graph sender mailbox UPN', configured: configured.sender },
    { area: 'Teams', key: 'TEAMS_PROVIDER', label: 'Teams provider set to Graph', configured: health.teamsProvider === 'graph' },
    { area: 'Teams', key: 'TEAMS_TENANT_ID', label: 'Teams tenant ID', configured: configured.tenant },
    { area: 'Teams', key: 'TEAMS_APP_ID', label: 'Teams app ID', configured: configured.teamsApp },
    { area: 'Teams', key: 'TEAMS_ACTIVITY_TYPE', label: 'Teams activity type', configured: configured.teamsActivity },
  ];
};

const decodeBase64UrlJson = (value) => JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));

const getEntraTenantId = () => process.env.ENTRA_TENANT_ID || process.env.GRAPH_TENANT_ID || process.env.TEAMS_TENANT_ID;
const getEntraClientId = () => process.env.ENTRA_CLIENT_ID || process.env.GRAPH_CLIENT_ID;
const getEntraClientSecret = () => process.env.ENTRA_CLIENT_SECRET || process.env.GRAPH_CLIENT_SECRET;
const getEntraRedirectUri = () => process.env.NODE_ENV === 'production'
  ? getGovernedAppUrls().redirectUri
  : process.env.ENTRA_REDIRECT_URI || buildAppUrl('/api/auth/entra/callback');
const isEntraLoginConfigured = () => Boolean(getEntraTenantId() && getEntraClientId() && getEntraClientSecret());

const signEntraState = (payload) => signToken({ ...payload, kind: 'entra_auth_state', exp: Date.now() + 10 * 60 * 1000 });

const verifyEntraState = (state) => {
  const payload = verifyToken(state);
  if (!payload || payload.kind !== 'entra_auth_state') return null;
  return payload;
};

const entraStateCookieName = 'workos_entra_state';
const hashEntraState = (value) => crypto.createHash('sha256').update(value).digest('hex');
const entraStateCookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: 'lax',
  path: '/api/auth/entra/callback',
  maxAge: 10 * 60 * 1000,
};
const entraStateCookieClearOptions = {
  httpOnly: true,
  secure: true,
  sameSite: 'lax',
  path: '/api/auth/entra/callback',
};

const getMicrosoftOpenIdConfiguration = async () => {
  return loadEntraOpenIdConfiguration();
};

const exchangeEntraCode = async (code) => {
  const config = await getMicrosoftOpenIdConfiguration();
  const body = new URLSearchParams({
    client_id: getEntraClientId(),
    client_secret: getEntraClientSecret(),
    grant_type: 'authorization_code',
    code,
    redirect_uri: getEntraRedirectUri(),
    scope: 'openid profile email',
  });
  const payload = await fetchBoundedJson(config.token_endpoint, 'Microsoft token endpoint', {fetchOptions: {
    method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded'}, body,
  }});
  if (!payload.id_token) {
    throw new Error(payload.error_description || payload.error || 'Microsoft token exchange failed');
  }
  return { config, tokenPayload: payload };
};

const verifyEntraIdToken = async (idToken, { nonce, config }) => {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('Invalid Entra ID token format');
  const header = decodeBase64UrlJson(parts[0]);
  const claims = decodeBase64UrlJson(parts[1]);
  if (!header.kid) throw new Error('Entra ID token is missing key id');
  const keysPayload = await fetchBoundedJson(config.jwks_uri, 'Microsoft JWKS endpoint');
  const jwk = keysPayload.keys?.find((key) => key.kid === header.kid);
  if (!jwk) throw new Error('Entra signing key was not found');
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${parts[0]}.${parts[1]}`);
  verifier.end();
  const valid = verifier.verify(crypto.createPublicKey({ key: jwk, format: 'jwk' }), parts[2], 'base64url');
  if (!valid) throw new Error('Entra ID token signature is invalid');
  if (claims.aud !== getEntraClientId()) throw new Error('Entra ID token audience is invalid');
  if (claims.iss !== config.issuer) throw new Error('Entra ID token issuer is invalid');
  if (claims.nonce !== nonce) throw new Error('Entra ID token nonce is invalid');
  if (!claims.exp || claims.exp * 1000 < Date.now()) throw new Error('Entra ID token is expired');
  const expectedTenant = getEntraTenantId();
  if (expectedTenant && !['common', 'organizations'].includes(expectedTenant) && claims.tid !== expectedTenant) {
    throw new Error('Entra ID token tenant is invalid');
  }
  return claims;
};

const userAuthSelect = `
  select u.id, (select count(*)::int from session_revocations g where g.user_id=u.id and g.reason='AccountRevocation') as session_generation, u.username, e.employee_id, u.email, u.must_change_password, u.status,
    e.id as employee_record_id, e.organization_id as employee_organization_id,
    e.legal_entity_id as employee_legal_entity_id, e.name, cd.id as country_director_id,
    coalesce(json_agg(distinct r.name) filter (where r.name is not null), '[]') as roles
  from users u
  left join employees e on e.id = u.employee_record_id
  left join country_directors cd on cd.id = e.primary_country_director_id
    and (
      lower(e.designation) in ('country director', 'regional lead', 'director')
      or lower(e.department) = 'regional leadership'
    )
  left join user_roles ur on ur.user_id = u.id
  left join roles r on r.id = ur.role_id
`;

const fetchUserAuthRowByWhere = async (clientOrPool, whereSql, params) => {
  const result = await clientOrPool.query(`
    ${userAuthSelect}
    ${whereSql}
    group by u.id, e.id, e.organization_id, e.legal_entity_id, e.name, cd.id
    limit 1
  `, params);
  return result.rows[0] || null;
};

const mappedRolesFromEntraGroups = async (clientOrPool, groups = []) => {
  if (!Array.isArray(groups) || groups.length === 0) return [];
  const result = await clientOrPool.query(`
    select distinct role_name
    from entra_group_role_mappings
    where active = true and group_id = any($1::text[])
  `, [groups.map(String)]);
  return result.rows.map(row => row.role_name);
};

const prepareEntraSession = async (clientOrPool, user, requestedRole = null, extraRoles = [], verifiedGroups = []) => {
  if (!user || user.status !== 'Active') throw new Error('User is not active');
  const roles = [...new Set([...(user.roles || []), ...extraRoles])].filter(Boolean);
  if (roles.length === 0) throw new Error('No active role is assigned to this user');
  const activeRole = requestedRole && roles.includes(requestedRole) ? requestedRole : roles[0];
  const permissions = await getEffectivePermissionsForUser(clientOrPool, user.id, activeRole);
  // Retain every verified application-mapped group: removing one mapping must
  // not erase another still-valid basis for the same selected role.
  const groups = sessionEntraGroups({identityProvider: 'entra', entraGroups: verifiedGroups});
  const boundGroups = groups.length ? (await clientOrPool.query(`
    select distinct group_id from entra_group_role_mappings
    where active = true and group_id = any($1::text[]) and role_name = any($2::text[])
    order by group_id`, [groups, systemRoles])).rows.map(row => row.group_id) : [];
  await checkSessionLifetime(clientOrPool);
  const sessionExpiresAt = Date.now() + runtimeEnvironment.sessionTtlMs;
  const token = signToken({
    sid: crypto.randomUUID(),
    sessionGeneration: user.session_generation,
    sub: user.id,
    username: user.username,
    employeeId: user.employee_id,
    employeeRecordId: user.employee_record_id,
    countryDirectorId: user.country_director_id,
    roles,
    activeRole,
    permissions,
    permissionRole: activeRole,
    identityProvider: 'entra',
    entraGroups: boundGroups,
    exp: sessionExpiresAt,
  });
  return { activeRole, token, sessionExpiresAt };
};

const recordNotificationAttempt = async (client, {
  notificationId,
  channel,
  provider,
  status,
  responseMetadata = {},
}) => {
  const result = await client.query(`
    insert into notification_delivery_attempts (notification_id, channel, provider, status, response_metadata)
    values ($1,$2,$3,$4,$5)
    returning *
  `, [notificationId, channel, provider, status, JSON.stringify(safeNotificationMetadata(responseMetadata,status === 'Failed'))]);
  return result.rows[0];
};

const fetchNotificationRecipient = async (client, recipientEmployeeId) => {
  if (!recipientEmployeeId) return null;
  const result = await client.query(`
    select e.*,
      to_regclass('module_release_decisions') is not null as release_settings_available
    from employees e
    where e.id = $1
  `, [recipientEmployeeId]);
  return result.rows[0] || null;
};

const fetchNotificationTemplate = async (client, eventType, channel) => {
  const result = await client.query(`
    select *
    from notification_templates
    where event_type = $1 and channel = $2 and active = true
    limit 1
  `, [eventType, channel]);
  return result.rows[0] || null;
};

const createNotificationEvent = async (client, {
  recipientEmployeeId = null, eventType, title, body, entityType = null, entityId = null, severity = 'Info',
}) => (await client.query(`
  insert into notification_events (recipient_employee_id, event_type, title, body, entity_type, entity_id, severity)
  values ($1,$2,$3,$4,$5,$6,$7)
  returning *
`, [recipientEmployeeId, eventType, title, body, entityType, entityId, severity])).rows[0];

const sendNotification = async (client, req, {
  recipientEmployeeId = null,
  eventType,
  title,
  body,
  entityType = null,
  entityId = null,
  severity = 'Info',
  channel = 'InApp',
  channels = null,
  provider = null,
  actionUrl = null,
  teamsActionReference = null,
  retainedEvent = null,
  deliveryRequestId = null,
  teamsOnly = false,
}) => {
  const event = retainedEvent ?? await createNotificationEvent(client, {
    recipientEmployeeId, eventType, title, body, entityType, entityId, severity,
  });

  const recipient = await fetchNotificationRecipient(client, recipientEmployeeId);
  // On pre-129 schemas the core notice is still delivered with workflow defaults.
  const releases = recipient?.release_settings_available ? await effectiveReleases(client,recipient.organization_id) : {};
  const preferencesEnabled = releases.notifications === true;
  const preference = preferencesEnabled
    ? (await client.query('select * from notification_preferences where employee_id = $1 and event_type = $2', [recipient.id, eventType])).rows[0]
    : null;
  const channelSet = new Set(Array.isArray(channels) && channels.length > 0 ? channels : [channel || 'InApp']);
  if (!teamsOnly) {
    if (preference?.in_app) channelSet.add('InApp');
    if (preference?.email) channelSet.add('Email');
    if (preference?.teams) channelSet.add('Teams');
  }
  if (!releases.teams) {
    channelSet.delete('Teams');
  }
  const deliveryResults = [];

  for (const deliveryChannel of channelSet) {
    const template = preferencesEnabled ? await fetchNotificationTemplate(client, eventType, deliveryChannel) : null;
    const context = {
      title,
      body,
      eventType,
      entityType: entityType || '',
      entityId: entityId || '',
      actionUrl: actionUrl || process.env.APP_URL || '',
      employeeName: recipient?.name || '',
    };
    const subject = renderNotificationText(template?.subject, title, context);
    const messageBody = renderNotificationText(template?.body, body, context);
    const selectedProvider = notificationProviders.modeFor(deliveryChannel, provider);
    let providerInvoked = false;
    try {
      let metadata = { mode: selectedProvider, deterministic: true };
      if (deliveryChannel === 'Email') {
        const brand = selectedProvider === 'graph' && recipient?.organization_id && (await client.query(
          `select branding->>'emailBrand' as label from organization_profile_versions
           where organization_id=$1 and current_date between effective_from and coalesce(effective_to,'infinity'::date)
           order by effective_from desc limit 1`, [recipient.organization_id],
        )).rows[0]?.label;
        providerInvoked = true;
        const receipt = await notificationProviders.sendEmail(selectedProvider, {
          recipient, subject: brand ? `${brand} · ${subject}` : subject, body: messageBody, requestId:deliveryRequestId,
        });
        metadata = { ...metadata, ...receipt };
      } else if (deliveryChannel === 'Teams') {
        const message = {subject, body: messageBody, actionUrl, requestId:deliveryRequestId};
        const deliver = teamsUser => {
          providerInvoked = true;
          return notificationProviders.sendTeams(selectedProvider, {...message, teamsUser});
        };
        const receipt = selectedProvider === 'graph'
          ? await deliverToLinkedTeamsUser(client, recipientEmployeeId, notificationProviders.teamsTenantId, deliver)
          : await deliver();
        metadata = { ...metadata, ...receipt };
      }
      await recordNotificationAttempt(client, {
        notificationId: event.id,
        channel: deliveryChannel,
        provider: selectedProvider,
        status: 'Delivered',
        responseMetadata: metadata,
      });
      deliveryResults.push({ channel: deliveryChannel, provider: selectedProvider, status: 'Delivered' });
      if (deliveryChannel === 'Email' || deliveryChannel === 'Teams') {
        await logIntegrationEvent(client, {
          provider: deliveryChannel === 'Teams' ? 'teams' : 'email',
          eventType: `${deliveryChannel}NotificationDelivered`,
          entityType: entityType || 'NotificationEvent',
          entityId: entityId || event.id,
          status: 'Success',
          responsePayload: safeNotificationMetadata(metadata),
          organizationScope: req?.organizationScope,
        });
      }
    } catch (error) {
      const uncertain = deliveryRequestId && providerInvoked && error?.deliveryOutcome !== 'NotDelivered';
      const status = uncertain ? 'Unconfirmed' : 'Failed';
      await recordNotificationAttempt(client, {
        notificationId: event.id,
        channel: deliveryChannel,
        provider: selectedProvider,
        status: uncertain ? 'Pending' : 'Failed',
        responseMetadata: { errorCode: notificationFailureCode, deterministic: true,
          ...(uncertain ? {deliveryOutcome:'Unconfirmed'} : {}) },
      });
      deliveryResults.push({ channel: deliveryChannel, provider: selectedProvider, status, errorCode: notificationFailureCode,
        ...(deliveryRequestId && !uncertain && Number.isInteger(error?.retryAfterSeconds) ? {retryAfterSeconds:error.retryAfterSeconds} : {}) });
      await logIntegrationEvent(client, {
        provider: deliveryChannel === 'Teams' ? 'teams' : deliveryChannel === 'Email' ? 'email' : selectedProvider,
        eventType: `${deliveryChannel}Notification${status}`,
        entityType: entityType || 'NotificationEvent',
        entityId: entityId || event.id,
        status: uncertain ? 'Pending' : 'Failed',
        responsePayload: { errorCode: notificationFailureCode,
          ...(error?.code === graphTransportFailureCode && selectedProvider === 'graph' ? {mode:'graph'} : {}) },
        organizationScope: req?.organizationScope,
      });
    }
  }

  const auditEvent = teamsActionReference ? {
    id: event.id,
    recipient_employee_id: event.recipient_employee_id,
    event_type: event.event_type,
    actionReference: teamsActionReference,
  } : event;
  await audit(client, req, {
    module: 'Notifications',
    action: 'Send Notification',
    entityType: entityType || 'NotificationEvent',
    entityId: entityId || event.id,
    newValue: { ...auditEvent, deliveryResults },
    details: `Sent notification ${teamsActionReference ? event.event_type : event.title} to ${deliveryResults.map(item => `${item.channel}:${item.status}`).join(', ')}`,
    source: channelSet.has('Teams') ? 'Teams' : channelSet.has('Email') ? 'Email' : 'System',
  });
  return {event, deliveryResults};
};

registerHealthRoutes({app, pool, rootDir: serverDir, checkSessionLifetime});

app.get('/api/auth/entra/config', requireDatabase, async (_req, res) => {
  res.json({
    enabled: (process.env.IDENTITY_PROVIDER || 'local') === 'entra' && isEntraLoginConfigured(),
    provider: process.env.IDENTITY_PROVIDER || 'local',
    startUrl: '/api/auth/entra/start',
    redirectUri: isEntraLoginConfigured() ? getEntraRedirectUri() : null,
  });
});

app.get('/api/auth/entra/start', requireDatabase, async (req, res) => {
  try {
    if ((process.env.IDENTITY_PROVIDER || 'local') !== 'entra' || !isEntraLoginConfigured()) {
      res.redirect('/login?error=entra_not_configured');
      return;
    }
    const config = await getMicrosoftOpenIdConfiguration();
    const nonce = crypto.randomUUID();
    const browserBinding = crypto.randomBytes(32).toString('base64url');
    const transactionId = crypto.randomUUID();
    const state = signEntraState({
      transactionId,
      nonce,
      requestedRole: req.query.role ? String(req.query.role) : null,
      returnTo: req.query.returnTo ? String(req.query.returnTo) : '/',
    });
    await pool.query('delete from entra_auth_transactions where expires_at <= now()');
    await pool.query(`
      insert into entra_auth_transactions (id, state_hash, browser_binding_hash, expires_at)
      values ($1, $2, $3, now() + interval '10 minutes')
    `, [transactionId, hashEntraState(state), hashEntraState(browserBinding)]);
    res.cookie(entraStateCookieName, browserBinding, entraStateCookieOptions);
    const url = new URL(config.authorization_endpoint);
    url.searchParams.set('client_id', getEntraClientId());
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('redirect_uri', getEntraRedirectUri());
    url.searchParams.set('response_mode', 'query');
    url.searchParams.set('scope', 'openid profile email');
    url.searchParams.set('state', state);
    url.searchParams.set('nonce', nonce);
    res.redirect(url.toString());
  } catch (error) {
    console.error(error);
    res.redirect('/login?error=entra_start_failed');
  }
});

app.get('/api/auth/entra/callback', requireDatabase, loginRateLimit.callback, async (req, res) => {
  // This OAuth callback is a GET for protocol compatibility, but consumes state
  // and may synchronize an identity link. Give this side-effect boundary its
  // own server-generated operation ID without changing GET handling globally.
  req.operationId = crypto.randomUUID();
  res.setHeader('X-Operation-ID', req.operationId);
  const client = await pool.connect();
  try {
    const code = req.query.code ? String(req.query.code) : '';
    const state = verifyEntraState(req.query.state ? String(req.query.state) : '');
    const browserBinding = readCookie(req, entraStateCookieName);
    res.clearCookie(entraStateCookieName, entraStateCookieClearOptions);
    if ((!code && !req.query.error) || !state || !browserBinding || !state.transactionId) {
      res.redirect('/login?error=entra_invalid_state');
      return;
    }
    await client.query('begin');
    const consumed = (await client.query(`
      delete from entra_auth_transactions
      where id = $1 and state_hash = $2 and browser_binding_hash = $3 and expires_at > now()
      returning id
    `, [state.transactionId, hashEntraState(String(req.query.state)), hashEntraState(browserBinding)])).rows[0];
    if (!consumed) {
      await client.query('rollback');
      res.redirect('/login?error=entra_invalid_state');
      return;
    }
    await client.query('commit');
    if (req.query.error) {
      res.redirect(`/login?error=${encodeURIComponent(String(req.query.error))}`);
      return;
    }
    const { config, tokenPayload } = await exchangeEntraCode(code);
    const claims = await verifyEntraIdToken(tokenPayload.id_token, { nonce: state.nonce, config });
    const providerSubject = claims.oid || claims.sub;
    const upn = claims.preferred_username || claims.upn || claims.email;
    if (!providerSubject) {
      res.redirect('/login?error=entra_missing_identity');
      return;
    }
    await client.query('begin');
    let user = await fetchUserAuthRowByWhere(client, `
      left join identity_provider_links ipl on ipl.employee_id = e.id and ipl.provider = 'entra'
      where (ipl.status = 'Linked' and ipl.provider_subject = $1)
        or (ipl.id is null and (u.entra_object_id = $1 or e.entra_object_id = $1))
    `, [providerSubject]);
    let previousLink = null;
    let previousEmployeeIdentifier = null;
    if (user?.employee_record_id) {
      await client.query('select id from employees where id=$1 for update', [user.employee_record_id]);
      previousLink = (await client.query(`select provenance_reference, status, provider_subject, provider_upn
        from identity_provider_links where employee_id=$1 and provider='entra'`, [user.employee_record_id])).rows[0];
      const current = (await client.query(`select u.status,u.entra_object_id as user_subject,e.entra_object_id as employee_subject
        from users u join employees e on e.id=u.employee_record_id where u.id=$1 and e.id=$2 for share of u`, [user.id, user.employee_record_id])).rows[0];
      if (!current || current.status !== 'Active' || (previousLink
        ? previousLink.status !== 'Linked' || previousLink.provider_subject !== providerSubject
        : current.user_subject !== providerSubject && current.employee_subject !== providerSubject)) user = null;
      previousEmployeeIdentifier = current?.employee_subject ?? null;
    }
    if (!user || user.status !== 'Active') {
      await logIntegrationEvent(client, {
        provider: 'entra',
        eventType: 'EntraLoginRejected',
        entityType: 'IdentityProviderLink',
        entityId: providerSubject || upn || null,
        status: 'Failed',
        responsePayload: { reason: 'No active linked user', upn, providerSubject, operationId: req.operationId },
      });
      await client.query('commit');
      res.redirect('/login?error=entra_unlinked_user');
      return;
    }
    const loginScope = user.employee_organization_id && user.employee_legal_entity_id
      ? { organizationId: user.employee_organization_id, legalEntityId: user.employee_legal_entity_id }
      : null;
    req.organizationScope = loginScope;
    const identityLink = user.employee_record_id ? await synchronizeEntraLoginLink(client, {
      employeeId: user.employee_record_id, providerSubject, providerUpn: upn || null,
      previousLink, previousEmployeeIdentifier,
    }) : null;
    const identityLinkProvenanceReference = identityLink?.provenanceReference ?? null;
    const mappedRoles = await mappedRolesFromEntraGroups(client, claims.groups || []);
    const session = await prepareEntraSession(client, user, state.requestedRole, mappedRoles, claims.groups || []);
    await logIntegrationEvent(client, {
      provider: 'entra',
      eventType: 'EntraLoginSucceeded',
      entityType: 'User',
      entityId: user.id,
      status: 'Success',
      responsePayload: {
        upn,
        providerSubject,
        identityLinkProvenanceReference,
        operationId: req.operationId,
        mappedRoles,
        groupCount: Array.isArray(claims.groups) ? claims.groups.length : 0,
        groupOverage: Boolean(claims._claim_names?.groups),
      },
      organizationScope: loginScope,
    });
    req.user = { sub: user.id, username: user.username, activeRole: session.activeRole };
    if (identityLink?.audit) await audit(client, req, identityLink.audit);
    await audit(client, req, {
      module: 'Auth',
      action: 'Entra Login',
      entityType: 'User',
      entityId: user.id,
      details: `Signed in through Microsoft Entra as ${session.activeRole}`,
      newValue: { upn, identityLinkProvenanceReference, activeRole: session.activeRole, mappedRoles },
      source: 'System',
    });
    const completionUrl = process.env.NODE_ENV === 'production'
      ? new URL('/auth/entra/complete', getGovernedAppUrls().appUrl).href
      : buildAppUrl('/auth/entra/complete');
    await client.query('commit');
    res.cookie('workos_session', session.token, getSessionCookieOptions(session.sessionExpiresAt));
    res.redirect(completionUrl);
  } catch (error) {
    await client.query('rollback').catch(() => {});
    console.error(error);
    res.redirect('/login?error=entra_callback_failed');
  } finally {
    client.release();
  }
});

app.post('/api/auth/login', requireLocalLoginEnabled, requireDatabase, loginRateLimit, async (req, res) => {
  const schema = z.object({
    username: z.string().min(1),
    password: z.string().min(1),
    requestedRole: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }

  try {
    const result = await pool.query(`
      with direct_users as (
        select id from users where lower(username)=lower($1) or lower(email)=lower($1)
      ), login_candidates as (
        select id from direct_users
        union all
        select u2.id from users u2
        join employees e2 on e2.id=u2.employee_record_id
        where not exists(select 1 from direct_users)
          and lower(u2.employee_id)=lower($1)
          and u2.status='Active' and e2.status<>'Exited'
      )
      select u.id, (select count(*)::int from session_revocations g where g.user_id=u.id and g.reason='AccountRevocation') as session_generation, u.username, e.employee_id, u.email, u.password_hash, u.must_change_password, u.status, e.id as employee_record_id, e.name, cd.id as country_director_id,
        coalesce(json_agg(r.name) filter (where r.name is not null), '[]') as roles
      from users u
      left join employees e on e.id = u.employee_record_id
      left join country_directors cd on cd.id = e.primary_country_director_id
        and (
          lower(e.designation) in ('country director', 'regional lead', 'director')
          or lower(e.department) = 'regional leadership'
        )
      left join user_roles ur on ur.user_id = u.id
      left join roles r on r.id = ur.role_id
      where u.id in (select id from login_candidates)
      group by u.id, e.id, e.name, cd.id
      limit 2
    `, [parsed.data.username]);
    const user = result.rows.length === 1 ? result.rows[0] : null;
    if (!user || user.status !== 'Active' || !(await verifyPassword(parsed.data.password, user.password_hash))) {
      res.status(401).json({ error: 'Invalid username or password' });
      return;
    }
    const activeRole = parsed.data.requestedRole && user.roles.includes(parsed.data.requestedRole)
      ? parsed.data.requestedRole
      : user.roles[0];
    const permissions = await getEffectivePermissionsForUser(pool, user.id, activeRole);
    await checkSessionLifetime();
    const sessionExpiresAt = Date.now() + runtimeEnvironment.sessionTtlMs;
    const token = signToken({
      sid: crypto.randomUUID(),
      sessionGeneration: user.session_generation,
      sub: user.id,
      username: user.username,
      employeeId: user.employee_id,
      employeeRecordId: user.employee_record_id,
      countryDirectorId: user.country_director_id,
      roles: user.roles,
      activeRole,
      permissions,
      permissionRole: activeRole,
      exp: sessionExpiresAt,
    });
    res.cookie?.('workos_session', token, getSessionCookieOptions(sessionExpiresAt));
    res.json({
      id: user.id,
      username: user.username,
      employeeId: user.employee_id,
      employeeRecordId: user.employee_record_id,
      countryDirectorId: user.country_director_id,
      email: user.email,
      name: user.name,
      roles: user.roles,
      activeRole,
      permissions,
      permissionRole: activeRole,
      mustChangePassword: Boolean(user.must_change_password),
      sessionExpiresAt: new Date(sessionExpiresAt).toISOString(),
      token,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Login failed' });
  }
});

app.post('/api/auth/logout', createSessionLogoutHandler({pool, verifyToken, readCookie, audit, secure: isProduction}));

// Scope discovery deliberately authenticates identity without resolving a
// context first; it is the only endpoint used to choose among multiple scopes.
const listOrganizationScopes = async (req, res) => {
  try {
    res.json(await listAuthorizedOrganizationScopes(pool, req.user.sub));
  } catch (error) {
    console.error(error);
    res.status(503).json({ error: 'Authoritative organization scopes are unavailable', code: 'ORG_SCOPE_UNAVAILABLE' });
  }
};

app.post('/api/auth/switch-role', requireDatabase, requireAuth, async (req, res) => {
  const schema = z.object({ role: z.string().min(1) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  try {
    const user = await fetchUserAuthRowByWhere(pool, 'where u.id = $1', [req.user.sub]);
    if (!user || user.status !== 'Active') {
      res.status(401).json({ error: 'User is not active' });
      return;
    }
    const dbRoles = [...new Set([...(user.roles || []), ...await mappedRolesFromEntraGroups(pool, sessionEntraGroups(req.user))])];
    if (!dbRoles.includes(parsed.data.role)) {
      res.status(403).json({ error: 'Role is not assigned to this user' });
      return;
    }
    const activeRole = parsed.data.role;
    const permissions = await getEffectivePermissionsForUser(pool, user.id, activeRole);
    const sessionExpiresAt = req.user.exp;
    const token = signToken({
      sid: req.user.sid,
      sessionGeneration: req.user.sessionGeneration ?? 0,
      sub: user.id,
      username: user.username,
      employeeId: user.employee_id,
      employeeRecordId: user.employee_record_id,
      countryDirectorId: user.country_director_id,
      roles: dbRoles,
      activeRole,
      permissions,
      permissionRole: activeRole,
      identityProvider: req.user.identityProvider,
      entraGroups: sessionEntraGroups(req.user),
      exp: sessionExpiresAt,
    });
    await audit(pool, req, {
      module: 'Auth',
      action: 'Switch Role',
      entityType: 'User',
      entityId: user.id,
      details: `Switched active role to ${activeRole}`,
      oldValue: { activeRole: req.user.activeRole },
      newValue: { activeRole },
    });
    res.cookie?.('workos_session', token, getSessionCookieOptions(sessionExpiresAt));
    res.json({
      id: user.id,
      username: user.username,
      employeeId: user.employee_id,
      employeeRecordId: user.employee_record_id,
      countryDirectorId: user.country_director_id,
      email: user.email,
      name: user.name,
      roles: dbRoles,
      activeRole,
      permissions,
      permissionRole: activeRole,
      mustChangePassword: Boolean(user.must_change_password),
      sessionExpiresAt: new Date(sessionExpiresAt).toISOString(),
      token,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Role switch failed' });
  }
});

const refreshIdentitySession = async (req, res) => {
  try {
    const result = await pool.query(`
      select u.id, u.username, e.employee_id, u.email, u.must_change_password, u.status,
        e.id as employee_record_id, e.name, cd.id as country_director_id,
        coalesce(json_agg(r.name) filter (where r.name is not null), '[]') as roles
      from users u
      left join employees e on e.id = u.employee_record_id
      left join country_directors cd on cd.id = e.primary_country_director_id
        and (
          lower(e.designation) in ('country director', 'regional lead', 'director')
          or lower(e.department) = 'regional leadership'
        )
      left join user_roles ur on ur.user_id = u.id
      left join roles r on r.id = ur.role_id
      where u.id = $1
      group by u.id, e.id, e.name, cd.id
      limit 1
    `, [req.user.sub]);
    const user = result.rows[0];
    if (!user || user.status !== 'Active') {
      res.status(401).json({ error: 'User is not active' });
      return;
    }
    user.roles = [...new Set([...user.roles, ...await mappedRolesFromEntraGroups(pool, sessionEntraGroups(req.user))])];
    const activeRole = user.roles.includes(req.user.activeRole) ? req.user.activeRole : user.roles[0];
    const permissions = await getEffectivePermissionsForUser(pool, user.id, activeRole);
    const sessionExpiresAt = req.user.exp;
    const token = signToken({
      sid: req.user.sid,
      sessionGeneration: req.user.sessionGeneration ?? 0,
      sub: user.id,
      username: user.username,
      employeeId: user.employee_id,
      employeeRecordId: user.employee_record_id,
      countryDirectorId: user.country_director_id,
      roles: user.roles,
      activeRole,
      permissions,
      permissionRole: activeRole,
      identityProvider: req.user.identityProvider,
      entraGroups: sessionEntraGroups(req.user),
      exp: sessionExpiresAt,
    });
    res.cookie?.('workos_session', token, getSessionCookieOptions(sessionExpiresAt));
    res.json({
      id: user.id,
      username: user.username,
      employeeId: user.employee_id,
      employeeRecordId: user.employee_record_id,
      countryDirectorId: user.country_director_id,
      email: user.email,
      name: user.name,
      roles: user.roles,
      activeRole,
      permissions,
      permissionRole: activeRole,
      mustChangePassword: Boolean(user.must_change_password),
      sessionExpiresAt: new Date(sessionExpiresAt).toISOString(),
      token,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Session refresh failed' });
  }
};

const identityReadRouteDependencies = {
  requireDatabase,
  requireIdentity,
  listOrganizationScopes,
  refreshSession: refreshIdentitySession,
};
app.use('/api/auth', createIdentityReadRouter(identityReadRouteDependencies));
app.use('/api/v1/auth', createIdentityReadRouter(identityReadRouteDependencies));

app.post('/api/auth/change-password', requireDatabase, requireIdentity, async (req, res) => {
  const schema = z.object({
    currentPassword: z.string().min(1),
    newPassword: z.string().min(1),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query('begin');
    const user = (await client.query(
      'select id, username, employee_id, email, password_hash, status, must_change_password from users where id = $1 for update',
      [req.user.sub]
    )).rows[0];
    if (!user || user.status !== 'Active') {
      await client.query('rollback');
      res.status(404).json({ error: 'Active user was not found' });
      return;
    }
    if (!(await verifyPassword(parsed.data.currentPassword, user.password_hash))) {
      await client.query('rollback');
      res.status(401).json({ error: 'Current password is incorrect' });
      return;
    }
    const passwordError = validateNewPassword(parsed.data.newPassword, [user.username, user.employee_id, user.email]);
    if (passwordError) {
      await client.query('rollback');
      res.status(400).json({ error: passwordError });
      return;
    }
    const passwordHash = await scryptHash(parsed.data.newPassword);
    const changed = (await client.query(
      'update users set password_hash = $1, must_change_password = false, updated_at = now() where id = $2 returning must_change_password',
      [passwordHash, user.id]
    )).rows[0];
    await audit(client, req, {
      module: 'Auth',
      action: 'Change Password',
      entityType: 'User',
      entityId: user.id,
      oldValue: { mustChangePassword: user.must_change_password },
      newValue: { mustChangePassword: changed.must_change_password },
      details: `Changed password for ${user.username}`,
      // Password changes affect the account across organization scopes.
      organizationScope: null,
    });
    await client.query('commit');
    res.json({ status: 'ok', mustChangePassword: changed.must_change_password });
  } catch (error) {
    await client.query('rollback');
    console.error(error);
    res.status(500).json({ error: 'Password change failed' });
  } finally {
    client.release();
  }
});

app.post('/api/users/:id/password-reset', requireDatabase, requireAuth, requirePermission('employees.password_reset'), async (req, res) => {
  const schema = z.object({
    newPassword: z.string().optional(),
    mustChangePassword: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query('begin');
    const user = (await client.query(`
      select u.id, u.username, u.employee_id, u.email, u.status, u.must_change_password
      from users u
      join employees e on e.id = u.employee_record_id
      where (u.id::text = $1 or lower(u.username) = lower($1) or lower(u.employee_id) = lower($1) or lower(u.email) = lower($1))
        and e.organization_id = $2 and e.legal_entity_id = $3
      for update
      limit 1
    `, [req.params.id, req.organizationScope.organizationId, req.organizationScope.legalEntityId])).rows[0];
    if (!user) {
      await client.query('rollback');
      res.status(404).json({ error: 'User was not found' });
      return;
    }
    await assertCredentialTarget(client, req, user.id, getEffectivePermissionsForUser);
    const temporaryPassword = parsed.data.newPassword || generateTemporaryPassword();
    const passwordError = validateNewPassword(temporaryPassword, [user.username, user.employee_id, user.email]);
    if (passwordError) {
      await client.query('rollback');
      res.status(400).json({ error: passwordError });
      return;
    }
    const passwordHash = await scryptHash(temporaryPassword);
    const reset = (await client.query(
      `update users u set password_hash = $1, must_change_password = $2, updated_at = now()
       from employees e
       where u.id = $3 and e.id = u.employee_record_id
         and e.organization_id = $4 and e.legal_entity_id = $5
       returning u.must_change_password`,
      [passwordHash, parsed.data.mustChangePassword ?? true, user.id, req.organizationScope.organizationId, req.organizationScope.legalEntityId]
    )).rows[0];
    const mustChangePassword = reset.must_change_password;
    await audit(client, req, {
      module: 'Admin',
      action: 'Reset Password',
      entityType: 'User',
      entityId: user.id,
      details: `Reset password for ${user.username}`,
      oldValue: { mustChangePassword: user.must_change_password },
      newValue: { mustChangePassword },
    });
    await client.query('commit');
    res.json({
      status: 'ok',
      userId: user.id,
      userName: user.username,
      mustChangePassword,
      temporaryPassword: parsed.data.newPassword ? undefined : temporaryPassword,
    });
  } catch (error) {
    await client.query('rollback');
    console.error(error);
    if ([403, 422].includes(error.statusCode)) { res.status(error.statusCode).json({error: error.message, code: error.code}); return; }
    res.status(500).json({ error: 'Password reset failed' });
  } finally {
    client.release();
  }
});

const employeeDirectoryScope = req => {
  const params = [];
  let where = '';
  if (req.user.activeRole === 'Employee' || req.user.activeRole === 'TeamLead') {
    params.push(req.user.employeeRecordId, req.user.employeeId);
    where = `
      where e.id = $1
         or e.employee_id = $2
         or e.reporting_manager_id = $1
         or e.reporting_manager_id = $2
         or e.id in (
          with recursive reporting_chain as (
            select reporting_manager_id from employees where id = $1 or employee_id = $2
            union all
            select manager.reporting_manager_id
            from employees manager
            join reporting_chain chain on manager.id = chain.reporting_manager_id
            where chain.reporting_manager_id is not null
          )
          select reporting_manager_id from reporting_chain where reporting_manager_id is not null
        )
    `;
  } else if (req.user.activeRole === 'CountryDirector') {
    params.push(req.user.countryDirectorId);
    where = `
      where e.primary_country_director_id = $1
         or exists (
          select 1 from employee_country_director_map scope
          where scope.employee_id = e.id and scope.country_director_id = $1
        )
    `;
  } else if (req.user.activeRole === 'ProjectManager') {
    params.push(req.user.employeeRecordId, req.user.employeeId);
    where = `
      where e.id = $1 or e.employee_id = $2
         or exists (
          select 1
          from project_allocations pa
          join projects p on p.id = pa.project_id
          where pa.employee_id = e.id
            and (p.manager_id = $1 or p.manager_id = $2)
        )
    `;
  }
  params.push(req.organizationScope.organizationId, req.organizationScope.legalEntityId);
  where = `where e.organization_id = $${params.length - 1} and e.legal_entity_id = $${params.length}${where ? ` and (${where.replace(/^\s*where\s+/, '').trim()})` : ''}`;
  return {params, where};
};

app.get('/api/employees', requireDatabase, requireAuth, requirePermission('employees.view'), (req, res) => {
  const {sql, params} = employeeDirectoryQuery(req, employeeDirectoryScope);
  return run(res, sql, params, rows => rows.map(row => ({...row, profile_revision: employeeProfileRevision(row)})));
});

app.post('/api/employees', requireDatabase, requireAuth, requirePermission('employees.manage'),
  (req, res) => saveEmployee(req, res, {requireRevision: false}));
// Older servers ignore unrecognized fields on the general upsert. Use a
// separate route so a tab opened before rollback cannot lose its precondition.
app.post('/api/employees/profile', requireDatabase, requireAuth, requirePermission('employees.manage'),
  (req, res) => saveEmployee(req, res, {requireRevision: true}));

async function saveEmployee(req, res, {requireRevision}) {
  const revision = z.string().regex(/^[a-f0-9]{64}$/);
  const schema = z.object({
    id: z.string().min(1).optional(),
    employee_id: z.string().min(1),
    name: z.string().min(1),
    email: z.string().email(),
    designation: z.string().min(1),
    department: z.string().min(1),
    country: z.string().min(1),
    region: z.string().optional().nullable(),
    business_unit: z.string().optional().nullable(),
    reporting_manager_id: z.string().min(1).optional().nullable(),
    primary_country_director_id: z.string().min(1),
    mapped_country_director_ids: z.array(z.string()).default([]),
    utilization_eligible: z.boolean().optional(),
    joining_date: strictIsoDateSchema.optional().nullable(),
    exit_date: strictIsoDateSchema.optional().nullable(),
    standard_weekly_hours: z.number().min(1).max(168).optional().nullable(),
    capacity_type: z.string().min(1).optional().nullable(),
    contract_type: z.string().min(1).optional().nullable(),
    leave_policy_id: z.string().optional().nullable(),
    entra_object_id: z.string().optional().nullable(),
    teams_user_id: z.string().optional().nullable(),
    provider_link_intent: z.literal('manage').optional(),
    expected_profile_revision: requireRevision ? revision : revision.optional(),
    roles: z.array(z.enum(['Employee', 'TeamLead', 'ProjectManager', 'CountryDirector', 'HR', 'Admin'])).optional(),
    initial_password: z.string().min(6).optional(),
    status: z.enum(['Active', 'On Leave', 'Exited']).default('Active'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query('select pg_advisory_xact_lock(hashtext($1))', [
      `employee:${req.organizationScope.organizationId}:${parsed.data.employee_id}`,
    ]);
    const previous = (await client.query(
      'select * from employees where employee_id = $1 and organization_id = $2 and legal_entity_id = $3 for update',
      [parsed.data.employee_id, req.organizationScope.organizationId, req.organizationScope.legalEntityId],
    )).rows[0];
    if (parsed.data.expected_profile_revision !== undefined) {
      const {sql, params} = employeeDirectoryQuery(req, employeeDirectoryScope);
      const current = previous && (await client.query(
        `select * from (${sql}) scoped where id=$${params.length + 1}`, [...params, previous.id],
      )).rows[0];
      if (!current || employeeProfileRevision(current) !== parsed.data.expected_profile_revision) {
        await client.query('rollback');
        res.status(409).json({code: 'EMPLOYEE_PROFILE_CHANGED', error: 'The profile changed or is no longer available. Nothing was saved.'});
        return;
      }
    }
    if (!previous) {
      const otherLegalEntityEmployee = (await client.query(
        'select id from employees where employee_id = $1 and organization_id = $2 and legal_entity_id is distinct from $3 for update',
        [parsed.data.employee_id, req.organizationScope.organizationId, req.organizationScope.legalEntityId],
      )).rows[0];
      if (otherLegalEntityEmployee) {
        await client.query('rollback');
        res.status(409).json({ error: 'Employee ID is already assigned to another legal entity', code: 'EMPLOYEE_SCOPE_CONFLICT' });
        return;
      }
    }
    let effectiveExitDate = parsed.data.exit_date;
    if (previous?.status === 'Exited' && parsed.data.status !== 'Exited') effectiveExitDate = null;
    if (previous && parsed.data.status === 'Exited') {
      effectiveExitDate = await assertWorkerMayExit(
        client,
        previous,
        req.organizationScope,
        previous.status === 'Exited' ? parsed.data.exit_date : (parsed.data.exit_date || new Date().toISOString().slice(0, 10)),
      );
    }
    if (parsed.data.id && (!previous || previous.id !== parsed.data.id)) {
      const unavailableId = (await client.query('select 1 from employees where id = $1', [parsed.data.id])).rows[0];
      if (unavailableId) {
        await client.query('rollback');
        res.status(404).json({ error: 'Employee not found in the authorized organization and legal entity' });
        return;
      }
    }
    const employeeRecordId = parsed.data.id || previous?.id || `e-${crypto.randomUUID()}`;
    // Older profile forms echoed both hidden identifiers, including nulls. Never
    // interpret that payload as a deliberate relink or clear during a rollout.
    if (previous && parsed.data.entra_object_id !== undefined && parsed.data.teams_user_id !== undefined) {
      if (parsed.data.provider_link_intent !== 'manage') {
        await client.query('rollback');
        res.status(409).json({
          code: 'EMPLOYEE_PROFILE_RELOAD_REQUIRED',
          error: 'Nothing was saved. Reload the page, reopen the profile and enter your changes again.',
        });
        return;
      }
      await assertSecurityAdministrator(client, req, getEffectivePermissionsForUser);
    }
    if (parsed.data.reporting_manager_id === employeeRecordId) {
      await client.query('rollback');
      res.status(422).json({ error: 'An employee cannot report to themselves' });
      return;
    }
    if (parsed.data.reporting_manager_id) {
      const manager = (await client.query(
        'select id, status from employees where id = $1 and organization_id = $2 and legal_entity_id = $3',
        [parsed.data.reporting_manager_id, req.organizationScope.organizationId, req.organizationScope.legalEntityId],
      )).rows[0];
      if (!manager || manager.status === 'Exited') {
        await client.query('rollback');
        res.status(422).json({ error: 'Reporting manager must reference an active employee' });
        return;
      }
      const cycle = (await client.query(`
        with recursive manager_chain as (
          select id, reporting_manager_id from employees where id = $1 and organization_id = $3 and legal_entity_id = $4
          union all
          select e.id, e.reporting_manager_id
          from employees e
          join manager_chain chain on e.id = chain.reporting_manager_id
          where chain.reporting_manager_id is not null and e.organization_id = $3 and e.legal_entity_id = $4
        )
        select 1 from manager_chain where id = $2 limit 1
      `, [parsed.data.reporting_manager_id, employeeRecordId, req.organizationScope.organizationId, req.organizationScope.legalEntityId])).rows[0];
      if (cycle) {
        await client.query('rollback');
        res.status(422).json({ error: 'This reporting manager change would create a circular hierarchy' });
        return;
      }
    }
    const employeeCode = parsed.data.employee_id.toUpperCase();
    const designation = parsed.data.designation.toLowerCase();
    const department = parsed.data.department.toLowerCase();
    const defaultUtilizationEligible = !(
      employeeCode.startsWith('ADMIN-') ||
      employeeCode.startsWith('HR-') ||
      employeeCode.startsWith('CD-') ||
      designation === 'country director' ||
      designation === 'system administrator' ||
      designation === 'hr manager' ||
      department === 'regional leadership' ||
      department === 'administration' ||
      department === 'human resources'
    );
    const utilizationEligible = parsed.data.utilization_eligible ?? defaultUtilizationEligible;
    const employeeResult = await client.query(`
      insert into employees (
        id, employee_id, name, email, designation, department, country, region, business_unit, reporting_manager_id,
        primary_country_director_id, status, utilization_eligible, joining_date, exit_date,
        standard_weekly_hours, capacity_type, contract_type, leave_policy_id, entra_object_id, teams_user_id, organization_id, legal_entity_id
      )
      values ($1, $2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)
      on conflict (organization_id, employee_id) do update set
        name = excluded.name,
        email = excluded.email,
        designation = excluded.designation,
        department = excluded.department,
        country = excluded.country,
        region = excluded.region,
        business_unit = excluded.business_unit,
        reporting_manager_id = excluded.reporting_manager_id,
        primary_country_director_id = excluded.primary_country_director_id,
        status = excluded.status,
        utilization_eligible = excluded.utilization_eligible,
        joining_date = excluded.joining_date,
        exit_date = excluded.exit_date,
        standard_weekly_hours = excluded.standard_weekly_hours,
        capacity_type = excluded.capacity_type,
        contract_type = excluded.contract_type,
        leave_policy_id = excluded.leave_policy_id,
        entra_object_id = excluded.entra_object_id,
        teams_user_id = excluded.teams_user_id,
        updated_at = now()
      returning *
    `, [
      employeeRecordId,
      parsed.data.employee_id,
      parsed.data.name,
      parsed.data.email,
      parsed.data.designation,
      parsed.data.department,
      parsed.data.country,
      parsed.data.region || null,
      parsed.data.business_unit || null,
      parsed.data.reporting_manager_id || null,
      parsed.data.primary_country_director_id,
      parsed.data.status,
      utilizationEligible,
      parsed.data.joining_date || null,
      effectiveExitDate || null,
      parsed.data.standard_weekly_hours || 40,
      parsed.data.capacity_type || (utilizationEligible ? 'Delivery' : 'Governance'),
      parsed.data.contract_type || 'Permanent',
      parsed.data.leave_policy_id || null,
      parsed.data.entra_object_id === undefined ? (previous?.entra_object_id || null) : (parsed.data.entra_object_id || null),
      parsed.data.teams_user_id === undefined ? (previous?.teams_user_id || null) : (parsed.data.teams_user_id || null),
      req.organizationScope.organizationId, req.organizationScope.legalEntityId,
    ]);
    const employee = employeeResult.rows[0];
    await initializeNewWorkerLifecycle(client, {
      employeeId: employee.id,
      organizationId: req.organizationScope.organizationId,
      legalEntityId: req.organizationScope.legalEntityId,
      actorId: req.user.sub,
      isNew: !previous,
    });
    const mappedIds = Array.from(new Set([parsed.data.primary_country_director_id, ...parsed.data.mapped_country_director_ids].filter(Boolean)));
    const directorScope = await replaceEmployeeDirectorScope(client, employee.id, mappedIds);

    const previousAccess = await lockLinkedWorkerAccess(client, req, employee.id);
    const existingUser = (await client.query('select id, username from users where employee_record_id = $1', [employee.id])).rows[0];
    if (!existingUser && !parsed.data.initial_password) {
      throw new Error('initial_password is required when creating a new user.');
    }
    if (existingUser && parsed.data.initial_password !== undefined) {
      throw Object.assign(new Error('Use the authorized password-reset action for an existing account.'), {statusCode: 422, code: 'INITIAL_PASSWORD_CREATE_ONLY'});
    }
    if (!existingUser) {
      const passwordError = validateNewPassword(parsed.data.initial_password, [parsed.data.employee_id, parsed.data.email]);
      if (passwordError) throw Object.assign(new Error(passwordError), {statusCode: 422, code: 'PASSWORD_POLICY_INVALID'});
    }
    const passwordHash = existingUser ? null : await scryptHash(parsed.data.initial_password);
    const baseUsername = parsed.data.employee_id.toLowerCase();
    const username = (existingUser?.username || !(await client.query('select 1 from users where lower(username) = lower($1)', [baseUsername])).rowCount)
      ? (existingUser?.username || baseUsername)
      : `${baseUsername}-${req.organizationScope.organizationId}-${req.organizationScope.legalEntityId}`.toLowerCase();
    const userResult = await client.query(`
      insert into users (username, employee_id, employee_record_id, email, password_hash, status, updated_at)
      values ($1,$2,$3,$4,$5,$6,now())
      on conflict (username) do update set
        employee_id = excluded.employee_id,
        employee_record_id = excluded.employee_record_id,
        email = excluded.email,
        password_hash = coalesce($5, users.password_hash),
        status = excluded.status,
        updated_at = now()
      where users.id = $7::uuid and users.employee_record_id = $3
      returning id
    `, [
      username,
      parsed.data.employee_id,
      employee.id,
      parsed.data.email,
      passwordHash,
      parsed.data.status === 'Exited' ? 'Disabled' : 'Active',
      existingUser?.id || null,
    ]);
    if (!userResult.rowCount) throw Object.assign(new Error('The generated login name is already bound to another account.'), {statusCode: 409, code: 'LOGIN_BINDING_CONFLICT'});
    await client.query(`insert into user_organization_scopes(user_id,organization_id,legal_entity_id,active) values($1,$2,$3,$4) on conflict(user_id,organization_id,legal_entity_id) do update set active=excluded.active`,[userResult.rows[0].id,req.organizationScope.organizationId,req.organizationScope.legalEntityId,employee.status !== 'Exited']);
    if (previous?.status === 'Exited' && employee.status !== 'Exited') {
      const closed = await synchronizeWorkerReactivation(client, {
        employeeId: employee.id,
        organizationId: req.organizationScope.organizationId,
        legalEntityId: req.organizationScope.legalEntityId,
        actorId: req.user.sub,
        effectiveFrom: new Date().toISOString().slice(0, 10),
        status: employee.status,
        reason: 'Reactivated through employee save',
        source: 'Employee save',
      });
      await audit(client, req, workerHistoryClosureAudit(employee.id, closed, 'Reactivated through employee save'));
    }
    await assignEmployeeRoles(client, req, {
      userId: userResult.rows[0].id, requestedRoles: parsed.data.roles, newAccount: !existingUser,
      supportedRoles: ['Employee', 'TeamLead', 'ProjectManager', 'CountryDirector', 'HR', 'Admin'],
      getPermissions: getEffectivePermissionsForUser, audit,
    });
    await synchronizeEntraBinding(client, req, {
      employeeId: employee.id, userId: userResult.rows[0].id,
      previousSubject: previous?.entra_object_id, nextSubject: employee.entra_object_id,
      subjectSpecified: parsed.data.entra_object_id !== undefined,
      getPermissions: getEffectivePermissionsForUser, audit,
    });
    if (previous && previous.status !== 'Exited' && employee.status === 'Exited') {
      await synchronizeWorkerExit(client, req, employee, parsed.data.exit_date || new Date().toISOString().slice(0, 10), 'Employee save');
    }
    await auditLinkedWorkerAccess(client, req, employee.id, previousAccess, {via: 'employee save'});
    await audit(client, req, {
      module: 'Employee',
      action: previous ? 'Update Employee' : 'Create Employee',
      entityType: 'Employee',
      entityId: employee.id,
      oldValue: previous ? {...employeeAuditSnapshot(previous), mapped_country_director_ids: directorScope.before} : null,
      newValue: {...employeeAuditSnapshot(employee), mapped_country_director_ids: directorScope.after},
      details: `${previous ? 'Updated' : 'Created'} employee ${employee.employee_id} and synchronized login`,
    });
    await client.query('commit');
    res.json({ ...employee, mapped_country_director_ids: mappedIds });
  } catch (error) {
    await client.query('rollback');
    if (['WORKER_DEPENDENCY_CONFLICT', 'WORKER_VERSION_CONFLICT', 'WORKER_IDENTITY_SYNC_CONFLICT'].includes(error.code)) {
      res.status(409).json({ error: error.message, code: error.code, dependencies: error.dependencies, truncated: error.truncated });
      return;
    }
    console.error(error);
    if ([403, 409, 422].includes(error.statusCode)) { res.status(error.statusCode).json({error: error.message, code: error.code}); return; }
    res.status(500).json({ error: 'Employee save failed' });
  } finally {
    client.release();
  }
}

app.delete('/api/employees/:id', requireDatabase, requireAuth, requirePermission('employees.manage'), async (req, res) => {
  const schema = z.object({
    reason: z.string().optional(),
    confirm_direct_reports: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query('begin');
    const employeeKey = (await client.query('select employee_id from employees where id=$1 and organization_id=$2 and legal_entity_id=$3', [req.params.id,req.organizationScope.organizationId,req.organizationScope.legalEntityId])).rows[0];
    if (!employeeKey) {
      await client.query('rollback');
      res.status(404).json({ error: 'Employee not found' });
      return;
    }
    await client.query('select pg_advisory_xact_lock(hashtext($1))', [
      `employee:${req.organizationScope.organizationId}:${employeeKey.employee_id}`,
    ]);
    const previous = (await client.query('select * from employees where id=$1 and organization_id=$2 and legal_entity_id=$3 for update', [req.params.id,req.organizationScope.organizationId,req.organizationScope.legalEntityId])).rows[0];
    if (!previous) {
      await client.query('rollback');
      res.status(404).json({ error: 'Employee not found' });
      return;
    }
    const effectiveFrom = new Date().toISOString().slice(0, 10);
    await assertWorkerMayExit(client, previous, req.organizationScope, effectiveFrom);
    const previousAccess = await lockLinkedWorkerAccess(client, req, previous.id);
    const result = { rows: [await synchronizeWorkerExit(client, req, previous, effectiveFrom, parsed.data.reason || 'Employee deactivation')] };
    await auditLinkedWorkerAccess(client, req, previous.id, previousAccess, {reason: parsed.data.reason || 'Employee deactivation'});
    await audit(client, req, {
      module: 'Employee',
      action: 'Deactivate Employee',
      entityType: 'Employee',
      entityId: req.params.id,
      oldValue: employeeAuditSnapshot(previous),
      newValue: employeeAuditSnapshot(result.rows[0]),
      details: `Deactivated employee ${previous.employee_id} and disabled login`,
      reason: parsed.data.reason,
    });
    await client.query('commit');
    res.json(result.rows[0]);
  } catch (error) {
    await client.query('rollback');
    if (error.code === 'WORKER_DEPENDENCY_CONFLICT' || error.code === 'WORKER_VERSION_CONFLICT') {
      res.status(409).json({ error: error.message, code: error.code, dependencies: error.dependencies, truncated: error.truncated });
      return;
    }
    console.error(error);
    res.status(500).json({ error: 'Employee deactivation failed' });
  } finally {
    client.release();
  }
});

const projectDirectoryScope = req => {
  const params = [];
  let where = '';
  if (req.user.activeRole === 'Employee' || req.user.activeRole === 'TeamLead') {
    params.push(req.user.employeeRecordId, req.user.employeeId);
    where = `
      where exists (
        select 1 from project_allocations pa
        where pa.project_id = projects.id
          and (pa.employee_id = $1 or pa.employee_id = $2)
      )
    `;
  } else if (req.user.activeRole === 'ProjectManager') {
    params.push(req.user.employeeRecordId, req.user.employeeId);
    where = 'where manager_id = $1 or manager_id = $2';
  } else if (req.user.activeRole === 'CountryDirector') {
    params.push(req.user.countryDirectorId);
    where = `
      where exists (
        select 1
        from project_allocations pa
        join employees e on e.id = pa.employee_id
        left join employee_country_director_map ecdm on ecdm.employee_id = e.id
        where pa.project_id = projects.id
          and (e.primary_country_director_id = $1 or ecdm.country_director_id = $1)
      )
    `;
  }
  params.push(req.organizationScope.organizationId, req.organizationScope.legalEntityId);
  where = `where projects.organization_id = $${params.length - 1} and projects.legal_entity_id = $${params.length}${where ? ` and (${where.replace(/^\s*where\s+/, '').trim()})` : ''}`;
  return {params, where};
};

app.get('/api/projects', requireDatabase, requireAuth, requirePermission('projects.view'), (req, res) => {
  const {sql, params} = projectDirectoryQuery(req, projectDirectoryScope);
  return run(res, sql, params);
});
app.post('/api/projects', requireDatabase, requireAuth, requirePermission('projects.manage'), async (req, res) => {
  const schema = z.object({
    id: z.string().min(1).optional(),
    project_code: z.string().min(1),
    name: z.string().min(1),
    client_id: z.string().min(1),
    manager_id: z.string().min(1),
    start_date: strictIsoDateSchema,
    end_date: strictIsoDateSchema,
    status: z.enum(['Proposed', 'Active', 'On Hold', 'Completed']).default('Proposed'),
    billable: z.boolean().default(true),
    project_type: z.string().optional().nullable(),
    country: z.string().optional().nullable(),
    notes: z.string().optional().nullable(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  if (parsed.data.end_date < parsed.data.start_date) {
    res.status(422).json({ error: 'Project end date cannot be before start date' });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query('begin');
    await lockCommercialLifecycle(client,req.organizationScope);
    await assertLegacyProjectMutationAllowed(client,req.organizationScope,[parsed.data.id]);
    const clientResult = await client.query('select id, name, status from clients where id = $1 and organization_id = $2 and legal_entity_id = $3', [parsed.data.client_id, req.organizationScope.organizationId, req.organizationScope.legalEntityId]);
    const clientRecord = clientResult.rows[0];
    if (!clientRecord || clientRecord.status !== 'Active') {
      await client.query('rollback');
      res.status(422).json({ error: 'Project must reference an active client' });
      return;
    }
    const managerResult = await client.query('select id, name, status from employees where id = $1 and organization_id = $2 and legal_entity_id = $3', [parsed.data.manager_id, req.organizationScope.organizationId, req.organizationScope.legalEntityId]);
    const manager = managerResult.rows[0];
    if (!manager || manager.status === 'Exited') {
      await client.query('rollback');
      res.status(422).json({ error: 'Project manager must reference an active employee' });
      return;
    }
    const projectLookupParams = [parsed.data.id, req.organizationScope.organizationId, req.organizationScope.legalEntityId];
    const observedPrevious = parsed.data.id
      ? (await client.query('select project_code from projects where id = $1 and organization_id = $2 and legal_entity_id = $3', projectLookupParams)).rows[0]
      : null;
    const projectCodeLockKeys = [...new Set([
      createProjectCodeLockKey({organizationId: req.organizationScope.organizationId, projectCode: parsed.data.project_code}),
      ...(observedPrevious ? [createProjectCodeLockKey({organizationId: req.organizationScope.organizationId, projectCode: observedPrevious.project_code})] : []),
    ])].sort((left, right) => left < right ? -1 : left > right ? 1 : 0);
    for (const projectCodeLockKey of projectCodeLockKeys) {
      await client.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [projectCodeLockKey]);
    }
    const previous = parsed.data.id
      ? (await client.query('select * from projects where id = $1 and organization_id = $2 and legal_entity_id = $3 for update', projectLookupParams)).rows[0]
      : null;
    if (Boolean(observedPrevious) !== Boolean(previous) || (observedPrevious && observedPrevious.project_code !== previous.project_code)) {
      await client.query('rollback');
      res.status(409).json({error: 'Project changed while saving; retry the request'});
      return;
    }
    if (parsed.data.id && !previous) {
      const unavailableId = (await client.query('select 1 from projects where id = $1', [parsed.data.id])).rows[0];
      if (unavailableId) {
        await client.query('rollback');
        res.status(404).json({ error: 'Project not found in the authorized organization and legal entity' });
        return;
      }
    }
    const result = await client.query(`
      insert into projects (id, project_code, name, client_id, client, manager_id, manager_name, start_date, end_date, status, billable, project_type, country, notes, organization_id, legal_entity_id)
      values (coalesce($1, 'p-' || gen_random_uuid()::text), $2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
      on conflict (id) do update set
        project_code = excluded.project_code,
        name = excluded.name,
        client_id = excluded.client_id,
        client = excluded.client,
        manager_id = excluded.manager_id,
        manager_name = excluded.manager_name,
        start_date = excluded.start_date,
        end_date = excluded.end_date,
        status = excluded.status,
        billable = excluded.billable,
        project_type = excluded.project_type,
        country = excluded.country,
        notes = excluded.notes,
        updated_at = now()
      where projects.organization_id = excluded.organization_id
        and projects.legal_entity_id = excluded.legal_entity_id
      returning *
    `, [
      parsed.data.id || null,
      parsed.data.project_code,
      parsed.data.name,
      clientRecord.id,
      clientRecord.name,
      manager.id,
      manager.name,
      parsed.data.start_date,
      parsed.data.end_date,
      parsed.data.status,
      parsed.data.billable,
      parsed.data.project_type || null,
      parsed.data.country || null,
      parsed.data.notes || null,
      req.organizationScope.organizationId, req.organizationScope.legalEntityId,
    ]);
    if (result.rowCount === 0) {
      await client.query('rollback');
      res.status(404).json({ error: 'Project not found in the authorized organization and legal entity' });
      return;
    }
    await audit(client, req, {
      module: 'Projects',
      action: previous ? 'Update Project' : 'Create Project',
      entityType: 'Project',
      entityId: result.rows[0].id,
      oldValue: previous,
      newValue: result.rows[0],
      details: `${previous ? 'Updated' : 'Created'} project ${result.rows[0].project_code}`,
    });
    await client.query('commit');
    res.json(result.rows[0]);
  } catch (error) {
    await client.query('rollback');
    if(sendGovernedProjectConflict(res,error))return;
    console.error(error);
    res.status(500).json({ error: 'Project save failed' });
  } finally {
    client.release();
  }
});

app.patch('/api/projects/:id/status', requireDatabase, requireAuth, requirePermission('projects.status_update'), async (req, res) => {
  const schema = z.object({
    status: z.enum(['Proposed', 'Active', 'On Hold', 'Completed']),
    reason: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const client = await pool.connect();
  try {
    await client.query('begin');
    await lockCommercialLifecycle(client,req.organizationScope);
    const previous = (await client.query(
      'select * from projects where id = $1 and organization_id = $2 and legal_entity_id = $3 for update',
      [req.params.id, req.organizationScope.organizationId, req.organizationScope.legalEntityId]
    )).rows[0];
    if (!previous) {
      await client.query('rollback');
      res.status(404).json({ error: 'Project not found' });
      return;
    }
    if (
      req.user.activeRole === 'ProjectManager' &&
      previous.manager_id !== req.user.employeeRecordId &&
      previous.manager_id !== req.user.employeeId
    ) {
      await client.query('rollback');
      res.status(403).json({ error: 'Project managers can close only their own projects' });
      return;
    }
    await assertLegacyProjectMutationAllowed(client,req.organizationScope,[req.params.id]);
    if (parsed.data.status !== 'Completed') {
      const clients = await client.query(`
        select status from clients where organization_id=$1 and legal_entity_id=$2
          and (id=$3 or ($3::text is null and name=$4)) limit 2 for share
      `, [req.organizationScope.organizationId, req.organizationScope.legalEntityId, previous.client_id, previous.client]);
      if (clients.rowCount !== 1 || clients.rows[0].status !== 'Active') {
        await client.query('rollback');
        return res.status(422).json({error:'Project must reference an active client'});
      }
    }
    const result = await client.query(`
      update projects
      set status = $2,
        end_date = case when $2 = 'Completed' and end_date > current_date then current_date else end_date end,
        updated_at = now()
      where id = $1 and organization_id = $3 and legal_entity_id = $4
      returning *
    `, [req.params.id, parsed.data.status, req.organizationScope.organizationId, req.organizationScope.legalEntityId]);
    if (parsed.data.status === 'Completed') {
      const scope = [req.params.id, req.organizationScope.organizationId, req.organizationScope.legalEntityId];
      const activeAssignments = await client.query(`
        select id, employee_id from project_allocations
        where project_id = $1 and organization_id = $2 and legal_entity_id = $3 and status = 'Active'
        order by employee_id, id for update
      `, scope);
      for (const assignment of activeAssignments.rows) {
        await setAssignmentVersionContext(client, req, {
          employeeId: assignment.employee_id,
          projectId: req.params.id,
          operation: 'End',
          reason: parsed.data.reason?.trim() || 'Project completed',
        });
        await client.query(`
          update project_allocations
          set status = 'Completed',
            end_date = greatest(start_date, least(end_date, (now() at time zone 'UTC')::date)),
            updated_at = now()
          where project_id = $1 and organization_id = $2 and legal_entity_id = $3
            and id = $4 and status = 'Active'
        `, [...scope, assignment.id]);
      }
    }
    await audit(client, req, {
      module: 'Projects',
      action: 'Update Project Status',
      entityType: 'Project',
      entityId: req.params.id,
      oldValue: previous,
      newValue: result.rows[0],
      details: `Changed project ${previous.project_code} status to ${parsed.data.status}`,
      reason: parsed.data.reason,
    });
    await client.query('commit');
    res.json(result.rows[0]);
  } catch (error) {
    await client.query('rollback');
    if(sendGovernedProjectConflict(res,error))return;
    console.error(error);
    res.status(500).json({ error: 'Project status update failed' });
  } finally {
    client.release();
  }
});
app.get('/api/clients', requireDatabase, requireAuth, requirePermission('clients.view'), (req, res) => {
  const {sql, params} = clientDirectoryQuery(req);
  return run(res, sql, params);
});
app.post('/api/reports/client-master/export', requireDatabase, requireAuth,
  requirePermission('clients.view'), requirePermission('reports.export'),
  clientMasterExport({pool:reportExportPool, audit, logError:error =>
    console.error('Client Master export failed',error?.code ?? 'UNKNOWN')}));
const clientDependencyMessage = 'Client has active projects. Complete or reassign projects before deactivation.';
const replaceClientDirectors = async (client, clientId, directorIds) => {
  const removed = await client.query(
    'delete from client_country_director_map where client_id=$1 returning country_director_id', [clientId]);
  const inserted = await client.query(`
    insert into client_country_director_map(client_id,country_director_id)
    select $1, director_id from unnest($2::text[]) as ids(director_id)
    on conflict do nothing returning country_director_id
  `, [clientId,directorIds]);
  const sortedIds = result => result.rows.map(row => row.country_director_id).sort();
  return {before:sortedIds(removed), after:sortedIds(inserted)};
};
const countOpenClientProjects = async (client, scope, id, name) => {
  const result = await client.query(`select count(*)::int as count from projects
    where organization_id=$1 and legal_entity_id=$2 and status <> 'Completed'
      and (client_id=$3 or (client_id is null and client=$4))`, [scope.organizationId,scope.legalEntityId,id,name]);
  return result.rows[0].count;
};

const auditBlockedClientDeactivation = (client, req, id, name, previous, count) => audit(client, req, {
  module: 'Clients', action: 'Deactivate Blocked', entityType: 'Client', entityId: id,
  oldValue: previous, details: `Blocked client deactivation for ${name}; ${count} active project(s) remain`,
  reason: `${count} active project(s)`,
});

app.post('/api/clients', requireDatabase, requireAuth, requirePermission('clients.manage'), async (req, res) => {
  const schema = z.object({
    id: z.string().min(1).optional(),
    name: z.string().min(1),
    industry: z.string().min(1).default('Unclassified'),
    account_owner_id: z.string().optional().nullable(),
    country_director_ids: z.array(z.string()).default([]),
    status: z.enum(['Active', 'Inactive']).default('Active'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const client = await pool.connect();
  try {
    await client.query('begin');
    await lockCommercialLifecycle(client,req.organizationScope);
    if (parsed.data.id) await client.query('select pg_advisory_xact_lock(hashtext($1))', [`client:${parsed.data.id}`]);
    const previous = parsed.data.id
      ? (await client.query('select * from clients where id = $1 and organization_id=$2 and legal_entity_id=$3 for update', [parsed.data.id, req.organizationScope.organizationId, req.organizationScope.legalEntityId])).rows[0]
      : null;
    if (parsed.data.id && !previous && (await client.query('select 1 from clients where id=$1', [parsed.data.id])).rowCount) {
      await client.query('rollback');
      res.status(404).json({ error: 'Client not found in the authorized organization and legal entity' });
      return;
    }
    await assertLegacyProjectMutationAllowed(client,req.organizationScope,(await client.query('select id from projects where organization_id=$1 and legal_entity_id=$2 and (client_id=$3 or (client_id is null and client=$4))',[req.organizationScope.organizationId,req.organizationScope.legalEntityId,parsed.data.id||null,previous?.name||parsed.data.name])).rows.map(row=>row.id));
    if (parsed.data.account_owner_id) {
      const owner = (await client.query(`select id from employees where id=$1 and organization_id=$2 and legal_entity_id=$3 and status='Active'`,
        [parsed.data.account_owner_id, req.organizationScope.organizationId, req.organizationScope.legalEntityId])).rows[0];
      if (!owner) {
        await client.query('rollback');
        res.status(422).json({ error: 'Account owner must reference an active employee in the authorized organization and legal entity' });
        return;
      }
    }
    if (parsed.data.status === 'Inactive') {
      const name = previous?.name ?? parsed.data.name;
      const count = await countOpenClientProjects(client, req.organizationScope, parsed.data.id ?? null, name);
      if (count) {
        const previousDirectorIds = previous
          ? (await client.query('select country_director_id from client_country_director_map where client_id=$1 order by country_director_id', [previous.id])).rows.map(row => row.country_director_id)
          : [];
        await auditBlockedClientDeactivation(client, req, parsed.data.id ?? null, name,
          previous ? {...previous, country_director_ids:previousDirectorIds} : null, count);
        await client.query('commit');
        return res.status(409).json({error:clientDependencyMessage});
      }
    }
    const result = await client.query(`
      insert into clients (id, name, industry, account_owner_id, status, organization_id, legal_entity_id)
      values (coalesce($1, 'client-' || gen_random_uuid()::text), $2, $3, $4, $5, $6, $7)
      on conflict (id) do update set
        name = excluded.name,
        industry = excluded.industry,
        account_owner_id = excluded.account_owner_id,
        status = excluded.status,
        updated_at = now()
      where clients.organization_id=excluded.organization_id and clients.legal_entity_id=excluded.legal_entity_id
      returning *
    `, [parsed.data.id || null, parsed.data.name, parsed.data.industry, parsed.data.account_owner_id || null, parsed.data.status, req.organizationScope.organizationId, req.organizationScope.legalEntityId]);
    const saved = result.rows[0];
    if (!saved) {
      await client.query('rollback');
      res.status(404).json({ error: 'Client not found in the authorized organization and legal entity' });
      return;
    }
    const directors = await replaceClientDirectors(client, saved.id, parsed.data.country_director_ids);
    await assertLegacyProjectMutationAllowed(client,req.organizationScope,(await client.query('select id from projects where organization_id=$1 and legal_entity_id=$2 and (client_id=$3 or (client_id is null and client=$4))',[req.organizationScope.organizationId,req.organizationScope.legalEntityId,saved.id,previous?.name||saved.name])).rows.map(row=>row.id));
    await synchronizeProjectClients(client, req, saved, previous?.name || saved.name);
    await audit(client, req, {
      module: 'Clients',
      action: previous ? 'Update Client' : 'Create Client',
      entityType: 'Client',
      entityId: saved.id,
      oldValue: previous ? {...previous, country_director_ids: directors.before} : null,
      newValue: { ...saved, country_director_ids: directors.after },
      details: `${previous ? 'Updated' : 'Created'} client ${saved.name}`,
    });
    await client.query('commit');
    res.json(saved);
  } catch (error) {
    await client.query('rollback');
    if(sendGovernedProjectConflict(res,error))return;
    console.error(error);
    res.status(500).json({ error: 'Client save failed' });
  } finally {
    client.release();
  }
});
app.delete('/api/clients/:id', requireDatabase, requireAuth, requirePermission('clients.manage'), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await lockCommercialLifecycle(client,req.organizationScope);
    const previous = (await client.query(
      'select * from clients where id = $1 and organization_id = $2 and legal_entity_id = $3 for update',
      [req.params.id, req.organizationScope.organizationId, req.organizationScope.legalEntityId]
    )).rows[0];
    if (!previous) {
      await client.query('rollback');
      res.status(404).json({ error: 'Client not found' });
      return;
    }
    const activeProjects = await countOpenClientProjects(client,req.organizationScope,previous.id,previous.name);
    if (activeProjects > 0) {
      await auditBlockedClientDeactivation(client,req,previous.id,previous.name,previous,activeProjects);
      await client.query('commit');
      res.status(409).json({error:clientDependencyMessage});
      return;
    }
    const result = await client.query(`
      update clients
      set status = 'Inactive', updated_at = now()
      where id = $1 and organization_id = $2 and legal_entity_id = $3
      returning *
    `, [req.params.id, req.organizationScope.organizationId, req.organizationScope.legalEntityId]);
    await audit(client, req, {
      module: 'Clients',
      action: 'Deactivate Client',
      entityType: 'Client',
      entityId: req.params.id,
      oldValue: previous,
      newValue: result.rows[0],
      details: `Deactivated client ${previous.name}`,
    });
    await client.query('commit');
    res.json(result.rows[0]);
  } catch (error) {
    await client.query('rollback');
    console.error(error);
    res.status(500).json({ error: 'Client deactivation failed' });
  } finally {
    client.release();
  }
});
app.get('/api/allocations', requireDatabase, requireAuth, requirePermission('timesheets.submit'), (req, res) => {
  const {sql, params} = allocationDirectoryQuery(req);
  return run(res, sql, params);
});
app.post('/api/allocations', requireDatabase, requireAuth, requirePermission('allocations.manage'), async (req, res) => {
  const schema = z.object({
    id: z.string().min(1).optional(),
    employee_id: z.string().min(1),
    project_id: z.string().min(1),
    role_on_project: z.string().min(1).optional().nullable(),
    percentage: z.number().min(0).max(200).optional(),
    fixed_hours: z.string().refine(validFixedHours).optional(),
    start_date: strictIsoDateSchema,
    end_date: strictIsoDateSchema,
    billable: z.boolean().default(true),
    status: z.enum(['Active', 'Paused', 'Completed']).default('Active'),
    comments: z.string().optional().nullable(),
  }).refine(v=>(v.percentage===undefined)!==(v.fixed_hours===undefined),'Choose one assignment quantity.');
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  if (parsed.data.end_date < parsed.data.start_date) {
    res.status(422).json({ error: 'Allocation end date cannot be before start date' });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query('begin');
    await lockWorkPolicy(client,req);
    const employee = (await client.query('select * from employees where id = $1 and organization_id = $2 and legal_entity_id = $3', [parsed.data.employee_id, req.organizationScope.organizationId, req.organizationScope.legalEntityId])).rows[0];
    if (!employee) {
      await client.query('rollback');
      res.status(422).json({ error: 'Allocation must reference an active employee' });
      return;
    }
    const project = (await client.query('select * from projects where id = $1 and organization_id = $2 and legal_entity_id = $3', [parsed.data.project_id, req.organizationScope.organizationId, req.organizationScope.legalEntityId])).rows[0];
    if (!project) {
      await client.query('rollback');
      res.status(422).json({ error: 'Allocation must reference an active or proposed project' });
      return;
    }
    await validateAssignmentPolicy(client,req,parsed.data);
    if (req.user.activeRole === 'ProjectManager' && project.manager_id !== req.user.employeeRecordId && project.manager_id !== req.user.employeeId) {
      await client.query('rollback');
      res.status(403).json({ error: 'Project managers can allocate only on their own projects' });
      return;
    }
    if (req.user.activeRole === 'CountryDirector') {
      const scoped = (await client.query(`
        select 1
        from employee_country_director_map
        where employee_id = $1 and country_director_id = $2
        union
        select 1
        from employees
        where id = $1 and primary_country_director_id = $2
        limit 1
      `, [parsed.data.employee_id, req.user.countryDirectorId])).rows[0];
      if (!scoped) {
        await client.query('rollback');
        res.status(403).json({ error: 'Country Directors can allocate only scoped employees' });
        return;
      }
    }

    const percentage=parsed.data.fixed_hours===undefined ? String(parsed.data.percentage)
      : await assignmentPlannedPercentage(client,req,employee.id,{quantityUnit:'hours',quantityExact:parsed.data.fixed_hours,startsOn:parsed.data.start_date,endsOn:parsed.data.end_date},buildEmployeeScopeWhere);
    const blockOverAllocation = await getSetting('blockOverAllocation', false);
    if (blockOverAllocation && parsed.data.status === 'Active') {
      await client.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [parsed.data.employee_id]);
      const loadResult = await client.query(`
        select coalesce(sum(percentage), 0) as total
        from project_allocations
        where employee_id = $1
          and organization_id = $5 and legal_entity_id = $6
          and status = 'Active'
          and id <> coalesce($2, '')
          and daterange(start_date, end_date, '[]') && daterange($3::date, $4::date, '[]')
      `, [parsed.data.employee_id, parsed.data.id || null, parsed.data.start_date, parsed.data.end_date, req.organizationScope.organizationId, req.organizationScope.legalEntityId]);
      const total = sumHours([loadResult.rows[0].total,percentage]);
      if (compareHours(total,'100')>0) {
        await client.query('rollback');
        res.status(422).json({ error: `Allocation would exceed 100% for overlapping dates (${total}%)` });
        return;
      }
    }

    const previousResult = parsed.data.id
      ? await client.query('select *,start_date::text,end_date::text from project_allocations where id = $1 and organization_id = $2 and legal_entity_id = $3 for update', [parsed.data.id, req.organizationScope.organizationId, req.organizationScope.legalEntityId])
      : null;
    const previous = previousResult?.rows[0] ?? null;
    // A percentage-only insert also works before migration 133. An upsert on the
    // current schema must clear a prior fixed total when switching to percentage.
    const writeFixedHours = parsed.data.fixed_hours !== undefined || previousResult?.fields.some(field => field.name === 'fixed_hours');
    if(previous) await assertWorkActorScope(client,req,previous.employee_id,previous.project_id,{assignment:true});
    const allocationIdExistsOutsideScope = parsed.data.id && !previous
      ? (await client.query('select 1 from project_allocations where id = $1', [parsed.data.id])).rowCount > 0
      : false;
    if (allocationIdExistsOutsideScope) {
      await client.query('rollback');
      res.status(404).json({ error: 'Allocation not found in the authorized organization and legal entity' });
      return;
    }
    await setAssignmentVersionContext(client,req,{employeeId:employee.id,projectId:project.id});
    const result = await client.query(`
      insert into project_allocations (id, employee_id, project_id, role_on_project, percentage, start_date, end_date, billable, status, comments, organization_id, legal_entity_id${writeFixedHours ? ', fixed_hours' : ''})
      values (coalesce($1, 'a-' || gen_random_uuid()::text), $2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12${writeFixedHours ? ',$13' : ''})
      on conflict (id) do update set
        employee_id = excluded.employee_id,
        project_id = excluded.project_id,
        role_on_project = excluded.role_on_project,
        percentage = excluded.percentage,
        ${writeFixedHours ? 'fixed_hours = excluded.fixed_hours,' : ''}
        start_date = excluded.start_date,
        end_date = excluded.end_date,
        billable = excluded.billable,
        status = excluded.status,
        comments = excluded.comments,
        updated_at = now()
      where project_allocations.organization_id = excluded.organization_id
        and project_allocations.legal_entity_id = excluded.legal_entity_id
      returning *,start_date::text,end_date::text
    `, [
      parsed.data.id || null,
      parsed.data.employee_id,
      parsed.data.project_id,
      parsed.data.role_on_project || null,
      percentage,
      parsed.data.start_date,
      parsed.data.end_date,
      parsed.data.billable,
      parsed.data.status,
      parsed.data.comments || null,
      req.organizationScope.organizationId, req.organizationScope.legalEntityId, ...(writeFixedHours ? [parsed.data.fixed_hours ?? null] : []),
    ]);
    if (result.rowCount === 0) {
      await client.query('rollback');
      res.status(404).json({ error: 'Allocation not found in the authorized organization and legal entity' });
      return;
    }
    await audit(client, req, {
      module: 'Allocations',
      action: previous ? 'Update Allocation' : 'Create Allocation',
      entityType: 'Allocation',
      entityId: result.rows[0].id,
      oldValue: previous,
      newValue: result.rows[0],
      details: `${previous ? 'Updated' : 'Created'} allocation for ${employee.employee_id} on ${project.project_code}`,
    });
    await recordAllocationChangeApproval(client, req, {
      action: previous ? 'Update' : 'Create',
      allocation: result.rows[0],
      previous,
      employee,
      project,
    });
    const overlapEvidence=await retainedOverlapEvidence(client,req,result.rows[0].id);
    await client.query('commit');
    res.json({...result.rows[0],...(overlapEvidence?.checks.length?{assignment_overlap_evidence:overlapEvidence}:{})});
  } catch (error) {
    await client.query('rollback');
    if (workPolicyError(res,error)) return;
    if(error.statusCode){res.status(error.statusCode).json({error:error.message,code:error.code});return;}
    console.error(error);
    res.status(500).json({ error: 'Allocation save failed' });
  } finally {
    client.release();
  }
});

app.delete('/api/allocations/:id', requireDatabase, requireAuth, requirePermission('allocations.manage'), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await lockWorkPolicy(client,req);
    const previous = (await client.query('select *,start_date::text,end_date::text from project_allocations where id = $1 and organization_id = $2 and legal_entity_id = $3 for update', [req.params.id, req.organizationScope.organizationId, req.organizationScope.legalEntityId])).rows[0];
    if (!previous) {
      await client.query('rollback');
      res.status(404).json({ error: 'Allocation not found' });
      return;
    }
    if (req.user.activeRole === 'ProjectManager') {
      const managed = (await client.query('select 1 from projects where id = $1 and (manager_id = $2 or manager_id = $3)', [previous.project_id, req.user.employeeRecordId, req.user.employeeId])).rows[0];
      if (!managed) {
        await client.query('rollback');
        res.status(403).json({ error: 'Project managers can end only allocations on their own projects' });
        return;
      }
    }

    if (req.user.activeRole === 'CountryDirector') {
      const scoped = (await client.query(`
        select 1
        from employees e
        left join employee_country_director_map ecdm on ecdm.employee_id = e.id
        where e.id = $1 and (e.primary_country_director_id = $2 or ecdm.country_director_id = $2)
        limit 1
      `, [previous.employee_id, req.user.countryDirectorId])).rows[0];
      if (!scoped) {
        await client.query('rollback');
        res.status(403).json({ error: 'Country Directors can end only scoped employee allocations' });
        return;
      }
    }
    await lockWorkPolicy(client,req,[previous.employee_id]);
    await assertWorkActorScope(client,req,previous.employee_id,previous.project_id,{assignment:true});
    await setAssignmentVersionContext(client,req,{employeeId:previous.employee_id,projectId:previous.project_id,operation:'End'});
    const result = await client.query(`
      update project_allocations
      set status = 'Completed',
        end_date = greatest(start_date,least(end_date,(now() at time zone 'UTC')::date)),
        updated_at = now()
      where id = $1 and organization_id = $2 and legal_entity_id = $3
      returning *,start_date::text,end_date::text
    `, [req.params.id, req.organizationScope.organizationId, req.organizationScope.legalEntityId]);
    await audit(client, req, {
      module: 'Allocations',
      action: 'End Allocation',
      entityType: 'Allocation',
      entityId: req.params.id,
      oldValue: previous,
      newValue: result.rows[0],
      details: 'Soft-ended allocation',
    });
    const employee = (await client.query('select * from employees where id = $1', [result.rows[0].employee_id])).rows[0];
    const project = (await client.query('select * from projects where id = $1', [result.rows[0].project_id])).rows[0];
    await recordAllocationChangeApproval(client, req, {
      action: 'End',
      allocation: result.rows[0],
      previous,
      employee,
      project,
    });
    await client.query('commit');
    res.json(result.rows[0]);
  } catch (error) {
    await client.query('rollback');
    if (workPolicyError(res,error)) return;
    console.error(error);
    res.status(500).json({ error: 'Allocation end failed' });
  } finally {
    client.release();
  }
});
app.get('/api/v1/timesheets/overview', requireDatabase, requireAuth, requirePermission('timesheets.submit'),
  authorizeDirectReportReview, createTimesheetOverviewHandler(run));

app.get('/api/timesheets', requireDatabase, requireAuth, requirePermission('timesheets.submit'),
  authorizeDirectReportReview, createTimesheetListHandler(run));
app.get('/api/v1/timesheets/approval-desk', requireDatabase, requireAuth, requirePermission('timesheets.submit'),
  createTimesheetApprovalDeskHandler(run, isStrictIsoDate));
app.post('/api/v1/timesheets/approval-desk', requireDatabase, requireAuth,
  requirePermission('timesheets.submit'), requireApprovalDeskAccess, requirePermission('employees.view'),
  requirePermission('projects.view'), createApprovalPageHandler(run, isStrictIsoDate, employeeDirectoryScope));
app.post('/api/v1/timesheets/approval-desk/export', requireDatabase, requireAuth,
  requirePermission('timesheets.submit'), requireApprovalDeskAccess, requirePermission('employees.view'),
  requirePermission('projects.view'), requirePermission('reports.export'),
  timesheetApprovalExport({
    pool:reportExportPool, audit, employeeDirectoryScope,
    logError:error => console.error('Timesheet approval export failed',error?.code ?? 'UNKNOWN'),
    commandSchema:z.object({
      status:z.enum(approvalDeskStatuses),
      week:strictIsoDateSchema.nullable(),
      workerSearch:z.string(),
      projectSearch:z.string(),
      timesheetIds:z.array(z.string().uuid().transform(id=>id.toLowerCase()))
        .refine(ids=>new Set(ids).size===ids.length),
      expectedDigest:z.string().regex(/^[a-f0-9]{64}$/),
    }).strict(),
  }));
app.post('/api/timesheets', requireDatabase, requireAuth, requirePermission('timesheets.submit'), async (req, res) => {
  const entrySchema = z.object({
    id: z.string().optional(),
    project_id: z.string().optional().nullable(),
    work_type: z.enum(['Project Work', 'Client Misc Task', 'Non-client Work']),
    client_name: z.string().optional().nullable(),
    category: z.string().optional().nullable(),
    category_code:categoryCodeInput,
    work_date: strictIsoDateSchema,
    hours: captureHoursInput,
    remark: z.string().optional().nullable(),
    evidence_url: evidenceUrlInput,
    work_reference: workReferenceInput,
    source_identity:workSourceIdentityInput,
    billable: z.boolean().default(true),
  });
  const schema = z.object({
    employee_id: z.string().min(1),
    week_ending: strictIsoDateSchema,
    status: z.enum(['Draft', 'Submitted']).default('Draft'),
    rejection_reason: z.string().optional().nullable(),
    entries: z.array(entrySchema).min(1).max(100),
    ...captureModeWriteFields,
  }).superRefine(refineCaptureModeWrite);
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  if ((parsed.data.status === 'Submitted' && isAfterToday(parsed.data.week_ending)) || parsed.data.entries.some(entry => isAfterToday(entry.work_date))) {
    res.status(422).json({ error: 'Future work dates cannot be saved; Submitted headers must also end no later than today' });
    return;
  }
  const outOfWeekEntry = parsed.data.entries.find(entry => !isWorkDateInsideWeek(entry.work_date, parsed.data.week_ending));
  if (outOfWeekEntry) {
    res.status(422).json({
      error: `Entry work date ${outOfWeekEntry.work_date} must fall within the seven-day period ending ${parsed.data.week_ending}`,
    });
    return;
  }
  const invalidProjectEntry = parsed.data.entries.find(entry => entry.work_type === 'Project Work' && !entry.project_id);
  if (invalidProjectEntry) {
    res.status(422).json({ error: 'Project Work entries require a project' });
    return;
  }
  const invalidClientEntry = parsed.data.entries.find(entry => entry.work_type === 'Client Misc Task' && !entry.client_name);
  if (invalidClientEntry) {
    res.status(422).json({ error: 'Client Misc Task entries require a client name' });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query('begin');
    await lockWorkPolicy(client,req);
    await assertReportingPeriodAllows(client, {
      organizationId: req.organizationScope.organizationId,
      legalEntityId: req.organizationScope.legalEntityId,
      relevantDates: [parsed.data.week_ending, ...parsed.data.entries.map(entry => entry.work_date)],
      operation: REPORTING_PERIOD_OPERATIONS.CONTENT,
    });
    const employee = (await client.query('select * from employees where id = $1 and organization_id = $2 and legal_entity_id = $3', [parsed.data.employee_id, req.organizationScope.organizationId, req.organizationScope.legalEntityId])).rows[0];
    if (!employee) {
      await client.query('rollback');
      res.status(422).json({ error: 'Timesheet must reference an active employee' });
      return;
    }
    const writeScopeParams = [employee.id];
    const inWriteScope = (await client.query(`
      select 1 from employees e where e.id = $1 and ${buildEmployeeScopeWhere(req, writeScopeParams, 'e')} limit 1
    `, writeScopeParams)).rows[0];
    if (!inWriteScope) {
      await client.query('rollback');
      res.status(403).json({ error: 'Timesheet is outside active-role data scope' });
      return;
    }

    const policyEntries=await validateWorkEntries(client,req,employee.id,parsed.data.entries);
    const previous = (await client.query('select * from timesheets where organization_id = $1 and legal_entity_id = $2 and employee_id = $3 and week_ending = $4 for update', [req.organizationScope.organizationId, req.organizationScope.legalEntityId, parsed.data.employee_id, parsed.data.week_ending])).rows[0];
    await assertCaptureModeWrite(client,req,parsed.data,previous);
    assertTimesheetEditable(previous);
    const previousEntries = await readWorkEntryAudit(client, previous?.id);
    const evidenceEntries=await applyWorkCategories(client,req,employee.id,await resolveWorkEntryMetadataReplacement(client,previous?.id,policyEntries));
    await assertCaptureReplacementPeriods(client,req,previous?.id);
    parsed.data.entries=await validateCapturePolicy(client,req,employee.id,evidenceEntries,{replacementTimesheetId:previous?.id});
    await validateWorkSourceReplacement(client,req,employee.id,parsed.data.week_ending,parsed.data.entries,previous?.id||null);
    const totalHours=sumHours(parsed.data.entries.map(entry=>entry.hours));
    const billableHours=sumHours(parsed.data.entries.filter(entry=>entry.billable).map(entry=>entry.hours));
    const timesheetResult = await client.query(`
      insert into timesheets (employee_id, week_ending, status, total_hours, billable_hours, rejection_reason, submitted_at, organization_id, legal_entity_id)
      values ($1,$2,case when $3::text in ('Draft','Submitted') then 'Draft' end,$4,$5,$6, null,$7,$8)
      on conflict (organization_id, employee_id, week_ending) do update set
        status = excluded.status,
        total_hours = excluded.total_hours,
        billable_hours = excluded.billable_hours,
        rejection_reason = excluded.rejection_reason,
        submitted_at = case when excluded.status = 'Submitted' then coalesce(timesheets.submitted_at, now()) else timesheets.submitted_at end,
        updated_at = now()
      returning *,week_ending::text
    `, [
      parsed.data.employee_id,
      parsed.data.week_ending,
      parsed.data.status,
      totalHours,
      billableHours,
      parsed.data.rejection_reason || null,
      req.organizationScope.organizationId, req.organizationScope.legalEntityId,
    ]);
    let timesheet = timesheetResult.rows[0];
    await client.query('delete from timesheet_entries where timesheet_id = $1', [timesheet.id]);
    const savedEntries=[];
    for (const entry of parsed.data.entries) {
      const inserted=await client.query(`
        insert into timesheet_entries (timesheet_id, project_id, work_type, client_name, category, work_date, hours, remark, billable, evidence_url, work_reference, source_identity,category_code,category_reference)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14::jsonb) returning *,work_date::text
      `, [
        timesheet.id,
        entry.project_id || null,
        entry.work_type,
        entry.client_name || null,
        entry.category || null,
        entry.work_date,
        canonicalHours(entry.hours),
        entry.remark || null,
        entry.billable,
        entry.evidence_url,
        entry.work_reference,entry.source_identity?JSON.stringify(entry.source_identity):null,entry.category_code,entry.category_reference?JSON.stringify(entry.category_reference):null,
      ]);
      savedEntries.push({...inserted.rows[0],policy:entry.policy,capturePolicyReference:entry.capturePolicyReference});
    }
    const savedEntryAudit = workEntryAudit(savedEntries);
    let workAssurance=null;
    if(parsed.data.status==='Submitted'){
      timesheet=(await client.query("update timesheets set status='Submitted',submitted_at=now(),updated_at=now() where id=$1 returning *,week_ending::text",[timesheet.id])).rows[0];
      workAssurance=await retainWorkSubmission(client,req,timesheet,savedEntries,'Web');
    }
    if (parsed.data.status === 'Submitted') {
      await upsertApprovalRecord(client, req, {
        entityType: 'Timesheet',
        entityId: String(timesheet.id),
        subjectEmployeeId: employee.id,
        requesterId: employee.id,
        requesterName: employee.name,
        status: 'Pending',
        source: 'Web',
        dueAt: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString(),
      });
    }
    await audit(client, req, {
      module: 'Timesheets',
      action: previous ? 'Update Timesheet' : 'Create Timesheet',
      entityType: 'Timesheet',
      entityId: String(timesheet.id),
      oldValue: previous ? {...previous, ...previousEntries} : null,
      newValue: {...timesheet, ...savedEntryAudit},
      details: `${previous ? 'Updated' : 'Created'} ${parsed.data.status} timesheet for ${employee.employee_id}, week ending ${parsed.data.week_ending}`,
      reason: parsed.data.rejection_reason || null,
    });
    const writeToken=(await client.query('select work_capture_write_token($1) token',[timesheet.id])).rows[0].token;
    const captureWarnings=(await client.query("select coalesce(work_capture_overtime_warnings(array[$1::uuid])->$1::text,'[]'::jsonb) warnings",[timesheet.id])).rows[0].warnings;
    await client.query('commit');
    res.json({ ...timesheet, capture_warnings:captureWarnings, write_token:writeToken, work_assurance:workAssurance, duplicate_entry_check:savedEntryAudit.duplicateEntryCheck, entries:parsed.data.entries.map(({policy,capturePolicyReference,...entry})=>categoryEntryProjection(entry)) });
  } catch (error) {
    await client.query('rollback');
    if (sendReportingPeriodError(res, error)) return;
    if (workPolicyError(res,error)) return;
    console.error(error);
    res.status(500).json({ error: 'Timesheet save failed' });
  } finally {
    client.release();
  }
});

app.patch('/api/timesheets/:id/status', requireDatabase, requireAuth, requirePermission('timesheets.approve'), async (req, res) => {
  const schema = z.object({
    status: z.enum(['Approved', 'Rejected']),
    reason: z.string().optional(),
    expected_write_token: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  if (parsed.data.status === 'Rejected' && !parsed.data.reason?.trim()) {
    res.status(422).json({ error: 'Rejected timesheets require a rejection reason' });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query('begin');
    await lockWorkPolicy(client,req);
    const previous = (await client.query('select t.*,t.week_ending::text from timesheets t join employees e on e.id=t.employee_id where t.id=$1 and t.organization_id=$2 and t.legal_entity_id=$3 and e.legal_entity_id=$3 for update', [req.params.id,req.organizationScope.organizationId,req.organizationScope.legalEntityId])).rows[0];
    if (!previous) {
      await client.query('rollback');
      res.status(404).json({ error: 'Timesheet not found' });
      return;
    }
    await assertReportingPeriodAllows(client, {
      organizationId: previous.organization_id,
      legalEntityId: previous.legal_entity_id,
      relevantDate: previous.week_ending,
      operation: REPORTING_PERIOD_OPERATIONS.DECISION,
    });
    if (previous.status !== 'Submitted') {
      await client.query('rollback');
      res.status(422).json({ error: 'Only submitted timesheets can be approved or rejected' });
      return;
    }

    if (req.user.activeRole === 'CountryDirector') {
      const scoped = (await client.query(`
        select 1
        from employees e
        left join employee_country_director_map ecdm on ecdm.employee_id = e.id
        where e.id = $1
          and (e.primary_country_director_id = $2 or ecdm.country_director_id = $2)
        limit 1
      `, [previous.employee_id, req.user.countryDirectorId])).rows[0];
      if (!scoped) {
        await client.query('rollback');
        res.status(403).json({ error: 'Country Directors can approve only scoped employee timesheets' });
        return;
      }
    }

    if (req.user.activeRole === 'ProjectManager') {
      const managed = (await client.query(`
        select 1
        from timesheet_entries te
        join projects p on p.id = te.project_id
        where te.timesheet_id = $1
          and (p.manager_id = $2 or p.manager_id = $3)
        limit 1
      `, [req.params.id, req.user.employeeRecordId, req.user.employeeId])).rows[0];
      if (!managed) {
        await client.query('rollback');
        res.status(403).json({ error: 'Project Managers can approve only timesheets containing their projects' });
        return;
      }
    }

    if (req.user.activeRole === 'TeamLead') {
      const directReport = (await client.query(`
        select 1 from employees
        where id = $1 and (reporting_manager_id = $2 or reporting_manager_id = $3)
        limit 1
      `, [previous.employee_id, req.user.employeeRecordId, req.user.employeeId])).rows[0];
      if (!directReport) {
        await client.query('rollback');
        res.status(403).json({ error: 'Team Leads can approve only direct-report timesheets' });
        return;
      }
    }

    await assertLegacyWorkApproval(client,req,previous.id);
    await assertWorkDecisionAllowed(client,req,previous);
    await assertReviewedWorkVersion(client,previous.id,parsed.data.expected_write_token);
    const saved = await applyTimesheetDecision(client, req, previous, parsed.data.status, parsed.data.reason, 'Web');
    await decideApprovalRecord(client, req, {
      entityType: 'Timesheet',
      entityId: req.params.id,
      status: parsed.data.status,
      comments: parsed.data.reason || null,
    });
    await client.query('commit');
    res.json(saved);
  } catch (error) {
    await client.query('rollback');
    if (sendReportingPeriodError(res, error)) return;
    if (workPolicyError(res,error)) return;
    console.error(error);
    res.status(500).json({ error: 'Timesheet status update failed' });
  } finally {
    client.release();
  }
});

const refreshLeaveBalancesForEmployee = async (client, employeeId, year) => {
  await client.query(`
    update leave_balances lb
    set
      used_days = coalesce((
        select sum(lr.total_days)
        from leave_requests lr
        where lr.employee_id = lb.employee_id
          and lr.leave_type_id = lb.leave_type_id
          and extract(year from lr.start_date)::int = lb.balance_year
          and lr.status = 'Approved'
      ), 0),
      pending_days = coalesce((
        select sum(lr.total_days)
        from leave_requests lr
        where lr.employee_id = lb.employee_id
          and lr.leave_type_id = lb.leave_type_id
          and extract(year from lr.start_date)::int = lb.balance_year
          and lr.status = 'Submitted'
      ), 0),
      available_days = greatest(0,
        lb.opening_days + lb.accrued_days + lb.adjusted_days
        - coalesce((
          select sum(lr.total_days)
          from leave_requests lr
          where lr.employee_id = lb.employee_id
            and lr.leave_type_id = lb.leave_type_id
            and extract(year from lr.start_date)::int = lb.balance_year
            and lr.status = 'Approved'
        ), 0)
        - coalesce((
          select sum(lr.total_days)
          from leave_requests lr
          where lr.employee_id = lb.employee_id
            and lr.leave_type_id = lb.leave_type_id
            and extract(year from lr.start_date)::int = lb.balance_year
            and lr.status = 'Submitted'
        ), 0)
      ),
      updated_at = now()
    where lb.employee_id = $1
      and lb.balance_year = $2
  `, [employeeId, year]);
};

const leaveValidationError = (message, status = 422) => Object.assign(new Error(message), { status });

const getLeaveYear = (dateValue) => Number(toIsoDate(dateValue).slice(0, 4));

const calculateAccruedLeaveDays = (policy, asOfDate) => {
  const annualAllowance = Number(policy?.annual_allowance_days || 0);
  const method = String(policy?.accrual_method || 'Annual').toLowerCase();
  if (method.includes('month') || method.includes('prorat')) {
    const month = new Date(`${asOfDate}T00:00:00`).getMonth() + 1;
    return round1((annualAllowance * month) / 12);
  }
  if (method.includes('manual')) return 0;
  return round1(annualAllowance);
};

const getPolicyLeaveTypeIds = async (client, policyId) => {
  if (!policyId) return [];
  const result = await client.query('select leave_type_id from leave_policy_types where policy_id = $1', [policyId]);
  return result.rows.map(row => row.leave_type_id);
};

const findLeavePolicyForEmployee = async (client, employee) => {
  if (employee.leave_policy_id) {
    const explicit = (await client.query('select * from leave_policies where id = $1 and status = $2', [employee.leave_policy_id, 'Active'])).rows[0];
    if (explicit) return explicit;
  }
  const scoped = (await client.query(`
    select *
    from leave_policies
    where status = 'Active' and lower(country) = lower($1)
    order by updated_at desc nulls last, created_at desc nulls last
    limit 1
  `, [employee.country || 'Global'])).rows[0];
  if (scoped) return scoped;
  return (await client.query(`
    select *
    from leave_policies
    where status = 'Active' and lower(country) = 'global'
    order by updated_at desc nulls last, created_at desc nulls last
    limit 1
  `)).rows[0] || null;
};

const ensureLeaveBalanceForRequest = async (client, employee, leaveTypeId, year, asOfDate, requestedDays = 0, reservedDays = 0) => {
  const leaveType = (await client.query('select * from leave_types where id = $1 and active = true', [leaveTypeId])).rows[0];
  if (!leaveType) throw leaveValidationError('Leave request must reference an active leave type');

  const policy = await findLeavePolicyForEmployee(client, employee);
  if (!policy && leaveType.paid) {
    throw leaveValidationError('Paid leave requires an active leave policy for this employee');
  }

  const policyLeaveTypeIds = await getPolicyLeaveTypeIds(client, policy?.id);
  if (policy && policyLeaveTypeIds.length > 0 && !policyLeaveTypeIds.includes(leaveTypeId)) {
    throw leaveValidationError('Selected leave type is not enabled in the employee leave policy');
  }

  if (!leaveType.paid) return { leaveType, policy, balance: null };

  const accruedDays = calculateAccruedLeaveDays(policy, asOfDate);
  const currentBalance = (await client.query(`
    select *
    from leave_balances
    where employee_id = $1 and leave_type_id = $2 and balance_year = $3
    for update
  `, [employee.id, leaveTypeId, year])).rows[0];

  if (!currentBalance) {
    await client.query(`
      insert into leave_balances (id, employee_id, leave_type_id, policy_id, balance_year, opening_days, accrued_days, used_days, adjusted_days, pending_days, available_days)
      values ('leave-balance-' || gen_random_uuid()::text, $1, $2, $3, $4, 0, $5, 0, 0, 0, $5)
    `, [employee.id, leaveTypeId, policy.id, year, accruedDays]);
  } else if (policy?.id || accruedDays > Number(currentBalance.accrued_days || 0)) {
    await client.query(`
      update leave_balances
      set policy_id = coalesce($4, policy_id),
        accrued_days = greatest(accrued_days, $5),
        updated_at = now()
      where employee_id = $1 and leave_type_id = $2 and balance_year = $3
    `, [employee.id, leaveTypeId, year, policy?.id || null, accruedDays]);
  }

  await refreshLeaveBalancesForEmployee(client, employee.id, year);
  const {available_for_request: available, sufficient, ...balance} = (await client.query(`
    select target_balance.*, available_for_request >= $5::numeric as sufficient
    from (
      select leave_balances.*,
        greatest(0, opening_days + accrued_days + adjusted_days - used_days - pending_days + $4::numeric) as available_for_request
      from leave_balances
      where employee_id = $1 and leave_type_id = $2 and balance_year = $3
    ) as target_balance
  `, [employee.id, leaveTypeId, year, reservedDays, requestedDays])).rows[0];
  if (!sufficient) throw leaveValidationError(`Insufficient leave balance. Available: ${available} day(s), requested: ${requestedDays} day(s)`);
  return { leaveType, policy, balance };
};

const requireModuleRelease = module => async (req,res,next) => {
  try {
    if (await moduleReleased(pool,req.organizationScope.organizationId,module)) return next();
    return res.status(403).json({error:`${module} is disabled for this organization and environment`,code:'MODULE_DISABLED'});
  } catch (error) {
    return next(error);
  }
};

app.use('/api', createLeaveRouter({
  requireLeaveRelease:requireModuleRelease('leave'),
  pool,
  run,
  requireDatabase,
  requireAuth,
  requirePermission,
  buildEmployeeScopeWhere,
  audit,
  getLeaveYear,
  ensureLeaveBalanceForRequest,
  refreshLeaveBalancesForEmployee,
  upsertApprovalRecord,
  decideApprovalRecord,
  fetchUserAuthRowByWhere,
  getEffectivePermissionsForUser,
}));

app.use('/api', createAvailabilityReportRouter({
  run,
  requireDatabase,
  requireAuth,
  requirePermission,
  buildEmployeeScopeWhere,
}));

const buildApprovalScopeWhere = (req, params) => legacyApprovalScope(req, params, {isGlobalRole, buildEmployeeScopeWhere});

const workApprovalOptions={getSetting,buildProjectScopeWhere,fetchUserAuthRowByWhere,getEffectivePermissionsForUser,buildEmployeeScopeWhere,audit,assertWorkDecisionAllowed,decideApprovalRecord,upsertApprovalRecord,getLeaveYear,ensureLeaveBalanceForRequest,refreshLeaveBalancesForEmployee};

const approvalSelect = `
  select ar.*, e.name as subject_employee_name
  from approval_records ar
  left join employees e on e.id = ar.subject_employee_id
`;

app.get('/api/approvals', requireDatabase, requireAuth, requirePermission('approvals.view'), async (req, res) => {
  const params = [];
  const where = buildApprovalScopeWhere(req, params);
  await run(res, `
    ${approvalSelect}
    where (${where}) and ar.entity_type not in ('CommercialCandidateApproval','TmBillingEligibilityApproval','InvoiceBatchApproval','MilestoneBillingEligibilityApproval')
    order by case when ar.status = 'Pending' then 0 else 1 end, ar.created_at desc
  `, params, rows => rows.map(currentApprovalRecord));
});

app.patch('/api/approvals/:id/status', requireDatabase, requireAuth, requirePermission('approvals.view'), async (req, res) => {
  const schema = z.object({
    status: z.enum(['Approved', 'Rejected', 'Cancelled']),
    comments: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  if (parsed.data.status === 'Rejected' && !parsed.data.comments?.trim()) {
    res.status(422).json({ error: 'Rejected approvals require comments' });
    return;
  }
  const client = await pool.connect();
  try {
    await client.query('begin');
    await lockWorkPolicy(client,req);
    const approval = (await client.query('select * from approval_records where id = $1 for update', [req.params.id])).rows[0];
    if (!approval || ['CommercialCandidateApproval','TmBillingEligibilityApproval','InvoiceBatchApproval','MilestoneBillingEligibilityApproval'].includes(approval.entity_type)) {
      await client.query('rollback');
      res.status(404).json({ error: 'Approval record not found' });
      return;
    }
    if (approval.status !== 'Pending') {
      await client.query('rollback');
      res.status(422).json({ error: 'Only pending approvals can be decided' });
      return;
    }

    const scopeParams = [approval.id];
    const scoped = (await client.query(`
      select e.name as subject_employee_name
      from approval_records ar join employees e on e.id=ar.subject_employee_id
      where ar.id = $1 and ${buildApprovalScopeWhere(req, scopeParams)}
      limit 1
    `, scopeParams)).rows[0];
    if (!scoped) {
      await client.query('rollback');
      res.status(403).json({ error: 'Approval is outside active-role data scope' });
      return;
    }
    approval.subject_employee_name = scoped.subject_employee_name;
    const actorEmployeeIds = new Set([req.user.employeeRecordId, req.user.employeeId].filter(Boolean).map(String));
    if (
      approval.entity_type !== 'LeaveRequest' && parsed.data.status !== 'Cancelled' &&
      (actorEmployeeIds.has(String(approval.requester_id)) || actorEmployeeIds.has(String(approval.subject_employee_id)))
    ) {
      await client.query('rollback');
      res.status(403).json({ error: 'Users cannot decide their own approval requests' });
      return;
    }

    if (approval.entity_type === 'Timesheet') {
      await assertLegacyWorkApproval(client,req,approval.entity_id);
      if(!req.user.permissions.includes('timesheets.approve')){await client.query('rollback');res.status(403).json({error:'Insufficient permission privileges'});return;}
      const previous = (await client.query('select *,week_ending::text from timesheets where id=$1 and organization_id=$2 and legal_entity_id=$3 for update', [approval.entity_id, req.organizationScope.organizationId, req.organizationScope.legalEntityId])).rows[0];
      if (!previous || previous.status !== 'Submitted') {
        await client.query('rollback');
        res.status(422).json({ error: 'Linked timesheet is not submitted' });
        return;
      }
      if (previous.employee_id !== approval.subject_employee_id) { await client.query('rollback'); res.status(409).json({error:'Approval does not match the timesheet worker'}); return; }
      const decisionParams = [approval.id];
      const decisionScope = legacyApprovalScope(req, decisionParams, {isGlobalRole, buildEmployeeScopeWhere, timesheetId:previous.id});
      if (!(await client.query(`select e.id from approval_records ar join employees e on e.id=ar.subject_employee_id where ar.id=$1 and ${decisionScope}`, decisionParams)).rowCount) {
        await client.query('rollback'); res.status(403).json({error:'Current timesheet decision authority is unavailable'}); return;
      }
      await assertReportingPeriodAllows(client, {
        organizationId: previous.organization_id,
        legalEntityId: previous.legal_entity_id,
        relevantDate: previous.week_ending,
        operation: REPORTING_PERIOD_OPERATIONS.DECISION,
      });
      await assertWorkDecisionAllowed(client,req,previous);
      await applyTimesheetDecision(client, req, previous, parsed.data.status, parsed.data.comments, 'Approval workspace');
    }

    if (approval.entity_type === 'LeaveRequest') {
      if (!await moduleReleased(client,req.organizationScope.organizationId,'leave')) {
        await client.query('rollback');
        return res.status(403).json({error:'Leave is disabled for this organization and environment',code:'MODULE_DISABLED'});
      }
      if (!req.user.permissions.includes('leave.approve')) { await client.query('rollback'); res.status(403).json({error:'Insufficient permission privileges'}); return; }
      await assertLegacyLeaveApproval(client,approval.entity_id);
      const previous = (await client.query('select *,start_date::text,end_date::text from leave_requests where id = $1 for update', [approval.entity_id])).rows[0];
      if (!previous || previous.status !== 'Submitted') {
        await client.query('rollback');
        res.status(422).json({ error: 'Linked leave request is not submitted' });
        return;
      }
      if (previous.employee_id !== approval.subject_employee_id) { await client.query('rollback'); res.status(409).json({error:'Approval does not match the leave worker'}); return; }
      await assertIndependentLeaveDecision(client, req, previous, buildEmployeeScopeWhere, {
        getEffectivePermissions:getEffectivePermissionsForUser, cancellation:parsed.data.status === 'Cancelled',
      });
      await assertCalendarLeaveDecision(client,req,previous,parsed.data.status,buildEmployeeScopeWhere);
      await applyLeaveApprovalDecision(client, req, previous, parsed.data.status, parsed.data.comments || null, audit);
      await refreshLeaveBalancesForEmployee(client, previous.employee_id, getLeaveYear(previous.start_date));
    }

    const nextApproval = await decideApprovalRecord(client, req, {
      entityType: approval.entity_type,
      entityId: approval.entity_id,
      status: parsed.data.status,
      comments: parsed.data.comments || null,
    });
    await audit(client, req, {
      module: 'Approvals',
      action: `${parsed.data.status} Approval`,
      entityType: 'ApprovalRecord',
      entityId: req.params.id,
      oldValue: approval,
      newValue: nextApproval,
      details: `${parsed.data.status} ${approval.entity_type} approval ${req.params.id}`,
      reason: parsed.data.comments,
    });
    await client.query('commit');
    res.json(nextApproval);
  } catch (error) {
    await client.query('rollback');
    if (sendReportingPeriodError(res, error)) return;
    if (workPolicyError(res,error)) return;
    if (sendLeaveDecisionError(res,error)) return;
    if (calendarLeaveError(res,error)) return;
    console.error(error);
    res.status(500).json({ error: 'Approval status update failed' });
  } finally {
    client.release();
  }
});

registerLegacyDelegationRoutes({app, pool, run, requireDatabase, requireAuth, requirePermission, isGlobalRole, audit});

app.get('/api/reports/approval-sla', requireDatabase, requireAuth, requirePermission('approvals.view'), async (req, res) => {
  const params = [];
  const where = buildApprovalScopeWhere(req, params);
  try {
    const rows = (await pool.query(`
      ${approvalSelect}
      where ${where}
      order by ar.created_at desc
    `, params)).rows.map(currentApprovalRecord);
    const pending = rows.filter(row => row.status === 'Pending');
    const now = Date.now();
    const ages = pending.map(row => Math.max(0, (now - new Date(row.created_at).getTime()) / 36e5));
    res.json({
      generatedAt: new Date().toISOString(),
      pendingCount: pending.length,
      overdueCount: pending.filter(row => row.due_at && new Date(row.due_at).getTime() < now).length,
      averageAgeHours: ages.length ? round1(ages.reduce((sum, age) => sum + age, 0) / ages.length) : 0,
      rows,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Approval SLA report failed' });
  }
});

const notificationRouter = createNotificationRouter({
  requireNotificationRelease:requireModuleRelease('notifications'),
  pool,
  run,
  requireDatabase,
  requireAuth,
  requirePermission,
  buildEmployeeScopeWhere,
  audit,
  sendNotification,
  providers:notificationProviders,
  getEffectivePermissionsForUser,
});
app.use('/api', notificationRouter);

const logIntegrationEvent = async (client, {
  provider,
  eventType,
  entityType = null,
  entityId = null,
  status = 'Success',
  requestPayload = null,
  responsePayload = null,
  organizationScope = null,
}) => {
  const result = await client.query(`
    insert into integration_event_logs (provider, event_type, entity_type, entity_id, status, request_payload, response_payload, organization_id, legal_entity_id)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
    returning *
  `, [provider, eventType, entityType, entityId, status,
    requestPayload ? JSON.stringify(requestPayload) : null,
    responsePayload ? JSON.stringify(responsePayload) : null,
    organizationScope?.organizationId || null,
    organizationScope?.legalEntityId || null,
  ]);
  return result.rows[0];
};

const isTeamsActionEntityInScope = async (client, req, entityType, entityId) => {
  if (entityType === 'PortalLink') return true;

  if (entityType === 'ApprovalRecord') {
    const params = [entityId];
    const where = buildApprovalScopeWhere(req, params);
    const result = await client.query(`
      ${approvalSelect}
      where ar.id = $1 and ${where}
      limit 1
    `, params);
    return Boolean(result.rows[0]);
  }

  if (entityType === 'LeaveRequest') {
    const params = [entityId];
    const where = buildEmployeeScopeWhere(req, params, 'e');
    const result = await client.query(`
      select 1
      from leave_requests lr
      join employees e on e.id = lr.employee_id
      where lr.id = $1 and ${where}
      limit 1
    `, params);
    return Boolean(result.rows[0]);
  }

  if (entityType === 'Timesheet') {
    const params = [entityId];
    const where = buildEmployeeScopeWhere(req, params, 'e');
    const result = await client.query(`
      select 1
      from timesheets t
      join employees e on e.id = t.employee_id
      where t.id = $1 and ${where}
      limit 1
    `, params);
    return Boolean(result.rows[0]);
  }

  return false;
};

app.get('/api/integrations/identity-links', requireDatabase, requireAuth, requirePermission('integrations.identity'), requireModuleRelease('entra'), (req, res) => {
  run(res, `
    select ipl.*, e.name as employee_name
    from identity_provider_links ipl
    join employees e on e.id = ipl.employee_id
    where e.organization_id = $1 and e.legal_entity_id = $2
    order by e.name, ipl.provider
  `, [req.organizationScope.organizationId, req.organizationScope.legalEntityId]);
});

app.post('/api/integrations/identity-links', requireDatabase, requireAuth, requirePermission('integrations.identity'), requireModuleRelease('entra'), async (req, res) => {
  const schema = z.object({
    id: z.string().optional(),
    employee_id: z.string().min(1),
    provider: z.enum(['local', 'entra']).default('entra'),
    provider_subject: z.string().min(1),
    provider_upn: z.string().optional().nullable(),
    status: z.enum(['Linked', 'Pending', 'Disabled']).default('Linked'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const client = await pool.connect();
  try {
    await client.query('begin');
    const employee = (await client.query(
      'select id from employees where id = $1 and organization_id = $2 and legal_entity_id = $3 for update',
      [parsed.data.employee_id, req.organizationScope.organizationId, req.organizationScope.legalEntityId]
    )).rows[0];
    if (!employee) {
      await client.query('rollback');
      res.status(404).json({ error: 'Employee not found' });
      return;
    }
    await assertSecurityAdministrator(client, req, getEffectivePermissionsForUser);
    const previous = (await client.query(
      `select ipl.* from identity_provider_links ipl
       join employees e on e.id = ipl.employee_id
       where ipl.employee_id = $1 and ipl.provider = $2
         and e.organization_id = $3 and e.legal_entity_id = $4
       for update`,
      [employee.id, parsed.data.provider, req.organizationScope.organizationId, req.organizationScope.legalEntityId]
    )).rows[0];
    if (parsed.data.id && previous && parsed.data.id !== previous.id) {
      await client.query('rollback');
      res.status(404).json({ error: 'Identity link not found' });
      return;
    }
    if (parsed.data.id && !previous) {
      const conflictingLink = (await client.query('select 1 from identity_provider_links where id = $1', [parsed.data.id])).rows[0];
      if (conflictingLink) {
        await client.query('rollback');
        res.status(404).json({ error: 'Identity link not found' });
        return;
      }
    }
    const result = await client.query(`
      insert into identity_provider_links (id, employee_id, provider, provider_subject, provider_upn, status)
      values (coalesce($1, 'identity-link-' || gen_random_uuid()::text), $2, $3, $4, $5, $6)
      on conflict (employee_id, provider) do update set
        provider_subject = excluded.provider_subject,
        provider_upn = excluded.provider_upn,
        status = excluded.status,
        updated_at = now()
      returning *
    `, [parsed.data.id || null, employee.id, parsed.data.provider, parsed.data.provider_subject, parsed.data.provider_upn || null, parsed.data.status]);
    if (parsed.data.provider === 'entra') await client.query(
      'update employees set entra_object_id = $2, updated_at = now() where id = $1 and organization_id = $3 and legal_entity_id = $4',
      [employee.id, parsed.data.provider_subject, req.organizationScope.organizationId, req.organizationScope.legalEntityId]
    );
    const providerIdentifierChanged = previous ? previous.provider_subject !== result.rows[0].provider_subject : true;
    const providerAccountChanged = previous
      ? previous.provider_upn !== result.rows[0].provider_upn
      : Boolean(result.rows[0].provider_upn);
    const safeLinkProvenance = {
      provenanceReference: result.rows[0].provenance_reference,
      provider: result.rows[0].provider,
      mutation: previous ? 'Updated' : 'Created',
      status: result.rows[0].status,
      providerIdentifierChanged,
      providerAccountChanged,
    };
    await logIntegrationEvent(client, {
      provider: parsed.data.provider,
      eventType: 'IdentityLinkUpserted',
      entityType: 'IdentityProviderLink',
      entityId: result.rows[0].provenance_reference,
      requestPayload: {status: parsed.data.status},
      responsePayload: safeLinkProvenance,
      organizationScope: req.organizationScope,
    });
    await audit(client, req, {
      module: 'Integrations',
      action: previous ? 'Update Identity Link' : 'Create Identity Link',
      entityType: 'IdentityProviderLink',
      entityId: result.rows[0].provenance_reference,
      oldValue: previous ? {provenanceReference: previous.provenance_reference, provider: previous.provider, status: previous.status} : null,
      newValue: safeLinkProvenance,
      details: `${previous ? 'Updated' : 'Created'} ${parsed.data.provider} identity link`,
      source: parsed.data.provider === 'entra' ? 'Entra' : 'Local Identity',
      sourceIdentifier: result.rows[0].provenance_reference,
      importProcessingResult: 'Success',
    });
    await client.query('commit');
    res.json(result.rows[0]);
  } catch (error) {
    await client.query('rollback');
    console.error(error);
    if ([403, 422].includes(error.statusCode)) { res.status(error.statusCode).json({error: error.message, code: error.code}); return; }
    res.status(500).json({ error: 'Identity link save failed' });
  } finally {
    client.release();
  }
});

app.get('/api/integrations/entra-role-mappings', requireDatabase, requireAuth, requirePermission('integrations.identity'), requireModuleRelease('entra'), (_req, res) => {
  run(res, 'select * from entra_group_role_mappings order by role_name, group_name');
});

app.post('/api/integrations/entra-role-mappings', requireDatabase, requireAuth, requirePermission('integrations.identity'), requireModuleRelease('entra'), async (req, res) => {
  const schema = z.object({
    id: z.string().optional(),
    group_id: z.string().min(1),
    group_name: z.string().min(1),
    role_name: z.enum(['Employee', 'TeamLead', 'ProjectManager', 'CountryDirector', 'HR', 'Admin']),
    active: z.boolean().default(true),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const client = await pool.connect();
  try {
    await client.query('begin');
    // A mapped administrator may also edit a group that confers Admin on another writer.
    // Serialize these deployment-wide saves before reading either authorization or audit history.
    await client.query('lock table entra_group_role_mappings in share row exclusive mode');
    await assertSecurityAdministrator(client, req, getEffectivePermissionsForUser);
    const previous = (await client.query('select * from entra_group_role_mappings where group_id = $1', [parsed.data.group_id])).rows[0];
    const result = await client.query(`
      insert into entra_group_role_mappings (id, group_id, group_name, role_name, active)
      values (coalesce($1, 'entra-role-map-' || gen_random_uuid()::text), $2, $3, $4, $5)
      on conflict (group_id) do update set
        group_name = excluded.group_name,
        role_name = excluded.role_name,
        active = excluded.active,
        updated_at = clock_timestamp()
      returning *
    `, [parsed.data.id || null, parsed.data.group_id, parsed.data.group_name, parsed.data.role_name, parsed.data.active]);
    await logIntegrationEvent(client, {
      provider: 'entra',
      eventType: 'RoleMappingUpserted',
      entityType: 'EntraRoleMapping',
      entityId: result.rows[0].id,
      responsePayload: result.rows[0],
      // Group-role mappings configure the isolated deployment, not one
      // organization/legal entity. Keep their history as a null-scope system
      // event so scoped history readers do not assign it to the caller's scope.
      organizationScope: null,
    });
    await audit(client, req, {
      module: 'Integrations',
      action: previous ? 'Update Entra Role Mapping' : 'Create Entra Role Mapping',
      entityType: 'EntraRoleMapping',
      entityId: result.rows[0].id,
      oldValue: previous,
      newValue: result.rows[0],
      details: `${previous ? 'Updated' : 'Created'} Entra mapping for ${parsed.data.role_name}`,
      source: 'System',
      organizationScope: null,
    });
    await client.query('commit');
    res.json(result.rows[0]);
  } catch (error) {
    await client.query('rollback');
    console.error(error);
    if ([403, 422].includes(error.statusCode)) { res.status(error.statusCode).json({error: error.message, code: error.code}); return; }
    res.status(500).json({ error: 'Entra role mapping save failed' });
  } finally {
    client.release();
  }
});

const personalTeams = mountPersonalTeams(app,{pool,requireDatabase,requireAuth,buildEmployeeScopeWhere,
  buildProjectScopeWhere,getEffectivePermissionsForUser});

app.get('/api/integrations/teams-user-links', requireDatabase, requireAuth, requirePermission('integrations.teams'), requireModuleRelease('teams'), (req, res) => {
  run(res, `
    select tul.id, tul.employee_id, tul.teams_user_id, tul.teams_upn, tul.teams_tenant_id,
           tul.status, tul.linked_at, tul.updated_at, e.name as employee_name
    from teams_user_links tul
    join employees e on e.id = tul.employee_id
    where e.organization_id=$1 and e.legal_entity_id=$2
    order by e.name
  `, [req.organizationScope.organizationId, req.organizationScope.legalEntityId]);
});

app.post('/api/integrations/teams-user-links', requireDatabase, requireAuth, requirePermission('integrations.teams'), requireModuleRelease('teams'), async (req, res) => {
  const schema = z.object({
    id: z.string().optional(),
    employee_id: z.string().min(1),
    teams_user_id: z.string().min(1),
    teams_upn: z.string().optional().nullable(),
    teams_tenant_id: z.string().optional().nullable(),
    status: z.enum(['Linked', 'Pending', 'Disabled']).default('Linked'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const client = await pool.connect();
  try {
    await client.query('begin');
    const employee = (await client.query(`
      select id from employees
      where id=$1 and organization_id=$2 and legal_entity_id=$3
      for update
    `, [parsed.data.employee_id, req.organizationScope.organizationId, req.organizationScope.legalEntityId])).rows[0];
    if (!employee) {
      await client.query('rollback');
      res.status(404).json({ error: 'Employee not found' });
      return;
    }
    const previous = (await client.query(`
      select tul.* from teams_user_links tul
      join employees e on e.id=tul.employee_id
      where tul.employee_id=$1 and e.organization_id=$2 and e.legal_entity_id=$3
      for update
    `, [employee.id, req.organizationScope.organizationId, req.organizationScope.legalEntityId])).rows[0];
    const result = await client.query(`
      insert into teams_user_links (id, employee_id, teams_user_id, teams_upn, teams_tenant_id, status)
      values (coalesce($1, 'teams-link-' || gen_random_uuid()::text), $2, $3, $4, $5, $6)
      on conflict (employee_id) do update set
        teams_user_id = excluded.teams_user_id,
        teams_upn = excluded.teams_upn,
        teams_tenant_id = excluded.teams_tenant_id,
        status = excluded.status,
        updated_at = now()
      returning *
    `, [parsed.data.id || null, employee.id, parsed.data.teams_user_id, parsed.data.teams_upn || null, parsed.data.teams_tenant_id || null, parsed.data.status]);
    await client.query(`
      update employees set teams_user_id=$2, updated_at=now()
      where id=$1 and organization_id=$3 and legal_entity_id=$4
    `, [employee.id, parsed.data.teams_user_id, req.organizationScope.organizationId, req.organizationScope.legalEntityId]);
    const {provenance_reference: provenanceReference, ...link} = result.rows[0];
    const linkEvidence = {
      provenanceReference,
      status: link.status,
      mutation: previous ? 'Updated' : 'Created',
      providerIdentifierChanged: (previous?.teams_user_id ?? null) !== link.teams_user_id,
      providerAccountChanged: (previous?.teams_upn ?? null) !== link.teams_upn,
      providerTenantChanged: (previous?.teams_tenant_id ?? null) !== link.teams_tenant_id,
    };
    await logIntegrationEvent(client, {
      provider: 'teams',
      eventType: 'TeamsUserLinkUpserted',
      entityType: 'TeamsUserLink',
      entityId: provenanceReference,
      responsePayload: linkEvidence,
      organizationScope: req.organizationScope,
    });
    await audit(client, req, {
      module: 'Integrations',
      action: previous ? 'Update Teams User Link' : 'Create Teams User Link',
      entityType: 'TeamsUserLink',
      entityId: provenanceReference,
      oldValue: previous ? {provenanceReference, status: previous.status} : null,
      newValue: linkEvidence,
      details: `${previous ? 'Updated' : 'Created'} Teams user link`,
      source: 'Teams',
      sourceIdentifier: provenanceReference,
      importProcessingResult: 'Success',
    });
    await client.query('commit');
    res.json(link);
  } catch (error) {
    await client.query('rollback');
    console.error('Teams user link save failed', {correlationId: req.correlationId, code: error.code});
    res.status(500).json({ error: 'Teams user link save failed' });
  } finally {
    client.release();
  }
});

app.post('/api/integrations/teams-action-tokens', requireDatabase, requireAuth, requirePermission('integrations.teams_actions'), requireModuleRelease('teams'), async (req, res) => {
  const schema = z.object({
    entity_type: z.enum(['ApprovalRecord', 'LeaveRequest', 'Timesheet', 'PortalLink']),
    entity_id: z.string().min(1),
    action: z.enum(['approve', 'reject', 'open_portal']),
    target_url: z.string().optional().nullable(),
    expires_at: z.string().datetime(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const client = await pool.connect();
  try {
    await client.query('begin');
    const inScope = await isTeamsActionEntityInScope(client, req, parsed.data.entity_type, parsed.data.entity_id);
    if (!inScope) {
      await client.query('rollback');
      res.status(403).json({ error: 'Teams action target is outside active-role data scope' });
      return;
    }
    const token = crypto.randomUUID();
    const result = await client.query(`
      insert into teams_action_tokens (token, entity_type, entity_id, action, target_url, expires_at, created_by, organization_id, legal_entity_id)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
      returning *
    `, [token, parsed.data.entity_type, parsed.data.entity_id, parsed.data.action,
      parsed.data.target_url || null, parsed.data.expires_at, req.user.sub,
      req.organizationScope.organizationId, req.organizationScope.legalEntityId]);
    const savedAction = result.rows[0];
    const responseToken = { ...savedAction, action_url: buildTeamsActionUrl(token) };
    await logIntegrationEvent(client, {
      provider: 'teams',
      eventType: 'TeamsActionTokenCreated',
      entityType: parsed.data.entity_type,
      entityId: parsed.data.entity_id,
      responsePayload: { action: savedAction.action, actionReference: savedAction.id, deterministic: true,
        operationId: req.operationId, correlationId: req.correlationId },
      organizationScope: req.organizationScope,
    });
    await audit(client, req, {
      module: 'Integrations',
      action: 'Create Teams Action Token',
      entityType: parsed.data.entity_type,
      entityId: parsed.data.entity_id,
      newValue: teamsActionAuditState(savedAction),
      details: `Created deterministic Teams ${parsed.data.action} action token`,
      source: 'Teams',
    });
    await client.query('commit');
    res.json(responseToken);
  } catch (error) {
    await client.query('rollback');
    console.error(error);
    res.status(500).json({ error: 'Teams action token creation failed' });
  } finally {
    client.release();
  }
});

app.post('/api/integrations/teams-action-tokens/:token/execute', requireDatabase, requireAuth, requirePermission('integrations.teams_actions'), requireModuleRelease('teams'), async (req, res) => {
  const schema = z.object({ comments: z.string().optional() });
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const client = await pool.connect();
  try {
    await client.query('begin');
    const lookup = await client.query('select * from teams_action_tokens where token = $1 for update', [req.params.token]);
    const actionToken = lookup.rows[0];
    if (!actionToken) {
      await client.query('rollback');
      res.status(404).json({ error: 'Teams action token not found' });
      return;
    }
    if (!actionToken.organization_id || !actionToken.legal_entity_id
      || actionToken.organization_id !== req.organizationScope?.organizationId
      || actionToken.legal_entity_id !== req.organizationScope?.legalEntityId) {
      await client.query('rollback');
      res.status(404).json({ error: 'Teams action token not found' });
      return;
    }
    if (actionToken.used_at) {
      await client.query('rollback');
      res.status(409).json({ error: 'Teams action token was already used' });
      return;
    }
    if (new Date(actionToken.expires_at).getTime() < Date.now()) {
      await client.query('rollback');
      res.status(410).json({ error: 'Teams action token expired' });
      return;
    }
    const inScope = await isTeamsActionEntityInScope(client, req, actionToken.entity_type, actionToken.entity_id);
    if (!inScope) {
      await client.query('rollback');
      res.status(403).json({ error: 'Teams action target is outside active-role data scope' });
      return;
    }
    let beforeApproval;
    let afterApproval;
    let decisionReason;
    if (actionToken.entity_type === 'ApprovalRecord' && ['approve', 'reject'].includes(actionToken.action)) {
      const approval = await client.query('select * from approval_records where id = $1 for update', [actionToken.entity_id]);
      if (!approval.rows[0] || ['CommercialCandidateApproval','TmBillingEligibilityApproval','InvoiceBatchApproval','MilestoneBillingEligibilityApproval'].includes(approval.rows[0].entity_type)) {
        await client.query('rollback');
        res.status(404).json({ error: 'Approval record not found' });
        return;
      }
      if(approval.rows[0].entity_type==='Timesheet'){
        await client.query('rollback');
        res.status(409).json({error:'Decide submitted work in the scoped work approval workspace.',code:'WORK_SOURCE_DECISION_REQUIRED'});return;
      }
      if (approval.rows[0].entity_type === 'LeaveRequest') {
        await client.query('rollback');
        res.status(409).json({error:'Decide leave in the scoped leave approval workspace.',code:'LEAVE_SOURCE_DECISION_REQUIRED'}); return;
      }
      const record = approval.rows[0];
      const actorIds = [req.user.employeeRecordId, req.user.employeeId].filter(Boolean);
      if (!req.user.permissions.includes('approvals.view') || actorIds.includes(record.subject_employee_id) || (record.requester_id === req.user.sub || actorIds.includes(record.requester_id))) {
        await client.query('rollback');
        return res.status(403).json({error: 'Independent approval authority is required'});
      }
      if (record.status !== 'Pending') {
        await client.query('rollback');
        return res.status(422).json({error: 'Only pending approvals can be decided'});
      }
      const comments = parsed.data.comments?.trim();
      if (actionToken.action === 'reject' && !comments) {
        await client.query('rollback');
        return res.status(422).json({error: 'Enter a rejection reason'});
      }
      beforeApproval = record;
      decisionReason = teamsActionAuditReason(comments, actionToken.token);
      afterApproval = await decideApprovalRecord(client, req, {
        entityType: record.entity_type,
        entityId: record.entity_id,
        status: actionToken.action === 'approve' ? 'Approved' : 'Rejected',
        comments: decisionReason,
      });
      if (afterApproval?.id !== beforeApproval.id) throw new Error('Teams approval decision could not be confirmed.');
    }
    const result = await client.query('update teams_action_tokens set used_at = now() where id = $1 returning *', [actionToken.id]);
    await logIntegrationEvent(client, {
      provider: 'teams',
      eventType: 'TeamsActionTokenExecuted',
      entityType: actionToken.entity_type,
      entityId: actionToken.entity_id,
      requestPayload: { action: actionToken.action },
      responsePayload: { deterministic: true, actionReference: actionToken.id,
        operationId: req.operationId, correlationId: req.correlationId },
      organizationScope: req.organizationScope,
    });
    await audit(client, req, {
      module: 'Integrations',
      action: 'Execute Teams Action Token',
      entityType: actionToken.entity_type,
      entityId: actionToken.entity_id,
      oldValue: teamsActionAuditState(actionToken, beforeApproval),
      newValue: teamsActionAuditState(result.rows[0], afterApproval),
      reason: decisionReason,
      details: `Executed deterministic Teams ${actionToken.action} action`,
      source: 'Teams',
    });
    await client.query('commit');
    res.json(result.rows[0]);
  } catch (error) {
    await client.query('rollback');
    console.error(error);
    res.status(500).json({ error: 'Teams action execution failed' });
  } finally {
    client.release();
  }
});

app.post('/api/integrations/teams-action-tokens/:token/send', requireDatabase, requireAuth, requirePermission('integrations.teams_actions'), requireModuleRelease('teams'),
  createManualTeamsActionSendHandler({
    pool, audit, buildEmployeeScopeWhere, buildTeamsActionUrl, isTeamsActionEntityInScope,
    createNotificationEvent, sendNotification, logIntegrationEvent,
    canSend: async (client, req) => await hasActiveAssignedRole(client, req.user.sub, req.user.activeRole) &&
      await moduleReleased(client, req.organizationScope.organizationId, 'teams') &&
      (await getEffectivePermissionsForUser(client, req.user.sub, req.user.activeRole)).includes('integrations.teams_actions'),
    logError: (req, error) => console.error('Teams action notification send failed', {correlationId:req.correlationId, code:error.code}),
  }));

const integrationHistoryRouter = createIntegrationHistoryRouter({pool, requireDatabase, requireAuth, requireIdentity, requirePermission});
app.use('/api', integrationHistoryRouter);
app.use('/api/v1', integrationHistoryRouter);

app.get('/api/integrations/health', requireDatabase, requireAuth, requirePermission('integrations.identity'), async (req, res) => {
  try {
    const {emailProvider, teamsProvider, graphCredentialReady, emailCredentialReady,
      teamsCredentialReady, teamsActivityType} = notificationProviders.health;
    const result = await pool.query(`
      with active_employees as (
        select id from employees
        where status = 'Active' and organization_id=$4 and legal_entity_id=$5
      )
      select
        $1::text as identity_provider,
        $2::text as teams_provider,
        $3::text as email_provider,
        (select json_strip_nulls(json_build_object('status', batch.status, 'errors', batch.error_rows,
           'recordedAt', batch.created_at, 'mappingGaps', (
             select json_build_object('worker', count(*) filter (where issue->>'code'=any($7::text[])),
               'project', count(*) filter (where issue->>'code'=any($8::text[])))
             from jsonb_array_elements(case when jsonb_typeof(batch.errors)='array' then batch.errors else '[]'::jsonb end) issue
             where issue->>'code'=any($7::text[]) or issue->>'code'=any($8::text[])
             having count(*)>0
           )))
         from import_export_logs batch
         where batch.organization_id=$4 and batch.legal_entity_id=$5
           and batch.operation='Import' and batch.channel='Timesheet Import'
           and batch.schema_version='timesheet-import/1'
           and batch.status <> 'Dry Run' and not coalesce(batch.dry_run, false)
           and exists(select from import_export_idempotency receipt where receipt.batch_id=batch.id
             and (receipt.organization_id,receipt.legal_entity_id,receipt.channel) =
                 (batch.organization_id,batch.legal_entity_id,batch.channel))
         order by batch.created_at desc, batch.id desc limit 1) as latest_worklog_apply,
        (select json_build_object('status', attempt.result, 'recordedAt', attempt.attempted_at)
         from invoice_provider_exports reservation
         join lateral (
           select a.id, a.result, a.attempted_at
           from invoice_provider_attempts a
           where a.export_id=reservation.id
           order by a.attempted_at desc, a.id desc limit 1
         ) attempt on true
         where reservation.organization_id=$4 and reservation.legal_entity_id=$5 and reservation.destination_hash=$6
         order by attempt.attempted_at desc, attempt.id desc limit 1) as latest_finance_delivery,
        (select count(distinct ipl.employee_id)::int
         from identity_provider_links ipl join employees e on e.id=ipl.employee_id
         where ipl.status = 'Linked' and e.organization_id=$4 and e.legal_entity_id=$5) as linked_identity_count,
        (select count(distinct tul.employee_id)::int
         from teams_user_links tul join employees e on e.id=tul.employee_id
         where tul.status = 'Linked' and e.organization_id=$4 and e.legal_entity_id=$5) as linked_teams_count,
        (select count(*)::int from entra_group_role_mappings where active = true) as active_role_mappings,
        (select count(*)::int from teams_action_tokens
         where used_at is null and expires_at > now()
           and organization_id=$4 and legal_entity_id=$5) as open_action_tokens,
        (select count(*)::int from integration_event_logs
         where status = 'Failed' and organization_id=$4 and legal_entity_id=$5) as recent_failures,
        (select count(*)::int from integration_event_logs
         where provider='finance' and event_type='InvoiceDraftOccupancyConflict' and status='Failed'
           and organization_id=$4 and legal_entity_id=$5) as invoice_occupancy_conflicts,
        (select count(*)::int from integration_event_logs
         where provider='finance' and event_type='BillingEligibilityConflict' and status='Failed'
           and organization_id=$4 and legal_entity_id=$5) as billing_eligibility_conflicts,
        (select count(*)::int from integration_event_logs
         where provider='finance' and event_type='BillingReconciliationControlFailed' and status='Failed'
           and organization_id=$4 and legal_entity_id=$5) as billing_reconciliation_failures,
        (select count(*)::int from active_employees ae where not exists (
          select 1 from identity_provider_links ipl where ipl.employee_id = ae.id and ipl.status = 'Linked'
        )) as missing_identity_links,
        (select count(*)::int from active_employees ae where not exists (
          select 1 from teams_user_links tul where tul.employee_id = ae.id and tul.status = 'Linked'
        )) as missing_teams_links
    `, [process.env.IDENTITY_PROVIDER || 'local', teamsProvider, emailProvider,
      req.organizationScope.organizationId, req.organizationScope.legalEntityId, financeProvider?.destinationHash ?? null,
      Object.values(worklogMappingCodes.worker), Object.values(worklogMappingCodes.project)]);
    const events = await pool.query(`
      select * from integration_event_logs
      where organization_id=$1 and legal_entity_id=$2
      order by created_at desc, id desc limit 25
    `, [req.organizationScope.organizationId, req.organizationScope.legalEntityId]);
    const row = result.rows[0] || {};
    res.json({
      generatedAt: new Date().toISOString(),
      identity_provider: row.identity_provider,
      teams_provider: row.teams_provider,
      email_provider: row.email_provider,
      linked_identity_count: row.linked_identity_count,
      linked_teams_count: row.linked_teams_count,
      active_role_mappings: row.active_role_mappings,
      open_action_tokens: row.open_action_tokens,
      recent_failures: row.recent_failures,
      missing_identity_links: row.missing_identity_links,
      missing_teams_links: row.missing_teams_links,
      identityProvider: row.identity_provider,
      teamsProvider: row.teams_provider,
      emailProvider: row.email_provider,
      worklogProvider: resolveWorklogProviderMode(),
      financeExportMode: financeProvider ? 'https' : 'csv',
      latestFinanceDelivery: row.latest_finance_delivery,
      latestWorklogApply: row.latest_worklog_apply,
      linkedIdentityCount: row.linked_identity_count,
      linkedTeamsCount: row.linked_teams_count,
      activeRoleMappings: row.active_role_mappings,
      openActionTokens: row.open_action_tokens,
      recentFailures: row.recent_failures,
      invoiceOccupancyConflicts: row.invoice_occupancy_conflicts,
      billingEligibilityConflicts: row.billing_eligibility_conflicts,
      billingReconciliationFailures: row.billing_reconciliation_failures,
      missingIdentityLinks: row.missing_identity_links,
      missingTeamsLinks: row.missing_teams_links,
      graphCredentialReady,
      emailCredentialReady,
      teamsCredentialReady,
      teamsActivityType,
      credentialChecks: [...credentialChecks(),...await personalTeams.checks(req.organizationScope)],
      events: redactIntegrationHistoryRows(events.rows),
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Integration health report failed' });
  }
});

app.get('/api/permissions/config', requireDatabase, requireAuth, requirePermission('permissions.manage'), async (_req, res) => {
  try {
    const [rolePermissions, userGrants, users, previewKeys] = await Promise.all([
      pool.query('select role_name, permission_key, enabled, updated_at from role_permissions order by permission_key, role_name'),
      pool.query(`
        select upg.*, u.username, u.employee_id, e.name as display_name
        from user_permission_grants upg
        join users u on u.id = upg.user_id
        left join employees e on e.id = u.employee_record_id
        order by upg.created_at desc
      `),
      pool.query(`
        select u.id,
          u.username,
          u.employee_id,
          u.email,
          u.status,
          e.id as employee_record_id,
          coalesce(e.name, u.username) as display_name,
          coalesce(json_agg(r.name order by r.name) filter (where r.name is not null), '[]') as roles
        from users u
        left join employees e on e.id = u.employee_record_id
        left join user_roles ur on ur.user_id = u.id
        left join roles r on r.id = ur.role_id
        group by u.id, e.id, e.name
        order by display_name
      `),
      // Preview also covers registered opt-ins outside the editable role matrix.
      pool.query('select permission_key, module, label, description, protected from permission_definitions order by permission_key'),
    ]);
    res.json({
      permissions: [...permissionPayloadDefinitions(), ...commercialPermissionOptions(previewKeys.rows)],
      previewPermissionKeys: previewKeys.rows.map(row => row.permission_key),
      role_permissions: rolePermissions.rows,
      user_grants: userGrants.rows,
      users: users.rows,
    });
  } catch (error) {
    if (error?.code === '42P01') {
      res.json({
        permissions: permissionPayloadDefinitions(),
        role_permissions: systemRoles.flatMap(roleName => permissionDefinitions.map(([permissionKey]) => ({
          role_name: roleName,
          permission_key: permissionKey,
          enabled: getDefaultPermissionsForRole(roleName).includes(permissionKey),
        }))),
        user_grants: [],
        users: [],
      });
      return;
    }
    console.error(error);
    res.status(500).json({ error: 'Permission configuration failed' });
  }
});

app.get('/api/permissions/users/:userId/preview', requireDatabase, requireAuth, requirePermission('permissions.manage'),
  permissionPreview({pool, systemRoles, getEffectivePermissionsForUser}));

const authorizePermissionEdit = async (client, req) => {
  // Permission edits can change rows used to authorize concurrent editors.
  await client.query("select pg_advisory_xact_lock(hashtextextended('workos:permission-administration',0))");
  await assertSecurityAdministrator(client, req, getEffectivePermissionsForUser);
};

const editablePermission = (client, key) =>
  permissionDefinitions.some(([known]) => known === key) || canEditCommercialOptIn(client, key);

app.patch('/api/permissions/roles/:roleName', requireDatabase, requireAuth, requirePermission('permissions.manage'), async (req, res) => {
  const schema = z.object({
    permissionKey: z.string().min(1),
    enabled: z.boolean(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success || !systemRoles.includes(req.params.roleName)) {
    res.status(400).json({ error: parsed.success ? 'Invalid role name' : parsed.error.flatten() });
    return;
  }
  if (parsed.data.permissionKey === deploymentAuditPermissionKey && parsed.data.enabled) {
    res.status(422).json({ error: 'Deployment audit access can be granted only to individual users.' });
    return;
  }
  if (parsed.data.permissionKey === organizationAuditPermissionKey && parsed.data.enabled) {
    res.status(422).json({ error: 'Organization audit access can be granted only to an individual for a selected organization.' });
    return;
  }
  if (protectedPermissionKeys.has(parsed.data.permissionKey) && req.params.roleName !== 'Admin') {
    res.status(422).json({ error: 'Protected permissions can be enabled only for Admin.' });
    return;
  }
  if (parsed.data.permissionKey === 'permissions.manage' && req.params.roleName === 'Admin' && !parsed.data.enabled) {
    res.status(422).json({ error: 'Admin permission management cannot be disabled.' });
    return;
  }
  const client = await pool.connect();
  try {
    await client.query('begin');
    await authorizePermissionEdit(client, req);
    if (!await editablePermission(client, parsed.data.permissionKey)) {
      await client.query('rollback');
      return res.status(400).json({ error: 'Unknown permission key' });
    }
    const previous = (await client.query(
      'select * from role_permissions where role_name = $1 and permission_key = $2 for update',
      [req.params.roleName, parsed.data.permissionKey],
    )).rows[0] || null;
    const result = await client.query(`
      insert into role_permissions (role_name, permission_key, enabled, updated_by, updated_at)
      values ($1,$2,$3,$4,now())
      on conflict (role_name, permission_key) do update set
        enabled = excluded.enabled,
        updated_by = excluded.updated_by,
        updated_at = now()
      returning *
    `, [req.params.roleName, parsed.data.permissionKey, parsed.data.enabled, req.user.sub]);
    await client.query(`
      insert into permission_change_history (change_type, role_name, permission_key, old_value, new_value, changed_by, active_role)
      values ('RolePermission', $1, $2, $3::jsonb, $4::jsonb, $5, $6)
    `, [
      req.params.roleName,
      parsed.data.permissionKey,
      previous ? JSON.stringify(previous) : null,
      JSON.stringify(result.rows[0]),
      req.user.sub,
      req.user.activeRole,
    ]);
    await audit(client, req, {
      module: 'Permissions',
      action: 'Update Role Permission',
      entityType: 'RolePermission',
      entityId: `${req.params.roleName}:${parsed.data.permissionKey}`,
      oldValue: previous,
      newValue: result.rows[0],
      details: `${parsed.data.enabled ? 'Enabled' : 'Disabled'} ${parsed.data.permissionKey} for ${req.params.roleName}`,
      // Role permissions apply across this isolated deployment, not the
      // organization/legal entity selected for this request.
      organizationScope: null,
    });
    await client.query('commit');
    res.json(result.rows[0]);
  } catch (error) {
    await client.query('rollback');
    if (error.code === 'IDENTITY_ADMINISTRATION_REQUIRED') {
      res.status(403).json({ error: error.message, code: error.code });
      return;
    }
    console.error(error);
    res.status(500).json({ error: 'Role permission update failed' });
  } finally {
    client.release();
  }
});

app.post('/api/permissions/user-grants', requireDatabase, requireAuth, requirePermission('permissions.manage'), async (req, res) => {
  const schema = z.object({
    userId: z.string().min(1),
    permissionKey: z.string().min(1),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  if (parsed.data.permissionKey === organizationAuditPermissionKey) {
    res.status(422).json({ error: 'Organization audit access must be designated for a specific organization.' });
    return;
  }
  const client = await pool.connect();
  try {
    await client.query('begin');
    await authorizePermissionEdit(client, req);
    if (!await editablePermission(client, parsed.data.permissionKey)) {
      await client.query('rollback');
      return res.status(400).json({ error: 'Unknown permission key' });
    }
    if (parsed.data.permissionKey === deploymentAuditPermissionKey
        && !(await hasActiveAssignedRole(client, req.user.sub, req.user.activeRole))) {
      await client.query('rollback');
      res.status(403).json({ error: 'The permission manager active role is no longer assigned.' });
      return;
    }
    const target = (await client.query(`
      select u.id, u.username, u.employee_id, u.status,
        coalesce(json_agg(r.name) filter (where r.name is not null), '[]') as roles
      from users u
      left join user_roles ur on ur.user_id = u.id
      left join roles r on r.id = ur.role_id
      where u.id::text = $1
      group by u.id
    `, [parsed.data.userId])).rows[0];
    if (!target) {
      await client.query('rollback');
      res.status(404).json({ error: 'User was not found' });
      return;
    }
    if (parsed.data.permissionKey === deploymentAuditPermissionKey
        && (target.status !== 'Active' || target.roles.length === 0 || target.id.toString() === req.user.sub)) {
      await client.query('rollback');
      res.status(422).json({ error: 'Deployment audit access requires a different active user with an assigned role.' });
      return;
    }
    if (protectedPermissionKeys.has(parsed.data.permissionKey)
        && parsed.data.permissionKey !== deploymentAuditPermissionKey
        && !target.roles.includes('Admin')) {
      await client.query('rollback');
      res.status(422).json({ error: 'Protected permissions can be granted only to Admin users.' });
      return;
    }
    const {rows:[created]} = await client.query(`
      insert into user_permission_grants (user_id, permission_key, granted_by, active_role)
      values ($1,$2,$3,$4)
      on conflict (user_id, permission_key) do nothing
      returning *
    `, [target.id, parsed.data.permissionKey, req.user.sub, req.user.activeRole]);
    const grant = created ?? (await client.query(`
      select * from user_permission_grants where user_id=$1 and permission_key=$2 for share
    `, [target.id, parsed.data.permissionKey])).rows[0];
    if (!grant) {
      await client.query('rollback');
      return res.status(409).json({error:'The grant changed during this request. Review current permissions.'});
    }
    if (created) {
      await client.query(`
        insert into permission_change_history (change_type, user_id, permission_key, new_value, changed_by, active_role)
        values ('UserGrant', $1, $2, $3::jsonb, $4, $5)
      `, [target.id, parsed.data.permissionKey, JSON.stringify(grant), req.user.sub, req.user.activeRole]);
    }
    await audit(client, req, {
      module: 'Permissions',
      action: created ? 'Grant User Permission' : 'Confirm Existing User Permission',
      entityType: 'UserPermissionGrant',
      entityId: grant.id,
      oldValue: created ? null : grant,
      newValue: grant,
      details: `${created ? 'Granted' : 'Confirmed'} ${parsed.data.permissionKey} to ${target.username}`,
      // User-specific grants are effective for the account across this deployment.
      organizationScope: null,
    });
    await client.query('commit');
    res.json(grant);
  } catch (error) {
    await client.query('rollback');
    if (error.code === 'IDENTITY_ADMINISTRATION_REQUIRED') {
      res.status(403).json({ error: error.message, code: error.code });
      return;
    }
    console.error(error);
    res.status(500).json({ error: 'User permission grant failed' });
  } finally {
    client.release();
  }
});

app.delete('/api/permissions/user-grants/:id', requireDatabase, requireAuth, requirePermission('permissions.manage'), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await authorizePermissionEdit(client, req);
    const previous = (await client.query('delete from user_permission_grants where id = $1 returning *', [req.params.id])).rows[0];
    if (!previous) {
      await client.query('rollback');
      res.status(404).json({ error: 'User permission grant was not found' });
      return;
    }
    if (previous.permission_key === deploymentAuditPermissionKey
        && !(await hasActiveAssignedRole(client, req.user.sub, req.user.activeRole))) {
      await client.query('rollback');
      res.status(403).json({ error: 'The permission manager active role is no longer assigned.' });
      return;
    }
    await client.query(`
      insert into permission_change_history (change_type, user_id, permission_key, old_value, changed_by, active_role)
      values ('UserGrantRevoked', $1, $2, $3::jsonb, $4, $5)
    `, [previous.user_id, previous.permission_key, JSON.stringify(previous), req.user.sub, req.user.activeRole]);
    await audit(client, req, {
      module: 'Permissions',
      action: 'Revoke User Permission',
      entityType: 'UserPermissionGrant',
      entityId: previous.id,
      oldValue: previous,
      details: `Revoked ${previous.permission_key}`,
      // User-specific grants are effective for the account across this deployment.
      organizationScope: null,
    });
    await client.query('commit');
    res.json({ status: 'ok' });
  } catch (error) {
    await client.query('rollback');
    if (error.code === 'IDENTITY_ADMINISTRATION_REQUIRED') {
      res.status(403).json({ error: error.message, code: error.code });
      return;
    }
    console.error(error);
    res.status(500).json({ error: 'User permission revoke failed' });
  } finally {
    client.release();
  }
});

app.get('/api/settings', requireDatabase, requireAuth, (_req, res) => run(res, 'select key, value from system_settings order by key'));
app.post('/api/settings', requireDatabase, requireAuth, requirePermission('settings.manage'), saveDeploymentSettings({
  pool, audit, verifyToken, resolveOrganizationScope, getEffectivePermissionsForUser,
}));

// Only an administrator can load a version for a reviewed removal.
// Existing authenticated directory lookups remain available without it.
const requireCatalogReviewAccess = (req, res, next) =>
  req.apiVersion === 'v1' ? requirePermission('settings.manage')(req, res, next) : next();

const catalogTypeSchema = z.enum(['departments', 'countries', 'industries']);
const catalogModules = {
  departments: 'Department Catalog',
  countries: 'Country Catalog',
  industries: 'Industry Catalog',
};

const getCatalogUsage = async (client, catalogType, name) => {
  if (catalogType === 'departments') {
    const employees = Number((await client.query('select count(*)::int as count from employees where department = $1', [name])).rows[0]?.count || 0);
    const roles = Number((await client.query('select count(*)::int as count from role_definitions where department = $1 and active = true', [name])).rows[0]?.count || 0);
    return { count: employees + roles, reason: `${employees} employee(s), ${roles} role(s) still reference this department` };
  }
  if (catalogType === 'countries') {
    const employees = Number((await client.query('select count(*)::int as count from employees where country = $1', [name])).rows[0]?.count || 0);
    return { count: employees, reason: `${employees} employee(s) still reference this country` };
  }
  const clients = Number((await client.query('select count(*)::int as count from clients where industry = $1 and status = $2', [name, 'Active'])).rows[0]?.count || 0);
  return { count: clients, reason: `${clients} active client(s) still reference this industry` };
};

app.get(['/api/catalogs/:catalogType', '/api/v1/catalogs/:catalogType'], requireDatabase, requireAuth, requireCatalogReviewAccess, async (req, res) => {
  const parsed = catalogTypeSchema.safeParse(req.params.catalogType);
  if (!parsed.success) {
    res.status(404).json({ error: 'Unknown catalog type' });
    return;
  }
  await run(res, `
    select id, catalog_type, name, active, created_at, updated_at, xmin::text as review_revision
    from catalog_items
    where catalog_type = $1 and active = true
    order by name
  `, [parsed.data], catalogList(req, parsed.data));
});

app.post('/api/catalogs/:catalogType', requireDatabase, requireAuth, requirePermission('settings.manage'), async (req, res) => {
  const catalogType = catalogTypeSchema.safeParse(req.params.catalogType);
  const body = z.object({
    id: z.string().min(1).optional(),
    name: z.string().min(1),
    active: z.boolean().default(true),
  }).safeParse(req.body);
  if (!catalogType.success || !body.success) {
    res.status(400).json({ error: body.error?.flatten?.() || 'Invalid catalog type' });
    return;
  }

  const client = await pool.connect();
  const id = body.data.id || `${catalogType.data.slice(0, -1)}-${crypto.randomUUID()}`;
  try {
    await client.query('begin');
    await client.query("select pg_advisory_xact_lock(hashtextextended('catalog-item:' || $1, 0))", [id]);
    const previous = (await client.query('select * from catalog_items where id = $1 for update', [id])).rows[0];
    const result = await client.query(`
      insert into catalog_items (id, catalog_type, name, active)
      values ($1,$2,$3,$4)
      on conflict (id) do update set
        catalog_type = excluded.catalog_type,
        name = excluded.name,
        active = excluded.active,
        updated_at = now()
      returning *
    `, [id, catalogType.data, body.data.name.trim(), body.data.active]);
    await audit(client, req, {
      module: catalogModules[catalogType.data],
      action: previous ? 'Update Catalog Item' : 'Create Catalog Item',
      entityType: 'CatalogItem',
      entityId: id,
      oldValue: previous,
      newValue: result.rows[0],
      details: `${previous ? 'Updated' : 'Created'} ${catalogModules[catalogType.data]} item ${result.rows[0].name}`,
      organizationScope: null,
    });
    await client.query('commit');
    res.json(result.rows[0]);
  } catch (error) {
    await client.query('rollback');
    if (error.code === '23505') {
      res.status(409).json({ error: 'Catalog item name already exists for this catalog' });
      return;
    }
    console.error(error);
    res.status(500).json({ error: 'Catalog save failed' });
  } finally {
    client.release();
  }
});

app.delete(['/api/catalogs/:catalogType/:id', '/api/v1/catalogs/:catalogType/:id'], requireDatabase, requireAuth, requirePermission('settings.manage'), async (req, res) => {
  const catalogType = catalogTypeSchema.safeParse(req.params.catalogType);
  if (!catalogType.success) {
    res.status(404).json({ error: 'Unknown catalog type' });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query('begin');
    const item = await lockCatalogRemoval(client, req, res, catalogType.data);
    if (!item) return;
    const usage = await getCatalogUsage(client, catalogType.data, item.name);
    if (usage.count > 0) {
      await audit(client, req, {
        module: catalogModules[catalogType.data],
        action: 'Deactivate Blocked',
        entityType: 'CatalogItem',
        entityId: item.id,
        oldValue: item,
        details: `Blocked deactivation of ${item.name}; it is still referenced`,
        reason: usage.reason,
        organizationScope: null,
      });
      await client.query('commit');
      res.status(409).json({ error: 'Catalog item is still in use', reason: usage.reason });
      return;
    }
    const result = await client.query('update catalog_items set active = false, updated_at = now() where id = $1 returning *', [req.params.id]);
    await audit(client, req, {
      module: catalogModules[catalogType.data],
      action: 'Deactivate Catalog Item',
      entityType: 'CatalogItem',
      entityId: item.id,
      oldValue: item,
      newValue: result.rows[0],
      details: `Deactivated ${catalogModules[catalogType.data]} item ${item.name}`,
      organizationScope: null,
    });
    await client.query('commit');
    res.json(result.rows[0]);
  } catch (error) {
    await client.query('rollback');
    console.error(error);
    res.status(500).json({ error: 'Catalog item deactivation failed' });
  } finally {
    client.release();
  }
});

app.get(['/api/country-directors', '/api/v1/country-directors'], requireDatabase, requireAuth, requireCatalogReviewAccess, (req, res) => run(res,
  'select *, xmin::text as review_revision from country_directors order by region, name', [], catalogList(req, 'owners')));
app.post('/api/country-directors', requireDatabase, requireAuth, requirePermission('settings.manage'), async (req, res) => {
  const schema = z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    region: z.string().min(1),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query("select pg_advisory_xact_lock(hashtextextended('country-director:' || $1, 0))", [parsed.data.id]);
    const previous = (await client.query('select * from country_directors where id = $1 for update', [parsed.data.id])).rows[0];
    const result = await client.query(`
      insert into country_directors (id, name, region)
      values ($1,$2,$3)
      on conflict (id) do update set
        name = excluded.name,
        region = excluded.region
      returning *
    `, [parsed.data.id, parsed.data.name, parsed.data.region]);
    await audit(client, req, {
      module: 'Country Director',
      action: previous ? 'Update Country Director' : 'Create Country Director',
      entityType: 'CountryDirector',
      entityId: parsed.data.id,
      oldValue: previous || null,
      newValue: result.rows[0],
      details: `${previous ? 'Updated' : 'Created'} Country Director ${parsed.data.name}`,
      organizationScope: null,
    });
    await client.query('commit');
    res.json(result.rows[0]);
  } catch (error) {
    await client.query('rollback');
    console.error(error);
    res.status(500).json({ error: 'Country Director save failed' });
  } finally {
    client.release();
  }
});
app.delete(['/api/country-directors/:id', '/api/v1/country-directors/:id'], requireDatabase, requireAuth, requirePermission('settings.manage'), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const director = await lockCatalogRemoval(client, req, res, 'owners');
    if (!director) return;
    const employeeCount = Number((await client.query(`
      select count(*)::int as count
      from employees e
      left join employee_country_director_map ecdm on ecdm.employee_id = e.id
      where e.primary_country_director_id = $1 or ecdm.country_director_id = $1
    `, [req.params.id])).rows[0]?.count || 0);
    const clientCount = Number((await client.query('select count(*)::int as count from client_country_director_map where country_director_id = $1', [req.params.id])).rows[0]?.count || 0);
    if (employeeCount > 0 || clientCount > 0) {
      await audit(client, req, {
        module: 'Country Director',
        action: 'Delete Blocked',
        entityType: 'CountryDirector',
        entityId: req.params.id,
        oldValue: director,
        details: `Blocked deletion of ${director.name}; scope mappings still exist`,
        reason: `${employeeCount} employee mapping(s), ${clientCount} client mapping(s)`,
        organizationScope: null,
      });
      await client.query('commit');
      res.status(409).json({ error: 'Country Director is still mapped to employees or clients', employeeCount, clientCount });
      return;
    }
    const result = await client.query('delete from country_directors where id = $1 returning *', [req.params.id]);
    await audit(client, req, {
      module: 'Country Director',
      action: 'Delete Country Director',
      entityType: 'CountryDirector',
      entityId: req.params.id,
      oldValue: director,
      details: `Deleted Country Director ${director.name}`,
      organizationScope: null,
    });
    await client.query('commit');
    res.json(result.rows[0]);
  } catch (error) {
    await client.query('rollback');
    console.error(error);
    res.status(500).json({ error: 'Country Director deletion failed' });
  } finally {
    client.release();
  }
});
app.get(['/api/role-definitions', '/api/v1/role-definitions'], requireDatabase, requireAuth, requireCatalogReviewAccess, (req, res) => run(res,
  'select *, xmin::text as review_revision from role_definitions where active = true order by name', [], catalogList(req, 'roles')));
app.post('/api/role-definitions', requireDatabase, requireAuth, requirePermission('settings.manage'), async (req, res) => {
  const schema = z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    department: z.string().min(1),
    description: z.string().optional(),
    active: z.boolean().default(true),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  let client;
  try {
    client = await pool.connect();
    await client.query('begin');
    // Serialize first-time saves as well as updates so the audit predecessor is exact.
    await client.query("select pg_advisory_xact_lock(hashtextextended('role-definition:' || $1, 0))", [parsed.data.id]);
    const previous = (await client.query('select * from role_definitions where id = $1 for update', [parsed.data.id])).rows[0];
    const result = await client.query( `
      insert into role_definitions (id, name, department, description, active)
      values ($1,$2,$3,$4,$5)
      on conflict (id) do update set
        name = excluded.name,
        department = excluded.department,
        description = excluded.description,
        active = excluded.active,
        updated_at = now()
      returning *
    `, [parsed.data.id, parsed.data.name, parsed.data.department, parsed.data.description || null, parsed.data.active]);
    await audit(client, req, {
      module: 'Role Definition',
      action: previous ? 'Update Role Definition' : 'Create Role Definition',
      entityType: 'RoleDefinition',
      entityId: parsed.data.id,
      oldValue: previous,
      newValue: result.rows[0],
      details: 'Saved deployment-wide job role definition',
      organizationScope: null,
    });
    await client.query('commit');
    res.json(result.rows);
  } catch (error) {
    await client?.query('rollback').catch(() => {});
    console.error(error);
    res.status(500).json({error: 'Database operation failed'});
  } finally {
    client?.release();
  }
});
app.delete(['/api/role-definitions/:id', '/api/v1/role-definitions/:id'], requireDatabase, requireAuth, requirePermission('settings.manage'), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const role = await lockCatalogRemoval(client, req, res, 'roles');
    if (!role) return;
    const employeeCount = Number((await client.query('select count(*)::int as count from employees where designation = $1', [role.name])).rows[0]?.count || 0);
    const allocationCount = Number((await client.query('select count(*)::int as count from project_allocations where role_on_project = $1', [role.name])).rows[0]?.count || 0);
    if (employeeCount > 0 || allocationCount > 0) {
      await audit(client, req, {
        module: 'Role Definition',
        action: 'Delete Blocked',
        entityType: 'RoleDefinition',
        entityId: req.params.id,
        oldValue: role,
        details: `Blocked deactivation of role ${role.name}; it is still in use`,
        reason: `${employeeCount} employee(s), ${allocationCount} allocation(s)`,
        organizationScope: null,
      });
      await client.query('commit');
      res.status(409).json({ error: 'Role definition is still used by employees or allocations', employeeCount, allocationCount });
      return;
    }
    const result = await client.query('update role_definitions set active = false, updated_at = now() where id = $1 returning *', [req.params.id]);
    await audit(client, req, {
      module: 'Role Definition',
      action: 'Deactivate Role Definition',
      entityType: 'RoleDefinition',
      entityId: req.params.id,
      oldValue: role,
      newValue: result.rows[0],
      details: `Deactivated role definition ${role.name}`,
      organizationScope: null,
    });
    await client.query('commit');
    res.json(result.rows[0]);
  } catch (error) {
    await client.query('rollback');
    console.error(error);
    res.status(500).json({ error: 'Role definition deactivation failed' });
  } finally {
    client.release();
  }
});
const auditHistoryRouter = createAuditHistoryRouter({
  pool,
  exportPool: reportExportPool,
  requireDatabase,
  requireAuth,
  requireIdentity,
  requirePermission,
  audit,
});
app.use('/api', auditHistoryRouter);
app.use('/api/v1', auditHistoryRouter);
const organizationAuditRouter = createOrganizationAuditRouter({
  pool,
  requireDatabase,
  requireAuth,
  requireIdentity,
  requirePermission,
  getEffectivePermissionsForUser,
  audit,
});
app.use('/api', organizationAuditRouter);
app.use('/api/v1', organizationAuditRouter);

app.post('/api/audit-events', requireDatabase, requireAuth, async (req, res) => {
  const schema = z.object({
    action: z.enum(['Export', 'Import', 'Notify']),
    module: z.string().min(1).max(120),
    details: z.string().min(1).max(1000),
    entityType: z.string().max(120).optional(),
    entityId: z.string().max(160).optional(),
    newValue: z.unknown().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  try {
    await audit(pool, req, {
      ...parsed.data,
      source: parsed.data.action,
    });
    res.status(201).json({ status: 'ok' });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Audit event failed' });
  }
});

const utilizationReportSchema = z.object({
  date: strictIsoDateSchema.optional(),
  months: z.coerce.number().int().min(1).max(24).optional(),
});

const readUtilizationReport = async (client, req, mode, options) => {
  const settingsResult = await client.query('select key, value from system_settings');
  const settings = Object.fromEntries(settingsResult.rows.map(row => [row.key, row.value]));
  const expectedWeeklyHours = Number(settings.expectedWeeklyHours ?? 40);
  const highThreshold = Number(settings.utilizationThresholdHigh ?? 100);
  const lowThreshold = Number(settings.utilizationThresholdLow ?? 80);
  const benchThreshold = Number(settings.benchThreshold ?? 20);

  const reportDate = options.date ?? todayIso();
  const forecastMonths = options.months ?? 3;
  const forecastDate = new Date(`${reportDate}T00:00:00.000Z`);
  forecastDate.setUTCMonth(forecastDate.getUTCMonth() + forecastMonths);
  const targetDate = mode === 'forecast' ? forecastDate.toISOString().slice(0, 10) : reportDate;
  const includeProposed = mode === 'forecast';

  const params = [targetDate, expectedWeeklyHours, highThreshold, lowThreshold, benchThreshold, includeProposed, mode, reportDate];
  const scopeWhere = buildEmployeeScopeWhere(req, params, 'e');
  const projectScope = buildProjectScopeWhere(req, params, 'p');

  const result = await client.query(`
      with scoped_employees as (
        select e.*,
          coalesce(jsonb_agg(ecdm.country_director_id) filter (where ecdm.country_director_id is not null), '[]'::jsonb) as mapped_country_director_ids
        from employees e
        left join employee_country_director_map ecdm on ecdm.employee_id = e.id
        where ${scopeWhere}
        group by e.id
      ),
      employee_load as (
        select
          e.id,
          e.employee_id,
          e.name,
          e.email,
          e.designation,
          e.department,
          e.country,
          e.reporting_manager_id,
          e.primary_country_director_id,
          e.mapped_country_director_ids,
          e.status,
          e.utilization_eligible,
          e.joining_date,
          e.exit_date,
          e.standard_weekly_hours,
          e.capacity_type,
          e.contract_type,
          e.leave_policy_id,
          e.entra_object_id,
          e.teams_user_id,
          not coalesce(bool_or(
            pa.status = 'Active' and (p.status = 'Active' or ($6::boolean and p.status='Proposed'))
            and greatest(pa.start_date,p.start_date,$8::date) <= least(pa.end_date,p.end_date,$1::date)
            and (${projectScope}) is not true
          ) filter (where p.id is not null),false) as complete,
          coalesce(sum(pa.percentage) filter (
            where pa.status = 'Active'
              and p.id is not null
              and (p.status = 'Active' or ($6::boolean and p.status = 'Proposed'))
              and p.start_date <= $1::date
              and p.end_date >= $1::date
              and pa.start_date <= $1::date
              and pa.end_date >= $1::date
          ), 0) as planned_utilization,
          count(distinct p.id) filter (
            where pa.status = 'Active'
              and p.id is not null
              and (p.status = 'Active' or ($6::boolean and p.status = 'Proposed'))
              and p.start_date <= $1::date
              and p.end_date >= $1::date
              and pa.start_date <= $1::date
              and pa.end_date >= $1::date
          )::int as active_project_count
        from scoped_employees e
        left join project_allocations pa on pa.employee_id = e.id and pa.organization_id=e.organization_id and pa.legal_entity_id=e.legal_entity_id
        left join projects p on p.id = pa.project_id and p.organization_id=pa.organization_id and p.legal_entity_id=pa.legal_entity_id
        where e.status = 'Active' and e.utilization_eligible = true
        group by e.id, e.employee_id, e.name, e.email, e.designation, e.department, e.country,
          e.reporting_manager_id, e.primary_country_director_id, e.mapped_country_director_ids, e.status,
          e.utilization_eligible, e.joining_date, e.exit_date, e.standard_weekly_hours, e.capacity_type,
          e.contract_type, e.leave_policy_id, e.entra_object_id, e.teams_user_id
      ),
      latest_approved as (
        select distinct on (t.employee_id)
          t.employee_id,
          t.week_ending,
          t.billable_hours,
          round((t.billable_hours / nullif($2::numeric, 0)) * 1000) / 10 as actual_utilization
        from timesheets t
        join scoped_employees se on se.id=t.employee_id and se.organization_id=t.organization_id and se.legal_entity_id=t.legal_entity_id
        where t.status = 'Approved' and t.week_ending <= $8::date
        order by t.employee_id, t.week_ending desc
      )
      select
        el.id,
        el.employee_id,
        el.name,
        el.email,
        el.designation,
        el.department,
        el.country,
        el.reporting_manager_id,
        el.primary_country_director_id,
        el.mapped_country_director_ids,
        cd.name as country_director_name,
        el.status,
        el.utilization_eligible,
        el.joining_date,
        el.exit_date,
        el.standard_weekly_hours,
        el.capacity_type,
        el.contract_type,
        el.leave_policy_id,
        el.entra_object_id,
        el.teams_user_id,
        case when el.complete then el.planned_utilization end as planned_utilization,
        coalesce(la.actual_utilization, 0) as actual_utilization,
        la.week_ending::timestamp at time zone 'UTC' as latest_approved_week,
        case when el.complete then el.active_project_count end as active_project_count,
        case
          when not el.complete then 'Unavailable'
          when el.planned_utilization > $3::numeric then 'Overloaded'
          when el.planned_utilization <= $5::numeric then 'Bench'
          when el.planned_utilization < $4::numeric then 'Underutilized'
          else 'Balanced'
        end as utilization_band
      from employee_load el
      left join latest_approved la on la.employee_id = el.id
      left join country_directors cd on cd.id = el.primary_country_director_id
      where (
        not (upper(el.employee_id) like 'PM-%' or el.designation = 'Project Manager')
        or not el.complete
        or el.active_project_count > 0
        or el.planned_utilization > 0
      )
      order by
        case when $7 = 'actual' then coalesce(la.actual_utilization, 0) when el.complete then el.planned_utilization end desc nulls last,
        el.name, el.id
    `, params);
  const coverage = weeklyCoverage(result.rows, expectedWeeklyHours);
  const complete = result.rows.filter(row => row.planned_utilization !== null);
  return {
    mode,
    asOfDate: targetDate,
    sourceDate: reportDate,
    forecastMonths: mode === 'forecast' ? forecastMonths : null,
    expectedWeeklyHours,
    thresholds: {
      high: highThreshold,
      low: lowThreshold,
      bench: benchThreshold,
    },
    summary: {
      rows: result.rows.length,
      averagePlanned: complete.length !== result.rows.length ? null : result.rows.length
        ? Number((result.rows.reduce((sum, row) => sum + Number(row.planned_utilization), 0) / result.rows.length).toFixed(1))
        : 0,
      actualWorkerCount: coverage.measured,
      actualBelowThreshold: result.rows.filter(row => row.latest_approved_week && expectedWeeklyHours > 0 &&
        (Number(row.actual_utilization) < lowThreshold || Number(row.actual_utilization) <= benchThreshold)).length,
      averageActual: coverage.average,
      overloaded: complete.filter(row => Number(row.planned_utilization) > highThreshold).length,
      underutilized: complete.filter(row => {
        const planned = Number(row.planned_utilization);
        return planned < lowThreshold && planned > benchThreshold;
      }).length,
      bench: complete.filter(row => Number(row.planned_utilization) <= benchThreshold).length,
    },
    rows: result.rows,
  };
};

const getUtilizationReport = async (req, res, mode) => {
  const parsed = utilizationReportSchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({error:parsed.error.flatten()});
  try {
    const report = await readUtilizationReport(pool, req, mode, parsed.data);
    if (mode === 'planned' || mode === 'actual') {
      report.exportToken = utilizationRosterToken(report, req);
      res.set('Cache-Control','no-store');
    }
    res.json(report);
  } catch (error) {
    console.error(error);
    res.status(500).json({error:'Utilization report failed'});
  }
};

const utilizationExportOptions = {
  pool:reportExportPool, readUtilizationReport, audit,
  logError:error => console.error('Utilization export failed',error?.code ?? 'UNKNOWN'),
};
app.post('/api/reports/utilization-analysis/export', requireDatabase, requireAuth,
  requirePermission('reports.view_utilization'), requirePermission('reports.export'),
  utilizationAnalysisExport({...utilizationExportOptions,
    commandSchema:z.union([
      z.object({date:strictIsoDateSchema.optional()}).strict(),
      z.object({date:strictIsoDateSchema,expectedWeeklyToken:z.string().regex(/^[a-f0-9]{64}$/)}).strict(),
    ])}));
app.post('/api/reports/planned-utilization/export', requireDatabase, requireAuth,
  requirePermission('reports.view_utilization'), requirePermission('reports.export'),
  plannedUtilizationExport({...utilizationExportOptions, commandSchema:z.object({
    date:strictIsoDateSchema,
    expectedToken:z.string().regex(/^[a-f0-9]{64}$/),
    workerIds:z.array(z.string().min(1).max(200)).refine(ids => new Set(ids).size === ids.length),
  }).strict()}));

const actualExportFields = {
  sourceDate:strictIsoDateSchema,
  month:z.string().regex(/^(?:all|(?!0000)\d{4}-(?:0[1-9]|1[0-2]))$/),
  status:z.enum(['Consolidated','Approved Only','Pending Review']),
  expectedDigest:z.string().regex(/^[a-f0-9]{64}$/),
};
app.post('/api/reports/worklog-audit/export', requireDatabase, requireAuth,
  requirePermission('timesheets.submit'), requirePermission('employees.view'), requirePermission('reports.export'),
  worklogAuditExport({pool:reportExportPool, audit, employeeDirectoryScope, buildProjectScopeWhere,
    logError:error => console.error('Worklog Audit export failed',error?.code ?? 'UNKNOWN')}));

app.post('/api/reports/actual-utilization/export', requireDatabase, requireAuth,
  requirePermission('reports.view_utilization'), requirePermission('timesheets.submit'),
  requirePermission('employees.view'), requirePermission('reports.export'),
  actualUtilizationExport({...utilizationExportOptions, timesheetListQuery, employeeDirectoryScope,
    commandSchema:z.discriminatedUnion('mode',[
      z.object({...actualExportFields,mode:z.literal('global')}).strict(),
      z.object({...actualExportFields,mode:z.literal('visible'),search:z.string()}).strict(),
    ])}));

app.post('/api/reports/forecast-utilization/export', requireDatabase, requireAuth,
  requirePermission('reports.view_utilization'), requirePermission('employees.view'),
  requirePermission('projects.view'), requirePermission('timesheets.submit'), requirePermission('reports.export'),
  forecastUtilizationExport({...utilizationExportOptions, employeeDirectoryScope, projectDirectoryScope,
    commandSchema:z.object({
      sourceDate:strictIsoDateSchema,
      horizonMonths:z.number().int().min(1).max(3),
      department:z.string().nullable(),
      search:z.string(),
      expectedDigest:z.string().regex(/^[a-f0-9]{64}$/),
    }).strict().refine(({sourceDate,horizonMonths}) => {
      try {
        nativeCheckpoint(sourceDate,horizonMonths);
        return true;
      } catch {
        return false;
      }
    })}));

const catalogDirectoryOptions = {
  pool:reportExportPool, audit, employeeDirectoryScope, projectDirectoryScope, buildProjectScopeWhere,
  logError:error => console.error('Catalogue directory export failed',error?.code ?? 'UNKNOWN'),
};
const catalogExportGuards = [requireDatabase, requireAuth, requirePermission('reports.export')];
app.post('/api/reports/employee-directory/export', ...catalogExportGuards, requirePermission('employees.view'),
  requirePermission('projects.view'), requirePermission('timesheets.submit'),
  catalogDirectoryExport('employee-directory',catalogDirectoryOptions));
app.post('/api/reports/project-master/export', ...catalogExportGuards, requirePermission('projects.view'),
  catalogDirectoryExport('project-master',catalogDirectoryOptions));
app.post('/api/reports/allocation-matrix/export', ...catalogExportGuards, requirePermission('projects.view'),
  requirePermission('timesheets.submit'), catalogDirectoryExport('allocation-matrix',catalogDirectoryOptions));

const operationalRegisterExportOptions = {
  pool:reportExportPool, audit, employeeDirectoryScope, projectDirectoryScope, dateSchema:strictIsoDateSchema,
  logError:error => console.error('Operational register export failed',error?.code ?? 'UNKNOWN'),
};
const operationalExportGuards = [
  requireDatabase, requireAuth, requirePermission('reports.export'), requirePermission('employees.view'),
  requirePermission('projects.view'), requirePermission('timesheets.submit'),
];
app.post('/api/reports/employee-master/export', ...operationalExportGuards,
  (req,res,next) => req.user.activeRole === 'Employee' ? res.status(403).json({error:'Employee Master is unavailable for the active role.'}) : next(),
  createOperationalRegisterExport('employee-master',operationalRegisterExportOptions));
app.post('/api/reports/project-registry/export', ...operationalExportGuards,
  createOperationalRegisterExport('project-registry',operationalRegisterExportOptions));
app.post('/api/reports/allocation-control/export', ...operationalExportGuards, requirePermission('allocations.view'),
  createOperationalRegisterExport('allocation-control',operationalRegisterExportOptions));

app.get('/api/reports/planned-utilization', requireDatabase, requireAuth, requirePermission('reports.view_utilization'), (req, res) => {
  getUtilizationReport(req, res, 'planned');
});
app.get('/api/reports/actual-utilization', requireDatabase, requireAuth, requirePermission('reports.view_utilization'), (req, res) => {
  getUtilizationReport(req, res, 'actual');
});
app.get('/api/reports/forecast-utilization', requireDatabase, requireAuth, requirePermission('reports.view_utilization'), (req, res) => {
  getUtilizationReport(req, res, 'forecast');
});

const readResourcePlanningPayload = async (client,req) => {
  const asOfDate = String(req.query.date || todayIso()).slice(0, 10);
  const employeeParams = [];
  const employeeScopeWhere = buildEmployeeScopeWhere(req, employeeParams, 'e');
  const settingsRows = (await client.query('select key, value from system_settings')).rows;
  const settings = Object.fromEntries(settingsRows.map(row => [row.key, row.value]));
  const highThreshold = Number(settings.utilizationThresholdHigh ?? 100);
  const lowThreshold = Number(settings.utilizationThresholdLow ?? 80);
  const benchThreshold = Number(settings.benchThreshold ?? 20);

  const employees = (await client.query(`
    select e.*,to_char(e.joining_date,'YYYY-MM-DD') as "joiningDate",to_char(e.exit_date,'YYYY-MM-DD') as "exitDate",e.legal_entity_id as "legalEntityId",
      coalesce(array_agg(distinct ecdm.country_director_id) filter (where ecdm.country_director_id is not null), '{}') as mapped_country_director_ids
    from employees e
    left join employee_country_director_map ecdm on ecdm.employee_id = e.id
    where e.status = 'Active' and e.utilization_eligible = true and ${employeeScopeWhere}
    group by e.id
    order by e.name
  `, employeeParams)).rows;
  const employeeIds = employees.map(employee => employee.id);
  if (employeeIds.length === 0) {
    return {
      generatedAt: new Date().toISOString(),
      asOfDate,
      summary: {
        people: 0,
        averagePlanned: 0,
        unavailableLoadCount: 0,
        averageAvailabilityAdjustedCapacity: null,
        benchCount: 0,
        overloadedCount: 0,
        underloadedCount: 0,
        rollOffSoonCount: 0,
      },
      rows: [],
    };
  }

  const allocationParams = [employeeIds, asOfDate, req.organizationScope.organizationId, req.organizationScope.legalEntityId];
  const projectVisibility = buildProjectScopeWhere(req, allocationParams, 'p');
  const allocationsResult = await client.query(`
      with applicable as (select
        pa.id as allocation_id,
        pa.employee_id,
        pa.project_id,
        pa.percentage::numeric as percentage,
        pa.billable and p.billable as billable,
        pa.start_date,
        pa.end_date,
        p.project_code,
        p.name as project_name,
        p.client,
        p.manager_name,
        (${projectVisibility}) as visible
      from project_allocations pa
      join projects p on p.id = pa.project_id and p.organization_id=pa.organization_id and p.legal_entity_id=pa.legal_entity_id
      where pa.employee_id = any($1)
        and pa.organization_id=$3 and pa.legal_entity_id=$4
        and pa.status = 'Active'
        and p.status in ('Active', 'Proposed')
        and p.start_date <= $2::date
        and p.end_date >= $2::date
        and pa.start_date <= $2::date
        and pa.end_date >= $2::date
      )
      select employee_id, bool_and(visible is true) as complete,
        coalesce(jsonb_agg(to_jsonb(applicable)-'employee_id'-'visible' order by percentage desc,project_name,allocation_id)
          filter(where visible),'[]'::jsonb) as allocations
      from applicable group by employee_id
    `, allocationParams);
  const availabilityByEmployee = await annualPlanningAvailability(client,req,employees,asOfDate);
  const actualResult = await client.query(`
      select distinct on (employee_id)
        employee_id,
        round((billable_hours / nullif($1::numeric, 0)) * 1000) / 10 as actual_utilization
      from timesheets
      where status = 'Approved' and employee_id = any($2) and week_ending <= $3::date
        and organization_id=$4 and legal_entity_id=$5
      order by employee_id, week_ending desc
    `, [Number(settings.expectedWeeklyHours || 40), employeeIds, asOfDate, req.organizationScope.organizationId, req.organizationScope.legalEntityId]);

  const allocationsByEmployee = new Map(allocationsResult.rows.map(row=>[row.employee_id,row]));
  const actualByEmployee = new Map(actualResult.rows.map(row => [row.employee_id, Number(row.actual_utilization || 0)]));

  const rows = employees.map(employee => {
    const source = allocationsByEmployee.get(employee.id);
    const allocations = source?.allocations ?? [];
    const complete = source?.complete ?? true;
    const availability = availabilityByEmployee.get(employee.id);
    const standardWeeklyHours = Number(employee.standard_weekly_hours || settings.expectedWeeklyHours || 40);
    const plannedUtilization = round1(allocations.reduce((sum, allocation) => sum + allocation.percentage, 0));
    const billableAllocationPercent = round1(allocations.filter(allocation => allocation.billable).reduce((sum, allocation) => sum + allocation.percentage, 0));
    const rollOffDate = allocations.length ? allocations.map(allocation => allocation.end_date).sort()[0] : null;
    return {
      employee_id: employee.id,
      employee_code: employee.employee_id,
      employee_name: employee.name,
      department: employee.department,
      country: employee.country,
      capacity_type: employee.capacity_type,
      contract_type: employee.contract_type,
      standard_weekly_hours: standardWeeklyHours,
      planned_utilization: complete ? plannedUtilization : null,
      actual_utilization: actualByEmployee.get(employee.id) || 0,
      availability_hours: availability.hours,
      availability_adjusted_capacity_percent: availability.percent,
      approved_leave_days: availability.leaveDays,
      holiday_days: availability.holidayDays,
      active_project_count: complete ? new Set(allocations.map(allocation => allocation.project_id)).size : null,
      billable_allocation_percent: complete ? billableAllocationPercent : null,
      bench: complete && plannedUtilization <= benchThreshold,
      overloaded: complete && plannedUtilization > highThreshold,
      underloaded: complete && plannedUtilization < lowThreshold && plannedUtilization > benchThreshold,
      roll_off_date: complete ? rollOffDate : null,
      allocations,
    };
  }).sort((a, b) => (b.planned_utilization ?? -1) - (a.planned_utilization ?? -1) || a.employee_name.localeCompare(b.employee_name));

  const rollOffSoonCount = rows.filter(row => rollsOffSoon(asOfDate, row.roll_off_date)).length;
  const unavailableLoadCount = rows.filter(row => row.planned_utilization === null).length;

  return {
    generatedAt: new Date().toISOString(),
    asOfDate,
    summary: {
      people: rows.length,
      unavailableLoadCount,
      averagePlanned: unavailableLoadCount ? null : round1(rows.reduce((sum, row) => sum + row.planned_utilization, 0) / rows.length),
      averageAvailabilityAdjustedCapacity: rows.every(row=>row.availability_adjusted_capacity_percent !== null) ? round1(rows.reduce((sum, row) => sum + row.availability_adjusted_capacity_percent, 0) / rows.length) : null,
      benchCount: rows.filter(row => row.bench).length,
      overloadedCount: rows.filter(row => row.overloaded).length,
      underloadedCount: rows.filter(row => row.underloaded).length,
      rollOffSoonCount,
    },
    rows,
  };
};

const getResourcePlanningPayload = async req => {
  const client = await pool.connect();
  try {
    await client.query('begin isolation level repeatable read read only');
    const result = await readResourcePlanningPayload(client,req);
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
};

app.get('/api/reports/resource-planning', requireDatabase, requireAuth, requirePermission('allocations.view'), requireModuleRelease('planning'), async (req, res) => {
  try {
    res.json(await getResourcePlanningPayload(req));
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Resource planning report failed' });
  }
});

app.get('/api/reports/workforce-command-center', requireDatabase, requireAuth, requirePermission('reports.data_quality'), async (req, res) => {
  try {
    const approvalParams = ['Pending'];
    const approvalScopeWhere = buildApprovalScopeWhere(req, approvalParams);
    const integrationParams = [];
    const integrationEmployeeScopeWhere = buildEmployeeScopeWhere(req, integrationParams, 'e');
    const notificationParams = [];
    const notificationEmployeeScopeWhere = buildEmployeeScopeWhere(req, notificationParams, 'e');
    const staffingParams = [];
    const staffingProjectScopeWhere = buildProjectScopeWhere(req, staffingParams, 'p');
    const [planning, quality, sla, integrations, notificationRiskResult, staffingRiskResult] = await Promise.all([
      getResourcePlanningPayload(req),
      getDataQualityPayload(req, pool, 4),
      pool.query(`
        select
          count(*)::int as pending,
          count(*) filter (where ar.due_at is not null and ar.due_at < now())::int as overdue
        from approval_records ar
        left join employees e on e.id = ar.subject_employee_id
        where ar.status = $1 and ar.entity_type not in ('CommercialCandidateApproval','TmBillingEligibilityApproval','InvoiceBatchApproval','MilestoneBillingEligibilityApproval') and ${approvalScopeWhere}
      `, approvalParams),
      pool.query(`
        with scoped_employees as (
          select e.id
          from employees e
          where e.status = 'Active' and ${integrationEmployeeScopeWhere}
        )
        select
          (select count(*)::int from scoped_employees e where not exists (select 1 from identity_provider_links ipl where ipl.employee_id = e.id and ipl.status = 'Linked')) as missing_identity_links,
          (select count(*)::int from scoped_employees e where not exists (select 1 from teams_user_links tul where tul.employee_id = e.id and tul.status = 'Linked')) as missing_teams_links
      `, integrationParams),
      pool.query(`
        select count(*)::int as failed
        from notification_delivery_attempts nda
        join notification_events ne on ne.id = nda.notification_id
        join employees e on e.id = ne.recipient_employee_id
        where nda.status = 'Failed' and ${notificationEmployeeScopeWhere}
      `, notificationParams),
      pool.query(`
        select count(*)::int as staffing_risks
        from projects p
        where p.status in ('Active', 'Proposed')
          and ${staffingProjectScopeWhere}
          and not exists (
            select 1 from project_allocations pa
            where pa.project_id = p.id and pa.status = 'Active' and pa.start_date <= current_date and pa.end_date >= current_date
          )
      `, staffingParams),
    ]);
    const topRisks = [
      ...planning.rows.filter(row => row.overloaded).slice(0, 4).map(row => ({
        riskType: 'Overload',
        severity: 'Critical',
        description: `${row.employee_name} is planned at ${row.planned_utilization}%.`,
        owner: row.department,
      })),
      ...quality.issues.map(issue => ({
        riskType: issue.issue_type,
        severity: 'Warning',
        description: issue.impact,
        owner: issue.owner,
      })),
    ];
    res.json({
      generatedAt: new Date().toISOString(),
      dataConfidenceScore: quality.score,
      leaveAdjustedAvailabilityHours: planning.rows.some(row=>row.availability_hours===null) ? null : round1(planning.rows.reduce((sum, row) => sum + row.availability_hours, 0)),
      pendingApprovalLoad: sla.rows[0]?.pending || 0,
      overdueApprovalLoad: sla.rows[0]?.overdue || 0,
      notificationDeliveryRisk: notificationRiskResult.rows[0]?.failed || 0,
      missingIdentityLinks: integrations.rows[0]?.missing_identity_links || 0,
      missingTeamsLinks: integrations.rows[0]?.missing_teams_links || 0,
      projectStaffingRisks: staffingRiskResult.rows[0]?.staffing_risks || 0,
      benchCount: planning.summary.benchCount,
      unavailableLoadCount: planning.summary.unavailableLoadCount ?? 0,
      overloadedCount: planning.summary.overloadedCount,
      underloadedCount: planning.summary.underloadedCount,
      topRisks,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Workforce command center report failed' });
  }
});

const qualityPageSize = 200;
const getDataQualityPayload = async (req, db = pool, limit = qualityPageSize, offset = 0, issueType = null) => {
  const params = [];
  const employeeScopeWhere = buildEmployeeScopeWhere(req, params, 'e');
  const projectScopeWhere = buildProjectScopeWhere(req, params, 'p');
  const projectOnly = '$' + params.push(req.user.activeRole === 'ProjectManager');
  const rateIssues = dataQualityRateIssues(req, params);
  const missingIssues = dataQualityMissingSubmissionIssues(req, params);
  const canReadReviewers = '$' + params.push(limit !== 0 && ['approvals.view','timesheets.submit','employees.view']
    .every(permission => req.user.permissions.includes(permission)));
  const issueTypeFilter = '$' + params.push(issueType);
  const result = await db.query(`
    with scoped_employees as (
      select e.*
      from employees e
      where ${employeeScopeWhere}
    ),
    scoped_projects as (
      select p.id,p.name,p.organization_id,p.legal_entity_id,p.start_date,p.end_date
      from projects p where ${projectScopeWhere}
    ),
    scoped_allocations as (
      select pa.*, p.name as project_name, p.start_date as project_start_date, p.end_date as project_end_date
      from project_allocations pa
      join scoped_employees e on e.id = pa.employee_id
        and e.organization_id=pa.organization_id and e.legal_entity_id=pa.legal_entity_id
      join scoped_projects p on p.id = pa.project_id
        and p.organization_id=pa.organization_id and p.legal_entity_id=pa.legal_entity_id
    ),
    operational_issues as (
      select
        'Employee' as entity_type,
        e.id as entity_id,
        e.name as entity,
        'Missing reporting manager' as issue_type,
        coalesce(e.email, e.employee_id) as owner,
        'Approval routing and team views may be unreliable.' as impact,
        'Confirm whether this person should have a manager. If so, assign the approved manager.' as suggested_action
      from scoped_employees e
      where e.status = 'Active' and e.reporting_manager_id is null

      union all

      select
        'Employee',
        e.id,
        e.name,
        'Missing capacity profile',
        coalesce(e.email, e.employee_id),
        'Availability and utilization handover checks cannot be fully trusted.',
        'Set standard weekly hours, capacity type, and contract type.'
      from scoped_employees e
      where e.status = 'Active'
        and (e.standard_weekly_hours is null or e.capacity_type is null or e.contract_type is null)

      union all

      select
        'Employee',
        e.id,
        e.name,
        'Missing Teams identity link',
        coalesce(e.email, e.employee_id),
        'Future Teams approvals and reminders cannot target this user.',
        'If Teams delivery is required, verify the Teams link. Check sign-in separately.'
      from scoped_employees e
      where e.status = 'Active' and not exists (
        select 1 from teams_user_links tul where tul.employee_id = e.id and tul.status = 'Linked'
      )

      union all

      select
        'Employee',
        e.id,
        e.name,
        'Demo data remnant',
        coalesce(e.email, e.employee_id),
        'Production handover may still contain seeded demo records.',
        'Confirm whether this is a test record. Review access and ownership before production handover.'
      from scoped_employees e
      where e.email ilike '%.demo' or e.email ilike '%@example.test'

      union all

      select
        'Allocation',
        sa.id,
        sa.project_name,
        'Allocation outside project timeline',
        sa.employee_id,
        'Planned and forecast utilization can be incorrect for this assignment.',
        'Adjust allocation dates to fit within the project start and end dates.'
      from scoped_allocations sa
      where sa.start_date < sa.project_start_date or sa.end_date > sa.project_end_date

      union all

      ${dataQualityWorkDateIssues}

      union all

      ${dataQualityLateSubmissionIssues(projectOnly)}
    ), issues as (
      select operational_issues.*, null::jsonb evidence from operational_issues
      union all
      ${dataQualityPendingApprovalIssues(projectOnly, canReadReviewers)}
      ${rateIssues}
      ${missingIssues}
    ), counts as (
      select issue_type, count(*)::int as count from issues group by issue_type
    ), page as (
      select * from issues
      where ${issueTypeFilter}::text is null or issue_type = ${issueTypeFilter}
      order by issue_type, entity, entity_type, entity_id
      limit $${params.length + 1} offset $${params.length + 2}
    )
    select (select count(*)::int from scoped_employees) as total_records,
      coalesce((select sum(count)::int from counts), 0) as issue_count,
      coalesce((select json_object_agg(issue_type, count) from counts), '{}') as by_type,
      coalesce((select json_agg(case when evidence is null then to_jsonb(page)-'evidence' else to_jsonb(page) end
        order by issue_type, entity, entity_type, entity_id) from page), '[]') as issues,
      statement_timestamp() as generated_at
  `, [...params, limit, offset]);
  const {total_records: totalRecords, issue_count: issueCount, by_type: byType, issues, generated_at: observedAt} = result.rows[0];
  const denominator = Math.max(totalRecords * 4, 1);
  const score = Math.max(0, Math.round(((denominator - issueCount) / denominator) * 100));
  return {
    score,
    totalRecords,
    issueCount,
    byType,
    issues,
    generatedAt: observedAt.toISOString(),
  };
};

app.get('/api/reports/data-quality', requireDatabase, requireAuth, requirePermission('reports.data_quality'), async (req, res) => {
  try {
    const page = req.query.page ?? '1';
    if (typeof page !== 'string' || !/^[1-9]\d{0,8}$/.test(page)) {
      return res.status(400).json({error:'Choose a positive page number of up to nine digits.'});
    }
    const filter = dataQualityIssueType.optional().safeParse(req.query.issueType);
    if (!filter.success) return res.status(400).json({error:'Choose a valid Data Quality issue type.'});
    res.json(await getDataQualityPayload(req, pool, qualityPageSize, (Number(page) - 1) * qualityPageSize, filter.data));
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Data quality report failed' });
  }
});
app.post('/api/reports/data-quality/export', requireDatabase, requireAuth, requirePermission('reports.data_quality'),
  requirePermission('reports.export'), dataQualityExport({pool: reportExportPool, getDataQualityPayload, audit}));

app.get('/api/reports/dashboard/client-deployment',requireDatabase,requireAuth,
  ...['reports.view_utilization','employees.view','projects.view','allocations.view'].map(p=>requirePermission(p)),async(req,res)=>{
    const input=z.object({date:strictIsoDateSchema,directorId:z.string().min(1).max(200).optional()}).strict().safeParse(req.query);
    if(!input.success)return res.status(400).json({error:'Choose a valid planning date and director.'});
    let db;
    try {
      db=await pool.connect();
      await db.query('begin isolation level repeatable read read only');
      const report=await clientDeployment(db,req,input.data.date,input.data.directorId??null,buildEmployeeScopeWhere,buildProjectScopeWhere);
      await db.query('commit');
      res.json(report);
    } catch {
      if(db)await db.query('rollback').catch(()=>{});
      res.status(503).json({error:'Client deployment report unavailable.'});
    } finally {db?.release();}
  });
app.get('/api/reports/dashboard/missing-submissions',requireDatabase,requireAuth,requirePermission('reports.data_quality'),
  requirePermission('employees.view'),requirePermission('timesheets.submit'),async(req,res)=>{
    const input=z.object({date:strictIsoDateSchema,directorId:z.string().min(1).max(200).optional()}).strict().safeParse(req.query);
    if(!input.success) return res.status(400).json({error:'Choose a valid reporting date and director.'});
    try {
      res.json(await missingSubmissions(pool,req,input.data.date,input.data.directorId ?? null,buildEmployeeScopeWhere));
    } catch {
      res.status(500).json({error:'Weekly submission report unavailable.'});
    }
  });
app.get('/api/reports/dashboard', requireDatabase, requireAuth, requirePermission('reports.data_quality'), async (req, res) => {
  const params = [];
  const employeeScopeWhere = buildEmployeeScopeWhere(req, params, 'e');
  const projectRiskParams = [];
  const projectScopeWhere = buildProjectScopeWhere(req, projectRiskParams, 'p');
  try {
    const [settingsResult, workforceResult, projectRiskResult, quality, weeklyActuals, staffing] = await Promise.all([
      pool.query('select key, value from system_settings'),
      pool.query(`
        select
          count(*) filter (where e.status = 'Active')::int as active_people,
          count(*) filter (where e.status = 'Active' and e.utilization_eligible = true)::int as utilization_eligible_fte,
          count(*) filter (where e.status = 'Active' and e.utilization_eligible = false)::int as governance_users
        from employees e
        where ${employeeScopeWhere}
      `, params),
      pool.query(`
        select count(distinct p.id)::int as staffing_risks
        from projects p
        where p.status in ('Active', 'Proposed')
          and ${projectScopeWhere}
          and not exists (
            select 1 from project_allocations pa
            where pa.project_id = p.id and pa.status = 'Active'
          )
      `, projectRiskParams),
      getDataQualityPayload(req, pool, 0),
      dashboardWeeklyActuals(req.user.permissions, () => readUtilizationReport(pool, req, 'actual', {})),
      readDashboardStaffing(pool, req, buildProjectScopeWhere),
    ]);
    const settings = Object.fromEntries(settingsResult.rows.map(row => [row.key, row.value]));
    res.json({
      generatedAt: new Date().toISOString(),
      settings,
      workforce: workforceResult.rows[0] || {},
      projectStaffingRisks: Number(projectRiskResult.rows[0]?.staffing_risks || 0),
      staffing,
      pendingTimesheets: quality.byType[pendingApprovalIssueType] ?? 0,
      weeklyActuals,
      dataQuality: quality,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Dashboard report failed' });
  }
});

const importHistoryRouter = createImportHistoryRouter({pool, requireDatabase, requireAuth, requirePermission});
app.use('/api', importHistoryRouter);
app.use('/api/v1', importHistoryRouter);
const projectImportRouter = createProjectImportRouter({
  pool,
  requireDatabase,
  requireAuth,
  requirePermission,
  audit,
  importErrorRowSchema,
  strictIsoDateSchema,
  parseBoolean: parseImportBillable,
  collectDuplicateImportRows,
  resolveImportApplyRowNumbers,
  attachImportErrorSourceIdentifiers,
});
app.use('/api', projectImportRouter);
app.use('/api/v1', projectImportRouter);

app.post(['/api/imports/employees/apply', '/api/v1/imports/employees/apply'], requireDatabase, requireAuth, requirePermission('imports.manage'), async (req, res) => {
  const versioned = req.apiVersion === 'v1';
  let idempotencyKey = null;
  let actorId = null;
  if (versioned) {
    const rawKey = req.get?.('Idempotency-Key') ?? req.headers?.['idempotency-key'];
    if (typeof rawKey !== 'string' || rawKey.length === 0) {
      res.status(400).json({error: {code: 'IDEMPOTENCY_KEY_REQUIRED', message: 'The Idempotency-Key header is required.'}});
      return;
    }
    idempotencyKey = normalizeIdempotencyKey(rawKey);
    if (!idempotencyKey) {
      res.status(400).json({error: {code: 'INVALID_IDEMPOTENCY_KEY', message: 'The Idempotency-Key header is invalid.'}});
      return;
    }
    if (!req.body?.schemaVersion) {
      res.status(400).json({error: {code: 'SCHEMA_VERSION_REQUIRED', message: 'The Employee Master import schema version is required.'}});
      return;
    }
    if (req.body.schemaVersion !== 'employee-master/1') {
      res.status(400).json({error: {code: 'UNSUPPORTED_SCHEMA_VERSION', message: 'The Employee Master import schema version is not supported.'}});
      return;
    }
    actorId = typeof req.user?.sub === 'string' || typeof req.user?.sub === 'number' ? String(req.user.sub) : '';
    if (!actorId) {
      res.status(401).json({error: {code: 'AUTHENTICATION_REQUIRED', message: 'An authenticated account is required.'}});
      return;
    }
  }
  const rowSchema = z.object({
    employeeId: z.string().min(1),
    name: z.string().min(1),
    email: z.string().email(),
    designation: z.string().optional(),
    department: z.string().optional(),
    country: z.string().optional(),
    region: z.string().optional(),
    businessUnit: z.string().optional(),
    reportingManagerId: z.string().optional(),
    primaryCountryDirectorId: z.string().optional(),
    mappedCountryDirectorIds: z.union([z.string(), z.array(z.string())]).optional(),
    status: z.enum(['Active', 'On Leave', 'Exited']).optional(),
    utilizationEligible: z.union([z.boolean(), z.string()]).optional(),
    joiningDate: optionalImportIsoDateSchema,
    exitDate: optionalImportIsoDateSchema,
    standardWeeklyHours: z.union([z.number(), z.string()]).optional(),
    capacityType: z.string().optional(),
    contractType: z.string().optional(),
    entraObjectId: z.string().optional(),
    teamsUserId: z.string().optional(),
    roles: z.union([z.string(), z.array(z.string())]).optional(),
    initialPassword: z.string().optional(),
  });
  const versionedRowSchema = rowSchema.extend({initialPasswordPresent: z.boolean().optional()});
  const legacySchema = z.object({
    fileName: z.string().min(1),
    rows: z.array(rowSchema).min(1),
    totalRows: z.number().int().min(0).optional(),
    clientErrors: z.array(importErrorRowSchema).optional(),
  });
  const versionedSchema = z.object({
    schemaVersion: z.literal('employee-master/1'),
    dryRun: z.boolean().default(false),
    fileName: z.string().min(1),
    rows: z.array(versionedRowSchema),
    totalRows: z.number().int().min(0).optional(),
    clientErrors: z.array(importErrorRowSchema).optional(),
  }).superRefine((data, context) => {
    if (!data.dryRun && data.rows.length === 0) {
      context.addIssue({code: z.ZodIssueCode.custom, path: ['rows'], message: 'At least one valid row is required to apply an import.'});
    }
  });
  const schema = versioned ? versionedSchema : legacySchema;
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json(versioned
      ? {error: {code: 'INVALID_IMPORT_REQUEST', message: 'The Employee Master import request is invalid.'}}
      : {error: parsed.error.flatten()});
    return;
  }

  const dryRun = versioned && parsed.data.dryRun === true;
  if (dryRun && parsed.data.rows.some(row => Object.hasOwn(row, 'initialPassword'))) {
    res.status(400).json({error: {code: 'EMPLOYEE_DRY_RUN_CREDENTIAL_FORBIDDEN', message: 'Employee Master dry-run requests must not include credential values.'}});
    return;
  }
  if (dryRun && parsed.data.fileName !== 'Employee Master import.csv') {
    res.status(400).json({error: {code: 'EMPLOYEE_DRY_RUN_LABEL_REQUIRED', message: 'Employee Master dry-run requests must use the server-controlled import label.'}});
    return;
  }
  if (versioned && !dryRun && parsed.data.rows.some(row => Object.hasOwn(row, 'initialPasswordPresent'))) {
    res.status(400).json({error: {code: 'INVALID_IMPORT_REQUEST', message: 'The Employee Master import request is invalid.'}});
    return;
  }

  const credentials = dryRun ? [] : parsed.data.rows.map(row => row.initialPassword).filter(Boolean);
  const fileName = versioned
    ? 'Employee Master import.csv'
    : redactCredentialEchoes(parsed.data.fileName, credentials);
  const redactedClientErrors = redactCredentialEchoes(parsed.data.clientErrors || [], credentials);
  const clientErrors = versioned
    ? normalizeEmployeeImportClientErrors(redactedClientErrors)
    : redactedClientErrors;
  const operationClientErrors = dryRun
    ? clientErrors.map(({rowNumber, field}) => ({
      rowNumber,
      ...(field ? {field} : {}),
      message: 'The Employee Master row failed preflight validation.',
    }))
    : clientErrors;
  const requestHash = versioned ? hashEmployeeImportRequest({
    schemaVersion: 'employee-master/1',
    totalRows: parsed.data.totalRows ?? parsed.data.rows.length,
    clientErrors: operationClientErrors,
    rows: parsed.data.rows,
  }) : null;
  const client = await pool.connect();
  const {rowNumbers, mappingIsReliable} = resolveImportApplyRowNumbers({
    rows: parsed.data.rows,
    totalRows: parsed.data.totalRows,
    clientErrors: operationClientErrors,
  });
  const duplicateImportRows = collectDuplicateImportRows(parsed.data.rows, row => [
    { field: 'employeeId', value: row.employeeId, label: 'employee ID' },
    { field: 'email', value: row.email, label: 'email' },
  ], index => rowNumbers[index]);
  const errors = [...operationClientErrors, ...duplicateImportRows.errors];
  const importBatchId = crypto.randomUUID();
  let saved = 0;
  const idempotencyChannel = dryRun ? 'Employee Master Dry Run' : 'Employee Master';
  try {
    await client.query('begin');
    if (versioned) {
      const scope = req.organizationScope;
      const lockKey = createScopedIdempotencyLockKey({
        organizationId: scope.organizationId,
        legalEntityId: scope.legalEntityId,
        actorId,
        channel: idempotencyChannel,
        idempotencyKey,
      });
      await client.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [lockKey]);
      const existing = await client.query(
        'select request_hash, batch_id from import_export_idempotency where organization_id=$1 and legal_entity_id=$2 and actor_id=$3 and channel=$4 and idempotency_key=$5',
        [scope.organizationId, scope.legalEntityId, actorId, idempotencyChannel, idempotencyKey],
      );
      if (existing.rowCount > 0) {
        if (existing.rows[0].request_hash !== requestHash) {
          await client.query('rollback');
          res.status(409).json({error: {code: 'IDEMPOTENCY_KEY_REUSED', message: 'This Idempotency-Key was already used with a different request.'}});
          return;
        }
        const previousBatch = await client.query(
          'select * from import_export_logs where id=$1 and organization_id=$2 and legal_entity_id=$3 and channel=$4 limit 1',
          [existing.rows[0].batch_id, scope.organizationId, scope.legalEntityId, 'Employee Master'],
        );
        if (previousBatch.rowCount !== 1) throw new Error('Idempotency record has no matching scoped Employee Master batch.');
        await client.query('commit');
        const batch = previousBatch.rows[0];
        res.json({
          status: batch.status,
          totalRows: batch.total_rows,
          validRows: batch.valid_rows,
          errorRows: batch.error_rows,
          errors: Array.isArray(batch.errors) ? batch.errors : [],
          replayed: true,
          log: batch,
        });
        return;
      }
    }
    if (dryRun) {
      const scope = req.organizationScope;
      const validation = await validateEmployeeImportDryRun({
        client,
        rows: parsed.data.rows,
        rowNumbers,
        duplicateRowNumbers: duplicateImportRows.duplicateRowNumbers,
        duplicateErrors: duplicateImportRows.errors,
        scope,
        assertMayExit: assertWorkerMayExit,
        assertMayReactivate: assertWorkerMayReactivate,
      });
      const safeErrors = safeEmployeeImportDryRunErrors([...operationClientErrors, ...validation.errors]);
      const totalRows = parsed.data.totalRows ?? parsed.data.rows.length;
      await audit(client, req, {
        module: 'Import',
        action: 'Dry Run Employee Master Import',
        entityType: 'ImportBatch',
        entityId: importBatchId,
        oldValue: null,
        newValue: {schemaVersion: 'employee-master/1', status: 'Dry Run', totalRows,
          validRows: validation.validRows, errorRows: safeErrors.length},
        details: 'Validated Employee Master import without applying employee, account, role, scope, lifecycle, or credential changes',
        source: 'Employee Master CSV',
        importBatchId,
        importProcessingResult: 'Dry Run',
      });
      const logResult = await client.query(`
        insert into import_export_logs (id, operation, channel, file_name, status, total_rows, valid_rows, error_rows, errors, user_name, organization_id, legal_entity_id, schema_version, dry_run)
        values ($1,'Import','Employee Master',$2,'Dry Run',$3,$4,$5,$6,$7,$8,$9,'employee-master/1',true)
        returning *
      `, [
        importBatchId,
        'Employee Master import.csv',
        totalRows,
        validation.validRows,
        safeErrors.length,
        safeErrors.length ? JSON.stringify(safeErrors) : null,
        req.user.username,
        scope.organizationId,
        scope.legalEntityId,
      ]);
      await client.query(
        'insert into import_export_idempotency (organization_id, legal_entity_id, actor_id, channel, idempotency_key, request_hash, batch_id) values ($1,$2,$3,$4,$5,$6,$7)',
        [scope.organizationId, scope.legalEntityId, actorId, idempotencyChannel, idempotencyKey, requestHash, importBatchId],
      );
      await client.query('commit');
      res.json({
        status: 'Dry Run',
        totalRows,
        validRows: validation.validRows,
        errorRows: safeErrors.length,
        errors: safeErrors,
        replayed: false,
        log: logResult.rows[0],
      });
      return;
    }
    const directorResult = await client.query('select id from country_directors');
    const directorIds = new Set(directorResult.rows.map(row => row.id));

    for (const [index, row] of parsed.data.rows.entries()) {
      const rowNumber = rowNumbers[index];
      if (duplicateImportRows.duplicateRowNumbers.has(rowNumber)) continue;
      await client.query('select pg_advisory_xact_lock(hashtext($1))', [
        `employee:${req.organizationScope.organizationId}:${row.employeeId}`,
      ]);
      const mappedIds = splitPipeList(row.mappedCountryDirectorIds);
      const primaryDirectorId = row.primaryCountryDirectorId || mappedIds[0] || null;
      const rowErrors = [];
      if (!primaryDirectorId) rowErrors.push({ rowNumber, field: 'primaryCountryDirectorId', message: 'Primary country director is required.' });
      if (primaryDirectorId && !directorIds.has(primaryDirectorId)) rowErrors.push({ rowNumber, field: 'primaryCountryDirectorId', message: 'Primary country director does not exist.' });
      for (const directorId of mappedIds) {
        if (!directorIds.has(directorId)) rowErrors.push({ rowNumber, field: 'mappedCountryDirectorIds', message: `Country director ${directorId} does not exist.` });
      }
      let reportingManagerId = null;
      if (row.reportingManagerId) {
        const manager = (await client.query(`
          select id from employees
          where (id = $1 or employee_id = $1) and status <> 'Exited'
            and organization_id = $2 and legal_entity_id = $3
          limit 1
        `, [row.reportingManagerId, req.organizationScope.organizationId, req.organizationScope.legalEntityId])).rows[0];
        if (!manager) rowErrors.push({ rowNumber, field: 'reportingManagerId', message: 'Reporting manager employee record does not exist or is exited.' });
        reportingManagerId = manager?.id || null;
      }
      const previous = (await client.query(
        'select * from employees where employee_id = $1 and organization_id = $2 and legal_entity_id = $3 limit 1 for update',
        [row.employeeId, req.organizationScope.organizationId, req.organizationScope.legalEntityId],
      )).rows[0];
      if (!previous) {
        const otherLegalEntityEmployee = (await client.query(
          'select id from employees where employee_id = $1 and organization_id = $2 and legal_entity_id is distinct from $3 limit 1 for update',
          [row.employeeId, req.organizationScope.organizationId, req.organizationScope.legalEntityId],
        )).rows[0];
        if (otherLegalEntityEmployee) {
          errors.push({ rowNumber, field: 'employeeId', message: 'Employee ID is already assigned to another legal entity.', code: 'EMPLOYEE_SCOPE_CONFLICT' });
          continue;
        }
      }
      if (reportingManagerId && (reportingManagerId === previous?.id || row.reportingManagerId === row.employeeId)) {
        rowErrors.push({ rowNumber, field: 'reportingManagerId', message: 'Employee cannot report to themselves.' });
      }
      if (reportingManagerId && previous?.id) {
        const cycle = (await client.query(`
          with recursive manager_chain as (
            select id, reporting_manager_id from employees where id = $1 and organization_id = $3 and legal_entity_id = $4
            union all
            select e.id, e.reporting_manager_id
            from employees e
            join manager_chain chain on e.id = chain.reporting_manager_id
            where chain.reporting_manager_id is not null and e.organization_id = $3 and e.legal_entity_id = $4
          )
          select 1 from manager_chain where id = $2 limit 1
        `, [reportingManagerId, previous.id, req.organizationScope.organizationId, req.organizationScope.legalEntityId])).rows[0];
        if (cycle) rowErrors.push({ rowNumber, field: 'reportingManagerId', message: 'Reporting manager would create a circular hierarchy.' });
      }
      if (rowErrors.length > 0) {
        errors.push(...rowErrors);
        continue;
      }
      const targetStatus = row.status || previous?.status || 'Active';
      let effectiveExitDate = row.exitDate;
      if (previous && targetStatus === 'Exited') {
        try {
          effectiveExitDate = await assertWorkerMayExit(
            client,
            previous,
            req.organizationScope,
            previous.status === 'Exited' ? row.exitDate : (row.exitDate || new Date().toISOString().slice(0, 10)),
          );
        } catch (error) {
          if (!['WORKER_DEPENDENCY_CONFLICT', 'WORKER_VERSION_CONFLICT'].includes(error.code)) throw error;
          errors.push({ rowNumber, field: 'status', message: `${error.message}.`, code: error.code });
          continue;
        }
      }
      const employeeExitDate = previous?.status === 'Exited' && targetStatus !== 'Exited'
        ? null
        : effectiveExitDate || previous?.exit_date || null;
      const employeeCode = row.employeeId.toUpperCase();
      const designation = row.designation || previous?.designation || 'Consultant';
      const department = row.department || previous?.department || 'Digital Transformation';
      const defaultUtilizationEligible = !(
        employeeCode.startsWith('ADMIN-') ||
        employeeCode.startsWith('HR-') ||
        employeeCode.startsWith('CD-') ||
        designation.toLowerCase() === 'country director' ||
        designation.toLowerCase() === 'system administrator' ||
        designation.toLowerCase() === 'hr manager' ||
        department.toLowerCase() === 'regional leadership' ||
        department.toLowerCase() === 'administration' ||
        department.toLowerCase() === 'human resources'
      );
      const utilizationEligible = parseBoolean(row.utilizationEligible, previous?.utilization_eligible ?? defaultUtilizationEligible);
      const standardWeeklyHours = row.standardWeeklyHours === undefined || row.standardWeeklyHours === ''
        ? Number(previous?.standard_weekly_hours || 40)
        : Number(row.standardWeeklyHours);
      const reactivationSavepoint = previous?.status === 'Exited' && targetStatus !== 'Exited'
        ? `employee_reactivation_${index}`
        : null;
      if (reactivationSavepoint) await client.query(`savepoint ${reactivationSavepoint}`);
      const employeeResult = await client.query(`
        insert into employees (
          id, employee_id, name, email, designation, department, country, region, business_unit, reporting_manager_id,
          primary_country_director_id, status, utilization_eligible, joining_date, exit_date,
          standard_weekly_hours, capacity_type, contract_type, entra_object_id, teams_user_id, organization_id, legal_entity_id, updated_at
        )
        values (coalesce($1, 'e-' || gen_random_uuid()::text), $2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,now())
        on conflict (organization_id,employee_id) do update set
          name = excluded.name,
          email = excluded.email,
          designation = excluded.designation,
          department = excluded.department,
          country = excluded.country,
          region = excluded.region,
          business_unit = excluded.business_unit,
          reporting_manager_id = excluded.reporting_manager_id,
          primary_country_director_id = excluded.primary_country_director_id,
          status = excluded.status,
          utilization_eligible = excluded.utilization_eligible,
          joining_date = excluded.joining_date,
          exit_date = excluded.exit_date,
          standard_weekly_hours = excluded.standard_weekly_hours,
          capacity_type = excluded.capacity_type,
          contract_type = excluded.contract_type,
          entra_object_id = excluded.entra_object_id,
          teams_user_id = excluded.teams_user_id,
          updated_at = now()
        returning *
      `, [
        previous?.id || null,
        row.employeeId,
        row.name,
        row.email,
        designation,
        department,
        row.country || previous?.country || 'United Kingdom',
        row.region || previous?.region || row.country || previous?.country || null,
        row.businessUnit || previous?.business_unit || 'Other',
        reportingManagerId || previous?.reporting_manager_id || null,
        primaryDirectorId,
        row.status || previous?.status || 'Active',
        utilizationEligible,
        row.joiningDate || previous?.joining_date || null,
        employeeExitDate,
        Number.isFinite(standardWeeklyHours) ? standardWeeklyHours : 40,
        row.capacityType || previous?.capacity_type || (utilizationEligible ? 'Delivery' : 'Governance'),
        row.contractType || previous?.contract_type || 'Permanent',
        row.entraObjectId || previous?.entra_object_id || null,
        row.teamsUserId || previous?.teams_user_id || null,
        req.organizationScope.organizationId, req.organizationScope.legalEntityId,
      ]);
      const employee = employeeResult.rows[0];
      const importEvidence = {source: 'Employee Master CSV', importBatchId, sourceIdentifier: employee.employee_id, importProcessingResult: 'Success'};
      await initializeNewWorkerLifecycle(client, {
        employeeId: employee.id,
        organizationId: req.organizationScope.organizationId,
        legalEntityId: req.organizationScope.legalEntityId,
        actorId: req.user.sub,
        isNew: !previous,
      });
      const allMappedIds = Array.from(new Set([primaryDirectorId, ...mappedIds].filter(Boolean)));
      const directorScope = await replaceEmployeeDirectorScope(client, employee.id, allMappedIds);

      const previousAccess = await lockLinkedWorkerAccess(client, req, employee.id);
      const existingUser = (await client.query('select id, username from users where employee_record_id = $1', [employee.id])).rows[0];
      if (!existingUser && !row.initialPassword) {
        throw new Error(`initialPassword is required for new user ${row.employeeId}`);
      }
      if (!existingUser) {
        const passwordError = validateNewPassword(row.initialPassword, [row.employeeId, row.email]);
        if (passwordError) throw Object.assign(new Error(passwordError), {statusCode: 422, code: 'PASSWORD_POLICY_INVALID'});
      }
      const passwordHash = existingUser ? null : await scryptHash(row.initialPassword);
      const baseUsername = row.employeeId.toLowerCase();
      const username = (existingUser?.username || !(await client.query('select 1 from users where lower(username) = lower($1)', [baseUsername])).rowCount)
        ? (existingUser?.username || baseUsername)
        : `${baseUsername}-${req.organizationScope.organizationId}-${req.organizationScope.legalEntityId}`.toLowerCase();
      const userResult = await client.query(`
        insert into users (username, employee_id, employee_record_id, email, password_hash, status, updated_at)
        values ($1,$2,$3,$4,$5,$6,now())
        on conflict (username) do update set
          employee_id = excluded.employee_id,
          employee_record_id = excluded.employee_record_id,
          email = excluded.email,
          password_hash = coalesce($5, users.password_hash),
          status = excluded.status,
          updated_at = now()
        where users.id = $7::uuid and users.employee_record_id = $3
        returning id
      `, [
        username,
        row.employeeId,
        employee.id,
        row.email,
        passwordHash,
        employee.status === 'Exited' ? 'Disabled' : 'Active',
        existingUser?.id || null,
      ]);
      if (!userResult.rowCount) throw Object.assign(new Error('The generated login name is already bound to another account.'), {statusCode: 409, code: 'LOGIN_BINDING_CONFLICT'});
      await client.query(`insert into user_organization_scopes(user_id,organization_id,legal_entity_id,active) values($1,$2,$3,$4) on conflict(user_id,organization_id,legal_entity_id) do update set active=excluded.active`,[userResult.rows[0].id,req.organizationScope.organizationId,req.organizationScope.legalEntityId,employee.status !== 'Exited']);
      if (previous?.status === 'Exited' && employee.status !== 'Exited') {
        try {
          const closed = await synchronizeWorkerReactivation(client, {
            employeeId: employee.id,
            organizationId: req.organizationScope.organizationId,
            legalEntityId: req.organizationScope.legalEntityId,
            actorId: req.user.sub,
            effectiveFrom: new Date().toISOString().slice(0, 10),
            status: employee.status,
            reason: `Reactivated through employee import ${fileName}`,
            source: 'Employee import',
          });
          await audit(client, req, {
            ...workerHistoryClosureAudit(employee.id, closed, 'Reactivated through Employee Master import'),
            ...importEvidence,
          });
          await client.query(`release savepoint ${reactivationSavepoint}`);
        } catch (error) {
          await client.query(`rollback to savepoint ${reactivationSavepoint}`);
          await client.query(`release savepoint ${reactivationSavepoint}`);
          if (!['WORKER_VERSION_CONFLICT', 'WORKER_IDENTITY_SYNC_CONFLICT'].includes(error.code)) throw error;
          errors.push({ rowNumber, field: 'status', message: `${error.message}.`, code: error.code });
          continue;
        }
      }
      const roleNames = splitPipeList(row.roles);
      await assignEmployeeRoles(client, req, {
        userId: userResult.rows[0].id, requestedRoles: roleNames.length ? roleNames : undefined,
        newAccount: !existingUser, supportedRoles: ['Employee', 'TeamLead', 'ProjectManager', 'CountryDirector', 'HR', 'Admin'],
        getPermissions: getEffectivePermissionsForUser, audit, importEvidence,
      });
      await synchronizeEntraBinding(client, req, {
        employeeId: employee.id, userId: userResult.rows[0].id,
        previousSubject: previous?.entra_object_id, nextSubject: employee.entra_object_id,
        subjectSpecified: row.entraObjectId !== undefined && row.entraObjectId !== '',
        getPermissions: getEffectivePermissionsForUser, audit, importEvidence,
      });
      if (previous && previous.status !== 'Exited' && employee.status === 'Exited') {
        await synchronizeWorkerExit(client, req, employee, row.exitDate || new Date().toISOString().slice(0, 10), `Employee import ${fileName}`, importBatchId);
      }
      await auditLinkedWorkerAccess(client, req, employee.id, previousAccess, {
        via: 'Employee Master import', ...importEvidence,
      });
      await audit(client, req, {
        module: 'Import',
        action: previous ? 'Import Update Employee' : 'Import Create Employee',
        entityType: 'Employee',
        entityId: employee.id,
        oldValue: previous ? {...employeeAuditSnapshot(previous), mapped_country_director_ids: directorScope.before} : null,
        newValue: {...employeeAuditSnapshot(employee), mapped_country_director_ids: directorScope.after},
        details: `${previous ? 'Updated' : 'Created'} employee master record from CSV import`,
        ...importEvidence,
      });
      saved += 1;
    }

    const responseErrors = attachImportErrorSourceIdentifiers({
      errors, clientErrors, rows: parsed.data.rows, rowNumbers, mappingIsReliable,
      sourceIdentifierForRow: row => row.employeeId,
    });
    const safeResponseErrors = redactCredentialEchoes(responseErrors, credentials);
    const status = saved === 0 ? 'Failed' : errors.length > 0 ? 'Partial' : 'Success';
    const logResult = await client.query(`
      insert into import_export_logs (id, operation, channel, file_name, status, total_rows, valid_rows, error_rows, errors, user_name, organization_id, legal_entity_id, schema_version, dry_run)
      values ($1,'Import','Employee Master',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,false)
      returning *
    `, [
      importBatchId,
      fileName,
      status,
      parsed.data.totalRows ?? parsed.data.rows.length,
      saved,
      errors.length,
      errors.length ? JSON.stringify(safeResponseErrors) : null,
      req.user.username,
      req.organizationScope.organizationId,
      req.organizationScope.legalEntityId,
      versioned ? 'employee-master/1' : null,
    ]);
    await recordAppliedImportBatch(audit, client, req, logResult.rows[0], 'Employee Master CSV');
    if (versioned) {
      await client.query(
        'insert into import_export_idempotency (organization_id, legal_entity_id, actor_id, channel, idempotency_key, request_hash, batch_id) values ($1,$2,$3,$4,$5,$6,$7)',
        [req.organizationScope.organizationId, req.organizationScope.legalEntityId, actorId, 'Employee Master', idempotencyKey, requestHash, importBatchId],
      );
    }
    await client.query('commit');
    const resultLog = versioned
      ? logResult.rows[0]
      : Object.fromEntries(Object.entries(logResult.rows[0]).filter(([key]) => !['schema_version', 'dry_run'].includes(key)));
    res.json({
      status,
      totalRows: parsed.data.totalRows ?? parsed.data.rows.length,
      validRows: saved,
      errorRows: errors.length,
      errors: safeResponseErrors,
      ...(versioned ? {replayed: false} : {}),
      log: resultLog,
    });
  } catch (error) {
    await client.query('rollback');
    if (['WORKER_VERSION_CONFLICT', 'WORKER_IDENTITY_SYNC_CONFLICT'].includes(error.code)) {
      res.status(409).json({ error: error.message, code: error.code });
      return;
    }
    console.error(error);
    if ([403, 409, 422].includes(error.statusCode)) { res.status(error.statusCode).json({error: error.message, code: error.code}); return; }
    res.status(500).json({ error: 'Employee import apply failed' });
  } finally {
    client.release();
  }
});

const legacyClientImportLog = row => {
  const {schema_version: _schemaVersion, dry_run: _dryRun, ...legacyRow} = row;
  return legacyRow;
};

app.post(['/api/imports/clients/apply', '/api/v1/imports/clients/apply'], requireDatabase, requireAuth, requirePermission('imports.manage'), async (req, res) => {
  const versioned = req.apiVersion === 'v1';
  let idempotencyKey = null;
  let actorId = null;
  if (versioned) {
    const rawKey = req.get?.('Idempotency-Key') ?? req.headers?.['idempotency-key'];
    if (typeof rawKey !== 'string' || rawKey.length === 0) {
      res.status(400).json({error: {code: 'IDEMPOTENCY_KEY_REQUIRED', message: 'The Idempotency-Key header is required.'}});
      return;
    }
    idempotencyKey = normalizeIdempotencyKey(rawKey);
    if (!idempotencyKey) {
      res.status(400).json({error: {code: 'INVALID_IDEMPOTENCY_KEY', message: 'The Idempotency-Key header is invalid.'}});
      return;
    }
    if (!req.body?.schemaVersion) {
      res.status(400).json({error: {code: 'SCHEMA_VERSION_REQUIRED', message: 'A client import schema version is required.'}});
      return;
    }
    if (req.body.schemaVersion !== 'client-master/1') {
      res.status(400).json({error: {code: 'UNSUPPORTED_SCHEMA_VERSION', message: 'The client import schema version is not supported.'}});
      return;
    }
    actorId = typeof req.user?.sub === 'string' || typeof req.user?.sub === 'number'
      ? String(req.user.sub)
      : '';
    if (!actorId) {
      res.status(401).json({error: {code: 'AUTHENTICATION_REQUIRED', message: 'An authenticated account is required.'}});
      return;
    }
  }
  const optionalClientImportId = z.preprocess(
    value => typeof value === 'string' && value.trim() === '' ? undefined : value,
    z.string().min(1).optional(),
  );
  const optionalClientImportStatus = z.preprocess(
    value => typeof value === 'string' && value.trim() === '' ? undefined : value,
    z.enum(['Active', 'Inactive']).optional(),
  );
  const rowSchema = versioned => z.object({
    id: versioned ? optionalClientImportId : z.string().min(1).optional(),
    name: z.string().min(1),
    industry: z.string().optional(),
    accountOwnerId: z.string().optional(),
    countryDirectorIds: z.union([z.string(), z.array(z.string())]).optional(),
    status: versioned ? optionalClientImportStatus : z.enum(['Active', 'Inactive']).optional(),
  });
  const legacySchema = z.object({
    fileName: z.string().min(1),
    rows: z.array(rowSchema(false)).min(1),
    totalRows: z.number().int().min(0).optional(),
    clientErrors: z.array(importErrorRowSchema).optional(),
  });
  const versionedSchema = legacySchema.extend({
    rows: z.array(rowSchema(true)),
    schemaVersion: z.literal('client-master/1'),
    dryRun: z.boolean().default(false),
  }).superRefine((data, context) => {
    if (!data.dryRun && data.rows.length === 0) {
      context.addIssue({code: z.ZodIssueCode.custom, path: ['rows'], message: 'At least one valid row is required to apply an import.'});
    }
  });
  const parsed = (versioned ? versionedSchema : legacySchema).safeParse(req.body);
  if (!parsed.success) {
    if (versioned) {
      res.status(400).json({error: {code: 'INVALID_IMPORT_REQUEST', message: 'The client import request is invalid.'}});
    } else {
      res.status(400).json({ error: parsed.error.flatten() });
    }
    return;
  }

  let client;
  const clientErrors = parsed.data.clientErrors || [];
  const {rowNumbers, mappingIsReliable} = resolveImportApplyRowNumbers({
    rows: parsed.data.rows,
    totalRows: parsed.data.totalRows,
    clientErrors,
  });
  const duplicateImportRows = collectDuplicateImportRows(parsed.data.rows, row => [
    { field: 'id', value: row.id, label: 'client ID' },
    { field: 'name', value: row.name, label: 'client name' },
  ], index => rowNumbers[index]);
  const errors = [...clientErrors, ...duplicateImportRows.errors];
  const importBatchId = crypto.randomUUID();
  const dryRun = versioned && parsed.data.dryRun;
  const scope = req.organizationScope;
  const canonicalRequest = {
    ...parsed.data,
    totalRows: parsed.data.totalRows ?? parsed.data.rows.length,
    clientErrors,
  };
  const requestHash = versioned ? hashImportRequest(canonicalRequest) : null;
  let saved = 0;
  let transactionOpen = false;
  try {
    client = await pool.connect();
    await client.query('begin');
    await lockCommercialLifecycle(client,req.organizationScope);
    transactionOpen = true;
    if (versioned) {
      const lockKey = createScopedIdempotencyLockKey({
        organizationId: scope.organizationId,
        legalEntityId: scope.legalEntityId,
        actorId,
        channel: 'Client Master',
        idempotencyKey,
      });
      await client.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [lockKey]);
      const existing = await client.query(
        'select request_hash, batch_id from import_export_idempotency where organization_id=$1 and legal_entity_id=$2 and actor_id=$3 and channel=$4 and idempotency_key=$5',
        [scope.organizationId, scope.legalEntityId, actorId, 'Client Master', idempotencyKey],
      );
      if (existing.rowCount > 0) {
        if (existing.rows[0].request_hash !== requestHash) {
          await client.query('rollback');
          transactionOpen = false;
          res.status(409).json({error: {code: 'IDEMPOTENCY_KEY_REUSED', message: 'This Idempotency-Key was already used with a different request.'}});
          return;
        }
        const previousBatch = await client.query(
          'select * from import_export_logs where id=$1 and organization_id=$2 and legal_entity_id=$3 and channel=$4 limit 1',
          [existing.rows[0].batch_id, scope.organizationId, scope.legalEntityId, 'Client Master'],
        );
        if (previousBatch.rowCount !== 1) throw new Error('Idempotency record has no matching scoped import batch.');
        await client.query('commit');
        transactionOpen = false;
        const row = previousBatch.rows[0];
        res.json({status: row.status, totalRows: row.total_rows, validRows: row.valid_rows,
          errorRows: row.error_rows, errors: Array.isArray(row.errors) ? row.errors : [], log: row});
        return;
      }
    }
    const directorResult = await client.query('select id from country_directors');
    const directorIds = new Set(directorResult.rows.map(row => row.id));

    // Guard the whole attempted batch before row-level validation can skip a
    // protected target and permit an unrelated earlier row to commit Partial.
    const attemptedClientIds=parsed.data.rows.map(row=>row.id).filter(Boolean);
    const attemptedClientNames=parsed.data.rows.map(row=>row.name);
    const protectedProjectTargets=(await client.query(`select distinct p.id from projects p where p.organization_id=$1 and p.legal_entity_id=$2 and
      (p.client_id=any($3::text[]) or (p.client_id is null and p.client=any($4::text[])) or exists(select 1 from clients c where c.organization_id=$1 and c.legal_entity_id=$2
        and (c.id=any($3::text[]) or lower(c.name)=any($5::text[])) and (p.client_id=c.id or (p.client_id is null and p.client=c.name))))`,
      [scope.organizationId,scope.legalEntityId,attemptedClientIds,attemptedClientNames,attemptedClientNames.map(name=>name.toLowerCase())])).rows.map(row=>row.id);
    await assertLegacyProjectMutationAllowed(client,scope,protectedProjectTargets);

    for (const [index, row] of parsed.data.rows.entries()) {
      const rowNumber = rowNumbers[index];
      if (duplicateImportRows.duplicateRowNumbers.has(rowNumber)) continue;
      const countryDirectorIds = splitPipeList(row.countryDirectorIds);
      const rowErrors = [];
      for (const directorId of countryDirectorIds) {
        if (!directorIds.has(directorId)) rowErrors.push({ rowNumber, field: 'countryDirectorIds', message: `Country director ${directorId} does not exist.` });
      }
      let accountOwnerId = row.accountOwnerId || null;
      if (accountOwnerId) {
        const owner = (await client.query(
          'select id from employees where (id = $1 or employee_id = $1) and status <> $2 and organization_id = $3 and legal_entity_id = $4',
          [accountOwnerId, 'Exited', req.organizationScope.organizationId, req.organizationScope.legalEntityId],
        )).rows[0];
        if (!owner) {
          rowErrors.push({ rowNumber, field: 'accountOwnerId', message: 'Account owner employee record does not exist or is exited.' });
        } else {
          accountOwnerId = owner.id;
        }
      }
      if (rowErrors.length > 0) {
        errors.push(...rowErrors);
        continue;
      }

      const matches = (await client.query(`
        select *
        from clients
        where (($1::text is not null and id = $1) or lower(name) = lower($2))
          and organization_id = $3 and legal_entity_id = $4
        limit 2
      `, [row.id || null, row.name, req.organizationScope.organizationId, req.organizationScope.legalEntityId])).rows;
      if (matches.length > 1) {
        errors.push({rowNumber, field: 'name', message: 'Multiple clients match this row. Check the client ID and name.'});
        continue;
      }
      const previous = matches[0];
      const crossScopeClient = !previous && (await client.query(`
        select 1 from clients
        where ($1::text is not null and id = $1) or lower(name) = lower($2)
        limit 1
      `, [row.id || null, row.name])).rows[0];
      if (crossScopeClient) {
        errors.push({ rowNumber, field: row.id ? 'id' : 'name', message: 'Client is not available in the authorized organization and legal entity.' });
        continue;
      }
      await assertLegacyProjectMutationAllowed(client,req.organizationScope,(await client.query('select id from projects where organization_id=$1 and legal_entity_id=$2 and (client_id=$3 or (client_id is null and client=$4))',[req.organizationScope.organizationId,req.organizationScope.legalEntityId,previous?.id||row.id||null,previous?.name||row.name])).rows.map(project=>project.id));
      if ((row.status ?? previous?.status) === 'Inactive' &&
          await countOpenClientProjects(client, scope, previous?.id ?? row.id ?? null, previous?.name ?? row.name)) {
        errors.push({rowNumber, field:'status', message:clientDependencyMessage});
        continue;
      }
      if (dryRun) {
        saved += 1;
        continue;
      }
      const result = await client.query(`
        insert into clients (id, name, industry, account_owner_id, status, organization_id, legal_entity_id)
        values (coalesce($1, 'client-' || gen_random_uuid()::text), $2, $3, $4, $5, $6, $7)
        on conflict (id) do update set
          name = excluded.name,
          industry = excluded.industry,
          account_owner_id = excluded.account_owner_id,
          status = excluded.status,
          updated_at = now()
        where clients.organization_id=excluded.organization_id and clients.legal_entity_id=excluded.legal_entity_id
        returning *
      `, [
        previous?.id || row.id || null,
        row.name,
        row.industry || previous?.industry || 'Unclassified',
        accountOwnerId || previous?.account_owner_id || null,
        row.status || previous?.status || 'Active',
        req.organizationScope.organizationId,
        req.organizationScope.legalEntityId,
      ]);
      const savedClient = result.rows[0];
      if (!savedClient) {
        errors.push({rowNumber, field: 'id', message: 'Client is not available in the authorized organization and legal entity.'});
        continue;
      }
      const directors = await replaceClientDirectors(client, savedClient.id, countryDirectorIds);
      await synchronizeProjectClients(client, req, savedClient, previous?.name || savedClient.name, {
        source: 'Client Master CSV', importBatchId, sourceIdentifier: row.id ?? null,
      });
      await audit(client, req, {
        module: 'Import',
        action: previous ? 'Import Update Client' : 'Import Create Client',
        entityType: 'Client',
        entityId: savedClient.id,
        oldValue: previous ? {...previous, country_director_ids: directors.before} : null,
        newValue: {...savedClient, country_director_ids: directors.after},
        details: `${previous ? 'Updated' : 'Created'} client ${savedClient.name} from ${parsed.data.fileName}`,
        source: 'Client Master CSV',
        importBatchId,
        sourceIdentifier: row.id ?? null,
        importProcessingResult: 'Success',
      });
      saved += 1;
    }

    const responseErrors = attachImportErrorSourceIdentifiers({
      errors, clientErrors, rows: parsed.data.rows, rowNumbers, mappingIsReliable,
      sourceIdentifierForRow: row => row.id ?? null,
    });
    const status = dryRun ? 'Dry Run' : saved === 0 ? 'Failed' : errors.length > 0 ? 'Partial' : 'Success';
    const totalRows = parsed.data.totalRows ?? parsed.data.rows.length;
    if (dryRun) {
      await audit(client, req, {
        module: 'Import',
        action: 'Dry Run Client Import',
        entityType: 'ImportBatch',
        entityId: importBatchId,
        oldValue: null,
        newValue: {schemaVersion: parsed.data.schemaVersion, status, totalRows, validRows: saved, errorRows: errors.length},
        details: 'Validated client import ' + parsed.data.fileName + ' without applying client rows',
        source: 'Client Master CSV',
        importBatchId,
        importProcessingResult: 'Dry Run',
      });
    }
    const logResult = await client.query(`
      insert into import_export_logs (id, operation, channel, file_name, status, total_rows, valid_rows, error_rows, errors, user_name, organization_id, legal_entity_id, schema_version, dry_run)
      values ($1,'Import','Client Master',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
      returning *
    `, [
      importBatchId,
      parsed.data.fileName,
      status,
      totalRows,
      saved,
      errors.length,
      errors.length ? JSON.stringify(responseErrors) : null,
      req.user.username,
      scope.organizationId,
      scope.legalEntityId,
      versioned ? parsed.data.schemaVersion : null,
      dryRun,
    ]);
    if (!dryRun) await recordAppliedImportBatch(audit, client, req, logResult.rows[0], 'Client Master CSV');
    if (versioned) {
      await client.query(
        'insert into import_export_idempotency (organization_id, legal_entity_id, actor_id, channel, idempotency_key, request_hash, batch_id) values ($1,$2,$3,\'Client Master\',$4,$5,$6)',
        [scope.organizationId, scope.legalEntityId, actorId, idempotencyKey, requestHash, importBatchId],
      );
    }
    await client.query('commit');
    transactionOpen = false;
    res.json({status, totalRows, validRows: saved, errorRows: errors.length,
      errors: responseErrors, log: versioned ? logResult.rows[0] : legacyClientImportLog(logResult.rows[0])});
  } catch (error) {
    if (client && transactionOpen) {
      try { await client.query('rollback'); } catch { /* Preserve the original failure. */ }
    }
    if(sendGovernedProjectConflict(res,error))return;
    console.error(error);
    if (versioned) {
      res.status(500).json({error: {code: 'CLIENT_IMPORT_FAILED', message: 'The client import could not be completed.'}});
    } else {
      res.status(500).json({ error: 'Client import apply failed' });
    }
  } finally {
    client?.release();
  }
});

const operationalImportRouter = createOperationalImportRouter({
  pool,
  requireDatabase,
  requireAuth,
  requirePermission,
  audit,
  importErrorRowSchema,
  strictIsoDateSchema,
  parseBoolean: parseImportBillable,
  collectDuplicateImportRows,
  resolveImportApplyRowNumbers,
  attachImportErrorSourceIdentifiers,
  isAfterToday,
  isWorkDateInsideWeek,
  round1,
  getSetting,
  assertReportingPeriodAllows,
  REPORTING_PERIOD_OPERATIONS,
  ReportingPeriodError,
  sendReportingPeriodError,
  upsertWorkApproval:upsertApprovalRecord,
});
app.use('/api', operationalImportRouter);
app.use('/api/v1', operationalImportRouter);

registerOrganizationSetupRoutes({
  app,
  pool,
  requireDatabase,
  requireAuth,
  requirePermission,
  buildEmployeeScopeWhere,
  audit,
  mountPaths: ['/api/organization-setup', '/api/v1/organization-setup'],
});

app.use('/api/v1/retention-policies',createRetentionPolicyRouter({pool,requireDatabase,requireIdentity,
  resolveOrganizationScope,lockOrganizationScopeAuthority,audit}));

const workHistoryRouter=createWorkHistoryRouter({pool,requireDatabase,requireAuth,requirePermission});
app.use('/api/timesheets',workHistoryRouter);
app.use('/api/v1/timesheets',workHistoryRouter);
app.use('/api/v1/work-approvals',createWorkApprovalRouter({requireLeaveRelease:requireModuleRelease('leave'),pool,requireDatabase,requireAuth,requirePermission,...workApprovalOptions}));
app.use('/api/v1/worker-capacity',createWorkerCapacityRouter({pool,requireDatabase,requireAuth,requirePermission,buildEmployeeScopeWhere,audit}));
const commercialDraftImportRouter = createCommercialDraftImportRouter({pool, requireDatabase, requireAuth, requirePermission, audit});
app.use('/api/v1', commercialDraftImportRouter);

app.use('/api/v1/assignment-versions',createAssignmentVersionRouter({pool,requireDatabase,requireAuth,requirePermission,buildEmployeeScopeWhere,buildProjectScopeWhere,getSetting,audit,recordAllocationChangeApproval}));
app.use('/api/v1/native-forecast',createNativeForecastRouter({pool,requireDatabase,requireAuth,requirePermission,buildEmployeeScopeWhere,buildProjectScopeWhere,audit}));
app.use('/api/v1/actual-work',createActualWorkRouter({pool,requireDatabase,requireAuth,requirePermission,buildEmployeeScopeWhere,audit}));
app.use('/api/v1/project-contribution',createProjectContributionRouter({pool,exportPool:reportExportPool,requireDatabase,requireAuth,requirePermission,buildEmployeeScopeWhere,buildProjectScopeWhere,audit}));
app.use('/api/v1/my-actual-work',createActualWorkRouter({pool,requireDatabase,requireAuth,requirePermission,buildEmployeeScopeWhere,audit,own:true}));
app.use('/api/v1/assignment-overlap',createAssignmentOverlapRouter({pool,requireDatabase,requireAuth,requirePermission,buildEmployeeScopeWhere,audit}));
app.use('/api/v1/commercial-candidate-approvals',createCommercialCandidateApprovalRouter({pool,requireDatabase,requireAuth,buildEmployeeScopeWhere,audit,logError:e=>console.error('Commercial candidate approval failed',e?.code||'UNKNOWN')}));
app.use('/api/v1/invoice-batch-approvals',createInvoiceBatchApprovalRouter({pool,requireDatabase,requireAuth,buildEmployeeScopeWhere,audit,logError:e=>console.error('Invoice batch approval failed',e?.code||'UNKNOWN')}));
const operationalAlertRoute = createOperationalAlertRoute({endpoint:process.env.OPS_ALERT_ENDPOINT, token:process.env.OPS_ALERT_TOKEN});
app.use('/api/v1/invoice-export-notice-config',createInvoiceNoticeConfigRouter({pool,requireDatabase,requireAuth,audit,
  operationalRoute:operationalAlertRoute,logError:e=>console.error('Invoice notification configuration failed',e?.code||'UNKNOWN')}));
const financeProvider = process.env.FINANCE_EXPORT_ENDPOINT || process.env.FINANCE_EXPORT_TOKEN
  ? createFinanceExportProvider({endpoint:process.env.FINANCE_EXPORT_ENDPOINT,token:process.env.FINANCE_EXPORT_TOKEN})
  : null;
app.use('/api/v1/invoice-csv',createInvoiceCsvRouter({pool,requireDatabase,requireAuth,buildEmployeeScopeWhere,audit,financeProvider,logError:e=>console.error('Invoice CSV failed',e?.code||'UNKNOWN')}));
const integrationAlertOptions = {
  pool, requireDatabase, requireAuth, requirePermission, audit,
  sources: {
    graph_email: notificationProviders.health.emailProvider === 'graph' && notificationProviders.health.emailCredentialReady,
    graph_teams: notificationProviders.health.teamsProvider === 'graph' && notificationProviders.health.teamsCredentialReady,
    finance_https: financeProvider?.destinationHash,
  },
  route:operationalAlertRoute,
  logError:(code, scope) => console.error(JSON.stringify({level:'error', operation:'integration.alert', code,
    timestamp:new Date().toISOString(), correlationId:crypto.randomUUID(), ...(scope ? {organizationId:scope.organization_id, legalEntityId:scope.legal_entity_id,
      provider:scope.provider} : {})})),
};
app.use('/api/v1/integration-alerts', createIntegrationAlertRouter(integrationAlertOptions));
app.use('/api/v1/milestone-billing',createMilestoneBillingRouter({pool,requireDatabase,requireAuth,audit,logError:e=>console.error('Milestone billing eligibility failed',e?.code||'UNKNOWN')}));
app.use('/api/v1/invoice-action-notices',createInvoiceActionRouter({pool,requireDatabase,requireAuth,audit,buildEmployeeScopeWhere,logError:e=>console.error('Invoice action notification failed',e?.code||'UNKNOWN')}));
app.use('/api/v1/invoice-drafts',createInvoiceDraftRouter({pool,requireDatabase,requireAuth,buildEmployeeScopeWhere,audit,
  unbatchedMaxAgeDays:runtimeEnvironment.unbatchedMaxAgeDays,logError:e=>console.error('Invoice draft failed',e?.code||'UNKNOWN')}));
app.use('/api/v1/tm-billing-eligibility',createTmBillingRouter({pool,requireDatabase,requireAuth,buildEmployeeScopeWhere,audit,logError:e=>console.error('T&M billing eligibility failed',e?.code||'UNKNOWN')}));
app.use('/api/v1/approved-rate-sources',createRateAdoptionRouter({pool,requireDatabase,requireAuth,buildEmployeeScopeWhere,audit,logError:e=>console.error('Approved rate source failed',e?.code||'UNKNOWN')}));
app.use('/api/v1/governed-tm-valuations',createGovernedTmRouter({pool,requireDatabase,requireAuth,buildEmployeeScopeWhere,audit,logError:e=>console.error('Governed T&M valuation failed',e?.code||'UNKNOWN')}));
app.use('/api/v1/rate-candidates',createRateCandidateRouter({pool,requireDatabase,requireAuth,buildEmployeeScopeWhere,audit,logError:e=>console.error('Rate candidate failed',e?.code||'UNKNOWN')}));
app.use('/api/v1/workforce-directory',createWorkforceDirectoryRouter({pool,requireDatabase,requireAuth,requirePermission,buildEmployeeScopeWhere,hasActiveAssignedRole,getEffectivePermissionsForUser,audit}));
app.use('/api/v1/workspace-search',createWorkspaceSearchRouter({pool,requireDatabase,requireAuth,getEffectivePermissionsForUser}));
app.use('/api/v1/my-work-planning',createOwnWorkPlanningRouter({pool,requireDatabase,requireAuth,requirePermission,buildEmployeeScopeWhere,buildProjectScopeWhere}));
app.use('/api/v1/resource-demand',createResourceDemandRouter({pool,requireDatabase,requireAuth,requirePermission,buildProjectScopeWhere,buildEmployeeScopeWhere,audit}));
app.use('/api/v1/workforce-capabilities',createWorkforceCapabilitiesRouter({pool,requireDatabase,requireAuth,requirePermission,buildEmployeeScopeWhere,audit}));
app.use('/api/v1/work-categories',createWorkCategoryRouter({pool,requireDatabase,requireAuth,requirePermission,audit}));
app.use('/api/v1/work-capture-modes',createCaptureModesRouter({pool,requireDatabase,requireAuth,requirePermission,audit}));
app.use('/api/v1/work-submission-deadline',createSubmissionDeadlineRouter({pool,requireDatabase,requireAuth,requirePermission}));
app.use('/api/v1/work-capture-policy',createCapturePolicyRouter({pool,requireDatabase,requireAuth,requirePermission,audit}));
app.use('/api/v1/commercial-drafting', createCommercialDraftingRouter({pool,requireDatabase,requireAuth,buildEmployeeScopeWhere,buildApprovalScopeWhere,getEffectivePermissionsForUser,buildProjectScopeWhere,isGlobalRole,audit}));
app.use('/api/v1/client-profiles', createClientProfilesRouter({pool,requireDatabase,requireAuth,audit}));

app.use('/api/v1', versionedApiErrorHandler);

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

if (isProduction || process.env.SERVE_STATIC === 'true') {
  if (existsSync(distDir)) {
    app.use('/assets', express.static(join(distDir, 'assets'), {
      immutable: true,
      maxAge: '1y',
    }));
    app.use(express.static(distDir, {
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('index.html')) {
          res.setHeader('Cache-Control', 'no-store');
        }
      },
    }));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/assets/')) {
        res.status(404).send('Asset not found');
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.sendFile(join(distDir, 'index.html'));
    });
  } else if (isProduction) {
    console.error(`Production startup blocked. Built frontend not found at ${distDir}. Run npm run build first.`);
    process.exit(1);
  }
}

const server = app.listen(port, () => {
  console.log(`Configured product Workforce Operations Core API listening on http://localhost:${port}`);
});

const workers = process.env.NODE_ENV === 'test' ? [] : [
  startFixedFeeWarningWorker(pool,server,processMonthEndMarginAlerts),
  startPurchaseOrderRiskWorker(pool,server),
  startOverdueWorkWorker(pool,server,workApprovalOptions),
  startRetainerRiskWorker(pool,server),
  startIntegrationAlertWorker(pool,server,integrationAlertOptions),
  startInvoiceOperationalAlertWorker(pool,server,{route:operationalAlertRoute,audit}),
  startNotificationChannelWorkers(pool,server,notificationProviders,workApprovalOptions),
  startAssignmentEffectiveNoticeWorker(pool,server,notificationProviders,workApprovalOptions),
  startWorkPeriodNoticeWorker(pool,server,workApprovalOptions),
  personalTeams.start(server),
];
const stopRuntime = () => {
  shutdown.stop(server, workers).catch(() => {
    console.error('Runtime shutdown could not complete.');
    process.exitCode = 1;
  });
};
process.on('SIGTERM', stopRuntime);
process.on('SIGINT', stopRuntime);

if (trafficMetrics) {
  const timer = setInterval(() => console.log(JSON.stringify(trafficMetrics.takeWindow())), 60_000);
  timer.unref();
  server.once('close', () => clearInterval(timer));
}
