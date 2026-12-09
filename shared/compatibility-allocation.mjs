import {roundMetric} from './metric-display.mjs';

/** @typedef {import('../src/types').Allocation} Allocation */
/** @typedef {import('../src/types').Employee} Employee */
/** @typedef {import('../src/types').Project} Project */

/** @param {Date} date */
export const toDateOnly = date => date.toISOString().split('T')[0];

/** @param {string} startDate @param {string} endDate @param {string} rangeStart @param {string} rangeEnd */
export const overlapsDateRange = (startDate, endDate, rangeStart, rangeEnd) =>
  new Date(startDate) <= new Date(rangeEnd) && new Date(endDate) >= new Date(rangeStart);

/** @param {Pick<Project, 'startDate'|'endDate'|'status'>} project @param {string} rangeStart @param {string} rangeEnd */
export const isProjectAvailableForPlanning = (project, rangeStart, rangeEnd, includeProposed = false) => {
  const statusAllowed = project.status === 'Active' || (includeProposed && project.status === 'Proposed');
  return statusAllowed && overlapsDateRange(project.startDate, project.endDate, rangeStart, rangeEnd);
};

/** @param {ReadonlyArray<{projectId:string}>} allocations */
export const countAssignedProjects = allocations => new Set(allocations.map(allocation => allocation.projectId)).size;

/**
 * @template {Pick<Allocation, 'employeeId'|'projectId'|'status'|'startDate'|'endDate'>} T
 * @param {string} employeeId
 * @param {T[]} allocations
 * @param {Pick<Project, 'id'|'startDate'|'endDate'|'status'>[]} projects
 * @param {string} rangeStart
 * @param {string} rangeEnd
 */
export const getActiveAllocationsForEmployee = (employeeId, allocations, projects, rangeStart, rangeEnd, includeProposedProjects = false) =>
  allocations.filter(allocation => {
    if (allocation.employeeId !== employeeId || allocation.status !== 'Active'
      || !overlapsDateRange(allocation.startDate, allocation.endDate, rangeStart, rangeEnd)) return false;
    const project = projects.find(item => item.id === allocation.projectId);
    return Boolean(project && isProjectAvailableForPlanning(project, rangeStart, rangeEnd, includeProposedProjects));
  });

/**
 * @param {string} employeeId
 * @param {Pick<Allocation, 'employeeId'|'projectId'|'status'|'startDate'|'endDate'|'percentage'>[]} allocations
 * @param {Pick<Project, 'id'|'startDate'|'endDate'|'status'>[]} projects
 * @param {string} rangeStart
 * @param {string} rangeEnd
 */
export const getAllocationLoad = (employeeId, allocations, projects, rangeStart, rangeEnd, includeProposedProjects = false) =>
  roundMetric(getActiveAllocationsForEmployee(employeeId, allocations, projects, rangeStart, rangeEnd, includeProposedProjects)
    .reduce((sum, allocation) => sum + allocation.percentage, 0));

/** @param {Pick<Employee, 'employeeId'|'designation'|'department'|'utilizationEligible'>} employee */
export const isGovernanceEmployee = employee => {
  const code = employee.employeeId.toUpperCase();
  const designation = employee.designation.toLowerCase();
  const department = employee.department.toLowerCase();
  return employee.utilizationEligible === false ||
    code.startsWith('ADMIN-') ||
    code.startsWith('HR-') ||
    code.startsWith('CD-') ||
    designation === 'country director' ||
    designation === 'system administrator' ||
    designation === 'hr manager' ||
    department === 'regional leadership' ||
    department === 'administration' ||
    department === 'human resources';
};

/** @param {Pick<Employee, 'employeeId'|'designation'|'department'>} employee */
export const getDefaultUtilizationEligible = employee =>
  !isGovernanceEmployee({ ...employee, utilizationEligible: undefined });

/** @param {Pick<Employee, 'employeeId'|'designation'>} employee */
export const isProjectManagerCapacity = employee =>
  employee.employeeId.toUpperCase().startsWith('PM-') || employee.designation === 'Project Manager';

/**
 * @param {Pick<Employee, 'id'|'employeeId'|'designation'|'department'|'utilizationEligible'|'status'|'plannedUtilization'|'activeProjectCount'>} employee
 * @param {Pick<Allocation, 'employeeId'|'projectId'|'status'|'startDate'|'endDate'>[]} allocations
 * @param {Pick<Project, 'id'|'startDate'|'endDate'|'status'>[]} projects
 */
export const isUtilizationEligibleEmployee = (employee, allocations = [], projects = [], date = toDateOnly(new Date()), includeProposedProjects = false) => {
  if (employee.status !== 'Active' || isGovernanceEmployee(employee)) return false;
  if (!isProjectManagerCapacity(employee)) return true;
  if (employee.activeProjectCount > 0 || employee.plannedUtilization > 0) return true;
  return getActiveAllocationsForEmployee(employee.id, allocations, projects, date, date, includeProposedProjects).length > 0;
};

export function indexAllocations(allocations) {
  const byWorker = new Map();
  for (const allocation of allocations) {
    const workerAllocations = byWorker.get(allocation.employeeId) ?? [];
    workerAllocations.push(allocation);
    byWorker.set(allocation.employeeId, workerAllocations);
  }
  return byWorker;
}

/**
 * @template {{id:string}} T
 * @param {T[]} employees
 */
export function withCurrentAllocationPlans(employees, allocations, projects, sourceDate) {
  const byWorker = indexAllocations(allocations);
  return employees.map(employee => {
    const current = getActiveAllocationsForEmployee(employee.id, byWorker.get(employee.id) ?? [], projects, sourceDate, sourceDate);
    return {...employee,
      plannedUtilization:roundMetric(current.reduce((sum, allocation) => sum + allocation.percentage, 0)),
      activeProjectCount:countAssignedProjects(current),
    };
  });
}
