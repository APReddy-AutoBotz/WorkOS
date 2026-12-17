export const normalizeEmployeeDirectoryRow = (r) => ({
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
    ? r.mapped_country_director_ids
    : [],
  status: r.status,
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

export const normalizeProjectDirectoryRow = (r) => ({
  id: String(r.id),
  projectCode: String(r.project_code),
  name: String(r.name),
  clientId: r.client_id ? String(r.client_id) : undefined,
  client: String(r.client),
  managerId: String(r.manager_id),
  managerName: String(r.manager_name),
  startDate: String(r.start_date).slice(0, 10),
  endDate: String(r.end_date).slice(0, 10),
  status: r.status,
  billable: Boolean(r.billable),
  plannedUtilization: 0,
  actualUtilization: 0,
  resourceCount: 0,
});

export const normalizeAllocationDirectoryRow = (r, projectMap) => {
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
    status: r.status,
  };
};
