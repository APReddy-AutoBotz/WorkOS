export type UserRole = 'Admin' | 'HR' | 'CountryDirector' | 'ProjectManager' | 'TeamLead' | 'Employee';
export type PermissionKey = string;

export interface PermissionDefinition {
  key: PermissionKey;
  module: string;
  label: string;
  description: string;
  protected?: boolean;
  optIn?: boolean;
}

export interface RolePermissionSetting {
  roleName: UserRole;
  permissionKey: PermissionKey;
  enabled: boolean;
  updatedAt?: string;
}

export interface UserPermissionGrant {
  id: string;
  userId: string;
  employeeId?: string;
  userName?: string;
  displayName?: string;
  activeRole?: UserRole | string;
  permissionKey: PermissionKey;
  grantedBy?: string;
  createdAt?: string;
}

export interface OrganizationAuditScope {
  organizationId: string;
  organizationCode: string;
  organizationName: string;
  status: string;
}

export interface OrganizationAuditGrantUser {
  id: string;
  userName: string;
  employeeId?: string | null;
  displayName: string;
  roles: string[];
}

export interface OrganizationAuditGrant {
  id: string;
  organizationId: string;
  userId: string;
  grantedBy?: string | null;
  grantedByActiveRole: string;
  createdAt: string;
  userName: string;
  employeeId?: string | null;
  displayName: string;
}

export interface OrganizationAuditGrantConfig {
  organizationId: string;
  eligibleUsers: OrganizationAuditGrantUser[];
  grants: OrganizationAuditGrant[];
}

export interface PermissionUserSummary {
  id: string;
  employeeRecordId?: string;
  employeeId: string;
  userName: string;
  displayName: string;
  email: string;
  roles: UserRole[];
  status: 'Active' | 'Disabled';
}

export interface PermissionConfig {
  permissions: PermissionDefinition[];
  previewPermissionKeys?: PermissionKey[];
  rolePermissions: RolePermissionSetting[];
  userGrants: UserPermissionGrant[];
  users: PermissionUserSummary[];
}

export interface UserSession {
  id: string;
  userName: string;
  employeeId: string;
  name: string;
  email: string;
  role: UserRole;
  availableRoles: UserRole[];
  permissions?: PermissionKey[];
  permissionRole?: UserRole;
  cdId?: string; // ID from CountryDirector object
  avatar?: string;
  mustChangePassword?: boolean;
  lastLogin: string;
}

export interface UserAccount {
  id: string;
  userName: string;
  employeeRecordId: string;
  employeeId: string;
  email: string;
  displayName: string;
  passwordHash: string;
  roles: UserRole[];
  primaryRole: UserRole;
  status: 'Active' | 'Disabled';
  mustChangePassword?: boolean;
  lastLogin?: string;
}

export interface AuditLog {
  id: string;
  userId: string;
  userName: string;
  userRole: string;
  activeRole?: string;
  source?: 'Web' | 'Teams' | 'Email' | 'Import' | 'System' | string;
  correlationId?: string;
  operationId?: string;
  importBatchId?: string;
  sourceIdentifier?: string;
  importProcessingResult?: string;
  action: string;
  module: string;
  details: string;
  entityType?: string;
  entityId?: string;
  oldValue?: unknown;
  newValue?: unknown;
  reason?: string;
  ipAddress?: string;
  sessionId?: string;
  timestamp: string;
}

export interface ImportExportLog {
  id: string;
  operation: 'Import' | 'Export';
  channel: string;
  fileName: string;
  status: 'Success' | 'Partial' | 'Failed' | 'Dry Run';
  totalRows: number;
  validRows: number;
  errorRows: number;
  schemaVersion?: string;
  dryRun?: boolean;
  errors?: Array<{
    rowNumber: number;
    field?: string;
    message: string;
    sourceIdentifier?: string | null;
  }>;
  userName: string;
  timestamp: string;
}

export interface SystemSettings {
  utilizationThresholdHigh: number;
  utilizationThresholdLow: number;
  timesheetPolicyMaxHours: number;
  expectedWeeklyHours: number;
  benchThreshold: number;
  blockOverAllocation?: boolean;
  demoSubmissionMode?: boolean;
  currency: string;
}

export interface OrganizationSetupReadiness {
  organizationId: string;
  legalEntityId: string;
  checks: Record<'organization' | 'legal_entity' | 'calendars' | 'roles' | 'identity' | 'initial_users' | 'imports' | 'commercial_defaults' | 'notifications' | 'production_readiness' | 'worker_type' | 'reporting_period', boolean>;
  evidence?: Record<string, string>;
  ready: boolean;
  authority: 'persisted-server-state';
}

export type OrganizationBranding = Partial<Record<'logoUrl'|'compactMarkUrl'|'faviconUrl'|'primaryAccent'|'secondaryAccent'|'emailBrand'|'reportBrand',string>>;
export interface OrganizationProfile {
  branding?: OrganizationBranding;
  organizationId: string;
  code: string;
  name: string;
  legalName: string;
  productDisplayName: string;
  supportContact: string;
  defaultLocale: string;
  defaultTimeZone: string;
  baseCurrency: string;
  fiscalYearStart: string;
  defaultWeekStart: number;
  effectiveFrom: string;
}

export interface LegalEntityProfile {
  id: string;
  organizationId: string;
  code: string;
  legalName: string;
  registrationIdentifier?: string | null;
  taxIdentifier?: string | null;
  reportingCurrency: string;
  address: { line1: string; line2?: string; city: string; region?: string; postalCode?: string; countryCode: string };
  status: 'Active' | 'Inactive';
  effectiveFrom: string;
  entityEffectiveFrom: string;
  effectiveTo?: string | null;
}

export interface DataQualityIssue {
  entityType: string;
  entityId: string;
  entity: string;
  issueType: string;
  owner: string;
  impact: string;
  suggestedAction: string;
  submissionPeriodEvidence?: {
    periodId: string;
    periodCode: string;
    periodStartsOn: string;
    periodEndsOn: string;
    submissionPolicyId: string;
    deadlineAt: string;
    graceEndsAt: string;
  };
  approvalEvidence?: {
    severity: 'Warning';
    reviewStatus: 'Pending' | 'Reviewer unavailable' | 'Legacy routing';
    submissionId?: string;
    approvalInstanceId?: string;
    approvalStage?: number;
  };
  rateEvidence?: {
    severity: 'High';
    rateKind: 'billing' | 'cost';
    workDate: string;
    submissionId: string;
    decisionId: string;
    projectBindingId: string;
    engagementId: string;
  };
}

export interface DataQualityReport {
  score: number;
  totalRecords: number;
  issueCount: number;
  byType: Record<string, number>;
  issues: DataQualityIssue[];
  generatedAt: string;
}

export interface WeeklyCoverage {
  eligible: number;
  measured: number;
  average: number | null;
}

export interface DashboardReport {
  staffing: {
    sourceDate: string;
    unassignedCount: number;
    projects: {id: string; name: string}[];
  } | null;
  weeklyActuals: {
    sourceDate: string;
    expectedWeeklyHours: number;
    overall: WeeklyCoverage;
    regions: (WeeklyCoverage & {id: string})[];
  } | null;
  generatedAt: string;
  settings: Record<string, unknown>;
  workforce: {
    activePeople: number;
    utilizationEligibleFte: number;
    governanceUsers: number;
  };
  projectStaffingRisks: number;
  pendingTimesheets: number;
  dataQuality: DataQualityReport;
}

export interface LeaveType {
  id: string;
  code: string;
  name: string;
  paid: boolean;
  requiresApproval: boolean;
  active: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface LeavePolicy {
  id: string;
  name: string;
  country: string;
  annualAllowanceDays: number;
  carryForwardDays: number;
  accrualMethod: 'Annual' | 'Monthly' | 'Manual' | string;
  status: 'Active' | 'Inactive';
  leaveTypeIds: string[];
  createdAt?: string;
  updatedAt?: string;
}

export interface Holiday {
  id: string;
  calendarId: string;
  name: string;
  date: string;
  type: 'Public' | 'Company' | 'Regional' | string;
}

export interface HolidayCalendar {
  id: string;
  name: string;
  country: string;
  year: number;
  status: 'Active' | 'Inactive';
  holidays: Holiday[];
  createdAt?: string;
  updatedAt?: string;
}

export interface LeaveBalance {
  id: string;
  employeeId: string;
  employeeName?: string;
  leaveTypeId: string;
  leaveTypeName?: string;
  policyId?: string;
  year: number;
  openingDays: number;
  accruedDays: number;
  usedDays: number;
  adjustedDays: number;
  pendingDays: number;
  availableDays: number;
  updatedAt?: string;
}

export interface LeaveRequest {
  approvalInstanceId?: string;
  id: string;
  employeeId: string;
  employeeName?: string;
  leaveTypeId: string;
  leaveTypeName?: string;
  startDate: string;
  endDate: string;
  totalDays: number;
  status: 'Draft' | 'Submitted' | 'Approved' | 'Rejected' | 'Cancelled';
  reason?: string;
  approverId?: string;
  approverName?: string;
  comments?: string;
  submittedAt?: string;
  decidedAt?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface LeaveAvailabilityEntry {
  employeeId: string;
  employeeName: string;
  standardWeeklyHours: number;
  approvedLeaveDays: number;
  holidayDays: number;
  availabilityHours: number;
}

export interface ApprovalRecord {
  id: string;
  entityType: 'Timesheet' | 'LeaveRequest' | 'AllocationChange' | string;
  entityId: string;
  subjectEmployeeId?: string;
  subjectEmployeeName?: string;
  requesterId?: string;
  requesterName?: string;
  approverId?: string;
  approverName?: string;
  approverRole?: UserRole | string;
  activeRole?: UserRole | string;
  status: 'Pending' | 'Approved' | 'Rejected' | 'Cancelled';
  comments?: string;
  source?: 'Web' | 'Teams' | 'Email' | 'Import' | 'System' | string;
  auditLogId?: string;
  dueAt?: string;
  decidedAt?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface ApprovalDelegation {
  id: string;
  delegatorId: string;
  delegatorName?: string;
  delegateId: string;
  delegateName?: string;
  role: UserRole | string;
  startDate: string;
  endDate: string;
  status: 'Active' | 'Inactive';
  reason?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ApprovalSlaReport {
  generatedAt: string;
  pendingCount: number;
  overdueCount: number;
  averageAgeHours: number;
  rows: ApprovalRecord[];
}

export interface NotificationEvent {
  id: string;
  recipientEmployeeId?: string;
  recipientName?: string;
  eventType: string;
  title: string;
  body: string;
  entityType?: string;
  entityId?: string;
  severity: 'Info' | 'Warning' | 'Critical' | string;
  readAt?: string;
  createdAt: string;
}

export interface NotificationTemplate {
  id: string;
  eventType: string;
  channel: 'InApp' | 'Email' | 'Teams' | string;
  subject: string;
  body: string;
  active: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export type NotificationFrequency = 'Immediate' | 'Daily';

export interface NotificationPreference {
  id: string;
  employeeId: string;
  employeeName?: string;
  eventType: string;
  inApp: boolean;
  email: boolean;
  teams: boolean;
  emailFrequency?: NotificationFrequency;
  teamsFrequency?: NotificationFrequency;
  updatedAt?: string;
}

export interface NotificationDeliveryAttempt {
  id: string;
  notificationId: string;
  channel: 'InApp' | 'Email' | 'Teams' | string;
  provider: string;
  status: 'Pending' | 'Delivered' | 'Failed' | string;
  responseMetadata?: Record<string, unknown>;
  reconciliationAttemptId?: string;
  nextAttemptAt?: string;
  attemptedAt: string;
}

export interface IdentityProviderLink {
  id: string;
  employeeId: string;
  employeeName?: string;
  provider: 'local' | 'entra' | string;
  providerSubject: string;
  providerUpn?: string;
  status: 'Linked' | 'Pending' | 'Disabled' | string;
  linkedAt?: string;
  updatedAt?: string;
}

export interface EntraRoleMapping {
  id: string;
  groupId: string;
  groupName: string;
  roleName: UserRole | string;
  active: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface TeamsUserLink {
  id: string;
  employeeId: string;
  employeeName?: string;
  teamsUserId: string;
  teamsUpn?: string;
  teamsTenantId?: string;
  status: 'Linked' | 'Pending' | 'Disabled' | string;
  linkedAt?: string;
  updatedAt?: string;
}

export interface TeamsActionToken {
  id: string;
  token: string;
  entityType: 'ApprovalRecord' | 'LeaveRequest' | 'Timesheet' | 'PortalLink' | string;
  entityId: string;
  action: 'approve' | 'reject' | 'open_portal';
  targetUrl?: string;
  actionUrl?: string;
  notificationId?: string;
  deliveryStatus?: 'Delivered' | 'Failed' | 'Simulated' | 'Unconfirmed';
  deliveryAttemptId?: string;
  deliveryRetryAt?: string;
  expiresAt: string;
  usedAt?: string;
  createdBy?: string;
  createdAt: string;
}

export interface IntegrationEventLog {
  id: string;
  provider: 'local' | 'entra' | 'teams' | 'email' | string;
  eventType: string;
  entityType?: string;
  entityId?: string;
  status: 'Success' | 'Failed' | 'Pending' | string;
  requestPayload?: Record<string, unknown>;
  responsePayload?: Record<string, unknown>;
  createdAt: string;
}

export interface IntegrationCredentialCheck {
  area: 'Identity' | 'Email' | 'Teams' | 'Core' | string;
  key: string;
  label: string;
  configured: boolean;
  secret?: boolean;
}

export interface IntegrationHealthReport {
  worklogProvider?: 'csv' | 'disabled' | 'unconfigured';
  financeExportMode?: 'https' | 'csv';
  latestFinanceDelivery?: {
    status: 'accepted' | 'unconfirmed' | 'permanently_rejected';
    recordedAt: string;
  } | null;
  latestWorklogApply?: {
    status: string;
    errors: number;
    recordedAt: string;
    mappingGaps?: {worker: number; project: number};
  } | null;
  generatedAt: string;
  identityProvider: string;
  teamsProvider: string;
  emailProvider: string;
  linkedIdentityCount: number;
  linkedTeamsCount: number;
  activeRoleMappings: number;
  openActionTokens: number;
  recentFailures: number;
  invoiceOccupancyConflicts?: number;
  billingEligibilityConflicts?: number;
  billingReconciliationFailures?: number;
  missingIdentityLinks: number;
  missingTeamsLinks: number;
  graphCredentialReady?: boolean;
  emailCredentialReady?: boolean;
  teamsCredentialReady?: boolean;
  teamsActivityType?: string;
  credentialChecks?: IntegrationCredentialCheck[];
  events: IntegrationEventLog[];
}

export interface ResourcePlanningAllocation {
  allocationId: string;
  projectId: string;
  projectCode?: string;
  projectName: string;
  client: string;
  managerName: string;
  percentage: number;
  billable: boolean;
  startDate: string;
  endDate: string;
}

export interface ResourcePlanningRow {
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  department: string;
  country: string;
  capacityType?: string;
  contractType?: string;
  standardWeeklyHours: number;
  plannedUtilization: number | null;
  actualUtilization: number;
  availabilityHours: number | null;
  availabilityAdjustedCapacityPercent: number | null;
  approvedLeaveDays: number | null;
  holidayDays: number | null;
  activeProjectCount: number | null;
  billableAllocationPercent: number | null;
  bench: boolean;
  overloaded: boolean;
  underloaded: boolean;
  rollOffDate?: string;
  allocations: ResourcePlanningAllocation[];
}

export interface ResourcePlanningReport {
  generatedAt: string;
  asOfDate: string;
  summary: {
    people: number;
    averagePlanned: number | null;
    unavailableLoadCount?: number;
    averageAvailabilityAdjustedCapacity: number | null;
    benchCount: number;
    overloadedCount: number;
    underloadedCount: number;
    rollOffSoonCount: number;
  };
  rows: ResourcePlanningRow[];
}

export interface WorkforceCommandCenterReport {
  generatedAt: string;
  dataConfidenceScore: number;
  leaveAdjustedAvailabilityHours: number | null;
  pendingApprovalLoad: number;
  overdueApprovalLoad: number;
  notificationDeliveryRisk: number;
  missingIdentityLinks: number;
  missingTeamsLinks: number;
  projectStaffingRisks: number;
  benchCount: number;
  unavailableLoadCount?: number;
  overloadedCount: number;
  underloadedCount: number;
  topRisks: Array<{
    riskType: string;
    severity: 'Critical' | 'Warning' | 'Info' | string;
    description: string;
    owner: string;
  }>;
}

export interface CountryDirector {
  id: string;
  name: string;
  region: string;
}

export interface Client {
  id: string;
  name: string;
  industry: string;
  accountOwnerId?: string;
  countryDirectorIds: string[];
  status: 'Active' | 'Inactive';
  createdAt: string;
  updatedAt: string;
}

export interface RoleDefinition {
  id: string;
  name: string;
  department: string;
  description?: string;
  active: boolean;
  createdAt: string;
}

export interface CatalogItem {
  id: string;
  name: string;
  active: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface Employee {
  profileRevision?: string;
  id: string;
  employeeId: string; // Corporate ID
  name: string;
  email: string;
  designation: string;
  department: string;
  country: string;
  region?: string;
  businessUnit?: string;
  reportingManagerId?: string;
  primaryCountryDirectorId: string;
  mappedCountryDirectorIds: string[]; // Supports many-to-many mapping
  avatar?: string;
  status: 'Active' | 'On Leave' | 'Exited';
  utilizationEligible?: boolean;
  joiningDate?: string;
  exitDate?: string;
  standardWeeklyHours?: number;
  capacityType?: 'Delivery' | 'Governance' | 'Shared' | 'NonDelivery' | string;
  contractType?: 'Permanent' | 'Contractor' | 'FixedTerm' | 'Intern' | string;
  leavePolicyId?: string;
  entraObjectId?: string;
  teamsUserId?: string;
  plannedUtilization: number;
  actualUtilization: number;
  activeProjectCount: number;
}

export interface Project {
  id: string;
  projectCode: string;
  name: string;
  clientId?: string;
  client: string;
  managerId: string;
  managerName: string;
  startDate: string;
  endDate: string;
  status: 'Proposed' | 'Active' | 'On Hold' | 'Completed';
  billable: boolean;
  plannedUtilization: number;
  actualUtilization: number;
  resourceCount: number;
}

export interface Allocation {
  fixedHours?: string;
  id: string;
  employeeId: string;
  projectId: string;
  projectName: string;
  projectManager: string;
  roleOnProject?: string;
  percentage: number;
  startDate: string;
  endDate: string;
  billable: boolean;
  status: 'Active' | 'Paused' | 'Completed';
}

export type WorkType = 'Project Work' | 'Client Misc Task' | 'Non-client Work';
export type WorkCategoryDefinition={code:string;label:string;kind:'billable_client'|'non_billable_client'|'internal_delivery'|'pre_sales'|'training'|'administration'|'buyer_defined';active:boolean;contexts:Array<'project'|'client_description'|'none'>;billability:'project_bound'|'non_billable';includeInUtilization:boolean};
export type WorkCategoryReference=WorkCategoryDefinition&{contractVersion:'work-category/1';catalogId:string;sequence:number;effectiveFrom:string;context:'project'|'client_description'|'none'};

export type WorkSourceIdentity={namespace:string;externalId:string};
export interface TimesheetEntry {
  categoryCode?:string|null;
  categoryReference?:WorkCategoryReference|null;
  sourceIdentity?:WorkSourceIdentity|null;
  id: string;
  employeeId: string;
  projectId?: string;
  projectName?: string;
  workType: WorkType;
  clientName?: string; // For misc tasks
  category?: string;
  date: string;
  hours: number;
  hoursExact?: string; // Retained decimal transport; numeric hours are display previews
  evidenceUrl?: string | null; // Omission preserves; null explicitly clears
  workReference?: string | null; // Descriptive task/ticket/milestone reference only
  remark?: string;
  status: 'Draft' | 'Submitted' | 'Approved' | 'Rejected';
  billable: boolean; // Server-owned project/assignment policy may make work non-billable
  weekEnding: string;
}

export type OvertimeWarning={version:'overtime-capture/1';policyId:string;action:'warn'|'block';kind:'daily'|'weekly';workDate:string|null;periodCode:string;threshold:string};

export interface DuplicateEntryCheckSummary {
  version: 'exact-entry-content/1';
  groupCount: number;
}
export interface DuplicateEntryCheck {
  version: 'exact-entry-content/1';
  groups: Array<{key:string;entryIds:string[];workDate:string;hoursExact:string;workType:WorkType;projectId:string|null;clientName:string|null;category:string|null}>;
}
export interface WorkSubmissionAssurance {
  submissionTiming?: import('./services/submissionDeadline').SubmissionTiming[];
  duplicateCheck?: DuplicateEntryCheckSummary;
  id: string;
  sequence: number;
  policyVersion: string;
  entryCount: number;
  governedEntryCount: number;
}

export interface TimesheetSummary {
  duplicateEntryCheck?: DuplicateEntryCheck;
  captureWarnings?: OvertimeWarning[];
  writeToken?: string;
  workAssurance?: WorkSubmissionAssurance;
  id?: string;
  employeeId: string;
  employeeName: string;
  weekEnding: string;
  totalHours: number;
  billableHours: number;
  status: 'Draft' | 'Submitted' | 'Approved' | 'Rejected';
  rejectionNote?: string;
  rejectionReason?: string;
  submittedAt?: string;
  approvedAt?: string;
  approvedBy?: string;
  rejectedAt?: string;
  rejectedBy?: string;
  updatedAt?: string;
  entries: TimesheetEntry[];
}

export interface KPIData {
  title: string;
  value: string | number;
  change?: number;
  changeType?: 'increase' | 'decrease' | 'neutral';
  icon: string;
}

export interface UtilizationTrendEntry {
  period: string; // e.g., "Week 1", "Apr 2026"
  planned?: number;
  actual?: number;
  forecast?: number;
}

export interface UtilizationByGroup {
  name: string;
  value: number;
}

export type UtilizationReportMode = 'planned' | 'actual' | 'forecast';

export interface UtilizationReport {
  mode: UtilizationReportMode;
  asOfDate: string;
  sourceDate: string;
  exportToken?: string;
  localDemo?: true;
  forecastMonths: number | null;
  expectedWeeklyHours: number;
  thresholds: {
    high: number;
    low: number;
    bench: number;
  };
  summary: {
    rows: number;
    averagePlanned: number | null;
    averageActual: number | null;
    actualWorkerCount: number;
    actualBelowThreshold: number;
    overloaded: number;
    underutilized: number;
    bench: number;
  };
  rows: (Employee & { latestApprovedWeek: string | null })[];
  unavailablePlans?: Array<Pick<Employee, 'id' | 'employeeId' | 'name' | 'department' | 'actualUtilization'> & { latestApprovedWeek: string | null }>;
}
