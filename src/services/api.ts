import {verifySetupReadiness} from './setupReadiness';
import {commercialDraftImportSchema} from '../../shared/commercial-draft-csv.mjs';
import {readOverlapAssessment,overlapWarningNotice,readOverlapImportWarnings} from '../../shared/assignment-overlap-policy.mjs';
import {OPERATIONAL_ALERT_EVENTS, operationalAlertPreferenceMessage, requiresInAppReceipt} from '../../shared/notification-preferences.mjs';
import {sourceIdentityCommandRequiresAcknowledgement,readSourceIdentityCheck} from '../../shared/work-source-identity.mjs';
import {normalizeImportSubmissionTiming,type ImportSubmissionTiming} from './submissionDeadline';
import {normalizeImportOvertimeWarnings,type ImportOvertimeWarnings} from './overtimeCapture';
import {canonicalHours,sumHours} from '../../shared/work-hours.mjs';
import {actualWorklogFilename} from '../../shared/actual-worklog-report.mjs';
import {forecastUtilizationFilename} from '../../shared/forecast-utilization.mjs';
import {timesheetApprovalCsvFilename, timesheetApprovalObservation} from '../../shared/timesheet-approval-csv.mjs';
import {operationalRegisterFilename,operationalRegisterTokenInput} from '../../shared/operational-registers.mjs';
import {isRateContextCurrent,type RateContext} from './rateCandidates';
/**
 * api.ts — Dual-mode service layer.
 * AUTO-DETECTS backend: if /api/health returns database:connected → uses REST API.
 * Otherwise → falls back to localStorage (demo mode). Zero code change needed to switch.
 */
import type { Employee, Project, Allocation, TimesheetSummary, AuditLog, ImportExportLog, SystemSettings, CountryDirector, RoleDefinition, Client, CatalogItem, UtilizationReport, UtilizationReportMode, UserAccount, DataQualityReport, DashboardReport, LeaveType, LeavePolicy, HolidayCalendar, LeaveBalance, LeaveRequest, LeaveAvailabilityEntry, ApprovalRecord, ApprovalDelegation, ApprovalSlaReport, NotificationEvent, NotificationTemplate, NotificationPreference, NotificationDeliveryAttempt, IdentityProviderLink, EntraRoleMapping, TeamsUserLink, TeamsActionToken, IntegrationEventLog, IntegrationHealthReport, ResourcePlanningReport, WorkforceCommandCenterReport, PermissionConfig, PermissionDefinition, PermissionKey, PermissionUserSummary, RolePermissionSetting, UserRole, UserPermissionGrant, OrganizationAuditScope, OrganizationAuditGrantConfig, OrganizationAuditGrant, OrganizationSetupReadiness, OrganizationProfile, LegalEntityProfile } from '../types';
import { DataStorage, STORAGE_KEYS } from './storage';
import { authService } from './authService';
import { administrationRequest, capturePermissionContext, permissionRequest, requestPermissionPreview, type PermissionContext } from './permissionContext';
import { businessRules, rulesFromRows, sameRules } from '../../shared/deployment-business-rules.mjs';
import {
  api, checkBackend, getToken, getOrganizationScope, ApiClientError, isDemoFallbackAllowed,
  normalizeEmployee, normalizeProject, normalizeAllocation,
  normalizeClient, normalizeTimesheetSummary, normalizeWorkAssurance, normalizeAuditLog,
  normalizeSettings, normalizeCatalogItem, normalizeRoleDefinition,
  normalizeCountryDirector, normalizeImportExportLog, normalizeUtilizationReport,
  normalizeDataQualityReport, normalizeDashboardReport, normalizeLeaveType,
  normalizeLeavePolicy, normalizeHolidayCalendar, normalizeLeaveBalance,
  normalizeLeaveRequest, normalizeApprovalRecord, normalizeApprovalDelegation,
  normalizeApprovalSlaReport, normalizeNotificationEvent, normalizeNotificationTemplate,
  normalizeNotificationPreference, normalizeNotificationDeliveryAttempt,
  normalizeIdentityProviderLink, normalizeEntraRoleMapping, normalizeTeamsUserLink,
  normalizeTeamsActionToken, normalizeIntegrationEventLog, normalizeIntegrationHealthReport,
  normalizeResourcePlanningReport, normalizeWorkforceCommandCenterReport,
} from './apiClient';
import type { ApiRequestContext, OrganizationScope } from './apiClient';
import {canFetchScopedAuditHistory} from './accessControl';
import { buildResourcePlanningReport, countAssignedProjects, getAllocationLoad, getLatestApprovedActualUtilization, getActiveAllocationsForEmployee, getDefaultUtilizationEligible, getUtilizationEligibleEmployees } from './calculations';
import { roundMetric } from '../lib/format';
import { validateDeactivateManager, validateEmployeeHierarchy } from './orgChart';
import { DEFAULT_ROLE_PERMISSIONS, PERMISSION_DEFINITIONS, SYSTEM_ROLES, getEffectivePermissions, hasPermission } from './permissions';

import {confirmTerminologyPublication, normalizeTerminologyConfiguration, rememberTerminologySave, TERMINOLOGY_KEYS,
  terminologyDifferences, terminologyInspectionDate, terminologyPublication, type TerminologyConfiguration} from './terminologyConfiguration';
import {normalizeOrganizationProfile,normalizeOrganizationProfileDate} from './organizationProfileReceipt';
import {captureOrganizationProfileContext, assertOrganizationProfileContext, isOrganizationProfileContextCurrent, type OrganizationProfileContext} from './organizationProfileScope';

import { productConfig } from '../config/productConfig';
import { displayEntityType } from '../config/terminology';
const todayIso = () => new Date().toISOString().split('T')[0];
const sha256 = async (value: string | ArrayBuffer) => {
  const data = typeof value === 'string' ? new TextEncoder().encode(value) : value;
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
};
const generateTemporaryPassword = () => `WOS-${crypto.randomUUID().slice(0, 8)}`;
type CsvImportRow = Record<string, string>;
const employeePreviewRowFields = [
  'employeeId', 'name', 'email', 'designation', 'department', 'country', 'region', 'businessUnit',
  'reportingManagerId', 'primaryCountryDirectorId', 'mappedCountryDirectorIds', 'utilizationEligible',
  'joiningDate', 'exitDate', 'standardWeeklyHours', 'capacityType', 'contractType', 'entraObjectId',
  'teamsUserId', 'roles', 'status',
] as const;
type ImportApplyError = {
  rowNumber: number;
  field?: string;
  message: string;
  sourceIdentifier?: string | null;
};
type ImportApplyResult = {
  captureWarnings?: ImportOvertimeWarnings[];
  assignmentPolicyWarnings?: import('./assignmentOverlap').OverlapImportWarning[];
  sourceIdentityCheck?:{version:'work-source/1';linkedEntries:number;mode:'preview'|'apply'};
  submissionTiming?: ImportSubmissionTiming[];
  status: ImportExportLog['status'];
  totalRows: number;
  validRows: number;
  errorRows: number;
  errors: ImportApplyError[];
  replayed?: boolean;
  log?: ImportExportLog;
};
type VersionedImportResult = ImportApplyResult & {
  schemaVersion: string;
  dryRun: boolean;
};

const assertExpectedImportScope = (expectedScope?: OrganizationScope | null) => {
  if (expectedScope === undefined) return;
  const currentScope = getOrganizationScope();
  if (expectedScope?.organizationId !== currentScope?.organizationId
    || expectedScope?.legalEntityId !== currentScope?.legalEntityId) {
    throw new Error('Organization or legal-entity scope changed before the import request was sent. Re-validate the CSV for the current scope.');
  }
};

const actor = () => {
  const s = authService.getCurrentUser();
  return { id: s?.id || 'sys', name: s?.name || 'System', role: s?.role || 'Admin' };
};

const requireLocalPermissionManager = (context: ReturnType<typeof capturePermissionContext>) => {
  const currentUser = authService.getCurrentUser();
  if (!hasPermission(currentUser, 'permissions.manage') || !context.isCurrent()) {
    throw new Error('Permission settings require protected permission-management access.');
  }
};

const buildDefaultRolePermissionSettings = (): RolePermissionSetting[] =>
  SYSTEM_ROLES.flatMap(roleName =>
    PERMISSION_DEFINITIONS.map(permission => ({
      roleName,
      permissionKey: permission.key,
      enabled: DEFAULT_ROLE_PERMISSIONS[roleName].includes(permission.key),
    }))
  );

const normalizePermissionConfig = (raw: Record<string, unknown>): PermissionConfig => ({
  previewPermissionKeys: Array.isArray(raw.previewPermissionKeys) &&
    raw.previewPermissionKeys.every(key => typeof key === 'string' && key.length > 0)
    ? raw.previewPermissionKeys : undefined,
  permissions: Array.isArray(raw.permissions) ? raw.permissions as PermissionDefinition[] : [],
  rolePermissions: Array.isArray(raw.rolePermissions)
    ? raw.rolePermissions as RolePermissionSetting[]
    : Array.isArray(raw.role_permissions)
      ? (raw.role_permissions as Record<string, unknown>[]).map(row => ({
        roleName: String(row.role_name) as RolePermissionSetting['roleName'],
        permissionKey: String(row.permission_key),
        enabled: Boolean(row.enabled),
        updatedAt: row.updated_at ? String(row.updated_at) : undefined,
      }))
      : buildDefaultRolePermissionSettings(),
  userGrants: Array.isArray(raw.userGrants)
    ? raw.userGrants as UserPermissionGrant[]
    : Array.isArray(raw.user_grants)
      ? (raw.user_grants as Record<string, unknown>[]).map(row => ({
        id: String(row.id),
        userId: String(row.user_id),
        employeeId: row.employee_id ? String(row.employee_id) : undefined,
        userName: row.username ? String(row.username) : undefined,
        displayName: row.display_name ? String(row.display_name) : undefined,
        activeRole: row.active_role ? String(row.active_role) : undefined,
        permissionKey: String(row.permission_key),
        grantedBy: row.granted_by ? String(row.granted_by) : undefined,
        createdAt: row.created_at ? String(row.created_at) : undefined,
      }))
      : [],
  users: Array.isArray(raw.users)
    ? (raw.users as Record<string, unknown>[]).map(row => ({
      id: String(row.id),
      employeeRecordId: row.employee_record_id ? String(row.employee_record_id) : row.employeeRecordId ? String(row.employeeRecordId) : undefined,
      employeeId: String(row.employee_id || row.employeeId || ''),
      userName: String(row.username || row.userName || ''),
      displayName: String(row.display_name || row.displayName || row.username || ''),
      email: String(row.email || ''),
      roles: Array.isArray(row.roles) ? row.roles as PermissionUserSummary['roles'] : [],
      status: row.status && row.status !== 'Active' ? 'Disabled' : 'Active',
    }))
    : [],
});

// ── Computed utilization (used in both modes) ────────────────────────────────
function enrichEmployees(employees: Employee[], allocations: Allocation[], projects: Project[], timesheets: Parameters<typeof getLatestApprovedActualUtilization>[1], settings: SystemSettings): Employee[] {
  const today = todayIso();
  return employees.map(emp => ({
    ...emp,
    plannedUtilization: getAllocationLoad(emp.id, allocations, projects, today, today),
    actualUtilization: getLatestApprovedActualUtilization(emp.id, timesheets, settings),
    activeProjectCount: countAssignedProjects(getActiveAllocationsForEmployee(emp.id, allocations, projects, today, today)),
  }));
}

const getLocalApprovalRecords = () => DataStorage.get<ApprovalRecord[]>(STORAGE_KEYS.APPROVAL_RECORDS, []);

const clearedDecision = {approverId: undefined, approverName: undefined, approverRole: undefined, decidedAt: undefined, comments: undefined};
const currentLocalApproval = (record: ApprovalRecord): ApprovalRecord =>
  record.entityType === 'Timesheet' && record.status === 'Pending' && record.decidedAt
    ? {...record, ...clearedDecision}
    : record;

const saveLocalApprovalRecord = (record: ApprovalRecord) => {
  const records = getLocalApprovalRecords();
  DataStorage.set(STORAGE_KEYS.APPROVAL_RECORDS, [record, ...records.filter(item => item.id !== record.id)]);
};

const ensureLocalApprovalRecord = (record: Omit<ApprovalRecord, 'id' | 'createdAt'> & { id?: string; createdAt?: string }) => {
  const existing = getLocalApprovalRecords().find(item => item.entityType === record.entityType && item.entityId === record.entityId);
  const resubmitted = existing && record.entityType === 'Timesheet' && record.status === 'Pending'
    && (existing.status !== 'Pending' || existing.decidedAt);
  const next: ApprovalRecord = {
    ...existing,
    ...(resubmitted ? clearedDecision : {}),
    ...record,
    id: existing?.id || record.id || crypto.randomUUID(),
    createdAt: existing?.createdAt || record.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  saveLocalApprovalRecord(next);
  if (resubmitted) {
    const u = actor();
    DataStorage.logAction(u.id, u.name, u.role, 'Resubmit Timesheet Approval', 'Approvals',
      'Submitted corrected work for a new decision.', {entityType: 'ApprovalRecord', entityId: next.id, oldValue: existing, newValue: next});
  }
  if (next.status === 'Pending') {
    const displayType = displayEntityType(next.entityType);
    createLocalNotification({
      recipientEmployeeId: next.subjectEmployeeId,
      recipientName: next.subjectEmployeeName,
      eventType: 'ApprovalRequested',
      title: `${displayType} approval requested`,
      body: `${next.requesterName || next.subjectEmployeeName || 'A user'} submitted ${displayType.toLowerCase()} for approval.`,
      entityType: next.entityType,
      entityId: next.entityId,
      severity: 'Info',
    });
  }
  return next;
};

const decideLocalApprovalRecord = (entityType: string, entityId: string, status: ApprovalRecord['status'], comments?: string) => {
  const u = actor();
  const existing = getLocalApprovalRecords().find(item => item.entityType === entityType && item.entityId === entityId);
  if (!existing) return null;
  const next: ApprovalRecord = {
    ...existing,
    status,
    comments,
    approverId: u.id,
    approverName: u.name,
    approverRole: u.role,
    activeRole: u.role,
    decidedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  saveLocalApprovalRecord(next);
  const displayType = displayEntityType(next.entityType);
  createLocalNotification({
    recipientEmployeeId: next.subjectEmployeeId,
    recipientName: next.subjectEmployeeName,
    eventType: 'ApprovalDecided',
    title: `${displayType} approval ${status.toLowerCase()}`,
    body: `${displayType} ${next.entityId} was ${status.toLowerCase()}.`,
    entityType: next.entityType,
    entityId: next.entityId,
    severity: status === 'Rejected' ? 'Warning' : 'Info',
  });
  return next;
};

const recordLocalAllocationChangeApproval = (action: 'Create' | 'Update' | 'End', allocation: Allocation, previous?: Allocation) => {
  const u = actor();
  const employees = DataStorage.get<Employee[]>(STORAGE_KEYS.EMPLOYEES, []);
  const projects = DataStorage.get<Project[]>(STORAGE_KEYS.PROJECTS, []);
  const employee = employees.find(item => item.id === allocation.employeeId);
  const project = projects.find(item => item.id === allocation.projectId);
  return ensureLocalApprovalRecord({
    entityType: 'AllocationChange',
    entityId: `allocation-change-${crypto.randomUUID()}`,
    subjectEmployeeId: allocation.employeeId,
    subjectEmployeeName: employee?.name,
    requesterId: u.id,
    requesterName: u.name,
    approverId: u.id,
    approverName: u.name,
    approverRole: u.role,
    activeRole: u.role,
    status: 'Approved',
    comments: JSON.stringify({
      action,
      allocationId: allocation.id,
      employeeId: employee?.employeeId || allocation.employeeId,
      projectCode: project?.projectCode || allocation.projectId,
      previous,
      allocation,
    }),
    source: 'Web',
    dueAt: new Date().toISOString(),
    decidedAt: new Date().toISOString(),
  });
};

const createLocalNotification = (notification: Omit<NotificationEvent, 'id' | 'createdAt'>) => {
  const event: NotificationEvent = {
    ...notification,
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
  };
  const events = DataStorage.get<NotificationEvent[]>(STORAGE_KEYS.NOTIFICATION_EVENTS, []);
  DataStorage.set(STORAGE_KEYS.NOTIFICATION_EVENTS, [event, ...events]);
  const attempts = DataStorage.get<NotificationDeliveryAttempt[]>(STORAGE_KEYS.NOTIFICATION_DELIVERY_ATTEMPTS, []);
  DataStorage.set(STORAGE_KEYS.NOTIFICATION_DELIVERY_ATTEMPTS, [{
    id: crypto.randomUUID(),
    notificationId: event.id,
    channel: 'InApp',
    provider: 'mock',
    status: 'Delivered',
    responseMetadata: { mode: 'local' },
    attemptedAt: new Date().toISOString(),
  }, ...attempts]);
  const u = actor();
  DataStorage.logAction(u.id, u.name, u.role, 'Send Notification', 'Notifications', `Sent notification ${event.title}`, { entityType: event.entityType, entityId: event.entityId, source: 'System' });
  return event;
};

// ── Employee Service ─────────────────────────────────────────────────────────
async function readStaffingInputs(read: typeof api.get) {
  const [rawEmps, rawAllocs, rawProjects, rawTS, rawSettings] = await Promise.all([
    read<Record<string, unknown>[]>('/api/employees'),
    read<Record<string, unknown>[]>('/api/allocations'),
    read<Record<string, unknown>[]>('/api/projects'),
    read<Record<string, unknown>[]>('/api/timesheets'),
    read<Array<{ key: string; value: unknown }>>('/api/settings'),
  ]);
  const projects = rawProjects.map(normalizeProject);
  const projectMap = new Map(projects.map(p => [p.id, p]));
  const allocations = rawAllocs.map(r => normalizeAllocation(r, projectMap));
  const settings = normalizeSettings(rawSettings);
  const employees = rawEmps.map(normalizeEmployee);
  const byId = new Map(employees.map(employee => [employee.id, employee]));
  const timesheets = rawTS.map(row => normalizeTimesheetSummary(row, byId));
  return {projects, allocations, timesheets, settings,
    employees: enrichEmployees(employees, allocations, projects, timesheets, settings)};
}

// The manager cards share one set of reads with a single captured scope.
export async function readManagerWorkspace(signal: AbortSignal) {
  const context = {scope:getOrganizationScope(), token:getToken()};
  if (await checkBackend()) {
    signal.throwIfAborted();
    if (!context.scope) throw new ApiClientError('Workspace scope required', {status:403});
    return readStaffingInputs(<T>(path: string) =>
      api.requestWithContext<T>('GET', path, undefined, context, signal));
  }
  const [projects, allocations, employees, timesheets, settings] = await Promise.all([
    projectService.getAll(), allocationService.getAll(), employeeService.getAll(),
    timesheetService.getAll(), adminService.getSettings(),
  ]);
  return {projects, allocations, employees, timesheets, settings};
}

export const employeeService = {
  getDirectory: async (): Promise<Employee[]> => {
    if (await checkBackend()) {
      const employees = await api.get<Record<string, unknown>[]>('/api/employees');
      return employees.map(normalizeEmployee);
    }
    return DataStorage.get<Employee[]>(STORAGE_KEYS.EMPLOYEES, []);
  },
  getAll: async (): Promise<Employee[]> => {
    if (await checkBackend()) {
      return (await readStaffingInputs(api.get)).employees;
    }
    return DataStorage.get<Employee[]>(STORAGE_KEYS.EMPLOYEES, []);
  },
  getById: async (id: string): Promise<Employee | undefined> => {
    const list = await employeeService.getAll();
    return list.find(e => e.id === id);
  },
  save: async (emp: Employee, editingProfile = false): Promise<void> => {
    if (await checkBackend()) {
      if (editingProfile && !emp.profileRevision) {
        throw new ApiClientError('Profile revision unavailable', {status: 409, code: 'PROFILE_REVISION_UNAVAILABLE'});
      }
      await api.post(editingProfile ? '/api/employees/profile' : '/api/employees', {
        expected_profile_revision: editingProfile ? emp.profileRevision : undefined,
        employee_id: emp.employeeId,
        name: emp.name,
        email: emp.email,
        designation: emp.designation,
        department: emp.department,
        country: emp.country,
        region: emp.region || null,
        business_unit: emp.businessUnit || null,
        reporting_manager_id: emp.reportingManagerId || null,
        primary_country_director_id: emp.primaryCountryDirectorId,
        mapped_country_director_ids: emp.mappedCountryDirectorIds,
        utilization_eligible: emp.utilizationEligible ?? getDefaultUtilizationEligible(emp),
        joining_date: emp.joiningDate || null,
        exit_date: emp.exitDate || null,
        standard_weekly_hours: emp.standardWeeklyHours ?? null,
        capacity_type: emp.capacityType || null,
        contract_type: emp.contractType || null,
        leave_policy_id: emp.leavePolicyId || null,
        // Profile editors do not manage provider links. A loaded identifier can be stale.
        status: emp.status,
      });
      return;
    }
    // localStorage mode
    const list = DataStorage.get<Employee[]>(STORAGE_KEYS.EMPLOYEES, []);
    const idx = list.findIndex(e => e.id === emp.id);
    const validation = validateEmployeeHierarchy(list, emp);
    if (!validation.valid) {
      throw new Error(validation.errors.join(' '));
    }
    const previous = idx >= 0 ? list[idx] : undefined;
    const nextEmployee = {
      ...emp,
      utilizationEligible: emp.utilizationEligible ?? getDefaultUtilizationEligible(emp),
    };
    if (idx >= 0) list[idx] = nextEmployee; else list.push(nextEmployee);
    DataStorage.set(STORAGE_KEYS.EMPLOYEES, list);
    DataStorage.ensureUserAccounts();
    DataStorage.recalculateUtilization();
    const u = actor();
    const hierarchyChanged = previous && (
      previous.reportingManagerId !== nextEmployee.reportingManagerId ||
      previous.country !== nextEmployee.country ||
      previous.department !== nextEmployee.department ||
      previous.businessUnit !== nextEmployee.businessUnit ||
      previous.status !== nextEmployee.status
    );
    const action = idx >= 0
      ? hierarchyChanged ? 'Reassign Employee' : 'Update Employee'
      : 'Create Employee';
    DataStorage.logAction(u.id, u.name, u.role, action, 'Employee', `${idx >= 0 ? 'Updated' : 'Created'} employee ${emp.name}`, {
      entityType: 'Employee',
      entityId: emp.id,
      oldValue: previous,
      newValue: nextEmployee,
    });
  },
  delete: async (id: string): Promise<void> => {
    if (await checkBackend()) {
      await api.delete(`/api/employees/${id}`, { confirm_direct_reports: true });
      return;
    }
    const list = DataStorage.get<Employee[]>(STORAGE_KEYS.EMPLOYEES, []);
    const previous = list.find(e => e.id === id);
    const validation = validateDeactivateManager(list, id);
    DataStorage.set(STORAGE_KEYS.EMPLOYEES, list.map(e => e.id === id ? { ...e, status: 'Exited' as const } : e));
    DataStorage.ensureUserAccounts();
    DataStorage.recalculateUtilization();
    if (previous) {
      const u = actor();
      DataStorage.logAction(u.id, u.name, u.role, 'Deactivate Employee', 'Employee', `Deactivated employee ${previous.name}${validation.warnings.length ? `; ${validation.warnings.join(' ')}` : ''}`, {
        entityType: 'Employee',
        entityId: previous.id,
        oldValue: previous,
        newValue: { ...previous, status: 'Exited' },
        reason: validation.warnings.join(' '),
      });
    }
  },
};

// ── Project Service ──────────────────────────────────────────────────────────
export const projectService = {
  getAll: async (): Promise<Project[]> => {
    if (await checkBackend()) {
      const raw = await api.get<Record<string, unknown>[]>('/api/projects');
      return raw.map(normalizeProject);
    }
    return DataStorage.get<Project[]>(STORAGE_KEYS.PROJECTS, []);
  },
  getById: async (id: string): Promise<Project | undefined> => {
    const list = await projectService.getAll();
    return list.find(p => p.id === id);
  },
  save: async (proj: Project): Promise<void> => {
    if (await checkBackend()) {
      const clients = await clientService.getAll();
      const client = clients.find(c => c.id === proj.clientId || c.name === proj.client);
      await api.post('/api/projects', {
        id: proj.id,
        project_code: proj.projectCode,
        name: proj.name,
        client_id: client?.id || proj.clientId,
        manager_id: proj.managerId,
        start_date: proj.startDate,
        end_date: proj.endDate,
        status: proj.status,
        billable: proj.billable,
        notes: (proj as unknown as Record<string, unknown>).notes || null,
      });
      return;
    }
    const list = DataStorage.get<Project[]>(STORAGE_KEYS.PROJECTS, []);
    const idx = list.findIndex(p => p.id === proj.id);
    const previous = idx >= 0 ? list[idx] : undefined;
    if (idx >= 0) list[idx] = proj; else list.push(proj);
    DataStorage.set(STORAGE_KEYS.PROJECTS, list);
    DataStorage.recalculateUtilization();
    const u = actor();
    DataStorage.logAction(
      u.id,
      u.name,
      u.role,
      previous ? 'Update Project' : 'Create Project',
      'Projects',
      `${previous ? 'Updated' : 'Created'} project ${proj.projectCode || proj.name}`,
      { entityType: 'Project', entityId: proj.id, oldValue: previous, newValue: proj }
    );
  },
  close: async (id: string): Promise<boolean> => {
    if (await checkBackend()) {
      await api.patch(`/api/projects/${id}/status`, { status: 'Completed' });
      return true;
    }
    const list = DataStorage.get<Project[]>(STORAGE_KEYS.PROJECTS, []);
    const proj = list.find(p => p.id === id);
    if (!proj) return false;
    const nextProject = { ...proj, status: 'Completed' as const, endDate: todayIso() };
    DataStorage.set(STORAGE_KEYS.PROJECTS, list.map(p => p.id === id ? nextProject : p));
    DataStorage.recalculateUtilization();
    const u = actor();
    DataStorage.logAction(
      u.id,
      u.name,
      u.role,
      'Update Project Status',
      'Projects',
      `Closed project ${proj.projectCode || proj.name}`,
      { entityType: 'Project', entityId: id, oldValue: proj, newValue: nextProject }
    );
    return true;
  },
};

// ── Client Service ───────────────────────────────────────────────────────────
const ensureLocalClientCanDeactivate = (id:string, name:string) => {
  const projects = DataStorage.get<Project[]>(STORAGE_KEYS.PROJECTS, []);
  if (projects.some(project => project.status !== 'Completed' &&
      (project.clientId ? project.clientId === id : project.client === name))) {
    throw new Error('Client has active projects. Complete or reassign projects before deactivation.');
  }
};

export const clientService = {
  getAll: async (): Promise<Client[]> => {
    if (await checkBackend()) {
      const raw = await api.get<Record<string, unknown>[]>('/api/clients');
      return raw.map(normalizeClient);
    }
    return DataStorage.get<Client[]>(STORAGE_KEYS.CLIENTS, []);
  },
  getById: async (id: string): Promise<Client | undefined> => {
    const list = await clientService.getAll();
    return list.find(c => c.id === id);
  },
  save: async (client: Client): Promise<void> => {
    if (await checkBackend()) {
      await api.post('/api/clients', {
        id: client.id,
        name: client.name,
        industry: client.industry,
        account_owner_id: client.accountOwnerId || null,
        country_director_ids: client.countryDirectorIds,
        status: client.status,
      });
      return;
    }
    const list = DataStorage.get<Client[]>(STORAGE_KEYS.CLIENTS, []);
    const idx = list.findIndex(c => c.id === client.id);
    const previous = idx >= 0 ? list[idx] : undefined;
    if (client.status === 'Inactive') ensureLocalClientCanDeactivate(client.id,previous?.name ?? client.name);
    if (idx >= 0) list[idx] = client; else list.push(client);
    DataStorage.set(STORAGE_KEYS.CLIENTS, list);
    if (previous && previous.name !== client.name) {
      const projects = DataStorage.get<Project[]>(STORAGE_KEYS.PROJECTS, []);
      DataStorage.set(STORAGE_KEYS.PROJECTS, projects.map(project => (
        project.clientId === client.id || project.client === previous.name
          ? { ...project, client: client.name, clientId: client.id }
          : project
      )));
    }
    const u = actor();
    DataStorage.logAction(
      u.id,
      u.name,
      u.role,
      previous ? 'Update Client' : 'Create Client',
      'Clients',
      `${previous ? 'Updated' : 'Created'} client ${client.name}`,
      { entityType: 'Client', entityId: client.id, oldValue: previous, newValue: client }
    );
  },
  delete: async (id: string): Promise<boolean> => {
    if (await checkBackend()) {
      await api.delete(`/api/clients/${id}`);
      return true;
    }
    const list = DataStorage.get<Client[]>(STORAGE_KEYS.CLIENTS, []);
    const client = list.find(c => c.id === id);
    if (!client) return false;
    ensureLocalClientCanDeactivate(client.id,client.name);
    const nextClient = { ...client, status: 'Inactive' as const };
    DataStorage.set(STORAGE_KEYS.CLIENTS, list.map(c => c.id === id ? nextClient : c));
    const u = actor();
    DataStorage.logAction(
      u.id,
      u.name,
      u.role,
      'Deactivate Client',
      'Clients',
      `Deactivated client ${client.name}`,
      { entityType: 'Client', entityId: id, oldValue: client, newValue: nextClient }
    );
    return true;
  },
};

// ── Allocation Service ───────────────────────────────────────────────────────
export const allocationService = {
  getAll: async (): Promise<Allocation[]> => {
    if (await checkBackend()) {
      const [rawAllocs, rawProjects] = await Promise.all([
        api.get<Record<string, unknown>[]>('/api/allocations'),
        api.get<Record<string, unknown>[]>('/api/projects'),
      ]);
      const projects = rawProjects.map(normalizeProject);
      const projectMap = new Map(projects.map(p => [p.id, p]));
      return rawAllocs.map(r => normalizeAllocation(r, projectMap));
    }
    return DataStorage.get<Allocation[]>(STORAGE_KEYS.ALLOCATIONS, []);
  },
  save: async (alloc: Allocation): Promise<{policyNotice?:string}|void> => {
    if (await checkBackend()) {
      const receipt=await api.post<Record<string,unknown>>('/api/allocations', {
        id: alloc.id,
        employee_id: alloc.employeeId,
        project_id: alloc.projectId,
        role_on_project: alloc.roleOnProject || null,
         ...(alloc.fixedHours===undefined?{percentage:alloc.percentage}:{fixed_hours:alloc.fixedHours}),
        start_date: alloc.startDate,
        end_date: alloc.endDate,
        billable: alloc.billable,
        status: alloc.status,
      });
      if(receipt.assignment_overlap_evidence!==undefined){const assessment=readOverlapAssessment(receipt.assignment_overlap_evidence,alloc.employeeId,alloc.startDate,alloc.endDate);if(assessment.checks.some(v=>v.blockingExceeded))throw new Error('Assignment acknowledgement is inconsistent. Read back before retrying.');return {policyNotice:overlapWarningNotice(assessment)};}
      return;
    }
    const list = DataStorage.get<Allocation[]>(STORAGE_KEYS.ALLOCATIONS, []);
    const idx = list.findIndex(a => a.id === alloc.id);
    const previous = idx >= 0 ? list[idx] : undefined;
    const next = { ...alloc, id: alloc.id || crypto.randomUUID() };
    if (idx >= 0) list[idx] = next; else list.push(next);
    DataStorage.set(STORAGE_KEYS.ALLOCATIONS, list);
    recordLocalAllocationChangeApproval(previous ? 'Update' : 'Create', next, previous);
    DataStorage.recalculateUtilization();
  },
  delete: async (id: string): Promise<boolean> => {
    if (await checkBackend()) {
      await api.delete(`/api/allocations/${id}`);
      return true;
    }
    const list = DataStorage.get<Allocation[]>(STORAGE_KEYS.ALLOCATIONS, []);
    const alloc = list.find(a => a.id === id);
    if (!alloc) return false;
    const next = { ...alloc, status: 'Completed' as const, endDate: todayIso() };
    DataStorage.set(STORAGE_KEYS.ALLOCATIONS, list.map(a => a.id === id ? next : a));
    recordLocalAllocationChangeApproval('End', next, alloc);
    DataStorage.recalculateUtilization();
    return true;
  },
};

// ── Timesheet Service ────────────────────────────────────────────────────────
async function decideTimesheet(timesheetId: string, status: 'Approved' | 'Rejected', reason: string | undefined, isCurrent: () => boolean, reviewedToken?: string) {
  if (!isCurrent()) return;
  const scope = getOrganizationScope();
  const token = getToken();
  const connected = await checkBackend();
  if (!isCurrent()) return;
  if (connected) {
    if (!reviewedToken || !/^[a-f0-9]{64}$/.test(reviewedToken)) throw new Error('Reload the timesheet to review its current version.');
    const backendId = timesheetId.includes(':')
      ? (await timesheetService.getAll()).find(t => `${t.employeeId}:${t.weekEnding}` === timesheetId)?.id
      : timesheetId;
    if (!isCurrent()) return;
    if (!backendId) throw new Error('Timesheet record was not found for the decision.');
    const path = `/api/timesheets/${backendId}/status`;
    const body = {status, reason, expected_write_token: reviewedToken};
    if (!scope) throw new Error('Select an organization scope before deciding.');
    const receipt = await api.requestWithContext<Record<string, unknown>>('PATCH', path, body, {scope, token});
    if (!isCurrent()) return;
    if (receipt?.id !== backendId || receipt.status !== status ||
        receipt.organization_id !== scope.organizationId || receipt.legal_entity_id !== scope.legalEntityId ||
        (status === 'Rejected' && receipt.rejection_reason !== reason)) {
      throw new Error('The decision response did not match the reviewed timesheet.');
    }
    return;
  }
  const [empId, weekEnding] = timesheetId.includes(':') ? timesheetId.split(':') : [timesheetId, ''];
  const list = DataStorage.get<TimesheetSummary[]>(STORAGE_KEYS.TIMESHEETS, []);
  const fields = status === 'Approved' ? {approvedAt: new Date().toISOString()} :
    {rejectionReason: reason, rejectionNote: reason, rejectedAt: new Date().toISOString()};
  DataStorage.set(STORAGE_KEYS.TIMESHEETS, list.map(t =>
    t.employeeId === empId && t.weekEnding === weekEnding ? {...t, status, ...fields} : t
  ));
  decideLocalApprovalRecord('Timesheet', timesheetId, status, reason);
}

export type ApprovalDeskStatus = 'All' | 'Submitted' | 'Approved' | 'Rejected';
export type ApprovalDeskExportFilters = {
  status:ApprovalDeskStatus; week:string|null; workerSearch:string; projectSearch:string; timesheetIds:string[];
};
const approvalDeskPath = '/api/v1/timesheets/approval-desk';
export type ApprovalDeskQuery = {status:ApprovalDeskStatus; week?:string; workerSearch:string; projectSearch:string};
export type ApprovalCursor = {id:string; revision:string};
type ApprovalDeskResponse = {rows: Record<string, unknown>[]; weeks: string[]; nextCursor: string | null};

export const timesheetService = {
  getApprovalDesk: async ({status,week,workerSearch,projectSearch}: ApprovalDeskQuery, cursor: ApprovalCursor | null = null, signal?: AbortSignal) => {
    const scope = getOrganizationScope();
    const token = getToken();
    const backend = await checkBackend();
    signal?.throwIfAborted();
    if (!backend) {
      const rows = DataStorage.get<TimesheetSummary[]>(STORAGE_KEYS.TIMESHEETS, []);
      return {rows: rows.filter(row => (status === 'All' || row.status === status) && (!week || row.weekEnding === week)),
        weeks: Array.from(new Set(rows.map(row => row.weekEnding))).sort().reverse(), nextCursor:null,
        localDemo:true as const, directory:{
          employees:DataStorage.get<Employee[]>(STORAGE_KEYS.EMPLOYEES, []),
          projects:DataStorage.get<Project[]>(STORAGE_KEYS.PROJECTS, []),
          allocations:DataStorage.get<Allocation[]>(STORAGE_KEYS.ALLOCATIONS, []),
        }};
    }
    if (!scope) throw new ApiClientError('Select an organization scope before reviewing approvals.', {status: 403});
    const query = new URLSearchParams({status});
    if (week) query.set('week', week);
    const page = await api.requestWithContext<Omit<ApprovalDeskResponse,'nextCursor'> & {nextCursor:ApprovalCursor | null}>(
      'POST', approvalDeskPath + '?' + query, {workerSearch,projectSearch,cursor}, {scope, token}, signal);
    signal?.throwIfAborted();
    const employeeMap = new Map<string, Employee>();
    const rows = page.rows.map(row => {
      const sheet = normalizeTimesheetSummary(row, employeeMap);
      return {...sheet, employeeName:typeof row.worker_name === 'string' ? row.worker_name : sheet.employeeName};
    });
    return {rows, weeks:page.weeks, nextCursor:page.nextCursor};
  },
  exportApprovalDesk: async (filters: ApprovalDeskExportFilters, inspected: {blob:Blob; rowCount:number},
    context: ApiRequestContext, signal: AbortSignal) => {
    const checksum = await sha256(await inspected.blob.arrayBuffer());
    const expectedDigest = await sha256(timesheetApprovalObservation(filters,checksum));
    signal.throwIfAborted();
    const result = await api.requestWithContext<ScopedCsvExportResponse>(
      'POST', approvalDeskPath + '/export', {...filters,expectedDigest}, context, signal);
    signal.throwIfAborted();
    if (result?.formatVersion !== 'workos.timesheet-approval/1'
      || !/^\d{4}-\d{2}-\d{2}$/.test(result.sourceDate)
      || result.fileName !== timesheetApprovalCsvFilename(result.sourceDate)
      || !Number.isFinite(Date.parse(result.generatedAt)) || result.generatedAt.slice(0,10) !== result.sourceDate
      || result.recordCount !== inspected.rowCount || result.sha256 !== checksum
      || typeof result.csv !== 'string' || await sha256(result.csv) !== checksum) {
      throw new ApiClientError('Timesheet approval export response is unavailable. Check export history before retrying.', {status:503});
    }
    signal.throwIfAborted();
    return result;
  },
  getReviewedApprovalRows: async (keys: string[], current: () => boolean, localDemo = false): Promise<TimesheetSummary[]> => {
    if (!current()) return [];
    const scope = getOrganizationScope();
    const token = getToken();
    // Keep remote reconciliation on the original transport even during an outage.
    if (localDemo) {
      const requested = new Set(keys);
      return DataStorage.get<TimesheetSummary[]>(STORAGE_KEYS.TIMESHEETS, [])
        .filter(row => requested.has(row.id || row.employeeId + ':' + row.weekEnding));
    }
    if (!scope) throw new ApiClientError('Select an organization scope before refreshing decisions.', {status: 403});
    const rows: TimesheetSummary[] = [];
    const employeeMap = new Map<string, Employee>();
    for (let offset = 0; offset < keys.length; offset += 25) {
      if (!current()) return [];
      const pending = new Set(keys.slice(offset, offset + 25));
      const ids = Array.from(pending).join(',');
      const response = await api.requestWithContext<ApprovalDeskResponse>('GET',
        approvalDeskPath + '?' + new URLSearchParams({ids}), undefined, {scope, token});
      if (!current()) return [];
      if (!Array.isArray(response?.rows) || response.nextCursor !== null) {
        throw new Error('Incomplete approval status response.');
      }
      for (const row of response.rows) {
        if (typeof row?.id !== 'string' || !pending.delete(row.id) ||
            row.organization_id !== scope.organizationId || row.legal_entity_id !== scope.legalEntityId ||
            typeof row.status !== 'string' || !['Approved', 'Rejected', 'Submitted', 'Draft'].includes(row.status)) {
          throw new Error('Unexpected approval status response.');
        }
        rows.push(normalizeTimesheetSummary(row, employeeMap));
      }
    }
    return rows;
  },
  getAll: async (view?: 'approval'): Promise<TimesheetSummary[]> => {
    if (await checkBackend()) {
      const directReportReview = view === 'approval' && authService.getCurrentUser()?.role === 'TeamLead';
      const [rawTS, rawEmps] = await Promise.all([
        api.get<Record<string, unknown>[]>(directReportReview ? '/api/timesheets?view=direct-report-review' : '/api/timesheets'),
        api.get<Record<string, unknown>[]>('/api/employees'),
      ]);
      const empMap = new Map(rawEmps.map(r => [String(r.id), { ...normalizeEmployee(r), plannedUtilization: 0, actualUtilization: 0, activeProjectCount: 0 }]));
      return rawTS.map(r => normalizeTimesheetSummary(r, empMap));
    }
    return DataStorage.get<TimesheetSummary[]>(STORAGE_KEYS.TIMESHEETS, []);
  },
  save: async (ts: TimesheetSummary): Promise<TimesheetSummary['workAssurance']> => {
    const serializedEntries = ts.entries.map(e => ({ ...e, hours: canonicalHours(e.hours) }));
    const roundedEntries = serializedEntries.map(e => ({ ...e, hours: Number(e.hours) }));
    const totalHours = Number(sumHours(roundedEntries.map(entry => entry.hours)));
    const billableHours = Number(sumHours(roundedEntries.filter(entry => entry.billable).map(entry => entry.hours)));
    if (await checkBackend()) {
      const saved = await api.post<Record<string, unknown>>('/api/timesheets', {
        employee_id: ts.employeeId,
        week_ending: ts.weekEnding,
        status: ts.status,
        rejection_reason: ts.rejectionReason || null,
        entries: serializedEntries.map(e => ({
          id: e.id,
          project_id: e.projectId || null,
          work_type: e.workType,
          client_name: e.clientName || null,
          category_code:e.categoryCode,category: e.category || null,
          work_date: e.date,
          hours: e.hours,
          remark: e.remark || null,
          evidence_url: e.evidenceUrl,
          work_reference: e.workReference,source_identity:e.sourceIdentity,
          billable: e.billable,
        })),
      });
      return normalizeWorkAssurance(saved.work_assurance);
    }
    // localStorage save with future-week guard
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const weekStart = new Date(ts.weekEnding);
    weekStart.setDate(weekStart.getDate() - 4);
    const currWeekStart = new Date(today);
    const d = currWeekStart.getDay();
    currWeekStart.setDate(currWeekStart.getDate() + (d === 0 ? -6 : 1 - d));
    if (weekStart > currWeekStart) throw new Error('Future week timesheets cannot be saved or submitted.');
    const list = DataStorage.get<TimesheetSummary[]>(STORAGE_KEYS.TIMESHEETS, []);
    const idx = list.findIndex(t => t.employeeId === ts.employeeId && t.weekEnding === ts.weekEnding);
    const next = { ...ts, entries: roundedEntries, totalHours, billableHours, updatedAt: new Date().toISOString() };
    if (idx >= 0) list[idx] = next; else list.push(next);
    DataStorage.set(STORAGE_KEYS.TIMESHEETS, list);
    if (next.status === 'Submitted') {
      ensureLocalApprovalRecord({
        entityType: 'Timesheet',
        entityId: next.id || `${next.employeeId}:${next.weekEnding}`,
        subjectEmployeeId: next.employeeId,
        subjectEmployeeName: next.employeeName,
        requesterId: next.employeeId,
        requesterName: next.employeeName,
        status: 'Pending',
        source: 'Web',
      });
    }
    DataStorage.recalculateUtilization();
  },
  approve: (timesheetId: string, _reason?: string, isCurrent = () => true, reviewedToken?: string): Promise<void> =>
    decideTimesheet(timesheetId, 'Approved', undefined, isCurrent, reviewedToken),
  reject: (timesheetId: string, reason: string, isCurrent = () => true, reviewedToken?: string): Promise<void> =>
    decideTimesheet(timesheetId, 'Rejected', reason, isCurrent, reviewedToken),
};

// ── Admin Service ────────────────────────────────────────────────────────────
const leaveDayCount = (startDate: string, endDate: string) => {
  const start = new Date(`${startDate}T00:00:00`);
  const end = new Date(`${endDate}T00:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) return 0;
  let days = 0;
  const cursor = new Date(start);
  while (cursor <= end) {
    const day = cursor.getDay();
    if (day !== 0 && day !== 6) days += 1;
    cursor.setDate(cursor.getDate() + 1);
  }
  return days;
};

const leaveYear = (dateValue: string) => Number(dateValue.slice(0, 4));

const calculateLocalAccruedLeaveDays = (policy?: LeavePolicy, asOfDate = todayIso()) => {
  const annualAllowance = Number(policy?.annualAllowanceDays || 0);
  const method = String(policy?.accrualMethod || 'Annual').toLowerCase();
  if (method.includes('month') || method.includes('prorat')) {
    const month = new Date(`${asOfDate}T00:00:00`).getMonth() + 1;
    return roundMetric((annualAllowance * month) / 12);
  }
  if (method.includes('manual')) return 0;
  return roundMetric(annualAllowance);
};

const findLocalLeavePolicyForEmployee = (employee: Employee) => {
  const policies = DataStorage.get<LeavePolicy[]>(STORAGE_KEYS.LEAVE_POLICIES, []);
  if (employee.leavePolicyId) {
    const explicit = policies.find(policy => policy.id === employee.leavePolicyId && policy.status === 'Active');
    if (explicit) return explicit;
  }
  return policies.find(policy => policy.status === 'Active' && policy.country.toLowerCase() === employee.country.toLowerCase())
    || policies.find(policy => policy.status === 'Active' && policy.country.toLowerCase() === 'global');
};

const localLeaveUsage = (balance: LeaveBalance, requests: LeaveRequest[]) => {
  const matching = requests.filter(request => request.employeeId === balance.employeeId &&
    request.leaveTypeId === balance.leaveTypeId && leaveYear(request.startDate) === balance.year);
  const days = (status: LeaveRequest['status']) => matching.filter(request => request.status === status)
    .reduce((sum, request) => sum + request.totalDays, 0);
  const usedDays = days('Approved');
  const pendingDays = days('Submitted');
  const availableDays = Math.max(0, balance.openingDays + balance.accruedDays + balance.adjustedDays - usedDays - pendingDays);
  return {usedDays, pendingDays, availableDays};
};

const ensureLocalLeaveBalanceForRequest = (employee: Employee, leaveTypeId: string, asOfDate: string, requestedDays: number, otherRequests: LeaveRequest[]) => {
  const year = leaveYear(asOfDate);
  const leaveTypes = DataStorage.get<LeaveType[]>(STORAGE_KEYS.LEAVE_TYPES, []);
  const leaveType = leaveTypes.find(type => type.id === leaveTypeId && type.active);
  if (!leaveType) throw new Error('Leave request must reference an active leave type.');

  const policy = findLocalLeavePolicyForEmployee(employee);
  if (!policy && leaveType.paid) throw new Error('Paid leave requires an active leave policy for this employee.');
  if (policy?.leaveTypeIds?.length && !policy.leaveTypeIds.includes(leaveTypeId)) {
    throw new Error('Selected leave type is not enabled in the employee leave policy.');
  }

  if (!leaveType.paid) return;

  const accruedDays = calculateLocalAccruedLeaveDays(policy, asOfDate);
  const balances = DataStorage.get<LeaveBalance[]>(STORAGE_KEYS.LEAVE_BALANCES, []);
  const existing = balances.find(balance =>
    balance.employeeId === employee.id &&
    balance.leaveTypeId === leaveTypeId &&
    balance.year === year
  );

  const target: LeaveBalance = existing ? {
    ...existing,
    policyId: policy?.id || existing.policyId,
    accruedDays: Math.max(existing.accruedDays, accruedDays),
  } : {
    id: crypto.randomUUID(),
    employeeId: employee.id,
    employeeName: employee.name,
    leaveTypeId,
    leaveTypeName: leaveType.name,
    policyId: policy?.id,
    year,
    openingDays: 0,
    accruedDays,
    usedDays: 0,
    adjustedDays: 0,
    pendingDays: 0,
    availableDays: accruedDays,
    updatedAt: new Date().toISOString(),
  };
  const {availableDays} = localLeaveUsage(target, otherRequests);
  if (availableDays < requestedDays) {
    throw new Error(`Insufficient leave balance. Available: ${availableDays} day(s), requested: ${requestedDays} day(s).`);
  }
  DataStorage.set(STORAGE_KEYS.LEAVE_BALANCES, existing ?
    balances.map(balance => balance.id === existing.id ? target : balance) : [target, ...balances]);
};

const refreshLocalLeaveBalances = () => {
  const balances = DataStorage.get<LeaveBalance[]>(STORAGE_KEYS.LEAVE_BALANCES, []);
  const requests = DataStorage.get<LeaveRequest[]>(STORAGE_KEYS.LEAVE_REQUESTS, []);
  const employees = DataStorage.get<Employee[]>(STORAGE_KEYS.EMPLOYEES, []);
  const leaveTypes = DataStorage.get<LeaveType[]>(STORAGE_KEYS.LEAVE_TYPES, []);
  const employeesById = new Map(employees.map(employee => [employee.id, employee]));
  const leaveTypeById = new Map(leaveTypes.map(type => [type.id, type]));
  const next = balances.map(balance => {
    return {
      ...balance,
      employeeName: balance.employeeName || employeesById.get(balance.employeeId)?.name,
      leaveTypeName: balance.leaveTypeName || leaveTypeById.get(balance.leaveTypeId)?.name,
      ...localLeaveUsage(balance, requests),
      updatedAt: new Date().toISOString(),
    };
  });
  DataStorage.set(STORAGE_KEYS.LEAVE_BALANCES, next);
  return next;
};

const buildLocalLeaveAvailability = async (): Promise<LeaveAvailabilityEntry[]> => {
  const [employees, requests, calendars] = await Promise.all([
    employeeService.getAll(),
    leaveService.getRequests(),
    leaveService.getHolidayCalendars(),
  ]);
  const currentYear = new Date().getFullYear();
  return employees
    .filter(employee => employee.status !== 'Exited')
    .map(employee => {
      const approvedLeaveDays = requests
        .filter(request =>
          request.employeeId === employee.id &&
          request.status === 'Approved' &&
          new Date(`${request.startDate}T00:00:00`).getFullYear() === currentYear
        )
        .reduce((sum, request) => sum + request.totalDays, 0);
      const holidayDays = calendars
        .filter(calendar => calendar.status === 'Active' && calendar.year === currentYear && (calendar.country === 'Global' || calendar.country === employee.country))
        .flatMap(calendar => calendar.holidays)
        .filter(holiday => {
          const day = new Date(`${holiday.date}T00:00:00`).getDay();
          return day !== 0 && day !== 6;
        }).length;
      const standardWeeklyHours = employee.standardWeeklyHours || 40;
      const dailyHours = standardWeeklyHours / 5;
      return {
        employeeId: employee.id,
        employeeName: employee.name,
        standardWeeklyHours,
        approvedLeaveDays,
        holidayDays,
        availabilityHours: Math.max(0, standardWeeklyHours * 52 - (approvedLeaveDays + holidayDays) * dailyHours),
      };
    });
};

type DecisionContext = {scope: OrganizationScope | null; token: string | null; isCurrent: () => boolean};

export const leaveService = {
  getTypes: async (): Promise<LeaveType[]> => {
    if (await checkBackend()) {
      const raw = await api.get<Record<string, unknown>[]>('/api/leave/types');
      return raw.map(normalizeLeaveType);
    }
    return DataStorage.get<LeaveType[]>(STORAGE_KEYS.LEAVE_TYPES, []);
  },
  saveType: async (type: LeaveType): Promise<void> => {
    if (await checkBackend()) {
      await api.post('/api/leave/types', {
        id: type.id,
        code: type.code,
        name: type.name,
        paid: type.paid,
        requires_approval: type.requiresApproval,
        active: type.active,
      });
      return;
    }
    const list = DataStorage.get<LeaveType[]>(STORAGE_KEYS.LEAVE_TYPES, []);
    const idx = list.findIndex(item => item.id === type.id);
    if (idx >= 0) list[idx] = type; else list.push(type);
    DataStorage.set(STORAGE_KEYS.LEAVE_TYPES, list);
  },
  getPolicies: async (): Promise<LeavePolicy[]> => {
    if (await checkBackend()) {
      const raw = await api.get<Record<string, unknown>[]>('/api/leave/policies');
      return raw.map(normalizeLeavePolicy);
    }
    return DataStorage.get<LeavePolicy[]>(STORAGE_KEYS.LEAVE_POLICIES, []);
  },
  savePolicy: async (policy: LeavePolicy): Promise<void> => {
    if (await checkBackend()) {
      await api.post('/api/leave/policies', {
        id: policy.id,
        name: policy.name,
        country: policy.country,
        annual_allowance_days: policy.annualAllowanceDays,
        carry_forward_days: policy.carryForwardDays,
        accrual_method: policy.accrualMethod,
        status: policy.status,
        leave_type_ids: policy.leaveTypeIds,
      });
      return;
    }
    const list = DataStorage.get<LeavePolicy[]>(STORAGE_KEYS.LEAVE_POLICIES, []);
    const idx = list.findIndex(item => item.id === policy.id);
    if (idx >= 0) list[idx] = policy; else list.push(policy);
    DataStorage.set(STORAGE_KEYS.LEAVE_POLICIES, list);
    const u = actor();
    DataStorage.logAction(u.id, u.name, u.role, idx >= 0 ? 'Update' : 'Create', 'Leave', `${idx >= 0 ? 'Updated' : 'Created'} leave policy ${policy.name}`, { entityType: 'LeavePolicy', entityId: policy.id });
  },
  getHolidayCalendars: async (): Promise<HolidayCalendar[]> => {
    if (await checkBackend()) {
      const raw = await api.get<Record<string, unknown>[]>('/api/holiday-calendars');
      return raw.map(normalizeHolidayCalendar);
    }
    return DataStorage.get<HolidayCalendar[]>(STORAGE_KEYS.HOLIDAY_CALENDARS, []);
  },
  saveHolidayCalendar: async (calendar: HolidayCalendar): Promise<void> => {
    if (await checkBackend()) {
      await api.post('/api/holiday-calendars', {
        id: calendar.id,
        name: calendar.name,
        country: calendar.country,
        year: calendar.year,
        status: calendar.status,
        holidays: calendar.holidays.map(holiday => ({
          id: holiday.id,
          name: holiday.name,
          date: holiday.date,
          type: holiday.type,
        })),
      });
      return;
    }
    const list = DataStorage.get<HolidayCalendar[]>(STORAGE_KEYS.HOLIDAY_CALENDARS, []);
    const idx = list.findIndex(item => item.id === calendar.id);
    if (idx >= 0) list[idx] = calendar; else list.push(calendar);
    DataStorage.set(STORAGE_KEYS.HOLIDAY_CALENDARS, list);
  },
  getBalances: async (): Promise<LeaveBalance[]> => {
    if (await checkBackend()) {
      const raw = await api.get<Record<string, unknown>[]>('/api/leave/balances');
      return raw.map(normalizeLeaveBalance);
    }
    return refreshLocalLeaveBalances();
  },
  saveBalance: async (balance: LeaveBalance): Promise<void> => {
    if (await checkBackend()) {
      await api.post('/api/leave/balances', {
        id: balance.id,
        employee_id: balance.employeeId,
        leave_type_id: balance.leaveTypeId,
        policy_id: balance.policyId || null,
        year: balance.year,
        opening_days: balance.openingDays,
        accrued_days: balance.accruedDays,
        adjusted_days: balance.adjustedDays,
      });
      return;
    }
    const list = DataStorage.get<LeaveBalance[]>(STORAGE_KEYS.LEAVE_BALANCES, []);
    const idx = list.findIndex(item => item.id === balance.id);
    if (idx >= 0) list[idx] = balance; else list.push(balance);
    DataStorage.set(STORAGE_KEYS.LEAVE_BALANCES, list);
    refreshLocalLeaveBalances();
  },
  getRequests: async (): Promise<LeaveRequest[]> => {
    if (await checkBackend()) {
      const raw = await api.get<Record<string, unknown>[]>('/api/leave/requests');
      return raw.map(normalizeLeaveRequest);
    }
    const employees = await employeeService.getAll();
    const types = DataStorage.get<LeaveType[]>(STORAGE_KEYS.LEAVE_TYPES, []);
    const employeesById = new Map(employees.map(employee => [employee.id, employee]));
    const typesById = new Map(types.map(type => [type.id, type]));
    return DataStorage.get<LeaveRequest[]>(STORAGE_KEYS.LEAVE_REQUESTS, []).map(request => ({
      ...request,
      employeeName: request.employeeName || employeesById.get(request.employeeId)?.name,
      leaveTypeName: request.leaveTypeName || typesById.get(request.leaveTypeId)?.name,
    }));
  },
  submitRequest: async (request: LeaveRequest): Promise<LeaveRequest> => {
    const totalDays = request.totalDays || leaveDayCount(request.startDate, request.endDate);
    if (request.endDate < request.startDate) throw new Error('Leave end date must be on or after start date.');
    if (leaveYear(request.startDate) !== leaveYear(request.endDate)) throw new Error('Leave requests that span calendar years must be split by year.');
    if (totalDays <= 0) throw new Error('Leave request must include at least one business day.');
    if (await checkBackend()) {
      const raw = await api.post<Record<string, unknown>>('/api/leave/requests', {
        employee_id: request.employeeId,
        leave_type_id: request.leaveTypeId,
        start_date: request.startDate,
        end_date: request.endDate,
        total_days: totalDays,
        reason: request.reason || null,
      });
      return normalizeLeaveRequest(raw);
    }
    const employees = DataStorage.get<Employee[]>(STORAGE_KEYS.EMPLOYEES, []);
    const employee = employees.find(item => item.id === request.employeeId || item.employeeId === request.employeeId);
    if (!employee || employee.status === 'Exited') throw new Error('Leave request must reference an active employee.');
    const existingRequests = DataStorage.get<LeaveRequest[]>(STORAGE_KEYS.LEAVE_REQUESTS, []);
    const overlapping = existingRequests.find(item =>
      item.employeeId === employee.id &&
      ['Draft', 'Submitted', 'Approved'].includes(item.status) &&
      item.startDate <= request.endDate &&
      item.endDate >= request.startDate &&
      item.id !== request.id
    );
    if (overlapping) throw new Error('Leave request overlaps an existing draft, submitted, or approved request.');
    ensureLocalLeaveBalanceForRequest(employee, request.leaveTypeId, request.startDate, totalDays, existingRequests);
    const types = DataStorage.get<LeaveType[]>(STORAGE_KEYS.LEAVE_TYPES, []);
    const next: LeaveRequest = {
      ...request,
      id: request.id || crypto.randomUUID(),
      totalDays,
      status: 'Submitted',
      employeeId: employee.id,
      employeeName: employee.name,
      leaveTypeName: types.find(type => type.id === request.leaveTypeId)?.name,
      submittedAt: new Date().toISOString(),
      createdAt: request.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const list = DataStorage.get<LeaveRequest[]>(STORAGE_KEYS.LEAVE_REQUESTS, []);
    DataStorage.set(STORAGE_KEYS.LEAVE_REQUESTS, [next, ...list.filter(item => item.id !== next.id)]);
    ensureLocalApprovalRecord({
      entityType: 'LeaveRequest',
      entityId: next.id,
      subjectEmployeeId: next.employeeId,
      subjectEmployeeName: next.employeeName,
      requesterId: next.employeeId,
      requesterName: next.employeeName,
      status: 'Pending',
      source: 'Web',
    });
    refreshLocalLeaveBalances();
    const u = actor();
    DataStorage.logAction(u.id, u.name, u.role, 'Submit Leave', 'Leave', `Submitted leave request for ${next.employeeName || next.employeeId}`, { entityType: 'LeaveRequest', entityId: next.id, newValue: next });
    return next;
  },
  updateRequest: async (id: string, request: Pick<LeaveRequest, 'leaveTypeId' | 'startDate' | 'endDate' | 'reason'>): Promise<LeaveRequest> => {
    const totalDays = leaveDayCount(request.startDate, request.endDate);
    if (request.endDate < request.startDate) throw new Error('Leave end date must be on or after start date.');
    if (leaveYear(request.startDate) !== leaveYear(request.endDate)) throw new Error('Leave requests that span calendar years must be split by year.');
    if (totalDays <= 0) throw new Error('Leave request must include at least one business day.');
    if (await checkBackend()) {
      return normalizeLeaveRequest(await api.patch<Record<string, unknown>>(`/api/leave/requests/${id}`, {
        leave_type_id: request.leaveTypeId,
        start_date: request.startDate,
        end_date: request.endDate,
        total_days: totalDays,
        reason: request.reason || null,
      }));
    }
    const list = DataStorage.get<LeaveRequest[]>(STORAGE_KEYS.LEAVE_REQUESTS, []);
    const previous = list.find(item => item.id === id);
    if (!previous) throw new Error('Leave request was not found.');
    if (previous.status !== 'Submitted') throw new Error('Only submitted leave requests can be edited.');
    const existingRequests = list.filter(item => item.id !== id);
    const overlapping = existingRequests.find(item =>
      item.employeeId === previous.employeeId &&
      ['Draft', 'Submitted', 'Approved'].includes(item.status) &&
      item.startDate <= request.endDate &&
      item.endDate >= request.startDate
    );
    if (overlapping) throw new Error('Leave request overlaps an existing draft, submitted, or approved request.');
    const employees = DataStorage.get<Employee[]>(STORAGE_KEYS.EMPLOYEES, []);
    const employee = employees.find(item => item.id === previous.employeeId);
    if (!employee) throw new Error('Leave request employee was not found.');
    ensureLocalLeaveBalanceForRequest(employee, request.leaveTypeId, request.startDate, totalDays, existingRequests);
    const types = DataStorage.get<LeaveType[]>(STORAGE_KEYS.LEAVE_TYPES, []);
    const next: LeaveRequest = {
      ...previous,
      leaveTypeId: request.leaveTypeId,
      leaveTypeName: types.find(type => type.id === request.leaveTypeId)?.name,
      startDate: request.startDate,
      endDate: request.endDate,
      totalDays,
      reason: request.reason,
      updatedAt: new Date().toISOString(),
    };
    DataStorage.set(STORAGE_KEYS.LEAVE_REQUESTS, list.map(item => item.id === id ? next : item));
    refreshLocalLeaveBalances();
    const u = actor();
    DataStorage.logAction(u.id, u.name, u.role, 'Update Leave', 'Leave', `Updated leave request for ${next.employeeName || next.employeeId}`, { entityType: 'LeaveRequest', entityId: next.id, oldValue: previous, newValue: next });
    return next;
  },
  updateRequestStatus: async (id: string, status: 'Approved' | 'Rejected' | 'Cancelled', comments?: string,
    expectedOwnStatus?: 'Submitted' | 'Approved', context?: DecisionContext): Promise<LeaveRequest> => {
    const ownCancellation = status === 'Cancelled' && expectedOwnStatus !== undefined;
    const connected = await checkBackend();
    if (context && !context.isCurrent()) throw new Error('Leave decision scope changed.');
    if (connected) {
      const user = authService.getCurrentUser();
      const canApproveLeave = user?.permissions?.includes('leave.approve') || ['Admin', 'HR', 'CountryDirector', 'ProjectManager', 'TeamLead'].includes(user?.role || '');
      const requestPath = `/api/leave/requests/${encodeURIComponent(id)}`;
      const selfService = status === 'Cancelled' && (ownCancellation || !canApproveLeave);
      const path = requestPath + (selfService ? '/cancel' : '/status');
      const body = ownCancellation ? { comments, expectedStatus: expectedOwnStatus } : { status, comments };
      return normalizeLeaveRequest(context
        ? await api.requestWithContext<Record<string, unknown>>('PATCH', path, body, context)
        : await api.patch<Record<string, unknown>>(path, body));
    }
    const list = DataStorage.get<LeaveRequest[]>(STORAGE_KEYS.LEAVE_REQUESTS, []);
    const previous = list.find(item => item.id === id);
    if (!previous) throw new Error('Leave request was not found.');
    if (ownCancellation && previous.status !== expectedOwnStatus) {
      throw new Error('Leave request status changed. Review its current status before cancelling.');
    }
    if (status === 'Cancelled' && !['Submitted', 'Approved'].includes(previous.status)) {
      throw new Error('Only submitted or approved leave requests can be cancelled.');
    }
    if (status !== 'Cancelled' && previous.status !== 'Submitted') {
      throw new Error('Only submitted leave requests can be approved or rejected.');
    }
    const u = actor();
    const next = {
      ...previous,
      status,
      comments,
      approverId: u.id,
      approverName: u.name,
      decidedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    DataStorage.set(STORAGE_KEYS.LEAVE_REQUESTS, list.map(item => item.id === id ? next : item));
    decideLocalApprovalRecord('LeaveRequest', id, status === 'Cancelled' ? 'Cancelled' : status, comments);
    refreshLocalLeaveBalances();
    DataStorage.logAction(u.id, u.name, u.role, `${status} Leave`, 'Leave', `${status} leave request for ${next.employeeName || next.employeeId}`, { entityType: 'LeaveRequest', entityId: next.id, oldValue: previous, newValue: next, reason: comments });
    return next;
  },
  getAvailability: async (): Promise<LeaveAvailabilityEntry[]> => {
    if (await checkBackend()) {
      const raw = await api.get<Record<string, unknown>[]>('/api/reports/availability');
      return raw.map(row => ({
        employeeId: String(row.employee_id ?? row.employeeId),
        employeeName: String(row.employee_name ?? row.employeeName),
        standardWeeklyHours: Number(row.standard_weekly_hours ?? row.standardWeeklyHours ?? 40),
        approvedLeaveDays: Number(row.approved_leave_days ?? row.approvedLeaveDays ?? 0),
        holidayDays: Number(row.holiday_days ?? row.holidayDays ?? 0),
        availabilityHours: Number(row.availability_hours ?? row.availabilityHours ?? 0),
      }));
    }
    return buildLocalLeaveAvailability();
  },
};

const canUseLocalApprovalDelegation = (record: ApprovalRecord, userEmployeeRecordId: string) => {
  const today = todayIso();
  const employees = DataStorage.get<Employee[]>(STORAGE_KEYS.EMPLOYEES, []);
  const subject = employees.find(employee => employee.id === record.subjectEmployeeId || employee.employeeId === record.subjectEmployeeId);
  if (!subject) return false;
  return DataStorage.get<ApprovalDelegation[]>(STORAGE_KEYS.APPROVAL_DELEGATIONS, []).some(delegation =>
    delegation.status === 'Active' &&
    delegation.delegateId === userEmployeeRecordId &&
    delegation.startDate <= today &&
    delegation.endDate >= today &&
    (subject.id === delegation.delegatorId || subject.reportingManagerId === delegation.delegatorId)
  );
};

const canViewLocalApprovalRecord = (record: ApprovalRecord) => {
  const user = authService.getCurrentUser();
  if (!user) return true;
  if (['Admin', 'HR'].includes(user.role)) return true;
  if (record.subjectEmployeeId === user.id || record.subjectEmployeeId === user.employeeId) return true;

  const employees = DataStorage.get<Employee[]>(STORAGE_KEYS.EMPLOYEES, []);
  const subject = employees.find(employee => employee.id === record.subjectEmployeeId || employee.employeeId === record.subjectEmployeeId);
  if (subject && ['ProjectManager', 'TeamLead'].includes(user.role) && subject.reportingManagerId === user.id) return true;
  if (subject && user.role === 'CountryDirector' && (subject.primaryCountryDirectorId === user.cdId || subject.mappedCountryDirectorIds.includes(user.cdId || ''))) return true;
  return canUseLocalApprovalDelegation(record, user.id);
};

export const approvalService = {
  getAll: async (): Promise<ApprovalRecord[]> => {
    if (await checkBackend()) {
      const raw = await api.get<Record<string, unknown>[]>('/api/approvals');
      return raw.map(normalizeApprovalRecord);
    }
    return getLocalApprovalRecords().map(currentLocalApproval).filter(canViewLocalApprovalRecord);
  },
  decide: async (id: string, status: 'Approved' | 'Rejected' | 'Cancelled', comments?: string, context?: DecisionContext): Promise<ApprovalRecord> => {
    const connected = await checkBackend();
    if (context && !context.isCurrent()) throw new Error('Approval decision scope changed.');
    if (connected) {
      const path = `/api/approvals/${encodeURIComponent(id)}/status`;
      return normalizeApprovalRecord(context
        ? await api.requestWithContext<Record<string, unknown>>('PATCH', path, { status, comments }, context)
        : await api.patch<Record<string, unknown>>(path, { status, comments }));
    }
    const records = getLocalApprovalRecords();
    const record = records.find(item => item.id === id);
    if (!record) throw new Error('Approval record was not found.');
    if (record.status !== 'Pending') throw new Error('Only pending approvals can be decided.');
    if (!canViewLocalApprovalRecord(record)) throw new Error('Approval is outside active-role data scope.');
    if (status === 'Rejected' && !comments?.trim()) throw new Error('Enter a rejection reason');
    const u = actor();
    const next: ApprovalRecord = {
      ...record,
      status,
      comments,
      approverId: u.id,
      approverName: u.name,
      approverRole: u.role,
      activeRole: u.role,
      decidedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    saveLocalApprovalRecord(next);
    createLocalNotification({
      recipientEmployeeId: next.subjectEmployeeId,
      recipientName: next.subjectEmployeeName,
      eventType: 'ApprovalDecided',
      title: `${next.entityType} approval ${status.toLowerCase()}`,
      body: `${next.entityType} ${next.entityId} was ${status.toLowerCase()}.`,
      entityType: next.entityType,
      entityId: next.entityId,
      severity: status === 'Rejected' ? 'Warning' : 'Info',
    });
    if (record.entityType === 'Timesheet') {
      const timesheets = DataStorage.get<TimesheetSummary[]>(STORAGE_KEYS.TIMESHEETS, []);
      DataStorage.set(STORAGE_KEYS.TIMESHEETS, timesheets.map(timesheet => {
        const key = timesheet.id || `${timesheet.employeeId}:${timesheet.weekEnding}`;
        return key === record.entityId
          ? {
              ...timesheet,
              status: status === 'Approved' ? 'Approved' : 'Rejected',
              rejectionReason: status === 'Rejected' ? comments : undefined,
              approvedAt: status === 'Approved' ? new Date().toISOString() : timesheet.approvedAt,
              rejectedAt: status === 'Rejected' ? new Date().toISOString() : timesheet.rejectedAt,
            }
          : timesheet;
      }));
    }
    if (record.entityType === 'LeaveRequest') {
      const requests = DataStorage.get<LeaveRequest[]>(STORAGE_KEYS.LEAVE_REQUESTS, []);
      DataStorage.set(STORAGE_KEYS.LEAVE_REQUESTS, requests.map(request => request.id === record.entityId
        ? { ...request, status, comments, approverId: u.id, approverName: u.name, decidedAt: new Date().toISOString(), updatedAt: new Date().toISOString() }
        : request
      ));
      refreshLocalLeaveBalances();
    }
    return next;
  },
  getDelegations: async (): Promise<ApprovalDelegation[]> => {
    if (await checkBackend()) {
      const raw = await api.get<Record<string, unknown>[]>('/api/approval-delegations');
      return raw.map(normalizeApprovalDelegation);
    }
    const user = authService.getCurrentUser();
    const delegations = DataStorage.get<ApprovalDelegation[]>(STORAGE_KEYS.APPROVAL_DELEGATIONS, []);
    if (!user || ['Admin', 'HR'].includes(user.role)) return delegations;
    return delegations.filter(delegation => delegation.delegatorId === user.id || delegation.delegateId === user.id);
  },
  saveDelegation: async (delegation: ApprovalDelegation): Promise<void> => {
    if (await checkBackend()) {
      await api.post('/api/approval-delegations', {
        id: delegation.id || undefined,
        delegator_id: delegation.delegatorId,
        delegate_id: delegation.delegateId,
        role: delegation.role,
        start_date: delegation.startDate,
        end_date: delegation.endDate,
        status: delegation.status,
        reason: delegation.reason || null,
      });
      return;
    }
    const user = authService.getCurrentUser();
    if (delegation.endDate < delegation.startDate) throw new Error('Delegation end date must be on or after start date.');
    if (delegation.delegatorId === delegation.delegateId) throw new Error('Delegator and delegate must be different employees.');
    if (user && !['Admin', 'HR'].includes(user.role) && delegation.delegatorId !== user.id) {
      throw new Error('Users can create delegations only for themselves.');
    }
    const employees = DataStorage.get<Employee[]>(STORAGE_KEYS.EMPLOYEES, []);
    const delegator = employees.find(employee => employee.id === delegation.delegatorId);
    const delegate = employees.find(employee => employee.id === delegation.delegateId);
    if (!delegator || !delegate || delegator.status === 'Exited' || delegate.status === 'Exited') {
      throw new Error('Delegation requires active delegator and delegate employees.');
    }
    const list = DataStorage.get<ApprovalDelegation[]>(STORAGE_KEYS.APPROVAL_DELEGATIONS, []);
    const overlapping = list.some(item =>
      item.id !== delegation.id &&
      item.delegatorId === delegation.delegatorId &&
      item.delegateId === delegation.delegateId &&
      item.status === 'Active' &&
      delegation.status === 'Active' &&
      item.startDate <= delegation.endDate &&
      item.endDate >= delegation.startDate
    );
    if (overlapping) throw new Error('An active approval delegation already overlaps this date range.');
    const idx = list.findIndex(item => item.id === delegation.id);
    const next = { ...delegation, id: delegation.id || crypto.randomUUID() };
    const previous = idx >= 0 ? list[idx] : undefined;
    if (idx >= 0) list[idx] = next; else list.push(next);
    DataStorage.set(STORAGE_KEYS.APPROVAL_DELEGATIONS, list);
    const u = actor();
    DataStorage.logAction(u.id, u.name, u.role, idx >= 0 ? 'Update Approval Delegation' : 'Create Approval Delegation', 'Approvals', `${idx >= 0 ? 'Updated' : 'Created'} approval delegation ${next.id}`, { entityType: 'ApprovalDelegation', entityId: next.id, oldValue: previous, newValue: next, reason: next.reason });
  },
  getSlaReport: async (): Promise<ApprovalSlaReport> => {
    if (await checkBackend()) {
      return normalizeApprovalSlaReport(await api.get<Record<string, unknown>>('/api/reports/approval-sla'));
    }
    const rows = getLocalApprovalRecords().map(currentLocalApproval);
    const now = Date.now();
    const pending = rows.filter(row => row.status === 'Pending');
    const ages = pending.map(row => Math.max(0, (now - new Date(row.createdAt).getTime()) / 36e5));
    return {
      generatedAt: new Date().toISOString(),
      pendingCount: pending.length,
      overdueCount: pending.filter(row => row.dueAt && new Date(row.dueAt).getTime() < now).length,
      averageAgeHours: ages.length ? Number((ages.reduce((sum, age) => sum + age, 0) / ages.length).toFixed(1)) : 0,
      rows,
    };
  },
};

type ApprovalDeliveryChannel = 'Email' | 'Teams';
type ApprovalDeliveryMode = 'Disabled' | 'Optional' | 'Required';
export type RetainedChannelEvent = 'work_period.submission_due' | 'work_period.submission_overdue'
  | 'approval.action_required' | 'approval.overdue_or_escalated' | 'approval.completed' | 'assignment.created_or_materially_changed'
  | 'commercial.approval_required' | 'commercial.risk_threshold_breached' | 'invoice_batch.action_required'
  | 'invoice_batch.exported_or_billed_confirmed';
export type ProtectedApprovalChannelPolicy = {
  id: string;
  channel: ApprovalDeliveryChannel;
  revision: number;
  mode: ApprovalDeliveryMode;
  locale: string;
  subject: string;
  body: string;
  reason: string;
  effectiveAt: string;
};
export type ProtectedApprovalChannelSettings = {
  organizationId: string;
  legalEntityId: string;
  policies: ProtectedApprovalChannelPolicy[];
  unroutableAttempts: number;
  enqueueFailures?: number;
  enqueueRecovery?: {pending: number; recovered: number; exhausted: number};
  providers: Record<ApprovalDeliveryChannel, {mode: string; ready: boolean}>;
};
export type ProtectedApprovalChannelAttempt = {
  attemptId: string;
  deliveryId: string;
  digestId?: string | null;
  channel: ApprovalDeliveryChannel;
  provider: string;
  status: string;
  attempt: number;
  outcome: string | null;
  code: string | null;
  statusCode: number | null;
  attemptedAt: string;
  nextAttemptAt: string | null;
};
const protectedApprovalChannelsPath = '/api/notifications/protected-approval-channels';
const retainedChannelPath = (event?: RetainedChannelEvent) => {
  if (!event) return protectedApprovalChannelsPath;
  const path = event.startsWith('work_period.') ? 'work-period-channels' :
    event.startsWith('assignment.') ? 'assignment-channels' :
    event === 'commercial.approval_required' ? 'commercial-prompt-channels' :
    event === 'commercial.risk_threshold_breached' ? 'commercial-risk-channels' :
    event === 'invoice_batch.action_required' ? 'invoice-action-channels' :
    event === 'approval.completed' ? 'approval-completion-channels' :
    event === 'invoice_batch.exported_or_billed_confirmed' ? 'invoice-success-channels' : 'approval-stage-channels';
  return `/api/notifications/${path}/${encodeURIComponent(event)}`;
};

export type NotificationTestOutcome = Pick<NotificationDeliveryAttempt, 'channel' | 'provider' | 'status'>;

export const notificationService = {
  getProtectedApprovalChannels: (event?: RetainedChannelEvent) =>
    api.get<ProtectedApprovalChannelSettings>(retainedChannelPath(event)),
  saveProtectedApprovalChannel: (channel: ApprovalDeliveryChannel, command: {
    expectedOrganizationId: string;
    expectedLegalEntityId: string;
    expectedRevision: number;
    mode: ApprovalDeliveryMode;
    locale: string;
    subject: string;
    body: string;
    reason: string;
  }, event?: RetainedChannelEvent) => api.put<ProtectedApprovalChannelPolicy>(`${retainedChannelPath(event)}/${channel}`, command),
  getProtectedApprovalAttempts: (event?: RetainedChannelEvent) =>
    api.get<{attempts: ProtectedApprovalChannelAttempt[]}>(`${retainedChannelPath(event)}/attempts`),
  getAll: async (): Promise<NotificationEvent[]> => {
    if (await checkBackend()) {
      const raw = await api.get<Record<string, unknown>[]>('/api/notifications');
      return raw.map(normalizeNotificationEvent);
    }
    return DataStorage.get<NotificationEvent[]>(STORAGE_KEYS.NOTIFICATION_EVENTS, []);
  },
  markRead: async (id: string): Promise<void> => {
    if (await checkBackend()) {
      await api.patch(`/api/notifications/${id}/read`, {});
      return;
    }
    const list = DataStorage.get<NotificationEvent[]>(STORAGE_KEYS.NOTIFICATION_EVENTS, []);
    DataStorage.set(STORAGE_KEYS.NOTIFICATION_EVENTS, list.map(item => item.id === id ? { ...item, readAt: new Date().toISOString() } : item));
  },
  getTemplates: async (): Promise<NotificationTemplate[]> => {
    if (await checkBackend()) {
      const raw = await api.get<Record<string, unknown>[]>('/api/notification-templates');
      return raw.map(normalizeNotificationTemplate);
    }
    return DataStorage.get<NotificationTemplate[]>(STORAGE_KEYS.NOTIFICATION_TEMPLATES, []);
  },
  saveTemplate: async (template: NotificationTemplate): Promise<void> => {
    if (await checkBackend()) {
      await api.post('/api/notification-templates', {
        id: template.id,
        event_type: template.eventType,
        channel: template.channel,
        subject: template.subject,
        body: template.body,
        active: template.active,
      });
      return;
    }
    const list = DataStorage.get<NotificationTemplate[]>(STORAGE_KEYS.NOTIFICATION_TEMPLATES, []);
    const idx = list.findIndex(item => item.id === template.id);
    if (idx >= 0) list[idx] = template; else list.push({ ...template, id: template.id || crypto.randomUUID() });
    DataStorage.set(STORAGE_KEYS.NOTIFICATION_TEMPLATES, list);
  },
  getPreferences: async (): Promise<NotificationPreference[]> => {
    if (await checkBackend()) {
      const raw = await api.get<Record<string, unknown>[]>('/api/notification-preferences');
      return raw.map(normalizeNotificationPreference);
    }
    return DataStorage.get<NotificationPreference[]>(STORAGE_KEYS.NOTIFICATION_PREFERENCES, [])
      .map(row => requiresInAppReceipt(row.eventType) ? {...row, inApp:true} : row);
  },
  savePreference: async (preference: NotificationPreference,
    frequency?: Pick<NotificationPreference, 'emailFrequency' | 'teamsFrequency'>): Promise<void> => {
    if (await checkBackend()) {
      await api.post('/api/notification-preferences', {
        id: preference.id,
        employee_id: preference.employeeId,
        event_type: preference.eventType,
        in_app: preference.inApp,
        email: preference.email,
        teams: preference.teams,
        email_frequency: frequency?.emailFrequency,
        teams_frequency: frequency?.teamsFrequency,
      });
      return;
    }
    if (OPERATIONAL_ALERT_EVENTS.includes(preference.eventType)) throw new Error(operationalAlertPreferenceMessage);
    const list = DataStorage.get<NotificationPreference[]>(STORAGE_KEYS.NOTIFICATION_PREFERENCES, []);
    const idx = list.findIndex(item => item.id === preference.id);
    const next = { ...preference, ...frequency, inApp: requiresInAppReceipt(preference.eventType) || preference.inApp,
      id: preference.id || crypto.randomUUID() };
    if (idx >= 0) list[idx] = next; else list.push(next);
    DataStorage.set(STORAGE_KEYS.NOTIFICATION_PREFERENCES, list);
  },
  getDeliveryAttempts: async (): Promise<NotificationDeliveryAttempt[]> => {
    if (await checkBackend()) {
      const raw = await api.get<Record<string, unknown>[]>('/api/notification-delivery-attempts');
      return raw.map(normalizeNotificationDeliveryAttempt);
    }
    return DataStorage.get<NotificationDeliveryAttempt[]>(STORAGE_KEYS.NOTIFICATION_DELIVERY_ATTEMPTS, []);
  },
  sendTestDelivery: async (employeeId: string, channels: Array<'InApp' | 'Email' | 'Teams'>): Promise<NotificationTestOutcome[]> => {
    if (await checkBackend()) {
      const receipt = await api.post<{id: string; event_type: string; deliveryResults?: NotificationTestOutcome[]}>('/api/notifications/test-delivery', {
        employee_id: employeeId,
        channels,
        title: `${productConfig.productName} notification test`,
        body: `This validates configured notification delivery from ${productConfig.productName}.`,
      });
      if (typeof receipt?.id !== 'string' || !receipt.id.trim() || receipt.event_type !== 'TestDelivery'
        || (receipt.deliveryResults !== undefined && !Array.isArray(receipt.deliveryResults))) {
        throw new Error('Notification test receipt unavailable.');
      }
      return receipt.deliveryResults ?? [];
    }
    const now = new Date().toISOString();
    const event: NotificationEvent = {
      id: crypto.randomUUID(),
      recipientEmployeeId: employeeId,
      eventType: 'TestDelivery',
      title: `${productConfig.productName} notification test`,
      body: `This validates configured notification delivery from ${productConfig.productName}.`,
      entityType: 'NotificationTest',
      entityId: employeeId,
      severity: 'Info',
      createdAt: now,
    };
    const attempts = channels.map(channel => ({
      id: crypto.randomUUID(),
      notificationId: event.id,
      channel,
      provider: channel === 'InApp' ? 'internal' : 'mock',
      status: 'Delivered',
      responseMetadata: { mode: channel === 'InApp' ? 'internal' : 'mock', deterministic: true },
      attemptedAt: now,
    }));
    DataStorage.set(STORAGE_KEYS.NOTIFICATION_EVENTS, [event, ...DataStorage.get<NotificationEvent[]>(STORAGE_KEYS.NOTIFICATION_EVENTS, [])]);
    DataStorage.set(STORAGE_KEYS.NOTIFICATION_DELIVERY_ATTEMPTS, [...attempts, ...DataStorage.get<NotificationDeliveryAttempt[]>(STORAGE_KEYS.NOTIFICATION_DELIVERY_ATTEMPTS, [])]);
    return attempts.map(({channel, provider, status}) => ({channel, provider, status}));
  },
};

export interface IdentityProviderAdapter {
  provider: string;
  linkIdentity(link: IdentityProviderLink): Promise<IdentityProviderLink>;
}

export interface NotificationProviderAdapter {
  provider: string;
  send(event: NotificationEvent): Promise<IntegrationEventLog>;
}

export interface TeamsActionAdapter {
  provider: string;
  createActionToken(token: Omit<TeamsActionToken, 'id' | 'token' | 'createdAt'>): Promise<TeamsActionToken>;
  executeActionToken(token: string, comments?: string): Promise<TeamsActionToken>;
}

const getLocalIntegrationLogs = () => DataStorage.get<IntegrationEventLog[]>(STORAGE_KEYS.INTEGRATION_EVENT_LOGS, []);

const writeLocalIntegrationLog = (log: Omit<IntegrationEventLog, 'id' | 'createdAt'>) => {
  const next: IntegrationEventLog = {
    ...log,
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
  };
  DataStorage.set(STORAGE_KEYS.INTEGRATION_EVENT_LOGS, [next, ...getLocalIntegrationLogs()].slice(0, 300));
  const u = actor();
  DataStorage.logAction(u.id, u.name, u.role, log.eventType, 'Integrations', `${log.provider} ${log.eventType}`, {
    entityType: log.entityType,
    entityId: log.entityId,
    newValue: log.responsePayload,
    source: log.provider === 'teams' ? 'Teams' : 'System',
  });
  return next;
};

const getLocalLinkedTeamsEmployeeIds = () => {
  const links = DataStorage.get<TeamsUserLink[]>(STORAGE_KEYS.INTEGRATION_TEAMS_USER_LINKS, []);
  return new Set(links.filter(link => link.status === 'Linked').map(link => link.employeeId));
};

const getLocalIntegrationHealth = (): IntegrationHealthReport => {
  const employees = DataStorage.get<Employee[]>(STORAGE_KEYS.EMPLOYEES, []);
  const identityLinks = DataStorage.get<IdentityProviderLink[]>(STORAGE_KEYS.INTEGRATION_IDENTITY_LINKS, []);
  const roleMappings = DataStorage.get<EntraRoleMapping[]>(STORAGE_KEYS.INTEGRATION_ENTRA_ROLE_MAPPINGS, []);
  const tokens = DataStorage.get<TeamsActionToken[]>(STORAGE_KEYS.INTEGRATION_TEAMS_ACTION_TOKENS, []);
  const events = getLocalIntegrationLogs();
  const activeEmployees = employees.filter(employee => employee.status === 'Active');
  const linkedIdentityEmployeeIds = new Set(identityLinks.filter(link => link.status === 'Linked').map(link => link.employeeId));
  const linkedTeamsEmployeeIds = getLocalLinkedTeamsEmployeeIds();
  const now = new Date().toISOString();
  return {
    generatedAt: now,
    identityProvider: 'local',
    teamsProvider: 'mock',
    emailProvider: 'mock',
    linkedIdentityCount: linkedIdentityEmployeeIds.size,
    linkedTeamsCount: linkedTeamsEmployeeIds.size,
    activeRoleMappings: roleMappings.filter(mapping => mapping.active).length,
    openActionTokens: tokens.filter(token => !token.usedAt && token.expiresAt > now).length,
    recentFailures: events.filter(event => event.status === 'Failed').length,
    missingIdentityLinks: activeEmployees.filter(employee => !linkedIdentityEmployeeIds.has(employee.id)).length,
    missingTeamsLinks: activeEmployees.filter(employee => !linkedTeamsEmployeeIds.has(employee.id)).length,
    graphCredentialReady: false,
    emailCredentialReady: true,
    teamsCredentialReady: true,
    teamsActivityType: 'systemDefault',
    credentialChecks: [
      { area: 'Core', key: 'APP_URL', label: 'Application URL', configured: true },
      { area: 'Identity', key: 'IDENTITY_PROVIDER', label: 'Identity provider mode', configured: true },
      { area: 'Email', key: 'EMAIL_PROVIDER', label: 'Email provider mode', configured: true },
      { area: 'Teams', key: 'TEAMS_PROVIDER', label: 'Teams provider mode', configured: true },
    ],
    events: events.slice(0, 25),
  };
};

export const integrationService = {
  getIdentityLinks: async (): Promise<IdentityProviderLink[]> => {
    if (await checkBackend()) {
      const raw = await api.get<Record<string, unknown>[]>('/api/integrations/identity-links');
      return raw.map(normalizeIdentityProviderLink);
    }
    return DataStorage.get<IdentityProviderLink[]>(STORAGE_KEYS.INTEGRATION_IDENTITY_LINKS, []);
  },
  saveIdentityLink: async (link: IdentityProviderLink): Promise<IdentityProviderLink> => {
    if (await checkBackend()) {
      return normalizeIdentityProviderLink(await api.post<Record<string, unknown>>('/api/integrations/identity-links', {
        id: link.id,
        employee_id: link.employeeId,
        provider: link.provider,
        provider_subject: link.providerSubject,
        provider_upn: link.providerUpn || null,
        status: link.status,
      }));
    }
    const links = DataStorage.get<IdentityProviderLink[]>(STORAGE_KEYS.INTEGRATION_IDENTITY_LINKS, []);
    const employees = DataStorage.get<Employee[]>(STORAGE_KEYS.EMPLOYEES, []);
    const employee = employees.find(item => item.id === link.employeeId);
    const next = {
      ...link,
      id: link.id || crypto.randomUUID(),
      employeeName: employee?.name || link.employeeName,
      linkedAt: link.linkedAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    DataStorage.set(STORAGE_KEYS.INTEGRATION_IDENTITY_LINKS, [next, ...links.filter(item => item.id !== next.id && item.employeeId !== next.employeeId)]);
    DataStorage.set(STORAGE_KEYS.EMPLOYEES, employees.map(item => item.id === next.employeeId ? { ...item, entraObjectId: next.providerSubject } : item));
    writeLocalIntegrationLog({
      provider: next.provider,
      eventType: 'IdentityLinkUpserted',
      entityType: 'IdentityProviderLink',
      entityId: next.id,
      status: 'Success',
      responsePayload: { employeeId: next.employeeId, providerSubject: next.providerSubject },
    });
    return next;
  },
  getEntraRoleMappings: async (): Promise<EntraRoleMapping[]> => {
    if (await checkBackend()) {
      const raw = await api.get<Record<string, unknown>[]>('/api/integrations/entra-role-mappings');
      return raw.map(normalizeEntraRoleMapping);
    }
    return DataStorage.get<EntraRoleMapping[]>(STORAGE_KEYS.INTEGRATION_ENTRA_ROLE_MAPPINGS, []);
  },
  saveEntraRoleMapping: async (mapping: EntraRoleMapping): Promise<EntraRoleMapping> => {
    if (await checkBackend()) {
      return normalizeEntraRoleMapping(await api.post<Record<string, unknown>>('/api/integrations/entra-role-mappings', {
        id: mapping.id,
        group_id: mapping.groupId,
        group_name: mapping.groupName,
        role_name: mapping.roleName,
        active: mapping.active,
      }));
    }
    const mappings = DataStorage.get<EntraRoleMapping[]>(STORAGE_KEYS.INTEGRATION_ENTRA_ROLE_MAPPINGS, []);
    const next = { ...mapping, id: mapping.id || crypto.randomUUID(), updatedAt: new Date().toISOString() };
    DataStorage.set(STORAGE_KEYS.INTEGRATION_ENTRA_ROLE_MAPPINGS, [next, ...mappings.filter(item => item.id !== next.id && item.groupId !== next.groupId)]);
    writeLocalIntegrationLog({
      provider: 'entra',
      eventType: 'RoleMappingUpserted',
      entityType: 'EntraRoleMapping',
      entityId: next.id,
      status: 'Success',
      responsePayload: { roleName: next.roleName, groupName: next.groupName },
    });
    return next;
  },
  getTeamsUserLinks: async (): Promise<TeamsUserLink[]> => {
    if (await checkBackend()) {
      const raw = await api.get<Record<string, unknown>[]>('/api/integrations/teams-user-links');
      return raw.map(normalizeTeamsUserLink);
    }
    return DataStorage.get<TeamsUserLink[]>(STORAGE_KEYS.INTEGRATION_TEAMS_USER_LINKS, []);
  },
  saveTeamsUserLink: async (link: TeamsUserLink): Promise<TeamsUserLink> => {
    if (await checkBackend()) {
      return normalizeTeamsUserLink(await api.post<Record<string, unknown>>('/api/integrations/teams-user-links', {
        id: link.id,
        employee_id: link.employeeId,
        teams_user_id: link.teamsUserId,
        teams_upn: link.teamsUpn || null,
        teams_tenant_id: link.teamsTenantId || null,
        status: link.status,
      }));
    }
    const links = DataStorage.get<TeamsUserLink[]>(STORAGE_KEYS.INTEGRATION_TEAMS_USER_LINKS, []);
    const employees = DataStorage.get<Employee[]>(STORAGE_KEYS.EMPLOYEES, []);
    const employee = employees.find(item => item.id === link.employeeId);
    const next = {
      ...link,
      id: link.id || crypto.randomUUID(),
      employeeName: employee?.name || link.employeeName,
      linkedAt: link.linkedAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    DataStorage.set(STORAGE_KEYS.INTEGRATION_TEAMS_USER_LINKS, [next, ...links.filter(item => item.id !== next.id && item.employeeId !== next.employeeId)]);
    DataStorage.set(STORAGE_KEYS.EMPLOYEES, employees.map(item => item.id === next.employeeId ? { ...item, teamsUserId: next.teamsUserId } : item));
    writeLocalIntegrationLog({
      provider: 'teams',
      eventType: 'TeamsUserLinkUpserted',
      entityType: 'TeamsUserLink',
      entityId: next.id,
      status: 'Success',
      responsePayload: { employeeId: next.employeeId, teamsUserId: next.teamsUserId },
    });
    return next;
  },
  createTeamsActionToken: async (token: Omit<TeamsActionToken, 'id' | 'token' | 'createdAt'>): Promise<TeamsActionToken> => {
    if (await checkBackend()) {
      return normalizeTeamsActionToken(await api.post<Record<string, unknown>>('/api/integrations/teams-action-tokens', {
        entity_type: token.entityType,
        entity_id: token.entityId,
        action: token.action,
        target_url: token.targetUrl || null,
        expires_at: token.expiresAt,
      }));
    }
    const u = actor();
    const next: TeamsActionToken = {
      ...token,
      id: crypto.randomUUID(),
      token: crypto.randomUUID(),
      createdBy: u.id,
      createdAt: new Date().toISOString(),
    };
    const appOrigin = typeof window !== 'undefined' && window.location?.origin ? window.location.origin : 'http://localhost:3000';
    next.actionUrl = `${appOrigin}/teams/actions/${encodeURIComponent(next.token)}`;
    const tokens = DataStorage.get<TeamsActionToken[]>(STORAGE_KEYS.INTEGRATION_TEAMS_ACTION_TOKENS, []);
    DataStorage.set(STORAGE_KEYS.INTEGRATION_TEAMS_ACTION_TOKENS, [next, ...tokens]);
    writeLocalIntegrationLog({
      provider: 'teams',
      eventType: 'TeamsActionTokenCreated',
      entityType: token.entityType,
      entityId: token.entityId,
      status: 'Success',
      responsePayload: { action: token.action, deterministic: true },
    });
    return next;
  },
  executeTeamsActionToken: async (token: string, comments?: string): Promise<TeamsActionToken> => {
    if (await checkBackend()) {
      return normalizeTeamsActionToken(await api.post<Record<string, unknown>>(`/api/integrations/teams-action-tokens/${encodeURIComponent(token)}/execute`, { comments }));
    }
    const tokens = DataStorage.get<TeamsActionToken[]>(STORAGE_KEYS.INTEGRATION_TEAMS_ACTION_TOKENS, []);
    const existing = tokens.find(item => item.token === token);
    if (!existing) throw new Error('Teams action token was not found.');
    if (existing.usedAt) throw new Error('Teams action token has already been used.');
    if (existing.expiresAt < new Date().toISOString()) throw new Error('Teams action token has expired.');
    if (existing.entityType === 'ApprovalRecord' && (existing.action === 'approve' || existing.action === 'reject')) {
      await approvalService.decide(existing.entityId, existing.action === 'approve' ? 'Approved' : 'Rejected', comments?.trim());
    }
    const next = { ...existing, usedAt: new Date().toISOString() };
    DataStorage.set(STORAGE_KEYS.INTEGRATION_TEAMS_ACTION_TOKENS, tokens.map(item => item.id === next.id ? next : item));
    writeLocalIntegrationLog({
      provider: 'teams',
      eventType: 'TeamsActionTokenExecuted',
      entityType: existing.entityType,
      entityId: existing.entityId,
      status: 'Success',
      requestPayload: { action: existing.action },
      responsePayload: { deterministic: true, usedAt: next.usedAt },
    });
    return next;
  },
  sendTeamsActionNotification: async (token: string, recipientEmployeeId: string, title: string, body: string,
    retryAfterAttemptId?: string): Promise<TeamsActionToken> => {
    if (await checkBackend()) {
      return normalizeTeamsActionToken(await api.post<Record<string, unknown>>(`/api/integrations/teams-action-tokens/${encodeURIComponent(token)}/send`, {
        recipient_employee_id: recipientEmployeeId,
        title,
        body,
        ...(retryAfterAttemptId ? {retry_after_attempt_id:retryAfterAttemptId} : {}),
      }));
    }
    const tokens = DataStorage.get<TeamsActionToken[]>(STORAGE_KEYS.INTEGRATION_TEAMS_ACTION_TOKENS, []);
    const existing = tokens.find(item => item.token === token);
    if (!existing) throw new Error('Teams action token was not found.');
    const appOrigin = typeof window !== 'undefined' && window.location?.origin ? window.location.origin : 'http://localhost:3000';
    const actionUrl = `${appOrigin}/teams/actions/${encodeURIComponent(token)}`;
    const events = DataStorage.get<NotificationEvent[]>(STORAGE_KEYS.NOTIFICATION_EVENTS, []);
    const eventBody = `${body}\n\nAction link: ${actionUrl}`;
    const retained = events.find(event => event.eventType === 'TeamsAction' && event.recipientEmployeeId === recipientEmployeeId &&
      event.body.endsWith(`\n\nAction link: ${actionUrl}`));
    if (retained) {
      if (retained.title !== title || retained.body !== eventBody) throw new Error('Teams action delivery already has a different request.');
      return {...existing, actionUrl, notificationId:retained.id, deliveryStatus:'Simulated'};
    }
    const notificationEvent: NotificationEvent = {
      id: crypto.randomUUID(),
      recipientEmployeeId,
      eventType: 'TeamsAction',
      title,
      body: eventBody,
      entityType: existing.entityType,
      entityId: existing.entityId,
      severity: 'Info',
      createdAt: new Date().toISOString(),
    };
    const attempt: NotificationDeliveryAttempt = {
      id: crypto.randomUUID(),
      notificationId: notificationEvent.id,
      channel: 'Teams',
      provider: 'mock',
      status: 'Delivered',
      responseMetadata: { mode: 'mock', actionUrl, deterministic: true },
      attemptedAt: new Date().toISOString(),
    };
    DataStorage.set(STORAGE_KEYS.NOTIFICATION_EVENTS, [notificationEvent, ...events]);
    DataStorage.set(STORAGE_KEYS.NOTIFICATION_DELIVERY_ATTEMPTS, [attempt, ...DataStorage.get<NotificationDeliveryAttempt[]>(STORAGE_KEYS.NOTIFICATION_DELIVERY_ATTEMPTS, [])]);
    writeLocalIntegrationLog({
      provider: 'teams',
      eventType: 'TeamsActionNotificationSent',
      entityType: existing.entityType,
      entityId: existing.entityId,
      status: 'Success',
      responsePayload: { action: existing.action, deliveryStatus:'Simulated', notificationId: notificationEvent.id },
    });
    return { ...existing, actionUrl, notificationId: notificationEvent.id, deliveryStatus:'Simulated' };
  },
  getIntegrationEvents: async (): Promise<IntegrationEventLog[]> => {
    if (await checkBackend()) {
      const raw = await api.get<Record<string, unknown>[]>('/api/integrations/events');
      return raw.map(normalizeIntegrationEventLog);
    }
    return getLocalIntegrationLogs();
  },
  getHealth: async (): Promise<IntegrationHealthReport> => {
    if (await checkBackend()) {
      return normalizeIntegrationHealthReport(await api.get<Record<string, unknown>>('/api/integrations/health'));
    }
    return getLocalIntegrationHealth();
  },
};

const normalizeLegalEntityProfile = (row: Record<string, unknown>): LegalEntityProfile => ({
  id:String(row.id), organizationId:String(row.organization_id), code:String(row.code), legalName:String(row.legal_name),
  registrationIdentifier:row.registration_identifier as string|null|undefined, taxIdentifier:row.tax_identifier as string|null|undefined,
  reportingCurrency:String(row.reporting_currency), address:row.address as LegalEntityProfile['address'], status:row.status as LegalEntityProfile['status'],
  effectiveFrom:String(row.profile_effective_from), entityEffectiveFrom:String(row.effective_from), effectiveTo:row.effective_to as string|null|undefined,
});

export const adminService = {
  getTerminologyConfiguration: async (context: OrganizationProfileContext | null = captureOrganizationProfileContext()): Promise<TerminologyConfiguration> => {
    const captured = assertOrganizationProfileContext(context);
    const connected = await checkBackend();
    assertOrganizationProfileContext(captured);
    if (!connected) throw new ApiClientError('Terminology configuration requires the server.', {status: 503});
    return normalizeTerminologyConfiguration(await api.getWithScope<Record<string, unknown>>('/api/organization-setup/terminology', captured.scope));
  },
  saveTerminologyConfiguration: async (configuration: TerminologyConfiguration, context: OrganizationProfileContext | null = captureOrganizationProfileContext()): Promise<TerminologyConfiguration> => {
    const captured = assertOrganizationProfileContext(context);
    const terms = Object.fromEntries(TERMINOLOGY_KEYS.map(key => {
      const {singular, plural, helpText} = configuration.terms[key];
      return [key, {singular, plural, helpText}];
    })) as TerminologyConfiguration['terms'];
    const submitted={terms,effectiveFrom:configuration.effectiveFrom};
    const result=await api.requestWithContext<Record<string, unknown>>('POST','/api/organization-setup/terminology',submitted,captured);
    const saved=confirmTerminologyPublication(result,captured.scope.organizationId,submitted);
    if (isOrganizationProfileContextCurrent(captured)) {
      rememberTerminologySave(captured, saved);
      window.dispatchEvent(new Event('workos:organization-scope-changed'));
    }
    return saved;
  },
  checkTerminologyPublication: async (submitted:TerminologyConfiguration,context:OrganizationProfileContext|null) => {
    const captured=assertOrganizationProfileContext(context);
    const asOf=terminologyInspectionDate(submitted.effectiveFrom);
    const path='/api/organization-setup/terminology?'+new URLSearchParams({asOf,view:'inspection'});
    const result=await api.requestWithContext<Record<string,unknown>>('GET',path,undefined,captured);
    assertOrganizationProfileContext(captured);
    if (result?.as_of!==asOf) throw new ApiClientError('Unexpected terminology date.',{status:502});
    const saved=terminologyPublication(result,captured.scope.organizationId);
    const differences=terminologyDifferences(submitted,saved);
    if (!differences.length) {
      rememberTerminologySave(captured,saved,true);
      window.dispatchEvent(new Event('workos:organization-scope-changed'));
    }
    return {saved,differences};
  },
  getOrganizationProfile: async (context: OrganizationProfileContext | null = captureOrganizationProfileContext(), asOf?:string): Promise<OrganizationProfile> => {
    if (asOf!==undefined && normalizeOrganizationProfileDate(asOf)!==asOf) throw new ApiClientError('Invalid inspection date.',{status:400});
    const captured = assertOrganizationProfileContext(context);
    const connected = await checkBackend();
    assertOrganizationProfileContext(captured);
    if (!connected) throw new ApiClientError('Organization profile requires the server.', {status: 503});
    const path='/api/organization-setup/profile'+(asOf?'?asOf='+asOf:'');
    return normalizeOrganizationProfile(await api.getWithScope<Record<string, unknown>>(path, captured.scope));
  },
  updateOrganizationProfile: async (profile: OrganizationProfile, context: OrganizationProfileContext | null = captureOrganizationProfileContext()): Promise<OrganizationProfile> => {
    const captured = assertOrganizationProfileContext(context);
    if (profile.organizationId !== captured.scope.organizationId) {
      throw new ApiClientError('Organization profile does not match the selected scope.', {status: 403});
    }
    // Only ordinary metadata is writable. Code and any extra caller fields are
    // deliberately omitted; organization identity must match the captured scope.
    const {name, legalName, productDisplayName, supportContact, defaultLocale, defaultTimeZone,
      baseCurrency, fiscalYearStart, defaultWeekStart, effectiveFrom} = profile;
    return normalizeOrganizationProfile(await api.putWithScope<Record<string, unknown>>('/api/organization-setup/profile', {
      organizationId: captured.scope.organizationId, name, legalName, productDisplayName, supportContact, ...(profile.branding ? {branding:profile.branding} : {}),
      defaultLocale, defaultTimeZone, baseCurrency, fiscalYearStart, defaultWeekStart, effectiveFrom,
    }, captured.scope));
  },
  getOrganizationSetupReadinessForProfile: async (context: OrganizationProfileContext | null = captureOrganizationProfileContext()): Promise<OrganizationSetupReadiness> => {
    const captured = assertOrganizationProfileContext(context);
    const connected = await checkBackend();
    assertOrganizationProfileContext(captured);
    if (!connected) throw new ApiClientError('Organization readiness requires the server.', {status: 503});
    const result = await api.getWithScope<OrganizationSetupReadiness>('/api/organization-setup/readiness', captured.scope);
    return verifySetupReadiness(result, captured.scope);
  },
  getLegalEntities: async (): Promise<LegalEntityProfile[]> => {
    if (!(await checkBackend())) return [];
    return (await api.get<Record<string, unknown>[]>('/api/organization-setup/legal-entities')).map(normalizeLegalEntityProfile);
  },
  createLegalEntity: async (profile: Omit<LegalEntityProfile, 'id'|'organizationId'|'entityEffectiveFrom'>): Promise<LegalEntityProfile> =>
    normalizeLegalEntityProfile(await api.post<Record<string, unknown>>('/api/organization-setup/legal-entities', profile)),
  updateLegalEntity: async (profile: LegalEntityProfile): Promise<LegalEntityProfile> =>
    normalizeLegalEntityProfile(await api.put<Record<string, unknown>>(`/api/organization-setup/legal-entities/${profile.id}`, profile)),
  getOrganizationSetupReadiness: async (context: PermissionContext): Promise<OrganizationSetupReadiness> => {
    const {scope} = context;
    if (!scope?.organizationId || !scope.legalEntityId || !(await checkBackend())) {
      throw new Error('Setup checks need an active organization and legal entity.');
    }
    const value = await administrationRequest<OrganizationSetupReadiness>(context, 'GET', '/api/organization-setup/readiness');
    return verifySetupReadiness(value, scope);
  },
  // Strict presentation reader: keep legacy Dashboard/report-export fallback semantics separate.
  getScopedAuditHistory: async (): Promise<AuditLog[]> => {
    if (!canFetchScopedAuditHistory(authService.getCurrentUser(), Boolean(getOrganizationScope()), isDemoFallbackAllowed())) {
      throw new ApiClientError('Selected-scope audit access is required.', {status: 403});
    }
    // Production reads always reach the authoritative API; retry is not trapped by a cached health failure.
    if (!isDemoFallbackAllowed() || await checkBackend()) {
      const raw = await api.get<Record<string, unknown>[]>('/api/audit-logs');
      return raw.map(normalizeAuditLog);
    }
    // Local evidence is permitted only in explicitly configured test/demo mode.
    return DataStorage.get<AuditLog[]>(STORAGE_KEYS.AUDIT_LOGS, []);
  },
  exportScopedAuditHistory: async (selection: {rowIds: string[]} | {mode:'traceability'}, context: ApiRequestContext) => {
    const result = await api.requestWithContext<{fileName:string; generatedAt:string; recordCount:number; sha256:string; csv:string}>(
      'POST', '/api/v1/audit-logs/export', selection, context,
    );
    if (!/^audit-logs-\d{4}-\d{2}-\d{2}\.csv$/.test(result?.fileName)
      || !Number.isInteger(result.recordCount) || result.recordCount < 0 || result.recordCount > 500
      || ('rowIds' in selection && result.recordCount !== selection.rowIds.length) || !/^[a-f0-9]{64}$/.test(result.sha256)
      || !Number.isFinite(Date.parse(result.generatedAt))
      || typeof result.csv !== 'string' || !result.csv || await sha256(result.csv) !== result.sha256) {
      throw new ApiClientError('Audit export response is unavailable.', {status: 503});
    }
    return result;
  },
  getAuditLogs: async (): Promise<AuditLog[]> => {
    if (!hasPermission(authService.getCurrentUser(), 'audit.view')) {
      return [];
    }
    if (await checkBackend()) {
      try {
        const raw = await api.get<Record<string, unknown>[]>('/api/audit-logs');
        return raw.map(normalizeAuditLog);
      } catch (error) {
        return [];
      }
    }
    return DataStorage.get<AuditLog[]>(STORAGE_KEYS.AUDIT_LOGS, []);
  },
  getDeploymentAuditLogsForHistory: async (): Promise<AuditLog[]> => {
    if (!hasPermission(authService.getCurrentUser(), 'audit.deployment.view')) {
      throw new ApiClientError('Deployment audit access is required.', {status: 403});
    }
    return (await api.get<Record<string, unknown>[]>('/api/deployment-audit-logs')).map(normalizeAuditLog);
  },
  getDeploymentIntegrationEventsForHistory: async (): Promise<IntegrationEventLog[]> => {
    if (!hasPermission(authService.getCurrentUser(), 'audit.deployment.view')) {
      throw new ApiClientError('Deployment audit access is required.', {status: 403});
    }
    return (await api.get<Record<string, unknown>[]>('/api/v1/deployment-integration-events')).map(normalizeIntegrationEventLog);
  },
  getDeploymentAuditLogs: async (): Promise<AuditLog[]> => {
    if (!hasPermission(authService.getCurrentUser(), 'audit.deployment.view')) return [];
    if (!(await checkBackend())) return [];
    try {
      const raw = await api.get<Record<string, unknown>[]>('/api/deployment-audit-logs');
      return raw.map(normalizeAuditLog);
    } catch {
      return [];
    }
  },
  getDeploymentIntegrationEvents: async (): Promise<IntegrationEventLog[]> => {
    if (!hasPermission(authService.getCurrentUser(), 'audit.deployment.view')) return [];
    if (!(await checkBackend())) return [];
    try {
      const raw = await api.get<Record<string, unknown>[]>('/api/v1/deployment-integration-events');
      return raw.map(normalizeIntegrationEventLog);
    } catch {
      return [];
    }
  },
  getOrganizationAuditScopesForHistory: async (): Promise<OrganizationAuditScope[]> => {
    if (!hasPermission(authService.getCurrentUser(), 'audit.organization.view')) {
      throw new ApiClientError('Organization audit access is required.', {status: 403});
    }
    const rows = await api.get<Record<string, unknown>[]>('/api/organization-audit-scopes');
    return rows.map(row => ({organizationId: String(row.organization_id), organizationCode: String(row.organization_code),
      organizationName: String(row.organization_name), status: String(row.status)}));
  },
  getOrganizationAuditLogsForHistory: async (organizationId: string): Promise<AuditLog[]> => {
    if (!hasPermission(authService.getCurrentUser(), 'audit.organization.view')) {
      throw new ApiClientError('Organization audit access is required.', {status: 403});
    }
    if (typeof organizationId !== 'string' || !organizationId.trim()) {
      throw new ApiClientError('An authorized organization must be selected.', {status: 400});
    }
    const rows = await api.get<Record<string, unknown>[]>(`/api/organization-audit-logs?organizationId=${encodeURIComponent(organizationId)}`);
    return rows.map(normalizeAuditLog);
  },
  getOrganizationAuditScopes: async (): Promise<OrganizationAuditScope[]> => {
    if (!hasPermission(authService.getCurrentUser(), 'audit.organization.view')) return [];
    if (!(await checkBackend())) return [];
    try {
      const rows = await api.get<Record<string, unknown>[]>('/api/organization-audit-scopes');
      return rows.map(row => ({
        organizationId: String(row.organization_id),
        organizationCode: String(row.organization_code),
        organizationName: String(row.organization_name),
        status: String(row.status),
      }));
    } catch {
      return [];
    }
  },
  getOrganizationAuditLogs: async (organizationId: string): Promise<AuditLog[]> => {
    if (!hasPermission(authService.getCurrentUser(), 'audit.organization.view')) return [];
    if (!(await checkBackend())) return [];
    try {
      const raw = await api.get<Record<string, unknown>[]>(`/api/organization-audit-logs?organizationId=${encodeURIComponent(organizationId)}`);
      return raw.map(normalizeAuditLog);
    } catch {
      return [];
    }
  },
  getImportExportLogs: async (): Promise<ImportExportLog[]> => {
    if (await checkBackend()) {
      const raw = await api.get<Record<string, unknown>[]>('/api/import-export-logs');
      return raw.map(normalizeImportExportLog);
    }
    return DataStorage.get<ImportExportLog[]>(STORAGE_KEYS.IMPORT_EXPORT_LOGS, []);
  },
  saveImportExportLog: async (log: Omit<ImportExportLog, 'id' | 'timestamp' | 'userName'> & Partial<Pick<ImportExportLog, 'id' | 'timestamp' | 'userName'>>, expectedScope: OrganizationScope | null, requireAuditConfirmation = false): Promise<ImportExportLog> => {
    const backendAvailable = await checkBackend();
    assertExpectedImportScope(expectedScope);
    if (backendAvailable) {
      const [raw] = await api.postWithScope<Record<string, unknown>[]>('/api/import-export-logs', {
        operation: log.operation,
        channel: log.channel,
        fileName: log.fileName,
        status: log.status,
        totalRows: log.totalRows,
        validRows: log.validRows,
        errorRows: log.errorRows,
        errors: log.errors,
      }, expectedScope);
      return normalizeImportExportLog(raw);
    }
    if (requireAuditConfirmation) throw new Error('Export history and audit require an available backend.');
    const u = actor();
    const nextLog: ImportExportLog = {
      ...log,
      id: log.id || crypto.randomUUID(),
      timestamp: log.timestamp || new Date().toISOString(),
      userName: log.userName || u.name,
    };
    const logs = DataStorage.get<ImportExportLog[]>(STORAGE_KEYS.IMPORT_EXPORT_LOGS, []);
    DataStorage.set(STORAGE_KEYS.IMPORT_EXPORT_LOGS, [nextLog, ...logs].slice(0, 100));
    return nextLog;
  },
  applyEmployeeImport: async (fileName: string, rows: CsvImportRow[], idempotencyKey: string, clientErrors: ImportApplyError[] = [], totalRows = rows.length, expectedScope?: OrganizationScope | null): Promise<ImportApplyResult | null> => {
    if (!(await checkBackend())) return null;
    assertExpectedImportScope(expectedScope);
    const raw = await api.postWithHeaders<Record<string, unknown>>('/api/v1/imports/employees/apply', {
      schemaVersion: 'employee-master/1',
      fileName,
      rows,
      totalRows,
      clientErrors,
    }, {'Idempotency-Key': idempotencyKey});
    return {
      status: raw.status as ImportExportLog['status'],
      totalRows: Number(raw.totalRows ?? rows.length),
      validRows: Number(raw.validRows ?? 0),
      errorRows: Number(raw.errorRows ?? 0),
      errors: Array.isArray(raw.errors) ? raw.errors as ImportApplyError[] : [],
      replayed: raw.replayed === true,
      log: raw.log && typeof raw.log === 'object' ? normalizeImportExportLog(raw.log as Record<string, unknown>) : undefined,
    };
  },
  runVersionedEmployeeImport: async (request: {
    rows: CsvImportRow[];
    clientErrors?: ImportApplyError[];
    totalRows: number;
    idempotencyKey: string;
  }, expectedScope?: OrganizationScope | null): Promise<VersionedImportResult | null> => {
    if (!(await checkBackend())) return null;
    assertExpectedImportScope(expectedScope);
    const rows = request.rows.map(row => {
      // CSVs can contain arbitrary extra headers, including credential columns.
      // Build the preview payload from the canonical nonsecret schema before fetch.
      const safeRow = employeePreviewRowFields.reduce<CsvImportRow>((result, field) => {
        if (Object.prototype.hasOwnProperty.call(row, field)) result[field] = row[field];
        return result;
      }, {});
      return {...safeRow, initialPasswordPresent: Boolean(row.initialPassword)};
    });
    const clientErrors = (request.clientErrors || []).map(error => ({
      rowNumber: error.rowNumber,
      ...(error.field ? {field: error.field} : {}),
      message: 'The Employee Master row failed preflight validation.',
    }));
    const raw = await api.postWithHeaders<Record<string, unknown>>('/api/v1/imports/employees/apply', {
      schemaVersion: 'employee-master/1',
      dryRun: true,
      fileName: 'Employee Master import.csv',
      rows,
      totalRows: request.totalRows,
      clientErrors,
    }, {'Idempotency-Key': request.idempotencyKey});
    const log = raw.log && typeof raw.log === 'object' ? raw.log as Record<string, unknown> : undefined;
    return {
      status: raw.status as ImportExportLog['status'],
      totalRows: Number(raw.totalRows ?? request.totalRows),
      validRows: Number(raw.validRows ?? 0),
      errorRows: Number(raw.errorRows ?? 0),
      errors: Array.isArray(raw.errors) ? raw.errors as ImportApplyError[] : [],
      replayed: raw.replayed === true,
      log: log ? normalizeImportExportLog(log) : undefined,
      schemaVersion: typeof log?.schema_version === 'string' ? log.schema_version : '',
      dryRun: log?.dry_run === true,
    };
  },
  applyClientImport: async (fileName: string, rows: CsvImportRow[], clientErrors: ImportApplyError[] = [], totalRows = rows.length, expectedScope?: OrganizationScope | null): Promise<ImportApplyResult | null> => {
    if (!(await checkBackend())) return null;
    assertExpectedImportScope(expectedScope);
    const raw = await api.post<Record<string, unknown>>('/api/imports/clients/apply', {
      fileName,
      rows,
      totalRows,
      clientErrors,
    });
    return {
      status: raw.status as ImportExportLog['status'],
      totalRows: Number(raw.totalRows ?? rows.length),
      validRows: Number(raw.validRows ?? 0),
      errorRows: Number(raw.errorRows ?? 0),
      errors: Array.isArray(raw.errors) ? raw.errors as ImportApplyError[] : [],
      log: raw.log && typeof raw.log === 'object' ? normalizeImportExportLog(raw.log as Record<string, unknown>) : undefined,
    };
  },
  applyProjectImport: async (fileName: string, rows: CsvImportRow[], clientErrors: ImportApplyError[] = [], totalRows = rows.length, expectedScope?: OrganizationScope | null): Promise<ImportApplyResult | null> => {
    if (!(await checkBackend())) return null;
    assertExpectedImportScope(expectedScope);
    const raw = await api.post<Record<string, unknown>>('/api/imports/projects/apply', {
      fileName,
      rows,
      totalRows,
      clientErrors,
    });
    return {
      status: raw.status as ImportExportLog['status'],
      totalRows: Number(raw.totalRows ?? rows.length),
      validRows: Number(raw.validRows ?? 0),
      errorRows: Number(raw.errorRows ?? 0),
      errors: Array.isArray(raw.errors) ? raw.errors as ImportApplyError[] : [],
      log: raw.log && typeof raw.log === 'object' ? normalizeImportExportLog(raw.log as Record<string, unknown>) : undefined,
    };
  },
  runVersionedCommercialDraftImport: async (request: {
    rows: CsvImportRow[];
    dryRun: boolean;
    idempotencyKey: string;
    previewBatchId?: string;
  }, expectedScope?: OrganizationScope | null): Promise<VersionedImportResult> => {
    if (!(await checkBackend())) throw new Error('Commercial draft import requires the backend.');
    assertExpectedImportScope(expectedScope);
    const raw = await api.postWithHeaders<Record<string, unknown>>('/api/v1/imports/commercial-drafts/apply', {
      schemaVersion: commercialDraftImportSchema, dryRun: request.dryRun, rows: request.rows,
      ...(request.previewBatchId && {previewBatchId: request.previewBatchId}),
    }, {'Idempotency-Key': request.idempotencyKey});
    const log = raw.log && typeof raw.log === 'object' ? raw.log as Record<string, unknown> : undefined;
    return {
      status: raw.status as ImportExportLog['status'],
      totalRows: Number(raw.totalRows ?? request.rows.length),
      validRows: Number(raw.validRows ?? 0),
      errorRows: Number(raw.errorRows ?? 0),
      errors: Array.isArray(raw.errors) ? raw.errors as ImportApplyError[] : [],
      log: log ? normalizeImportExportLog(log) : undefined,
      schemaVersion: typeof log?.schema_version === 'string' ? log.schema_version : '',
      dryRun: log?.dry_run === true,
    };
  },
  runVersionedProjectImport: async (request: {
    fileName: string;
    rows: CsvImportRow[];
    clientErrors?: ImportApplyError[];
    totalRows: number;
    dryRun: boolean;
    idempotencyKey: string;
  }, expectedScope?: OrganizationScope | null): Promise<VersionedImportResult | null> => {
    if (!(await checkBackend())) return null;
    assertExpectedImportScope(expectedScope);
    const raw = await api.postWithHeaders<Record<string, unknown>>('/api/v1/imports/projects/apply', {
      schemaVersion: 'project-master/1',
      dryRun: request.dryRun,
      fileName: request.fileName,
      rows: request.rows,
      totalRows: request.totalRows,
      clientErrors: request.clientErrors || [],
    }, {'Idempotency-Key': request.idempotencyKey});
    const log = raw.log && typeof raw.log === 'object' ? raw.log as Record<string, unknown> : undefined;
    return {
      status: raw.status as ImportExportLog['status'],
      totalRows: Number(raw.totalRows ?? request.totalRows),
      validRows: Number(raw.validRows ?? 0),
      errorRows: Number(raw.errorRows ?? 0),
      errors: Array.isArray(raw.errors) ? raw.errors as ImportApplyError[] : [],
      log: log ? normalizeImportExportLog(log) : undefined,
      schemaVersion: typeof log?.schema_version === 'string' ? log.schema_version : '',
      dryRun: log?.dry_run === true,
    };
  },
  runVersionedClientImport: async (request: {
    fileName: string;
    rows: CsvImportRow[];
    clientErrors?: ImportApplyError[];
    totalRows: number;
    dryRun: boolean;
    idempotencyKey: string;
  }, expectedScope?: OrganizationScope | null): Promise<VersionedImportResult | null> => {
    if (!(await checkBackend())) return null;
    assertExpectedImportScope(expectedScope);
    const raw = await api.postWithHeaders<Record<string, unknown>>('/api/v1/imports/clients/apply', {
      schemaVersion: 'client-master/1',
      dryRun: request.dryRun,
      fileName: request.fileName,
      rows: request.rows,
      totalRows: request.totalRows,
      clientErrors: request.clientErrors || [],
    }, {'Idempotency-Key': request.idempotencyKey});
    const log = raw.log && typeof raw.log === 'object' ? raw.log as Record<string, unknown> : undefined;
    return {
      status: raw.status as ImportExportLog['status'],
      totalRows: Number(raw.totalRows ?? request.totalRows),
      validRows: Number(raw.validRows ?? 0),
      errorRows: Number(raw.errorRows ?? 0),
      errors: Array.isArray(raw.errors) ? raw.errors as ImportApplyError[] : [],
      log: log ? normalizeImportExportLog(log) : undefined,
      schemaVersion: typeof log?.schema_version === 'string' ? log.schema_version : '',
      dryRun: log?.dry_run === true,
    };
  },
  runVersionedAllocationImport: async (request: {
    fileName: string;
    rows: CsvImportRow[];
    clientErrors?: ImportApplyError[];
    totalRows: number;
    dryRun: boolean;
    idempotencyKey: string;
  }, expectedScope?: OrganizationScope | null): Promise<VersionedImportResult | null> => {
    if (!(await checkBackend())) return null;
    assertExpectedImportScope(expectedScope);
    const raw = await api.postWithHeaders<Record<string, unknown>>('/api/v1/imports/allocations/apply', {
      schemaVersion: 'allocation-control/1',
      dryRun: request.dryRun,
      fileName: request.fileName,
      rows: request.rows,
      totalRows: request.totalRows,
      clientErrors: request.clientErrors || [],
    }, {'Idempotency-Key': request.idempotencyKey});
    const log = raw.log && typeof raw.log === 'object' ? raw.log as Record<string, unknown> : undefined;
    return {
      ...(raw.assignmentPolicyWarnings===undefined?{}:{assignmentPolicyWarnings:readOverlapImportWarnings(raw.assignmentPolicyWarnings)}),
      status: raw.status as ImportExportLog['status'],
      totalRows: Number(raw.totalRows ?? request.totalRows),
      validRows: Number(raw.validRows ?? 0),
      errorRows: Number(raw.errorRows ?? 0),
      errors: Array.isArray(raw.errors) ? raw.errors as ImportApplyError[] : [],
      log: log ? normalizeImportExportLog(log) : undefined,
      schemaVersion: typeof log?.schema_version === 'string' ? log.schema_version : '',
      dryRun: log?.dry_run === true,
    };
  },
  runVersionedTimesheetImport: async (request: {
    fileName: string;
    rows: Array<Record<string,unknown>>;
    clientErrors?: ImportApplyError[];
    totalRows: number;
    dryRun: boolean;
    idempotencyKey: string;
  }, expectedScope?: OrganizationScope | null): Promise<VersionedImportResult | null> => {
    if (!(await checkBackend())) return null;
    assertExpectedImportScope(expectedScope);
    const raw = await api.postWithHeaders<Record<string, unknown>>('/api/v1/imports/timesheets/apply', {
      schemaVersion: 'timesheet-import/1',
      dryRun: request.dryRun,
      fileName: request.fileName,
      rows: request.rows,
      totalRows: request.totalRows,
      clientErrors: request.clientErrors || [],
    }, {'Idempotency-Key': request.idempotencyKey});
    const sourceIdentityCheck=readSourceIdentityCheck(raw.sourceIdentityCheck);
    if(sourceIdentityCommandRequiresAcknowledgement(request.rows)&&(!sourceIdentityCheck||sourceIdentityCheck.mode!==(request.dryRun?'preview':'apply')))throw new ApiClientError('Source identity validation or capture could not be confirmed. Check Import History before retrying.',{status:503});
    const log = raw.log && typeof raw.log === 'object' ? raw.log as Record<string, unknown> : undefined;
    return {
      sourceIdentityCheck,captureWarnings:normalizeImportOvertimeWarnings(raw.captureWarnings),submissionTiming:normalizeImportSubmissionTiming(raw.submissionTiming),
      status: raw.status as ImportExportLog['status'],
      totalRows: Number(raw.totalRows ?? request.totalRows),
      validRows: Number(raw.validRows ?? 0),
      errorRows: Number(raw.errorRows ?? 0),
      errors: Array.isArray(raw.errors) ? raw.errors as ImportApplyError[] : [],
      log: log ? normalizeImportExportLog(log) : undefined,
      schemaVersion: typeof log?.schema_version === 'string' ? log.schema_version : '',
      dryRun: log?.dry_run === true,
    };
  },
  applyAllocationImport: async (fileName: string, rows: CsvImportRow[], clientErrors: ImportApplyError[] = [], totalRows = rows.length, expectedScope?: OrganizationScope | null): Promise<ImportApplyResult | null> => {
    if (!(await checkBackend())) return null;
    assertExpectedImportScope(expectedScope);
    const raw = await api.post<Record<string, unknown>>('/api/imports/allocations/apply', {
      fileName,
      rows,
      totalRows,
      clientErrors,
    });
    return {
      ...(raw.assignmentPolicyWarnings===undefined?{}:{assignmentPolicyWarnings:readOverlapImportWarnings(raw.assignmentPolicyWarnings)}),
      status: raw.status as ImportExportLog['status'],
      totalRows: Number(raw.totalRows ?? rows.length),
      validRows: Number(raw.validRows ?? 0),
      errorRows: Number(raw.errorRows ?? 0),
      errors: Array.isArray(raw.errors) ? raw.errors as ImportApplyError[] : [],
      log: raw.log && typeof raw.log === 'object' ? normalizeImportExportLog(raw.log as Record<string, unknown>) : undefined,
    };
  },
  applyTimesheetImport: async (fileName: string, rows: Array<Record<string,unknown>>, clientErrors: ImportApplyError[] = [], totalRows = rows.length, expectedScope?: OrganizationScope | null): Promise<ImportApplyResult | null> => {
    if (!(await checkBackend())) return null;
    assertExpectedImportScope(expectedScope);
    const raw = await api.post<Record<string, unknown>>('/api/imports/timesheets/apply', {
      fileName,
      rows,
      totalRows,
      clientErrors,
    });
    const sourceIdentityCheck=readSourceIdentityCheck(raw.sourceIdentityCheck);
    if(sourceIdentityCommandRequiresAcknowledgement(rows)&&(!sourceIdentityCheck||sourceIdentityCheck.mode!=='apply'))throw new ApiClientError('Source identity capture could not be confirmed. Check Import History before retrying.',{status:503});
    return {
      sourceIdentityCheck,captureWarnings:normalizeImportOvertimeWarnings(raw.captureWarnings),submissionTiming:normalizeImportSubmissionTiming(raw.submissionTiming),
      status: raw.status as ImportExportLog['status'],
      totalRows: Number(raw.totalRows ?? rows.length),
      validRows: Number(raw.validRows ?? 0),
      errorRows: Number(raw.errorRows ?? 0),
      errors: Array.isArray(raw.errors) ? raw.errors as ImportApplyError[] : [],
      log: raw.log && typeof raw.log === 'object' ? normalizeImportExportLog(raw.log as Record<string, unknown>) : undefined,
    };
  },
  resetUserPassword: async (identifier: string, newPassword?: string): Promise<{ temporaryPassword?: string; mustChangePassword: boolean } | null> => {
    if (await checkBackend()) {
      const raw = await api.post<Record<string, unknown>>(`/api/users/${encodeURIComponent(identifier)}/password-reset`, {
        newPassword,
        mustChangePassword: true,
      });
      return {
        temporaryPassword: raw.temporaryPassword ? String(raw.temporaryPassword) : undefined,
        mustChangePassword: Boolean(raw.mustChangePassword),
      };
    }
    DataStorage.ensureUserAccounts();
    const accounts = DataStorage.get<UserAccount[]>(STORAGE_KEYS.USER_ACCOUNTS, []);
    const lookup = identifier.trim().toLowerCase();
    const index = accounts.findIndex(account =>
      account.id === identifier ||
      account.employeeRecordId === identifier ||
      account.userName.toLowerCase() === lookup ||
      account.employeeId.toLowerCase() === lookup ||
      account.email.toLowerCase() === lookup
    );
    if (index < 0) return null;
    const temporaryPassword = newPassword || generateTemporaryPassword();
    const nextHash = `sha256:${await sha256(temporaryPassword)}`;
    accounts[index] = { ...accounts[index], passwordHash: nextHash, mustChangePassword: true };
    DataStorage.set(STORAGE_KEYS.USER_ACCOUNTS, accounts);
    const u = actor();
    DataStorage.logAction(u.id, u.name, u.role, 'Reset Password', 'Admin', `Reset password for ${accounts[index].displayName}`, { entityType: 'User', entityId: accounts[index].id });
    return { temporaryPassword: newPassword ? undefined : temporaryPassword, mustChangePassword: true };
  },
  getPermissionConfig: async (context = capturePermissionContext()): Promise<PermissionConfig> => {
    if (await checkBackend()) {
      const raw = await permissionRequest<Record<string, unknown>>(context, 'GET', 'config');
      if (!Array.isArray(raw.role_permissions ?? raw.rolePermissions) ||
          !Array.isArray(raw.user_grants ?? raw.userGrants) || !Array.isArray(raw.users)) {
        throw new Error('Permission settings could not be read.');
      }
      return normalizePermissionConfig(raw);
    }
    requireLocalPermissionManager(context);
    DataStorage.ensureUserAccounts();
    const rolePermissions = DataStorage.get<RolePermissionSetting[]>(
      STORAGE_KEYS.PERMISSION_ROLE_SETTINGS,
      buildDefaultRolePermissionSettings()
    );
    const accounts = DataStorage.get<UserAccount[]>(STORAGE_KEYS.USER_ACCOUNTS, []);
    return {
      permissions: PERMISSION_DEFINITIONS,
      rolePermissions,
      userGrants: DataStorage.get<UserPermissionGrant[]>(STORAGE_KEYS.PERMISSION_USER_GRANTS, []),
      users: accounts.map(account => ({
        id: account.employeeRecordId,
        employeeRecordId: account.employeeRecordId,
        employeeId: account.employeeId,
        userName: account.userName,
        displayName: account.displayName,
        email: account.email,
        roles: account.roles,
        status: account.status,
      })),
    };
  },
  getPermissionPreview: async (userId: string, role: UserRole, registry: readonly PermissionKey[] | undefined, context = capturePermissionContext()): Promise<PermissionKey[]> => {
    if (await checkBackend()) {
      return requestPermissionPreview(context, userId, role, registry);
    }
    requireLocalPermissionManager(context);
    const {users, rolePermissions, userGrants} = await adminService.getPermissionConfig();
    const user = users.find(account => account.id === userId && account.status === 'Active' && account.roles.includes(role));
    if (!user) throw new Error('The account or assigned role is unavailable.');
    const roleKeys = rolePermissions.filter(setting => setting.roleName === role && setting.enabled).map(setting => setting.permissionKey);
    const grantKeys = userGrants.filter(grant => grant.userId === userId).map(grant => grant.permissionKey);
    return [...new Set([...roleKeys, ...grantKeys])].filter(key => key !== 'permissions.manage' || role === 'Admin');
  },
  setRolePermission: async (roleName: RolePermissionSetting['roleName'], permissionKey: PermissionKey, enabled: boolean, context = capturePermissionContext()): Promise<RolePermissionSetting> => {
    if (await checkBackend()) {
      const saved = await permissionRequest<Record<string, unknown>>(context, 'PATCH', 'roles/' + roleName, { permissionKey, enabled });
      if (saved.role_name !== roleName || saved.permission_key !== permissionKey || saved.enabled !== enabled) {
        throw new Error('The permission change receipt could not be verified.');
      }
      return {roleName, permissionKey, enabled, updatedAt: typeof saved.updated_at === 'string' ? saved.updated_at : undefined};
    }
    requireLocalPermissionManager(context);
    const permission = PERMISSION_DEFINITIONS.find(item => item.key === permissionKey);
    if (permissionKey === 'audit.deployment.view' && enabled) {
      throw new Error('Deployment audit access can be granted only to individual users.');
    }
    if (permissionKey === 'audit.organization.view' && enabled) {
      throw new Error('Organization audit access must be designated for a specific organization.');
    }
    if (permission?.protected && roleName !== 'Admin') {
      throw new Error('Protected permissions can be assigned only to Admin.');
    }
    if (permissionKey === 'permissions.manage' && roleName === 'Admin' && !enabled) {
      throw new Error('Admin permission management cannot be disabled.');
    }
    const settings = DataStorage.get<RolePermissionSetting[]>(STORAGE_KEYS.PERMISSION_ROLE_SETTINGS, buildDefaultRolePermissionSettings());
    const updated = {roleName, permissionKey, enabled, updatedAt: new Date().toISOString()};
    const others = settings.filter(item => item.roleName !== roleName || item.permissionKey !== permissionKey);
    DataStorage.set(STORAGE_KEYS.PERMISSION_ROLE_SETTINGS, [...others, updated]);
    const u = actor();
    DataStorage.logAction(u.id, u.name, u.role, 'Update Role Permission', 'Permissions', `${enabled ? 'Enabled' : 'Disabled'} ${permissionKey} for ${roleName}`, { entityType: 'RolePermission', entityId: `${roleName}:${permissionKey}` });
    if (authService.getCurrentUser()?.role === roleName) {
      await authService.refreshSession();
    }
    return updated;
  },
  grantUserPermission: async (userId: string, permissionKey: PermissionKey, context = capturePermissionContext()): Promise<UserPermissionGrant> => {
    if (await checkBackend()) {
      const raw = await permissionRequest<Record<string, unknown>>(context, 'POST', 'user-grants', { userId, permissionKey });
      if (typeof raw.id !== 'string' || !raw.id || raw.user_id !== userId || raw.permission_key !== permissionKey) {
        throw new Error('The user grant receipt could not be verified.');
      }
      return normalizePermissionConfig({ user_grants: [raw] }).userGrants[0];
    }
    requireLocalPermissionManager(context);
    const accounts = DataStorage.get<UserAccount[]>(STORAGE_KEYS.USER_ACCOUNTS, []);
    const account = accounts.find(item => item.employeeRecordId === userId || item.id === userId);
    const permission = PERMISSION_DEFINITIONS.find(item => item.key === permissionKey);
    if (!account) throw new Error('User was not found.');
    if (permissionKey === 'audit.deployment.view'
        && (account.status !== 'Active' || account.roles.length === 0
          || authService.getCurrentUser()?.id === account.employeeRecordId)) {
      throw new Error('Deployment audit access requires a different active user with an assigned role.');
    }
    if (permissionKey === 'audit.organization.view') {
      throw new Error('Organization audit access must be designated for a specific organization.');
    }
    if (permission?.protected && permissionKey !== 'audit.deployment.view' && !account.roles.includes('Admin')) {
      throw new Error('Protected permissions can be granted only to Admin users.');
    }
    const grants = DataStorage.get<UserPermissionGrant[]>(STORAGE_KEYS.PERMISSION_USER_GRANTS, []);
    const existing = grants.find(item => item.userId === account.employeeRecordId && item.permissionKey === permissionKey);
    if (existing) return existing;
    const u = actor();
    const grant: UserPermissionGrant = {
      id: crypto.randomUUID(),
      userId: account.employeeRecordId,
      employeeId: account.employeeId,
      userName: account.userName,
      displayName: account.displayName,
      permissionKey,
      grantedBy: u.name,
      createdAt: new Date().toISOString(),
    };
    DataStorage.set(STORAGE_KEYS.PERMISSION_USER_GRANTS, [grant, ...grants]);
    DataStorage.logAction(u.id, u.name, u.role, 'Grant User Permission', 'Permissions', `Granted ${permissionKey} to ${account.displayName}`, { entityType: 'UserPermissionGrant', entityId: grant.id });
    if (authService.getCurrentUser()?.id === account.employeeRecordId) {
      await authService.refreshSession();
    }
    return grant;
  },
  deleteUserPermissionGrant: async (grantId: string, context = capturePermissionContext()): Promise<void> => {
    if (await checkBackend()) {
      const receipt = await permissionRequest<{status?: string}>(context, 'DELETE', 'user-grants/' + encodeURIComponent(grantId));
      if (receipt.status !== 'ok') throw new Error('The grant removal receipt could not be verified.');
      return;
    }
    requireLocalPermissionManager(context);
    const grants = DataStorage.get<UserPermissionGrant[]>(STORAGE_KEYS.PERMISSION_USER_GRANTS, []);
    const grant = grants.find(item => item.id === grantId);
    DataStorage.set(STORAGE_KEYS.PERMISSION_USER_GRANTS, grants.filter(item => item.id !== grantId));
    if (grant) {
      const u = actor();
      DataStorage.logAction(u.id, u.name, u.role, 'Revoke User Permission', 'Permissions', `Revoked ${grant.permissionKey} from ${grant.displayName || grant.userName || grant.userId}`, { entityType: 'UserPermissionGrant', entityId: grant.id });
      if (authService.getCurrentUser()?.id === grant.userId) {
        await authService.refreshSession();
      }
    }
  },
  getOrganizationAuditGrantConfig: async (context = capturePermissionContext()): Promise<OrganizationAuditGrantConfig> => {
    const raw = await permissionRequest<Record<string, unknown>>(context, 'GET', 'organization-audit-grants');
    if (!context.scope || raw.organizationId !== context.scope.organizationId ||
        !Array.isArray(raw.eligibleUsers) || !Array.isArray(raw.grants) ||
        raw.eligibleUsers.some(row => typeof row?.id !== 'string' || !row.id) ||
        raw.grants.some(row => row?.organization_id !== raw.organizationId || !row.id || !row.user_id)) {
      throw new Error('Organization audit access could not be verified for this scope.');
    }
    const eligibleUsers = raw.eligibleUsers as Record<string, unknown>[];
    const grants = raw.grants as Record<string, unknown>[];
    return {
      organizationId: String(raw.organizationId || ''),
      eligibleUsers: eligibleUsers.map(row => ({
        id: String(row.id),
        userName: String(row.username || ''),
        employeeId: row.employee_id == null ? null : String(row.employee_id),
        displayName: String(row.display_name || row.username || ''),
        roles: Array.isArray(row.roles) ? row.roles.map(String) : [],
      })),
      grants: grants.map(row => ({
        id: String(row.id),
        organizationId: String(row.organization_id),
        userId: String(row.user_id),
        grantedBy: row.granted_by == null ? null : String(row.granted_by),
        grantedByActiveRole: String(row.granted_by_active_role || ''),
        createdAt: String(row.created_at),
        userName: String(row.username || ''),
        employeeId: row.employee_id == null ? null : String(row.employee_id),
        displayName: String(row.display_name || row.username || ''),
      })),
    };
  },
  grantOrganizationAuditAccess: async (userId: string, context = capturePermissionContext()): Promise<OrganizationAuditGrant> => {
    const row = await permissionRequest<Record<string, unknown>>(context, 'POST', 'organization-audit-grants', {userId});
    if (!context.scope || row.organization_id !== context.scope.organizationId || row.user_id !== userId ||
        typeof row.id !== 'string' || !row.id) throw new Error('The organization audit grant could not be verified.');
    return {
      id: String(row.id),
      organizationId: String(row.organization_id),
      userId: String(row.user_id),
      grantedBy: row.granted_by == null ? null : String(row.granted_by),
      grantedByActiveRole: String(row.granted_by_active_role || ''),
      createdAt: String(row.created_at),
      userName: '',
      displayName: '',
    };
  },
  revokeOrganizationAuditAccess: async (grantId: string, context = capturePermissionContext()): Promise<void> => {
    const receipt = await permissionRequest<{status?: string}>(context, 'DELETE', 'organization-audit-grants/' + encodeURIComponent(grantId));
    if (receipt.status !== 'ok') throw new Error('The organization audit revocation could not be verified.');
  },
  getSettings: async (context?: PermissionContext): Promise<SystemSettings> => {
    if (await checkBackend()) {
      if (context) {
        const rows = await administrationRequest<Array<{key: string; value: unknown}>>(context, 'GET', '/api/settings');
        if (!rulesFromRows(rows)) throw new Error('Business rules could not be verified.');
        return normalizeSettings(rows);
      }
      const raw = await api.get<Array<{ key: string; value: unknown }>>('/api/settings');
      return normalizeSettings(raw);
    }
    return DataStorage.get<SystemSettings>(STORAGE_KEYS.SETTINGS, {
      utilizationThresholdHigh: 100, utilizationThresholdLow: 80,
      benchThreshold: 20, expectedWeeklyHours: 40,
      timesheetPolicyMaxHours: 40, blockOverAllocation: false,
      demoSubmissionMode: false, currency: 'GBP',
    });
  },
  saveSettings: async (settings: SystemSettings, baseline: SystemSettings, context: PermissionContext): Promise<SystemSettings> => {
    const changes = businessRules.parse(settings);
    const expected = businessRules.parse(baseline);
    if (await checkBackend()) {
      const rows = await administrationRequest<Array<{key: string; value: unknown}>>(
        context, 'POST', '/api/settings', {expected, changes},
      );
      if (!sameRules(rulesFromRows(rows, true), changes)) throw new Error('Business rule receipt could not be verified.');
      return normalizeSettings(rows);
    }
    const current = await adminService.getSettings(context);
    if (!context.isCurrent() || !hasPermission(authService.getCurrentUser(), 'settings.manage')) {
      throw new ApiClientError('Settings access changed.', {status: 403});
    }
    if (!sameRules(current, expected)) throw new ApiClientError('Business rules changed.', {status: 409});
    const saved = {...current, ...changes};
    DataStorage.set(STORAGE_KEYS.SETTINGS, saved);
    DataStorage.recalculateUtilization();
    return saved;
  },
  getCountryDirectors: async (): Promise<CountryDirector[]> => {
    if (await checkBackend()) {
      const raw = await api.get<Record<string, unknown>[]>('/api/country-directors');
      return raw.map(normalizeCountryDirector);
    }
    return DataStorage.get<CountryDirector[]>(STORAGE_KEYS.CDS, []);
  },
  saveCountryDirector: async (director: CountryDirector): Promise<void> => {
    if (await checkBackend()) {
      await api.post('/api/country-directors', director);
      return;
    }
    const list = DataStorage.get<CountryDirector[]>(STORAGE_KEYS.CDS, []);
    const idx = list.findIndex(d => d.id === director.id);
    const previous = idx >= 0 ? list[idx] : undefined;
    if (idx >= 0) list[idx] = director; else list.push(director);
    DataStorage.set(STORAGE_KEYS.CDS, list);
    const user = authService.getCurrentUser();
    DataStorage.logAction(
      user?.id || 'system',
      user?.name || 'System',
      user?.role || 'Admin',
      idx >= 0 ? `Update ${productConfig.terminology.regionalOwner}` : `Create ${productConfig.terminology.regionalOwner}`,
      `${productConfig.terminology.regionalOwner}`,
      `${idx >= 0 ? 'Updated' : 'Created'} ${productConfig.terminology.regionalOwner} ${director.name}`,
      { entityType: 'CountryDirector', entityId: director.id, oldValue: previous, newValue: director }
    );
  },
  deleteCountryDirector: async (id: string): Promise<boolean> => {
    if (await checkBackend()) {
      await api.delete(`/api/country-directors/${id}`);
      return true;
    }
    const list = DataStorage.get<CountryDirector[]>(STORAGE_KEYS.CDS, []);
    const director = list.find(d => d.id === id);
    const employees = DataStorage.get<Employee[]>(STORAGE_KEYS.EMPLOYEES, []);
    const clients = DataStorage.get<Client[]>(STORAGE_KEYS.CLIENTS, []);
    const employeeCount = employees.filter(employee =>
      employee.primaryCountryDirectorId === id || employee.mappedCountryDirectorIds.includes(id)
    ).length;
    const clientCount = clients.filter(client => client.countryDirectorIds.includes(id)).length;
    const user = authService.getCurrentUser();
    if (employeeCount > 0 || clientCount > 0) {
      DataStorage.logAction(
        user?.id || 'system',
        user?.name || 'System',
        user?.role || 'Admin',
        'Delete Blocked',
        `${productConfig.terminology.regionalOwner}`,
        `Blocked deletion of ${director?.name || id}; scope mappings still exist`,
        {
          entityType: 'CountryDirector',
          entityId: id,
          oldValue: director,
          reason: `${employeeCount} employee mapping(s), ${clientCount} client mapping(s)`,
        }
      );
      return false;
    }
    DataStorage.set(STORAGE_KEYS.CDS, list.filter(d => d.id !== id));
    DataStorage.logAction(
      user?.id || 'system',
      user?.name || 'System',
      user?.role || 'Admin',
      `Delete ${productConfig.terminology.regionalOwner}`,
      `${productConfig.terminology.regionalOwner}`,
      `Deleted ${productConfig.terminology.regionalOwner} ${director?.name || id}`,
      { entityType: 'CountryDirector', entityId: id, oldValue: director }
    );
    return true;
  },
  getRoleDefinitions: async (): Promise<RoleDefinition[]> => {
    if (await checkBackend()) {
      const raw = await api.get<Record<string, unknown>[]>('/api/role-definitions');
      return raw.map(normalizeRoleDefinition);
    }
    return DataStorage.get<RoleDefinition[]>(STORAGE_KEYS.ROLE_DEFINITIONS, []).filter(r => r.active !== false);
  },
  saveRoleDefinition: async (role: RoleDefinition): Promise<void> => {
    if (await checkBackend()) {
      await api.post('/api/role-definitions', { id: role.id, name: role.name, department: role.department, description: role.description, active: role.active });
      return;
    }
    const list = DataStorage.get<RoleDefinition[]>(STORAGE_KEYS.ROLE_DEFINITIONS, []);
    const idx = list.findIndex(r => r.id === role.id);
    if (idx >= 0) list[idx] = role; else list.push(role);
    DataStorage.set(STORAGE_KEYS.ROLE_DEFINITIONS, list);
  },
  deleteRoleDefinition: async (id: string): Promise<boolean> => {
    if (await checkBackend()) {
      await api.delete(`/api/role-definitions/${id}`);
      return true;
    }
    const list = DataStorage.get<RoleDefinition[]>(STORAGE_KEYS.ROLE_DEFINITIONS, []);
    DataStorage.set(STORAGE_KEYS.ROLE_DEFINITIONS, list.map(r => r.id === id ? { ...r, active: false } : r));
    return true;
  },
  getDepartments: async (): Promise<CatalogItem[]> => {
    if (await checkBackend()) {
      const raw = await api.get<Record<string, unknown>[]>('/api/catalogs/departments');
      return raw.map(normalizeCatalogItem);
    }
    return DataStorage.get<CatalogItem[]>(STORAGE_KEYS.DEPARTMENT_CATALOG, []).filter(i => i.active !== false);
  },
  saveDepartment: async (item: CatalogItem): Promise<void> => {
    if (await checkBackend()) { await api.post('/api/catalogs/departments', { id: item.id, name: item.name, active: item.active }); return; }
    const list = DataStorage.get<CatalogItem[]>(STORAGE_KEYS.DEPARTMENT_CATALOG, []);
    const idx = list.findIndex(d => d.id === item.id);
    if (idx >= 0) list[idx] = item; else list.push(item);
    DataStorage.set(STORAGE_KEYS.DEPARTMENT_CATALOG, list);
  },
  deleteDepartment: async (id: string): Promise<boolean> => {
    if (await checkBackend()) { await api.delete(`/api/catalogs/departments/${id}`); return true; }
    const list = DataStorage.get<CatalogItem[]>(STORAGE_KEYS.DEPARTMENT_CATALOG, []);
    const item = list.find(d => d.id === id);
    if (!item) return false;
    const empsUsing = DataStorage.get<Employee[]>(STORAGE_KEYS.EMPLOYEES, []).filter(e => e.department === item.name);
    if (empsUsing.length > 0) return false;
    DataStorage.set(STORAGE_KEYS.DEPARTMENT_CATALOG, list.map(d => d.id === id ? { ...d, active: false } : d));
    return true;
  },
  getCountries: async (): Promise<CatalogItem[]> => {
    if (await checkBackend()) {
      const raw = await api.get<Record<string, unknown>[]>('/api/catalogs/countries');
      return raw.map(normalizeCatalogItem);
    }
    return DataStorage.get<CatalogItem[]>(STORAGE_KEYS.COUNTRY_CATALOG, []).filter(i => i.active !== false);
  },
  saveCountry: async (item: CatalogItem): Promise<void> => {
    if (await checkBackend()) { await api.post('/api/catalogs/countries', { id: item.id, name: item.name, active: item.active }); return; }
    const list = DataStorage.get<CatalogItem[]>(STORAGE_KEYS.COUNTRY_CATALOG, []);
    const idx = list.findIndex(c => c.id === item.id);
    if (idx >= 0) list[idx] = item; else list.push(item);
    DataStorage.set(STORAGE_KEYS.COUNTRY_CATALOG, list);
  },
  deleteCountry: async (id: string): Promise<boolean> => {
    if (await checkBackend()) { await api.delete(`/api/catalogs/countries/${id}`); return true; }
    const list = DataStorage.get<CatalogItem[]>(STORAGE_KEYS.COUNTRY_CATALOG, []);
    const item = list.find(c => c.id === id);
    if (!item) return false;
    const used = DataStorage.get<Employee[]>(STORAGE_KEYS.EMPLOYEES, []).filter(e => e.country === item.name);
    if (used.length > 0) return false;
    DataStorage.set(STORAGE_KEYS.COUNTRY_CATALOG, list.map(c => c.id === id ? { ...c, active: false } : c));
    return true;
  },
  getIndustries: async (): Promise<CatalogItem[]> => {
    if (await checkBackend()) {
      const raw = await api.get<Record<string, unknown>[]>('/api/catalogs/industries');
      return raw.map(normalizeCatalogItem);
    }
    return DataStorage.get<CatalogItem[]>(STORAGE_KEYS.INDUSTRY_CATALOG, []).filter(i => i.active !== false);
  },
  saveIndustry: async (item: CatalogItem): Promise<void> => {
    if (await checkBackend()) { await api.post('/api/catalogs/industries', { id: item.id, name: item.name, active: item.active }); return; }
    const list = DataStorage.get<CatalogItem[]>(STORAGE_KEYS.INDUSTRY_CATALOG, []);
    const idx = list.findIndex(i => i.id === item.id);
    if (idx >= 0) list[idx] = item; else list.push(item);
    DataStorage.set(STORAGE_KEYS.INDUSTRY_CATALOG, list);
  },
  deleteIndustry: async (id: string): Promise<boolean> => {
    if (await checkBackend()) { await api.delete(`/api/catalogs/industries/${id}`); return true; }
    const list = DataStorage.get<CatalogItem[]>(STORAGE_KEYS.INDUSTRY_CATALOG, []);
    const item = list.find(i => i.id === id);
    if (!item) return false;
    const used = DataStorage.get<Client[]>(STORAGE_KEYS.CLIENTS, []).filter(c => c.industry === item.name);
    if (used.length > 0) return false;
    DataStorage.set(STORAGE_KEYS.INDUSTRY_CATALOG, list.map(i => i.id === id ? { ...i, active: false } : i));
    return true;
  },
  resetDemoData: () => { DataStorage.resetDemoData(); },
  logAction: async (action: string, module: string, details: string): Promise<void> => {
    if (await checkBackend()) {
      await api.post('/api/audit-events', {
        action,
        module,
        details,
      }).catch(() => {});
      return;
    }
    const s = authService.getCurrentUser();
    DataStorage.logAction(s?.id || 'sys', s?.name || 'System', s?.role || 'Admin', action, module, details);
  },
  exportDataQuality: async (issueType: string, context: RateContext) => {
    if (!isRateContextCurrent(context)) throw new Error('Report expired');
    const result = await api.requestWithContext<{
      fileName: string; generatedAt: string; issueCount: number; sha256: string; csv: string;
    }>('POST', '/api/reports/data-quality/export', issueType ? {issueType} : {}, context);
    if (typeof result.generatedAt !== 'string' || !Number.isFinite(Date.parse(result.generatedAt))
      || !/^data-quality-report-\d{4}-\d{2}-\d{2}\.csv$/.test(result.fileName)
      || result.fileName !== 'data-quality-report-' + result.generatedAt.slice(0, 10) + '.csv'
      || !Number.isSafeInteger(result.issueCount) || result.issueCount < 0
      || typeof result.csv !== 'string' || !result.csv || await sha256(result.csv) !== result.sha256
      || !isRateContextCurrent(context)) throw new Error('Invalid or expired Data Quality export');
    return result;
  },
  getDataQualityReport: async (): Promise<DataQualityReport> => {
    if (await checkBackend()) {
      return normalizeDataQualityReport(await api.get<Record<string, unknown>>('/api/reports/data-quality'));
    }
    return buildLocalDataQualityReport();
  },
};

const buildLocalDataQualityReport = async (): Promise<DataQualityReport> => {
  const linkedTeamsEmployeeIds = getLocalLinkedTeamsEmployeeIds();
  const [employees, projects, allocations] = await Promise.all([
    employeeService.getAll(),
    projectService.getAll(),
    allocationService.getAll(),
  ]);
  const projectsById = new Map(projects.map(project => [project.id, project]));
  const issues = [
    ...employees
      .filter(employee => employee.status === 'Active' && !employee.reportingManagerId)
      .map(employee => ({
        entityType: 'Employee',
        entityId: employee.id,
        entity: employee.name,
        issueType: 'Missing reporting manager',
        owner: employee.email || employee.employeeId,
        impact: 'Approval routing and team views may be unreliable.',
        suggestedAction: 'Confirm whether this person should have a manager. If so, assign the approved manager.',
      })),
    ...employees
      .filter(employee => employee.status === 'Active' && (!employee.standardWeeklyHours || !employee.capacityType || !employee.contractType))
      .map(employee => ({
        entityType: 'Employee',
        entityId: employee.id,
        entity: employee.name,
        issueType: 'Missing capacity profile',
        owner: employee.email || employee.employeeId,
        impact: 'Availability and utilization handover checks cannot be fully trusted.',
        suggestedAction: 'Set standard weekly hours, capacity type, and contract type.',
      })),
    ...employees
      .filter(employee => employee.status === 'Active' && !linkedTeamsEmployeeIds.has(employee.id))
      .map(employee => ({
        entityType: 'Employee',
        entityId: employee.id,
        entity: employee.name,
        issueType: 'Missing Teams identity link',
        owner: employee.email || employee.employeeId,
        impact: 'Future Teams approvals and reminders cannot target this user.',
        suggestedAction: 'If Teams delivery is required, verify the Teams link. Check sign-in separately.',
      })),
    ...employees
      .filter(employee => employee.email.endsWith('.demo') || employee.email.includes('@example.test'))
      .map(employee => ({
        entityType: 'Employee',
        entityId: employee.id,
        entity: employee.name,
        issueType: 'Demo data remnant',
        owner: employee.email || employee.employeeId,
        impact: 'Production handover may still contain seeded demo records.',
        suggestedAction: 'Confirm whether this is a test record. Review access and ownership before production handover.',
      })),
    ...allocations
      .filter(allocation => {
        const project = projectsById.get(allocation.projectId);
        return project && (allocation.startDate < project.startDate || allocation.endDate > project.endDate);
      })
      .map(allocation => ({
        entityType: 'Allocation',
        entityId: allocation.id,
        entity: allocation.projectName,
        issueType: 'Allocation outside project timeline',
        owner: allocation.employeeId,
        impact: 'Planned and forecast utilization can be incorrect for this assignment.',
        suggestedAction: 'Adjust allocation dates to fit within the project start and end dates.',
      })),
  ];
  const byType = issues.reduce<Record<string, number>>((acc, issue) => {
    acc[issue.issueType] = (acc[issue.issueType] || 0) + 1;
    return acc;
  }, {});
  const denominator = Math.max(employees.length * 4, 1);
  return {
    score: Math.max(0, Math.round(((denominator - issues.length) / denominator) * 100)),
    totalRecords: employees.length,
    issueCount: issues.length,
    byType,
    issues,
    generatedAt: new Date().toISOString(),
  };
};

const buildLocalUtilizationReport = async (mode: UtilizationReportMode, months = 3): Promise<UtilizationReport> => {
  const [employees, allocations, projects, timesheets, settings] = await Promise.all([
    employeeService.getAll(),
    allocationService.getAll(),
    projectService.getAll(),
    timesheetService.getAll(),
    adminService.getSettings(),
  ]);
  const sourceDate = todayIso();
  const targetDate = new Date(`${sourceDate}T00:00:00Z`);
  if (mode === 'forecast') targetDate.setUTCMonth(targetDate.getUTCMonth() + months);
  const asOfDate = targetDate.toISOString().slice(0, 10);
  const includeProposed = mode === 'forecast';
  const approved = timesheets.filter(sheet => sheet.status === 'Approved' && sheet.weekEnding.slice(0, 10) <= sourceDate);
  const latestByWorker = new Map(approved.sort((a, b) => a.weekEnding.localeCompare(b.weekEnding)).map(sheet => [sheet.employeeId, sheet]));
  const rows = getUtilizationEligibleEmployees(employees, allocations, projects, asOfDate, includeProposed).map(employee => ({
    latestApprovedWeek: latestByWorker.get(employee.id)?.weekEnding.slice(0, 10) ?? null,
    ...employee,
    plannedUtilization: getAllocationLoad(employee.id, allocations, projects, asOfDate, asOfDate, includeProposed),
    actualUtilization: settings.expectedWeeklyHours > 0 ? roundMetric((latestByWorker.get(employee.id)?.billableHours ?? 0) * 100 / settings.expectedWeeklyHours) : 0,
    activeProjectCount: countAssignedProjects(getActiveAllocationsForEmployee(employee.id, allocations, projects, asOfDate, asOfDate, includeProposed)),
  }));
  const measured = rows.filter(row => row.latestApprovedWeek && settings.expectedWeeklyHours > 0);
  return {
    mode,
    asOfDate,
    sourceDate,
    forecastMonths: mode === 'forecast' ? months : null,
    expectedWeeklyHours: settings.expectedWeeklyHours,
    localDemo: true,
    thresholds: {
      high: settings.utilizationThresholdHigh,
      low: settings.utilizationThresholdLow,
      bench: settings.benchThreshold,
    },
    summary: {
      rows: rows.length,
      averagePlanned: rows.length ? Number((rows.reduce((sum, row) => sum + row.plannedUtilization, 0) / rows.length).toFixed(1)) : 0,
      actualWorkerCount: measured.length,
      actualBelowThreshold: measured.filter(row => row.actualUtilization < settings.utilizationThresholdLow || row.actualUtilization <= settings.benchThreshold).length,
      averageActual: measured.length ? roundMetric(measured.reduce((sum, row) => sum + row.actualUtilization, 0) / measured.length) : null,
      overloaded: rows.filter(row => row.plannedUtilization > settings.utilizationThresholdHigh).length,
      underutilized: rows.filter(row => row.plannedUtilization < settings.utilizationThresholdLow && row.plannedUtilization > settings.benchThreshold).length,
      bench: rows.filter(row => row.plannedUtilization <= settings.benchThreshold).length,
    },
    rows,
  };
};

const getBackendUtilizationReport = async (path: string): Promise<UtilizationReport | null> => {
  if (!(await checkBackend())) return null;
  const raw = await api.get<Record<string, unknown>>(path);
  return normalizeUtilizationReport(raw);
};

type PlannedUtilizationSelection = {date:string; expectedToken:string; workerIds:string[]};
type WeeklyUtilizationSelection = {date:string; expectedWeeklyToken:string};
export type ActualWorklogFilters = {sourceDate:string;month:string;status:'Consolidated'|'Approved Only'|'Pending Review'}
  & ({mode:'global'} | {mode:'visible';search:string});
export type ForecastUtilizationFilters = {
  sourceDate:string; horizonMonths:number; department:string|null; search:string;
};
type ScopedCsvExportResponse = {
  fileName:string; formatVersion:string; sourceDate:string; generatedAt:string; recordCount:number; sha256:string; csv:string;
};

const catalogReports = {
  'employee-directory': {label:'Employee Master', file:/^(?:[\p{L}\p{N}_-]+-)?employees\.csv$/u},
  'client-master': {label:'Client Master', file:/^(?:[\p{L}\p{N}_-]+-)?clients\.csv$/u},
  'project-master': {label:'Project Master', file:/^(?:[\p{L}\p{N}_-]+-)?projects\.csv$/u},
  'worklog-audit': {label:'Worklog Audit', file:/^(?:[\p{L}\p{N}_-]+-)?timesheets\.csv$/u},
  'allocation-matrix': {label:'Allocation Matrix', file:/^(?:[\p{L}\p{N}_-]+-)?allocations\.csv$/u},
};

export type CatalogReport = keyof typeof catalogReports;

export const exportCatalogReport = async (resource: CatalogReport, context: ApiRequestContext) => {
  const {label,file} = catalogReports[resource];
  const result = await api.requestWithContext<ScopedCsvExportResponse>('POST', '/api/reports/' + resource + '/export', {}, context);
  if (result?.formatVersion !== 'workos.' + resource + '/1'
    || !file.test(result.fileName)
    || !/^\d{4}-\d{2}-\d{2}$/.test(result.sourceDate)
    || !Number.isFinite(Date.parse(result.generatedAt))
    || !Number.isSafeInteger(result.recordCount) || result.recordCount < 0
    || typeof result.csv !== 'string' || (result.recordCount > 0) !== Boolean(result.csv)
    || !/^[a-f0-9]{64}$/.test(result.sha256) || await sha256(result.csv) !== result.sha256) {
    throw new ApiClientError(label + ' export could not be confirmed. Check export history before retrying.', {status:503});
  }
  return result;
};

export type OperationalRegister = 'employee-master' | 'project-registry' | 'allocation-control';
export type OperationalRegisterFilters = Record<string,string|null>;
export const exportOperationalRegister = async (
  register:OperationalRegister, date:string, filters:OperationalRegisterFilters,
  rowIds:string[], inspectedCsv:string, context:RateContext,
) => {
  const checksum = await sha256(inspectedCsv);
  const expectedDigest = await sha256(operationalRegisterTokenInput(register,date,filters,rowIds,checksum));
  if (!isRateContextCurrent(context)) return null;
  const result = await api.requestWithContext<ScopedCsvExportResponse>(
    'POST', '/api/reports/' + register + '/export', {date,filters,rowIds,expectedDigest}, context);
  if (!isRateContextCurrent(context)) return null;
  if (result?.formatVersion !== 'workos.' + register + '/1' || result.fileName !== operationalRegisterFilename(register)
    || result.sourceDate !== date || result.recordCount !== rowIds.length
    || !Number.isFinite(Date.parse(result.generatedAt)) || result.sha256 !== checksum || result.csv !== inspectedCsv) {
    throw new ApiClientError('Export response could not be confirmed.',{status:503});
  }
  return result;
};

const readUtilizationExport = async (
  resource: 'utilization-analysis' | 'planned-utilization',
  command: PlannedUtilizationSelection | WeeklyUtilizationSelection | null,
  context: ApiRequestContext,
) => {
  const result = await api.requestWithContext<ScopedCsvExportResponse>(
    'POST', `/api/reports/${resource}/export`, command ?? {}, context);
  const validFile = resource === 'planned-utilization'
    ? result?.fileName === 'planned-utilization-export.csv'
    : /^(?:[\p{L}\p{N}_-]+-)?utilization-report\.csv$/u.test(result?.fileName);
  if (result?.formatVersion !== `workos.${resource}/1`
    || !validFile || !/^\d{4}-\d{2}-\d{2}$/.test(result.sourceDate)
    || !Number.isFinite(Date.parse(result.generatedAt))
    || !Number.isSafeInteger(result.recordCount) || result.recordCount < 0
    || (command && (result.sourceDate !== command.date || ('workerIds' in command && result.recordCount !== command.workerIds.length)))
    || typeof result.csv !== 'string' || !result.csv || !/^[a-f0-9]{64}$/.test(result.sha256)
    || await sha256(result.csv) !== result.sha256) {
    throw new ApiClientError('Utilization export response is unavailable. Check export history before retrying.', {status:503});
  }
  return result;
};

export const utilizationReportService = {
  exportAnalysis: (context: ApiRequestContext) => readUtilizationExport('utilization-analysis', null, context),
  exportWeekly: async (command: WeeklyUtilizationSelection, expectedRows: number, context: RateContext) => {
    if (!isRateContextCurrent(context)) return null;
    const result = await readUtilizationExport('utilization-analysis', command, context);
    if (!isRateContextCurrent(context)) return null;
    if (result.recordCount !== expectedRows) {
      throw new ApiClientError('Weekly report count changed. Check export history before retrying.', {status:503});
    }
    return result;
  },
  exportPlanned: (command: PlannedUtilizationSelection, context: ApiRequestContext) =>
    readUtilizationExport('planned-utilization', command, context),
  exportActual: async (filters: ActualWorklogFilters, selection: {observation:string;csv:string;ids:unknown[]}, context: RateContext) => {
    const expectedDigest = await sha256(selection.observation);
    if (!isRateContextCurrent(context)) return null;
    const result = await api.requestWithContext<ScopedCsvExportResponse>(
      'POST', '/api/reports/actual-utilization/export', {...filters,expectedDigest}, context);
    if (!isRateContextCurrent(context)) return null;
    if (result?.formatVersion !== 'workos.actual-utilization/1'
      || result.fileName !== actualWorklogFilename(filters.mode) || result.sourceDate !== filters.sourceDate
      || result.recordCount !== selection.ids.length || result.csv !== selection.csv
      || !Number.isFinite(Date.parse(result.generatedAt)) || !/^[a-f0-9]{64}$/.test(result.sha256)) {
      throw new ApiClientError('Actual utilization export response is unavailable. Check export history before retrying.', {status:503});
    }
    return result;
  },
  exportForecast: async (filters: ForecastUtilizationFilters,
    selection: {observation:string; csv:string; ids:string[]}, context: RateContext) => {
    const [expectedDigest, checksum] = await Promise.all([sha256(selection.observation), sha256(selection.csv)]);
    if (!isRateContextCurrent(context)) return null;
    const result = await api.requestWithContext<ScopedCsvExportResponse>(
      'POST', '/api/reports/forecast-utilization/export', {...filters,expectedDigest}, context);
    if (!isRateContextCurrent(context)) return null;
    if (result?.formatVersion !== 'workos.forecast-utilization/1'
      || result.fileName !== forecastUtilizationFilename || result.sourceDate !== filters.sourceDate
      || result.recordCount !== selection.ids.length || result.csv !== selection.csv
      || !Number.isFinite(Date.parse(result.generatedAt)) || result.sha256 !== checksum) {
      throw new ApiClientError('Forecast export response is unavailable. Check export history before retrying.', {status:503});
    }
    return result;
  },
  getPlanned: async (): Promise<UtilizationReport> => {
    return (await getBackendUtilizationReport('/api/reports/planned-utilization'))
      ?? buildLocalUtilizationReport('planned');
  },
  getActual: async (): Promise<UtilizationReport> => {
    return (await getBackendUtilizationReport('/api/reports/actual-utilization'))
      ?? buildLocalUtilizationReport('actual');
  },
  getForecast: async (months = 3): Promise<UtilizationReport> => {
    return (await getBackendUtilizationReport(`/api/reports/forecast-utilization?months=${encodeURIComponent(String(months))}`))
      ?? buildLocalUtilizationReport('forecast', months);
  },
};

const dashboardReportPath = '/api/reports/dashboard';

async function fetchDashboardReport(context?: ApiRequestContext): Promise<DashboardReport | null> {
  if (!(await checkBackend())) return null;
  const report = context
    ? await api.requestWithContext<Record<string, unknown>>('GET', dashboardReportPath, undefined, context)
    : await api.get<Record<string, unknown>>(dashboardReportPath);
  return normalizeDashboardReport(report);
}

let pendingDashboardReport: { owner: string; request: ReturnType<typeof fetchDashboardReport> } | undefined;

export const dashboardService = {
  getKPIData: async () => [],
  getReport: () => {
    const user = authService.getCurrentUser();
    const scope = getOrganizationScope();
    if (!user || !scope) return fetchDashboardReport();

    const token = getToken();
    const owner = JSON.stringify([user.id, user.employeeId, user.role, user.permissionRole,
      [...getEffectivePermissions(user)].sort(), scope.organizationId, scope.legalEntityId, token]);
    if (pendingDashboardReport?.owner === owner) return pendingDashboardReport.request;

    const request = fetchDashboardReport({scope, token}).finally(() => {
      if (pendingDashboardReport?.request === request) pendingDashboardReport = undefined;
    });
    pendingDashboardReport = {owner, request};
    return request;
  },
  getWorkspace: async () => {
    const connected = await checkBackend();
    const common = Promise.all([
      employeeService.getDirectory(), projectService.getAll(), adminService.getCountryDirectors(), adminService.getSettings(),
    ]);
    if (!connected) {
      const [employees, projects, directors, settings] = await common;
      const timesheets = DataStorage.get<TimesheetSummary[]>(STORAGE_KEYS.TIMESHEETS, []);
      return {employees, projects, directors, settings, dashboardReport: null, planningDate: todayIso(),
        allocations: DataStorage.get<Allocation[]>(STORAGE_KEYS.ALLOCATIONS, []),
        pendingTimesheets: timesheets.filter(sheet => sheet.status === 'Submitted').length};
    }

    const [[employees, projects, directors, settings], rawAllocations, dashboardReport] = await Promise.all([
      common,
      api.get<Record<string, unknown>[]>('/api/allocations'),
      dashboardService.getReport(),
    ]);
    if (!dashboardReport) throw new Error('Dashboard report unavailable');
    const projectsById = new Map(projects.map(project => [project.id, project]));
    const allocations = rawAllocations.map(row => normalizeAllocation(row, projectsById));
    // Keep planning on the report's UTC day even when a device clock differs.
    const planningDate = dashboardReport.staffing?.sourceDate ?? dashboardReport.weeklyActuals?.sourceDate
      ?? dashboardReport.generatedAt.slice(0, 10);
    return {employees: employees.map(employee => ({
        ...employee, plannedUtilization: getAllocationLoad(employee.id, allocations, projects, planningDate, planningDate),
      })),
      projects, allocations, directors, settings, dashboardReport, planningDate,
      pendingTimesheets: dashboardReport.pendingTimesheets};
  },
};

const buildLocalWorkforceCommandCenter = async (): Promise<WorkforceCommandCenterReport> => {
  const [planning, dataQuality, sla, notifications, integrationHealth] = await Promise.all([
    planningService.getResourcePlanning(),
    adminService.getDataQualityReport(),
    approvalService.getSlaReport(),
    notificationService.getDeliveryAttempts(),
    integrationService.getHealth(),
  ]);
  const [projects, allocations] = await Promise.all([projectService.getAll(), allocationService.getAll()]);
  const failedDeliveries = notifications.filter(attempt => attempt.status === 'Failed').length;
  const asOfDate = planning.asOfDate;
  const staffedProjectIds = new Set(allocations
    .filter(allocation => allocation.status === 'Active' && allocation.startDate <= asOfDate && allocation.endDate >= asOfDate)
    .map(allocation => allocation.projectId));
  const projectStaffingRisks = projects.filter(project =>
    (project.status === 'Active' || project.status === 'Proposed') &&
    project.startDate <= asOfDate &&
    project.endDate >= asOfDate &&
    !staffedProjectIds.has(project.id)
  ).length;
  const topRisks = [
    ...planning.rows
      .filter(row => row.overloaded)
      .slice(0, 4)
      .map(row => ({
        riskType: 'Overload',
        severity: 'Critical',
        description: `${row.employeeName} is planned at ${row.plannedUtilization}%.`,
        owner: row.department,
      })),
    ...planning.rows
      .filter(row => row.bench)
      .slice(0, 3)
      .map(row => ({
        riskType: 'Bench',
        severity: 'Warning',
        description: `${row.employeeName} has ${row.plannedUtilization}% planned load.`,
        owner: row.department,
      })),
  ];
  return {
    generatedAt: new Date().toISOString(),
    dataConfidenceScore: dataQuality.score,
    leaveAdjustedAvailabilityHours: planning.rows.some(row=>row.availabilityHours===null) ? null : planning.rows.reduce((sum, row) => sum + (row.availabilityHours ?? 0), 0),
    pendingApprovalLoad: sla.pendingCount,
    overdueApprovalLoad: sla.overdueCount,
    notificationDeliveryRisk: failedDeliveries,
    missingIdentityLinks: integrationHealth.missingIdentityLinks,
    missingTeamsLinks: integrationHealth.missingTeamsLinks,
    projectStaffingRisks,
    benchCount: planning.summary.benchCount,
    overloadedCount: planning.summary.overloadedCount,
    underloadedCount: planning.summary.underloadedCount,
    topRisks,
  };
};

export const planningService = {
  getResourcePlanning: async (): Promise<ResourcePlanningReport> => {
    if (await checkBackend()) {
      return normalizeResourcePlanningReport(await api.get<Record<string, unknown>>('/api/reports/resource-planning'));
    }
    const [employees, allocations, projects, availability, settings] = await Promise.all([
      employeeService.getAll(),
      allocationService.getAll(),
      projectService.getAll(),
      leaveService.getAvailability(),
      adminService.getSettings(),
    ]);
    return buildResourcePlanningReport({ employees, allocations, projects, availability, settings });
  },
  getAvailability: async (): Promise<LeaveAvailabilityEntry[]> => leaveService.getAvailability(),
  getWorkforceCommandCenter: async (): Promise<WorkforceCommandCenterReport> => {
    if (await checkBackend()) {
      return normalizeWorkforceCommandCenterReport(await api.get<Record<string, unknown>>('/api/reports/workforce-command-center'));
    }
    return buildLocalWorkforceCommandCenter();
  },
};
