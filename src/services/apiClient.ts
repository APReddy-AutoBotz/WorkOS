import {readCategoryEntry} from '../../shared/work-category.mjs';
import {normalizeWorkSourceIdentity} from '../../shared/work-source-identity.mjs';
import {normalizeSubmissionTiming} from './submissionDeadline';
import {normalizeOvertimeWarnings} from './overtimeCapture';
import {normalizeDuplicateEntryCheck,normalizeDuplicateCheckSummary} from './duplicateEntryCheck';
/**
 * apiClient.ts
 * Low-level HTTP client + backend availability detection + response normalizers.
 * All production API calls go through here.
 */

import type {
  Employee, Project, Allocation, Client, CountryDirector,
  TimesheetSummary, TimesheetEntry, AuditLog, SystemSettings,
  RoleDefinition, CatalogItem, UserSession, UserRole, ImportExportLog,
  UtilizationReport, DataQualityReport, DashboardReport,
  LeaveType, LeavePolicy, HolidayCalendar, Holiday, LeaveBalance, LeaveRequest,
  ApprovalRecord, ApprovalDelegation, ApprovalSlaReport,
  NotificationEvent, NotificationTemplate, NotificationPreference, NotificationDeliveryAttempt,
  IdentityProviderLink, EntraRoleMapping, TeamsUserLink, TeamsActionToken,
  IntegrationEventLog, IntegrationHealthReport,
  ResourcePlanningReport, ResourcePlanningRow, WorkforceCommandCenterReport,
} from '../types';
import { roundMetric } from '../lib/format';

import {frontendEnv} from '../config/frontendEnvironment';
const processEnv = ((globalThis as unknown as { process?: { env?: Record<string, string | undefined> } }).process?.env || {});
const appMode = frontendEnv.VITE_APP_MODE || frontendEnv.APP_MODE || processEnv.VITE_APP_MODE || processEnv.APP_MODE || 'production';
const allowTestFallback = frontendEnv.VITE_ALLOW_TEST_FALLBACK || frontendEnv.ALLOW_TEST_FALLBACK || processEnv.VITE_ALLOW_TEST_FALLBACK || processEnv.ALLOW_TEST_FALLBACK;

export const isDemoFallbackAllowed = () =>
  appMode === 'test' && String(allowTestFallback || '').toLowerCase() === 'true';

// ─── Backend availability detection ──────────────────────────────────────────

let _checkPromise: Promise<boolean> | null = null;

export const checkBackend = (): Promise<boolean> => {
  if (_checkPromise) return _checkPromise;

  _checkPromise = (async () => {
    try {
      const res = await fetch('/api/health', {
        signal: AbortSignal.timeout(3000),
        credentials: 'include',
      });
      if (res.ok && (await res.json()).database === 'connected') return true;
    } catch {
      // A failed probe follows the same fallback policy as an unavailable database.
    }
    if (!isDemoFallbackAllowed()) {
      throw new Error('Backend API is required because demo fallback is disabled.');
    }
    return false;
  })();

  return _checkPromise;
};

/** Start a fresh probe on the next read after a session change or explicit retry. */
export const resetBackendCheck = () => {
  _checkPromise = null;
};

// ─── Token management ─────────────────────────────────────────────────────────

const TOKEN_KEY = 'workos_api_token';
const SCOPE_KEY = 'workos_organization_scope';
export type OrganizationScope = { organizationId: string; legalEntityId: string; organizationName?: string; legalEntityName?: string };
export type ApiRequestContext = Readonly<{scope: OrganizationScope; token: string | null}>;
export const storeToken = (token: string) => sessionStorage.setItem(TOKEN_KEY, token);
export const clearToken = () => { sessionStorage.removeItem(TOKEN_KEY); sessionStorage.removeItem(SCOPE_KEY); };
export const getToken = () => sessionStorage.getItem(TOKEN_KEY);
export const getOrganizationScope = (): OrganizationScope | null => {
  try { return JSON.parse(sessionStorage.getItem(SCOPE_KEY) || 'null'); } catch { return null; }
};
export const clearOrganizationScope = () => {
  try { sessionStorage.removeItem(SCOPE_KEY); } catch { /* server-side rendering has no session storage */ }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('workos:organization-scope-changed'));
};
export const selectOrganizationScope = async (scope: OrganizationScope) => {
  // Let long-running scoped operations retain a warning before authorization
  // validation completes and the scope-change event triggers a full-page reload.
  window.dispatchEvent(new Event('workos:organization-scope-switch-requested'));
  const scopes = await apiFetch<OrganizationScope[]>('GET', '/api/auth/organization-scopes');
  if (!scopes.some(item => item.organizationId === scope.organizationId && item.legalEntityId === scope.legalEntityId)) throw new Error('Organization scope is not authorized');
  sessionStorage.setItem(SCOPE_KEY, JSON.stringify(scope));
  window.dispatchEvent(new Event('workos:organization-scope-changed'));
};

// ─── Core fetch wrapper ───────────────────────────────────────────────────────

export type ApiErrorPayload = {
  error?: string | {
    code?: string;
    message?: string;
    correlationId?: string;
    operationId?: string;
  };
  code?: string;
  reason?: string;
  correlationId?: string;
  operationId?: string;
};

export type ApiClientErrorDetails = {
  status: number;
  code?: string;
  correlationId?: string;
  operationId?: string;
};

export class ApiClientError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly correlationId?: string;
  readonly operationId?: string;

  constructor(message: string, details: ApiClientErrorDetails) {
    super(message);
    this.name = 'ApiClientError';
    this.status = details.status;
    this.code = details.code;
    this.correlationId = details.correlationId;
    this.operationId = details.operationId;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export const parseApiClientError = (
  status: number,
  payload: unknown,
  headers?: Pick<Headers, 'get'>,
): ApiClientError => {
  const body = payload && typeof payload === 'object' ? payload as ApiErrorPayload : {};
  const envelope = body.error && typeof body.error === 'object' ? body.error : undefined;
  const message = envelope?.message
    || (typeof body.error === 'string' ? body.error : '')
    || body.reason
    || `API error ${status}`;
  return new ApiClientError(message, {
    status,
    code: envelope?.code || body.code,
    correlationId: envelope?.correlationId || body.correlationId || headers?.get('X-Correlation-ID') || undefined,
    operationId: envelope?.operationId || body.operationId || headers?.get('X-Operation-ID') || undefined,
  });
};

export const getApiHeaders = (scopeOverride?: OrganizationScope | null): HeadersInit => {
  const token = getToken();
  const scope = scopeOverride === undefined ? getOrganizationScope() : scopeOverride;
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(scope ? { 'X-Organization-Id': scope.organizationId, 'X-Legal-Entity-Id': scope.legalEntityId } : {}),
  };
};

async function apiFetch<T>(
  method: string,
  path: string,
  body?: unknown,
  additionalHeaders: Record<string, string> = {},
  scopeOverride?: OrganizationScope | null,
  redirectOnUnauthorized = true,
  refreshTerminology = true,
): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: {...getApiHeaders(scopeOverride), ...additionalHeaders},
    credentials: 'include',
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });

  if (res.status === 401) {
    const payload = await res.json().catch(() => ({}));
    if (redirectOnUnauthorized) {
      clearToken();
      if (window.location.pathname !== '/login') {
        window.location.href = '/login';
      }
    }
    throw parseApiClientError(401, payload, res.headers);
  }

  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw parseApiClientError(res.status, json, res.headers);
  }
  if (refreshTerminology && method !== 'GET' && path === '/api/organization-setup/terminology') {
    window.dispatchEvent(new Event('workos:organization-scope-changed'));
  }
  return json as T;
}

export const api = {
  // Owned commercial requests retain the scope and token captured before any
  // await. A late 401 must not clear a replacement session or redirect it.
  requestWithContext: async <T>(method: string, path: string, body: unknown, context: ApiRequestContext, signal?: AbortSignal): Promise<T> => {
    const res = await fetch(path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(context.token ? {Authorization: `Bearer ${context.token}`} : {}),
        'X-Organization-Id': context.scope.organizationId,
        'X-Legal-Entity-Id': context.scope.legalEntityId,
      },
      credentials: 'include',
      ...(signal === undefined ? {} : {signal}),
      ...(body !== undefined ? {body: JSON.stringify(body)} : {}),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw parseApiClientError(res.status, json, res.headers);
    return json as T;
  },
  get:    <T>(path: string) => apiFetch<T>('GET', path),
  getWithScope: <T>(path: string, scope: OrganizationScope) => apiFetch<T>('GET', path, undefined, {}, scope, false),
  // This owned flow publishes its one-use result before the existing runtime event.
  postTerminologyWithScope: <T>(body: unknown, scope: OrganizationScope) => apiFetch<T>('POST', '/api/organization-setup/terminology', body, {}, scope, false, false),
  post:   <T>(path: string, body: unknown) => apiFetch<T>('POST', path, body),
  postWithHeaders: <T>(path: string, body: unknown, headers: Record<string, string>) => apiFetch<T>('POST', path, body, headers),
  postWithScope: <T>(path: string, body: unknown, scope: OrganizationScope | null) => apiFetch<T>('POST', path, body, {}, scope),
  put:    <T>(path: string, body: unknown) => apiFetch<T>('PUT', path, body),
  putWithScope: <T>(path: string, body: unknown, scope: OrganizationScope) => apiFetch<T>('PUT', path, body, {}, scope, false),
  patch:  <T>(path: string, body: unknown) => apiFetch<T>('PATCH', path, body),
  delete: <T>(path: string, body?: unknown) => apiFetch<T>('DELETE', path, body),
};

// ─── Response normalizers (snake_case → camelCase) ────────────────────────────

export const normalizeEmployee = (r: Record<string, unknown>): Employee => ({
  id: String(r.id),
  employeeId: String(r.employee_id),
  name: String(r.name),
  email: String(r.email),
  designation: String(r.designation),
  department: String(r.department),
  country: String(r.country),
  region: r.region ? String(r.region) : undefined,
  businessUnit: r.business_unit ? String(r.business_unit) : undefined,
  reportingManagerId: r.reporting_manager_id ? String(r.reporting_manager_id) : undefined,
  primaryCountryDirectorId: String(r.primary_country_director_id),
  mappedCountryDirectorIds: Array.isArray(r.mapped_country_director_ids)
    ? (r.mapped_country_director_ids as string[])
    : [],
  status: r.status as Employee['status'],
  utilizationEligible: r.utilization_eligible === undefined ? true : Boolean(r.utilization_eligible),
  joiningDate: r.joining_date ? String(r.joining_date).slice(0, 10) : undefined,
  exitDate: r.exit_date ? String(r.exit_date).slice(0, 10) : undefined,
  standardWeeklyHours: r.standard_weekly_hours === undefined || r.standard_weekly_hours === null ? undefined : Number(r.standard_weekly_hours),
  capacityType: r.capacity_type ? String(r.capacity_type) : undefined,
  contractType: r.contract_type ? String(r.contract_type) : undefined,
  leavePolicyId: r.leave_policy_id ? String(r.leave_policy_id) : undefined,
  entraObjectId: r.entra_object_id ? String(r.entra_object_id) : undefined,
  teamsUserId: r.teams_user_id ? String(r.teams_user_id) : undefined,
  plannedUtilization: 0,
  actualUtilization: 0,
  activeProjectCount: 0,
});

export const normalizeUtilizationReportEmployee = (r: Record<string, unknown>): UtilizationReport['rows'][number] => ({
  latestApprovedWeek: r.latest_approved_week ? String(r.latest_approved_week).slice(0, 10) : null,
  id: String(r.id),
  employeeId: String(r.employee_id),
  name: String(r.name),
  email: String(r.email),
  designation: String(r.designation),
  department: String(r.department),
  country: String(r.country),
  region: r.region ? String(r.region) : undefined,
  businessUnit: r.business_unit ? String(r.business_unit) : undefined,
  reportingManagerId: r.reporting_manager_id ? String(r.reporting_manager_id) : undefined,
  primaryCountryDirectorId: String(r.primary_country_director_id),
  mappedCountryDirectorIds: Array.isArray(r.mapped_country_director_ids)
    ? (r.mapped_country_director_ids as string[])
    : [],
  status: r.status as Employee['status'],
  utilizationEligible: r.utilization_eligible === undefined ? true : Boolean(r.utilization_eligible),
  joiningDate: r.joining_date ? String(r.joining_date).slice(0, 10) : undefined,
  exitDate: r.exit_date ? String(r.exit_date).slice(0, 10) : undefined,
  standardWeeklyHours: r.standard_weekly_hours === undefined || r.standard_weekly_hours === null ? undefined : Number(r.standard_weekly_hours),
  capacityType: r.capacity_type ? String(r.capacity_type) : undefined,
  contractType: r.contract_type ? String(r.contract_type) : undefined,
  leavePolicyId: r.leave_policy_id ? String(r.leave_policy_id) : undefined,
  entraObjectId: r.entra_object_id ? String(r.entra_object_id) : undefined,
  teamsUserId: r.teams_user_id ? String(r.teams_user_id) : undefined,
  plannedUtilization: roundMetric(Number(r.planned_utilization ?? 0)),
  actualUtilization: roundMetric(Number(r.actual_utilization ?? 0)),
  activeProjectCount: Number(r.active_project_count ?? 0),
});

export const normalizeUtilizationReport = (r: Record<string, unknown>): UtilizationReport => {
  const thresholds = r.thresholds as Record<string, unknown> | undefined;
  const summary = r.summary as Record<string, unknown> | undefined;
  const rows = Array.isArray(r.rows) ? (r.rows as Record<string, unknown>[]) : [];
  const incomplete = (row: Record<string, unknown>) => row.planned_utilization === null || row.active_project_count === null || row.utilization_band === 'Unavailable';
  return {
    mode: r.mode as UtilizationReport['mode'],
    asOfDate: String(r.asOfDate),
    sourceDate: String(r.sourceDate),
    ...(typeof r.exportToken === 'string' && /^[a-f0-9]{64}$/.test(r.exportToken) ? {exportToken:r.exportToken} : {}),
    forecastMonths: r.forecastMonths === null || r.forecastMonths === undefined ? null : Number(r.forecastMonths),
    expectedWeeklyHours: Number(r.expectedWeeklyHours ?? 40),
    thresholds: {
      high: Number(thresholds?.high ?? 100),
      low: Number(thresholds?.low ?? 80),
      bench: Number(thresholds?.bench ?? 20),
    },
    summary: {
      rows: Number(summary?.rows ?? rows.length),
      averagePlanned: summary?.averagePlanned === null ? null : Number(summary?.averagePlanned ?? 0),
      averageActual: summary?.averageActual == null ? null : Number(summary.averageActual),
      actualWorkerCount: Number(summary?.actualWorkerCount ?? 0),
      actualBelowThreshold: Number(summary?.actualBelowThreshold ?? 0),
      overloaded: Number(summary?.overloaded ?? 0),
      underutilized: Number(summary?.underutilized ?? 0),
      bench: Number(summary?.bench ?? 0),
    },
    rows: rows.filter(row => !incomplete(row)).map(normalizeUtilizationReportEmployee),
    unavailablePlans: rows.filter(incomplete).map(row => ({
      id: String(row.id), employeeId: String(row.employee_id), name: String(row.name), department: String(row.department),
      actualUtilization: roundMetric(Number(row.actual_utilization ?? 0)),
      latestApprovedWeek: row.latest_approved_week ? String(row.latest_approved_week).slice(0,10) : null,
    })),
  };
};

export const normalizeProject = (r: Record<string, unknown>): Project => ({
  id: String(r.id),
  projectCode: String(r.project_code),
  name: String(r.name),
  clientId: r.client_id ? String(r.client_id) : undefined,
  client: String(r.client),
  managerId: String(r.manager_id),
  managerName: String(r.manager_name),
  startDate: String(r.start_date).slice(0, 10),
  endDate: String(r.end_date).slice(0, 10),
  status: r.status as Project['status'],
  billable: Boolean(r.billable),
  plannedUtilization: 0,
  actualUtilization: 0,
  resourceCount: 0,
});

export const normalizeAllocation = (
  r: Record<string, unknown>,
  projectMap: Map<string, Project>,
): Allocation => {
  const project = projectMap.get(String(r.project_id));
  return {
    id: String(r.id),
    employeeId: String(r.employee_id),
    projectId: String(r.project_id),
    projectName: project?.name ?? String(r.project_id),
    projectManager: project?.managerName ?? '',
    roleOnProject: r.role_on_project ? String(r.role_on_project) : undefined,
    percentage: Number(r.percentage),
    ...(typeof r.fixed_hours==='string'?{fixedHours:r.fixed_hours}:{}),
    startDate: String(r.start_date).slice(0, 10),
    endDate: String(r.end_date).slice(0, 10),
    billable: Boolean(r.billable),
    status: r.status as Allocation['status'],
  };
};

export const normalizeClient = (r: Record<string, unknown>): Client => ({
  id: String(r.id),
  name: String(r.name),
  industry: String(r.industry ?? 'Unclassified'),
  accountOwnerId: r.account_owner_id ? String(r.account_owner_id) : undefined,
  countryDirectorIds: Array.isArray(r.country_director_ids)
    ? (r.country_director_ids as string[])
    : [],
  status: r.status as Client['status'],
  createdAt: String(r.created_at),
  updatedAt: String(r.updated_at),
});

export const normalizeWorkAssurance = (value: unknown): TimesheetSummary['workAssurance'] => {
  if (!value || typeof value !== 'object') return undefined;
  const r = value as Record<string, unknown>;
  if (typeof r.id !== 'string' || r.policyVersion !== 'assignment-work-date/1'
    || !Number.isInteger(r.sequence) || Number(r.sequence) < 1
    || !Number.isInteger(r.entryCount) || Number(r.entryCount) < 1
    || !Number.isInteger(r.governedEntryCount) || Number(r.governedEntryCount) < 0
    || Number(r.governedEntryCount) > Number(r.entryCount)) return undefined;
  const duplicateCheck=normalizeDuplicateCheckSummary(r.duplicateCheck,Number(r.entryCount)),submissionTiming=normalizeSubmissionTiming(r.submissionTiming);
  return {id: r.id, sequence: Number(r.sequence), policyVersion: r.policyVersion,
    entryCount: Number(r.entryCount), governedEntryCount: Number(r.governedEntryCount),
    ...(duplicateCheck?{duplicateCheck}:{}),...(submissionTiming?{submissionTiming}:{})};
};

export const normalizeTimesheetSummary = (
  r: Record<string, unknown>,
  employeeMap: Map<string, Employee>,
): TimesheetSummary => {
  const entries = Array.isArray(r.entries) ? (r.entries as Record<string, unknown>[]) : [];
  return {
    workAssurance: normalizeWorkAssurance(r.work_assurance),
    duplicateEntryCheck: normalizeDuplicateEntryCheck(r.duplicate_entry_check),
    captureWarnings: normalizeOvertimeWarnings(r.capture_warnings),
    writeToken: typeof r.write_token === 'string' ? r.write_token : undefined,
    id: r.id ? String(r.id) : undefined,
    employeeId: String(r.employee_id),
    employeeName: employeeMap.get(String(r.employee_id))?.name ?? String(r.employee_id),
    weekEnding: String(r.week_ending).slice(0, 10),
    totalHours: Number(r.total_hours),
    billableHours: Number(r.billable_hours),
    status: r.status as TimesheetSummary['status'],
    rejectionReason: r.rejection_reason ? String(r.rejection_reason) : undefined,
    submittedAt: r.submitted_at ? String(r.submitted_at) : undefined,
    approvedAt: r.approved_at ? String(r.approved_at) : undefined,
    approvedBy: r.approved_by ? String(r.approved_by) : undefined,
    rejectedAt: r.rejected_at ? String(r.rejected_at) : undefined,
    rejectedBy: r.rejected_by ? String(r.rejected_by) : undefined,
    updatedAt: r.updated_at ? String(r.updated_at) : undefined,
    entries: entries.map((entry): TimesheetEntry => ({
      id: String(entry.id),
      employeeId: String(entry.employee_id ?? r.employee_id),
      projectId: entry.project_id ? String(entry.project_id) : undefined,
      projectName: entry.project_name ? String(entry.project_name) : undefined,
      workType: entry.work_type as TimesheetEntry['workType'],
      clientName: entry.client_name ? String(entry.client_name) : undefined,
      category: entry.category ? String(entry.category) : undefined,
      date: String(entry.work_date).slice(0, 10),
      hours: Number(entry.hours),
      hoursExact: String(entry.hours_exact ?? entry.hours),
      remark: entry.remark ? String(entry.remark) : undefined,
      evidenceUrl: typeof entry.evidence_url === 'string' ? entry.evidence_url : null,
      workReference: typeof entry.work_reference === 'string' ? entry.work_reference : null,
      sourceIdentity:entry.source_identity===undefined?undefined:normalizeWorkSourceIdentity(entry.source_identity),
      ...readCategoryEntry(entry.category_code,entry.category_reference,entry.work_type,String(entry.work_date).slice(0,10),entry.billable,entry.category),
      status: (entry.status || r.status) as TimesheetEntry['status'],
      billable: Boolean(entry.billable),
      weekEnding: String(entry.week_ending ?? r.week_ending).slice(0, 10),
    })),
  };
};

const auditContextText = (value: unknown) => typeof value === 'string' && value.trim() ? value : undefined;

export const normalizeAuditLog = (r: Record<string, unknown>): AuditLog => ({
  id: String(r.id),
  userId: String(r.user_id),
  userName: String(r.user_name),
  userRole: String(r.user_role),
  activeRole: auditContextText(r.active_role),
  source: auditContextText(r.source),
  correlationId: auditContextText(r.correlation_id),
  operationId: auditContextText(r.operation_id),
  importBatchId: auditContextText(r.import_batch_id),
  sourceIdentifier: auditContextText(r.source_identifier),
  importProcessingResult: auditContextText(r.import_processing_result),
  action: String(r.action),
  module: String(r.module),
  details: String(r.details),
  entityType: r.entity_type ? String(r.entity_type) : undefined,
  entityId: r.entity_id ? String(r.entity_id) : undefined,
  oldValue: r.old_value ?? undefined,
  newValue: r.new_value ?? undefined,
  reason: r.reason ? String(r.reason) : undefined,
  ipAddress: r.ip_address ? String(r.ip_address) : undefined,
  sessionId: r.session_id ? String(r.session_id) : undefined,
  timestamp: String(r.created_at),
});

export const normalizeImportExportLog = (r: Record<string, unknown>): ImportExportLog => ({
  id: String(r.id),
  operation: r.operation as ImportExportLog['operation'],
  channel: String(r.channel),
  fileName: String(r.file_name),
  status: r.status as ImportExportLog['status'],
  totalRows: Number(r.total_rows),
  validRows: Number(r.valid_rows),
  errorRows: Number(r.error_rows),
  schemaVersion: typeof r.schema_version === 'string' && r.schema_version.trim() ? r.schema_version : undefined,
  dryRun: typeof r.dry_run === 'boolean' ? r.dry_run : undefined,
  errors: Array.isArray(r.errors) ? r.errors as ImportExportLog['errors'] : undefined,
  userName: String(r.user_name),
  timestamp: String(r.created_at),
});

export const normalizeDataQualityReport = (r: Record<string, unknown>): DataQualityReport => {
  const byType = r.byType && typeof r.byType === 'object' ? r.byType as Record<string, number> : {};
  const issues = Array.isArray(r.issues) ? r.issues as Record<string, unknown>[] : [];
  return {
    score: Number(r.score ?? 0),
    totalRecords: Number(r.totalRecords ?? 0),
    issueCount: Number(r.issueCount ?? issues.length),
    byType,
    generatedAt: String(r.generatedAt ?? new Date().toISOString()),
    issues: issues.map(issue => ({
      entityType: String(issue.entity_type ?? issue.entityType ?? ''),
      entityId: String(issue.entity_id ?? issue.entityId ?? ''),
      entity: String(issue.entity ?? ''),
      issueType: String(issue.issue_type ?? issue.issueType ?? ''),
      owner: String(issue.owner ?? ''),
      impact: String(issue.impact ?? ''),
      suggestedAction: String(issue.suggested_action ?? issue.suggestedAction ?? ''),
    })),
  };
};

export const normalizeDashboardReport = (r: Record<string, unknown>): DashboardReport => {
  const workforce = r.workforce as Record<string, unknown> | undefined;
  return {
    generatedAt: String(r.generatedAt ?? new Date().toISOString()),
    settings: r.settings && typeof r.settings === 'object' ? r.settings as Record<string, unknown> : {},
    workforce: {
      activePeople: Number(workforce?.active_people ?? workforce?.activePeople ?? 0),
      utilizationEligibleFte: Number(workforce?.utilization_eligible_fte ?? workforce?.utilizationEligibleFte ?? 0),
      governanceUsers: Number(workforce?.governance_users ?? workforce?.governanceUsers ?? 0),
    },
    projectStaffingRisks: Number(r.projectStaffingRisks ?? r.project_staffing_risks ?? 0),
    pendingTimesheets: Number(r.pendingTimesheets ?? r.pending_timesheets ?? 0),
    dataQuality: normalizeDataQualityReport((r.dataQuality ?? r.data_quality ?? {}) as Record<string, unknown>),
  };
};

export const normalizeLeaveType = (r: Record<string, unknown>): LeaveType => ({
  id: String(r.id),
  code: String(r.code),
  name: String(r.name),
  paid: Boolean(r.paid),
  requiresApproval: r.requires_approval === undefined ? Boolean(r.requiresApproval ?? true) : Boolean(r.requires_approval),
  active: r.active === undefined ? true : Boolean(r.active),
  createdAt: r.created_at ? String(r.created_at) : r.createdAt ? String(r.createdAt) : undefined,
  updatedAt: r.updated_at ? String(r.updated_at) : r.updatedAt ? String(r.updatedAt) : undefined,
});

export const normalizeLeavePolicy = (r: Record<string, unknown>): LeavePolicy => ({
  id: String(r.id),
  name: String(r.name),
  country: String(r.country ?? 'Global'),
  annualAllowanceDays: Number(r.annual_allowance_days ?? r.annualAllowanceDays ?? 0),
  carryForwardDays: Number(r.carry_forward_days ?? r.carryForwardDays ?? 0),
  accrualMethod: String(r.accrual_method ?? r.accrualMethod ?? 'Annual'),
  status: String(r.status ?? 'Active') as LeavePolicy['status'],
  leaveTypeIds: Array.isArray(r.leave_type_ids)
    ? (r.leave_type_ids as string[])
    : Array.isArray(r.leaveTypeIds)
      ? (r.leaveTypeIds as string[])
      : [],
  createdAt: r.created_at ? String(r.created_at) : r.createdAt ? String(r.createdAt) : undefined,
  updatedAt: r.updated_at ? String(r.updated_at) : r.updatedAt ? String(r.updatedAt) : undefined,
});

export const normalizeHoliday = (r: Record<string, unknown>): Holiday => ({
  id: String(r.id),
  calendarId: String(r.calendar_id ?? r.calendarId),
  name: String(r.name),
  date: String(r.holiday_date ?? r.date).slice(0, 10),
  type: String(r.holiday_type ?? r.type ?? 'Public') as Holiday['type'],
});

export const normalizeHolidayCalendar = (r: Record<string, unknown>): HolidayCalendar => ({
  id: String(r.id),
  name: String(r.name),
  country: String(r.country ?? 'Global'),
  year: Number(r.calendar_year ?? r.year),
  status: String(r.status ?? 'Active') as HolidayCalendar['status'],
  holidays: Array.isArray(r.holidays) ? (r.holidays as Record<string, unknown>[]).map(normalizeHoliday) : [],
  createdAt: r.created_at ? String(r.created_at) : r.createdAt ? String(r.createdAt) : undefined,
  updatedAt: r.updated_at ? String(r.updated_at) : r.updatedAt ? String(r.updatedAt) : undefined,
});

export const normalizeLeaveBalance = (r: Record<string, unknown>): LeaveBalance => ({
  id: String(r.id),
  employeeId: String(r.employee_id ?? r.employeeId),
  employeeName: r.employee_name ? String(r.employee_name) : r.employeeName ? String(r.employeeName) : undefined,
  leaveTypeId: String(r.leave_type_id ?? r.leaveTypeId),
  leaveTypeName: r.leave_type_name ? String(r.leave_type_name) : r.leaveTypeName ? String(r.leaveTypeName) : undefined,
  policyId: r.policy_id ? String(r.policy_id) : r.policyId ? String(r.policyId) : undefined,
  year: Number(r.balance_year ?? r.year),
  openingDays: Number(r.opening_days ?? r.openingDays ?? 0),
  accruedDays: Number(r.accrued_days ?? r.accruedDays ?? 0),
  usedDays: Number(r.used_days ?? r.usedDays ?? 0),
  adjustedDays: Number(r.adjusted_days ?? r.adjustedDays ?? 0),
  pendingDays: Number(r.pending_days ?? r.pendingDays ?? 0),
  availableDays: Number(r.available_days ?? r.availableDays ?? 0),
  updatedAt: r.updated_at ? String(r.updated_at) : r.updatedAt ? String(r.updatedAt) : undefined,
});

export const normalizeLeaveRequest = (r: Record<string, unknown>): LeaveRequest => ({
  id: String(r.id),
  employeeId: String(r.employee_id ?? r.employeeId),
  employeeName: r.employee_name ? String(r.employee_name) : r.employeeName ? String(r.employeeName) : undefined,
  leaveTypeId: String(r.leave_type_id ?? r.leaveTypeId),
  leaveTypeName: r.leave_type_name ? String(r.leave_type_name) : r.leaveTypeName ? String(r.leaveTypeName) : undefined,
  startDate: String(r.start_date ?? r.startDate).slice(0, 10),
  endDate: String(r.end_date ?? r.endDate).slice(0, 10),
  approvalInstanceId: r.approval_instance_id ? String(r.approval_instance_id) : undefined,
  totalDays: Number(r.total_days ?? r.totalDays ?? 0),
  status: String(r.status ?? 'Submitted') as LeaveRequest['status'],
  reason: r.reason ? String(r.reason) : undefined,
  approverId: r.approver_id ? String(r.approver_id) : r.approverId ? String(r.approverId) : undefined,
  approverName: r.approver_name ? String(r.approver_name) : r.approverName ? String(r.approverName) : undefined,
  comments: r.comments ? String(r.comments) : undefined,
  submittedAt: r.submitted_at ? String(r.submitted_at) : r.submittedAt ? String(r.submittedAt) : undefined,
  decidedAt: r.decided_at ? String(r.decided_at) : r.decidedAt ? String(r.decidedAt) : undefined,
  createdAt: r.created_at ? String(r.created_at) : r.createdAt ? String(r.createdAt) : undefined,
  updatedAt: r.updated_at ? String(r.updated_at) : r.updatedAt ? String(r.updatedAt) : undefined,
});

export const normalizeApprovalRecord = (r: Record<string, unknown>): ApprovalRecord => ({
  id: String(r.id),
  entityType: String(r.entity_type ?? r.entityType),
  entityId: String(r.entity_id ?? r.entityId),
  subjectEmployeeId: r.subject_employee_id ? String(r.subject_employee_id) : r.subjectEmployeeId ? String(r.subjectEmployeeId) : undefined,
  subjectEmployeeName: r.subject_employee_name ? String(r.subject_employee_name) : r.subjectEmployeeName ? String(r.subjectEmployeeName) : undefined,
  requesterId: r.requester_id ? String(r.requester_id) : r.requesterId ? String(r.requesterId) : undefined,
  requesterName: r.requester_name ? String(r.requester_name) : r.requesterName ? String(r.requesterName) : undefined,
  approverId: r.approver_id ? String(r.approver_id) : r.approverId ? String(r.approverId) : undefined,
  approverName: r.approver_name ? String(r.approver_name) : r.approverName ? String(r.approverName) : undefined,
  approverRole: r.approver_role ? String(r.approver_role) : r.approverRole ? String(r.approverRole) : undefined,
  activeRole: r.active_role ? String(r.active_role) : r.activeRole ? String(r.activeRole) : undefined,
  status: String(r.status ?? 'Pending') as ApprovalRecord['status'],
  comments: r.comments ? String(r.comments) : undefined,
  source: r.source ? String(r.source) : undefined,
  auditLogId: r.audit_log_id ? String(r.audit_log_id) : r.auditLogId ? String(r.auditLogId) : undefined,
  dueAt: r.due_at ? String(r.due_at) : r.dueAt ? String(r.dueAt) : undefined,
  decidedAt: r.decided_at ? String(r.decided_at) : r.decidedAt ? String(r.decidedAt) : undefined,
  createdAt: String(r.created_at ?? r.createdAt ?? new Date().toISOString()),
  updatedAt: r.updated_at ? String(r.updated_at) : r.updatedAt ? String(r.updatedAt) : undefined,
});

export const normalizeApprovalDelegation = (r: Record<string, unknown>): ApprovalDelegation => ({
  id: String(r.id),
  delegatorId: String(r.delegator_id ?? r.delegatorId),
  delegatorName: r.delegator_name ? String(r.delegator_name) : r.delegatorName ? String(r.delegatorName) : undefined,
  delegateId: String(r.delegate_id ?? r.delegateId),
  delegateName: r.delegate_name ? String(r.delegate_name) : r.delegateName ? String(r.delegateName) : undefined,
  role: String(r.role),
  startDate: String(r.start_date ?? r.startDate).slice(0, 10),
  endDate: String(r.end_date ?? r.endDate).slice(0, 10),
  status: String(r.status ?? 'Active') as ApprovalDelegation['status'],
  reason: r.reason ? String(r.reason) : undefined,
  createdAt: r.created_at ? String(r.created_at) : r.createdAt ? String(r.createdAt) : undefined,
  updatedAt: r.updated_at ? String(r.updated_at) : r.updatedAt ? String(r.updatedAt) : undefined,
});

export const normalizeApprovalSlaReport = (r: Record<string, unknown>): ApprovalSlaReport => ({
  generatedAt: String(r.generated_at ?? r.generatedAt ?? new Date().toISOString()),
  pendingCount: Number(r.pending_count ?? r.pendingCount ?? 0),
  overdueCount: Number(r.overdue_count ?? r.overdueCount ?? 0),
  averageAgeHours: Number(r.average_age_hours ?? r.averageAgeHours ?? 0),
  rows: Array.isArray(r.rows) ? (r.rows as Record<string, unknown>[]).map(normalizeApprovalRecord) : [],
});

export const normalizeNotificationEvent = (r: Record<string, unknown>): NotificationEvent => ({
  id: String(r.id),
  recipientEmployeeId: r.recipient_employee_id ? String(r.recipient_employee_id) : r.recipientEmployeeId ? String(r.recipientEmployeeId) : undefined,
  recipientName: r.recipient_name ? String(r.recipient_name) : r.recipientName ? String(r.recipientName) : undefined,
  eventType: String(r.event_type ?? r.eventType),
  title: String(r.title),
  body: String(r.body),
  entityType: r.entity_type ? String(r.entity_type) : r.entityType ? String(r.entityType) : undefined,
  entityId: r.entity_id ? String(r.entity_id) : r.entityId ? String(r.entityId) : undefined,
  severity: String(r.severity ?? 'Info') as NotificationEvent['severity'],
  readAt: r.read_at ? String(r.read_at) : r.readAt ? String(r.readAt) : undefined,
  createdAt: String(r.created_at ?? r.createdAt ?? new Date().toISOString()),
});

export const normalizeNotificationTemplate = (r: Record<string, unknown>): NotificationTemplate => ({
  id: String(r.id),
  eventType: String(r.event_type ?? r.eventType),
  channel: String(r.channel ?? 'InApp') as NotificationTemplate['channel'],
  subject: String(r.subject),
  body: String(r.body),
  active: r.active === undefined ? true : Boolean(r.active),
  createdAt: r.created_at ? String(r.created_at) : r.createdAt ? String(r.createdAt) : undefined,
  updatedAt: r.updated_at ? String(r.updated_at) : r.updatedAt ? String(r.updatedAt) : undefined,
});

export const normalizeNotificationPreference = (r: Record<string, unknown>): NotificationPreference => ({
  id: String(r.id),
  employeeId: String(r.employee_id ?? r.employeeId),
  employeeName: r.employee_name ? String(r.employee_name) : r.employeeName ? String(r.employeeName) : undefined,
  eventType: String(r.event_type ?? r.eventType),
  inApp: r.in_app === undefined ? Boolean(r.inApp ?? true) : Boolean(r.in_app),
  email: r.email === undefined ? false : Boolean(r.email),
  teams: r.teams === undefined ? false : Boolean(r.teams),
  emailFrequency: (r.email_frequency ?? r.emailFrequency) === 'Daily' ? 'Daily' : 'Immediate',
  teamsFrequency: (r.teams_frequency ?? r.teamsFrequency) === 'Daily' ? 'Daily' : 'Immediate',
  updatedAt: r.updated_at ? String(r.updated_at) : r.updatedAt ? String(r.updatedAt) : undefined,
});

export const normalizeNotificationDeliveryAttempt = (r: Record<string, unknown>): NotificationDeliveryAttempt => ({
  id: String(r.id),
  notificationId: String(r.notification_id ?? r.notificationId),
  channel: String(r.channel ?? 'InApp') as NotificationDeliveryAttempt['channel'],
  provider: String(r.provider ?? 'mock'),
  reconciliationAttemptId: typeof r.reconciliationAttemptId === 'string' ? r.reconciliationAttemptId : undefined,
  nextAttemptAt: typeof r.nextAttemptAt === 'string' ? r.nextAttemptAt : undefined,
  status: String(r.status ?? 'Delivered') as NotificationDeliveryAttempt['status'],
  responseMetadata: r.response_metadata && typeof r.response_metadata === 'object'
    ? r.response_metadata as Record<string, unknown>
    : r.responseMetadata && typeof r.responseMetadata === 'object'
      ? r.responseMetadata as Record<string, unknown>
      : undefined,
  attemptedAt: String(r.attempted_at ?? r.attemptedAt ?? new Date().toISOString()),
});

export const normalizeIdentityProviderLink = (r: Record<string, unknown>): IdentityProviderLink => ({
  id: String(r.id),
  employeeId: String(r.employee_id ?? r.employeeId),
  employeeName: r.employee_name ? String(r.employee_name) : r.employeeName ? String(r.employeeName) : undefined,
  provider: String(r.provider ?? 'entra'),
  providerSubject: String(r.provider_subject ?? r.providerSubject),
  providerUpn: r.provider_upn ? String(r.provider_upn) : r.providerUpn ? String(r.providerUpn) : undefined,
  status: String(r.status ?? 'Linked') as IdentityProviderLink['status'],
  linkedAt: r.linked_at ? String(r.linked_at) : r.linkedAt ? String(r.linkedAt) : undefined,
  updatedAt: r.updated_at ? String(r.updated_at) : r.updatedAt ? String(r.updatedAt) : undefined,
});

export const normalizeEntraRoleMapping = (r: Record<string, unknown>): EntraRoleMapping => ({
  id: String(r.id),
  groupId: String(r.group_id ?? r.groupId),
  groupName: String(r.group_name ?? r.groupName),
  roleName: String(r.role_name ?? r.roleName),
  active: r.active === undefined ? true : Boolean(r.active),
  createdAt: r.created_at ? String(r.created_at) : r.createdAt ? String(r.createdAt) : undefined,
  updatedAt: r.updated_at ? String(r.updated_at) : r.updatedAt ? String(r.updatedAt) : undefined,
});

export const normalizeTeamsUserLink = (r: Record<string, unknown>): TeamsUserLink => ({
  id: String(r.id),
  employeeId: String(r.employee_id ?? r.employeeId),
  employeeName: r.employee_name ? String(r.employee_name) : r.employeeName ? String(r.employeeName) : undefined,
  teamsUserId: String(r.teams_user_id ?? r.teamsUserId),
  teamsUpn: r.teams_upn ? String(r.teams_upn) : r.teamsUpn ? String(r.teamsUpn) : undefined,
  teamsTenantId: r.teams_tenant_id ? String(r.teams_tenant_id) : r.teamsTenantId ? String(r.teamsTenantId) : undefined,
  status: String(r.status ?? 'Linked') as TeamsUserLink['status'],
  linkedAt: r.linked_at ? String(r.linked_at) : r.linkedAt ? String(r.linkedAt) : undefined,
  updatedAt: r.updated_at ? String(r.updated_at) : r.updatedAt ? String(r.updatedAt) : undefined,
});

export const normalizeTeamsActionToken = (r: Record<string, unknown>): TeamsActionToken => ({
  id: String(r.id),
  token: String(r.token),
  entityType: String(r.entity_type ?? r.entityType) as TeamsActionToken['entityType'],
  entityId: String(r.entity_id ?? r.entityId),
  action: String(r.action) as TeamsActionToken['action'],
  targetUrl: r.target_url ? String(r.target_url) : r.targetUrl ? String(r.targetUrl) : undefined,
  actionUrl: r.action_url ? String(r.action_url) : r.actionUrl ? String(r.actionUrl) : undefined,
  notificationId: r.notification_id ? String(r.notification_id) : r.notificationId ? String(r.notificationId) : undefined,
  deliveryStatus: r.delivery_status === 'Delivered' || r.delivery_status === 'Failed' ||
    r.delivery_status === 'Simulated' || r.delivery_status === 'Unconfirmed'
    ? r.delivery_status : undefined,
  deliveryAttemptId: typeof r.delivery_attempt_id === 'string' ? r.delivery_attempt_id : undefined,
  deliveryRetryAt: typeof r.delivery_retry_at === 'string' ? r.delivery_retry_at : undefined,
  expiresAt: String(r.expires_at ?? r.expiresAt),
  usedAt: r.used_at ? String(r.used_at) : r.usedAt ? String(r.usedAt) : undefined,
  createdBy: r.created_by ? String(r.created_by) : r.createdBy ? String(r.createdBy) : undefined,
  createdAt: String(r.created_at ?? r.createdAt ?? new Date().toISOString()),
});

export const normalizeIntegrationEventLog = (r: Record<string, unknown>): IntegrationEventLog => ({
  id: String(r.id),
  provider: String(r.provider ?? 'mock'),
  eventType: String(r.event_type ?? r.eventType),
  entityType: r.entity_type ? String(r.entity_type) : r.entityType ? String(r.entityType) : undefined,
  entityId: r.entity_id ? String(r.entity_id) : r.entityId ? String(r.entityId) : undefined,
  status: String(r.status ?? 'Success') as IntegrationEventLog['status'],
  requestPayload: r.request_payload && typeof r.request_payload === 'object'
    ? r.request_payload as Record<string, unknown>
    : r.requestPayload && typeof r.requestPayload === 'object'
      ? r.requestPayload as Record<string, unknown>
      : undefined,
  responsePayload: r.response_payload && typeof r.response_payload === 'object'
    ? r.response_payload as Record<string, unknown>
    : r.responsePayload && typeof r.responsePayload === 'object'
      ? r.responsePayload as Record<string, unknown>
      : undefined,
  createdAt: String(r.created_at ?? r.createdAt ?? new Date().toISOString()),
});

function normalizeWorklogApply(value: unknown): IntegrationHealthReport['latestWorklogApply'] {
  if (value === null) return null;
  if (!value || typeof value !== 'object') return undefined;
  const row = value as Record<string, unknown>;
  if (typeof row.status !== 'string' || typeof row.errors !== 'number' || typeof row.recordedAt !== 'string') return undefined;
  return {status: row.status, errors: row.errors, recordedAt: row.recordedAt};
}

function normalizeFinanceDelivery(value: unknown): IntegrationHealthReport['latestFinanceDelivery'] {
  if (value === null) return null;
  if (!value || typeof value !== 'object') return undefined;
  const {status, recordedAt} = value as Record<string, unknown>;
  if (status !== 'accepted' && status !== 'unconfirmed' && status !== 'permanently_rejected') return undefined;
  if (typeof recordedAt !== 'string' || !Number.isFinite(Date.parse(recordedAt))) return undefined;
  return {status, recordedAt};
}

export const normalizeIntegrationHealthReport = (r: Record<string, unknown>): IntegrationHealthReport => ({
  latestWorklogApply: normalizeWorklogApply(r.latestWorklogApply),
  latestFinanceDelivery: normalizeFinanceDelivery(r.latestFinanceDelivery),
  worklogProvider: r.worklogProvider === 'csv' || r.worklogProvider === 'disabled' || r.worklogProvider === 'unconfigured'
    ? r.worklogProvider : undefined,
  financeExportMode: r.financeExportMode === 'https' || r.financeExportMode === 'csv' ? r.financeExportMode : undefined,
  generatedAt: String(r.generated_at ?? r.generatedAt ?? new Date().toISOString()),
  identityProvider: String(r.identity_provider ?? r.identityProvider ?? 'local'),
  teamsProvider: String(r.teams_provider ?? r.teamsProvider ?? 'mock'),
  emailProvider: String(r.email_provider ?? r.emailProvider ?? 'mock'),
  linkedIdentityCount: Number(r.linked_identity_count ?? r.linkedIdentityCount ?? 0),
  linkedTeamsCount: Number(r.linked_teams_count ?? r.linkedTeamsCount ?? 0),
  activeRoleMappings: Number(r.active_role_mappings ?? r.activeRoleMappings ?? 0),
  openActionTokens: Number(r.open_action_tokens ?? r.openActionTokens ?? 0),
  recentFailures: Number(r.recent_failures ?? r.recentFailures ?? 0),
  invoiceOccupancyConflicts: typeof r.invoiceOccupancyConflicts === 'number' ? r.invoiceOccupancyConflicts : undefined,
  billingEligibilityConflicts: typeof r.billingEligibilityConflicts === 'number' ? r.billingEligibilityConflicts : undefined,
  billingReconciliationFailures: typeof r.billingReconciliationFailures === 'number' ? r.billingReconciliationFailures : undefined,
  missingIdentityLinks: Number(r.missing_identity_links ?? r.missingIdentityLinks ?? 0),
  missingTeamsLinks: Number(r.missing_teams_links ?? r.missingTeamsLinks ?? 0),
  graphCredentialReady: Boolean(r.graph_credential_ready ?? r.graphCredentialReady ?? false),
  emailCredentialReady: Boolean(r.email_credential_ready ?? r.emailCredentialReady ?? false),
  teamsCredentialReady: Boolean(r.teams_credential_ready ?? r.teamsCredentialReady ?? false),
  teamsActivityType: r.teams_activity_type ? String(r.teams_activity_type) : r.teamsActivityType ? String(r.teamsActivityType) : undefined,
  credentialChecks: Array.isArray(r.credential_checks)
    ? (r.credential_checks as Record<string, unknown>[]).map(item => ({
      area: String(item.area ?? ''),
      key: String(item.key ?? ''),
      label: String(item.label ?? item.key ?? ''),
      configured: Boolean(item.configured),
      secret: Boolean(item.secret),
    }))
    : Array.isArray(r.credentialChecks)
      ? (r.credentialChecks as Record<string, unknown>[]).map(item => ({
        area: String(item.area ?? ''),
        key: String(item.key ?? ''),
        label: String(item.label ?? item.key ?? ''),
        configured: Boolean(item.configured),
        secret: Boolean(item.secret),
      }))
      : [],
  events: Array.isArray(r.events) ? (r.events as Record<string, unknown>[]).map(normalizeIntegrationEventLog) : [],
});

const planningNumber = (value: unknown) => value == null ? null : Number(value);

export const normalizeResourcePlanningRow = (r: Record<string, unknown>): ResourcePlanningRow => ({
  employeeId: String(r.employee_id ?? r.employeeId),
  employeeCode: String(r.employee_code ?? r.employeeCode),
  employeeName: String(r.employee_name ?? r.employeeName),
  department: String(r.department ?? ''),
  country: String(r.country ?? ''),
  capacityType: r.capacity_type ? String(r.capacity_type) : r.capacityType ? String(r.capacityType) : undefined,
  contractType: r.contract_type ? String(r.contract_type) : r.contractType ? String(r.contractType) : undefined,
  standardWeeklyHours: Number(r.standard_weekly_hours ?? r.standardWeeklyHours ?? 40),
  plannedUtilization: planningNumber(r.planned_utilization ?? r.plannedUtilization),
  actualUtilization: Number(r.actual_utilization ?? r.actualUtilization ?? 0),
  availabilityHours: planningNumber(r.availability_hours ?? r.availabilityHours),
  availabilityAdjustedCapacityPercent: planningNumber(r.availability_adjusted_capacity_percent ?? r.availabilityAdjustedCapacityPercent),
  approvedLeaveDays: planningNumber(r.approved_leave_days ?? r.approvedLeaveDays),
  holidayDays: planningNumber(r.holiday_days ?? r.holidayDays),
  activeProjectCount: planningNumber(r.active_project_count ?? r.activeProjectCount),
  billableAllocationPercent: planningNumber(r.billable_allocation_percent ?? r.billableAllocationPercent),
  bench: Boolean(r.bench),
  overloaded: Boolean(r.overloaded),
  underloaded: Boolean(r.underloaded),
  rollOffDate: r.roll_off_date ? String(r.roll_off_date).slice(0, 10) : r.rollOffDate ? String(r.rollOffDate).slice(0, 10) : undefined,
  allocations: Array.isArray(r.allocations) ? (r.allocations as Record<string, unknown>[]).map(allocation => ({
    allocationId: String(allocation.allocation_id ?? allocation.allocationId),
    projectId: String(allocation.project_id ?? allocation.projectId),
    projectCode: allocation.project_code ? String(allocation.project_code) : allocation.projectCode ? String(allocation.projectCode) : undefined,
    projectName: String(allocation.project_name ?? allocation.projectName),
    client: String(allocation.client ?? ''),
    managerName: String(allocation.manager_name ?? allocation.managerName ?? ''),
    percentage: Number(allocation.percentage ?? 0),
    billable: Boolean(allocation.billable),
    startDate: String(allocation.start_date ?? allocation.startDate).slice(0, 10),
    endDate: String(allocation.end_date ?? allocation.endDate).slice(0, 10),
  })) : [],
});

export const normalizeResourcePlanningReport = (r: Record<string, unknown>): ResourcePlanningReport => {
  const summary = r.summary as Record<string, unknown> | undefined;
  const rows = Array.isArray(r.rows) ? (r.rows as Record<string, unknown>[]).map(normalizeResourcePlanningRow) : [];
  return {
    generatedAt: String(r.generated_at ?? r.generatedAt ?? new Date().toISOString()),
    asOfDate: String(r.as_of_date ?? r.asOfDate ?? new Date().toISOString().slice(0, 10)).slice(0, 10),
    summary: {
      people: Number(summary?.people ?? rows.length),
      averagePlanned: planningNumber(summary?.average_planned ?? summary?.averagePlanned),
      unavailableLoadCount: Number(summary?.unavailableLoadCount ?? 0),
      averageAvailabilityAdjustedCapacity: planningNumber(summary?.average_availability_adjusted_capacity ?? summary?.averageAvailabilityAdjustedCapacity),
      benchCount: Number(summary?.bench_count ?? summary?.benchCount ?? 0),
      overloadedCount: Number(summary?.overloaded_count ?? summary?.overloadedCount ?? 0),
      underloadedCount: Number(summary?.underloaded_count ?? summary?.underloadedCount ?? 0),
      rollOffSoonCount: Number(summary?.roll_off_soon_count ?? summary?.rollOffSoonCount ?? 0),
    },
    rows,
  };
};

export const normalizeWorkforceCommandCenterReport = (r: Record<string, unknown>): WorkforceCommandCenterReport => ({
  generatedAt: String(r.generated_at ?? r.generatedAt ?? new Date().toISOString()),
  dataConfidenceScore: Number(r.data_confidence_score ?? r.dataConfidenceScore ?? 0),
  leaveAdjustedAvailabilityHours: planningNumber(r.leave_adjusted_availability_hours ?? r.leaveAdjustedAvailabilityHours),
  pendingApprovalLoad: Number(r.pending_approval_load ?? r.pendingApprovalLoad ?? 0),
  overdueApprovalLoad: Number(r.overdue_approval_load ?? r.overdueApprovalLoad ?? 0),
  notificationDeliveryRisk: Number(r.notification_delivery_risk ?? r.notificationDeliveryRisk ?? 0),
  missingIdentityLinks: Number(r.missing_identity_links ?? r.missingIdentityLinks ?? 0),
  missingTeamsLinks: Number(r.missing_teams_links ?? r.missingTeamsLinks ?? 0),
  projectStaffingRisks: Number(r.project_staffing_risks ?? r.projectStaffingRisks ?? 0),
  unavailableLoadCount: Number(r.unavailableLoadCount ?? 0),
  benchCount: Number(r.bench_count ?? r.benchCount ?? 0),
  overloadedCount: Number(r.overloaded_count ?? r.overloadedCount ?? 0),
  underloadedCount: Number(r.underloaded_count ?? r.underloadedCount ?? 0),
  topRisks: Array.isArray(r.top_risks)
    ? r.top_risks as WorkforceCommandCenterReport['topRisks']
    : Array.isArray(r.topRisks)
      ? r.topRisks as WorkforceCommandCenterReport['topRisks']
      : [],
});

export const normalizeSettings = (rows: Array<{ key: string; value: unknown }>): SystemSettings => {
  const map = Object.fromEntries(rows.map(r => [r.key, r.value]));
  return {
    utilizationThresholdHigh: Number(map.utilizationThresholdHigh ?? 100),
    utilizationThresholdLow: Number(map.utilizationThresholdLow ?? 80),
    expectedWeeklyHours: Number(map.expectedWeeklyHours ?? 40),
    benchThreshold: Number(map.benchThreshold ?? 20),
    timesheetPolicyMaxHours: Number(map.timesheetPolicyMaxHours ?? 40),
    blockOverAllocation: Boolean(map.blockOverAllocation),
    demoSubmissionMode: Boolean(map.demoSubmissionMode),
    currency: String(map.currency ?? 'GBP'),
  };
};

export const normalizeCatalogItem = (r: Record<string, unknown>): CatalogItem => ({
  id: String(r.id),
  name: String(r.name),
  active: Boolean(r.active),
  createdAt: String(r.created_at),
  updatedAt: r.updated_at ? String(r.updated_at) : undefined,
});

export const normalizeRoleDefinition = (r: Record<string, unknown>): RoleDefinition => ({
  id: String(r.id),
  name: String(r.name),
  department: String(r.department),
  description: r.description ? String(r.description) : undefined,
  active: Boolean(r.active),
  createdAt: String(r.created_at),
});

export const normalizeCountryDirector = (r: Record<string, unknown>): CountryDirector => ({
  id: String(r.id),
  name: String(r.name),
  region: String(r.region),
});

/**
 * Read display hints from the stored session token. The server verifies the signature.
 * Returns null if no token or invalid.
 */
export const decodeToken = (): Record<string, unknown> | null => {
  const token = getToken();
  if (!token || !token.includes('.')) return null;
  try {
    const encoded = token.split('.')[0].replaceAll('-', '+').replaceAll('_', '/');
    const bytes = Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
};
