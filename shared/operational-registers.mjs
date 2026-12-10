import {isProjectAvailableForPlanning, isUtilizationEligibleEmployee, overlapsDateRange} from './compatibility-allocation.mjs';
import {toCsv} from './csv-records.mjs';

export const operationalRegisters = Object.freeze({
  'employee-master':'Employee Master',
  'project-registry':'Project Master',
  'allocation-control':'Allocation Control',
});
export const operationalRegisterFilename = register => register + '-export.csv';
export const operationalRegisterTokenInput = (register, date, filters, ids, checksum) =>
  JSON.stringify([register,date, Object.entries(filters).sort(([a],[b]) => a.localeCompare(b,'en')),ids,checksum]);

const includes = (value, search) => value.toLowerCase().includes(search.toLowerCase());
const assignedToDirector = (employee, id) => employee.primaryCountryDirectorId === id
  || employee.mappedCountryDirectorIds.includes(id);
const matchesUtilization = (planned, filter) => {
  if (filter === 'Over 100%') return planned > 100;
  if (filter === '80-100%') return planned >= 80 && planned <= 100;
  if (filter === 'Under 80%') return planned < 80;
  return true;
};

export const matchesEmployeeRegister = (employee, filters) => {
  const eligible = isUtilizationEligibleEmployee(employee);
  return [employee.name,employee.employeeId,employee.designation].some(value => includes(value,filters.search))
    && (!filters.department || employee.department === filters.department)
    && (!filters.country || employee.country === filters.country)
    && (!filters.status || employee.status === filters.status)
    && (!filters.director || assignedToDirector(employee,filters.director))
    && (filters.assignment === 'Any' || eligible && (filters.assignment === 'Assigned') === (employee.activeProjectCount > 0))
    && (filters.utilization === 'Any' || (filters.utilization === 'Excluded'
      ? !eligible : eligible && matchesUtilization(employee.plannedUtilization,filters.utilization)));
};

export const matchesProjectRegister = (project, filters, data) => {
  const assignments = data.allocationsByProject.get(project.id) ?? [];
  const searchMatch = [project.name,project.projectCode,project.client].some(value => includes(value,filters.search))
    || assignments.some(allocation => {
      const employee = data.employees.get(allocation.employeeId);
      return allocation.status === 'Active' && employee
        && [employee.name,employee.employeeId].some(value => includes(value,filters.search));
    });
  return searchMatch && (!filters.client || project.client === filters.client)
    && (!filters.status || project.status === filters.status)
    && (filters.billing === 'Any' || project.billable === (filters.billing === 'Billable'))
    && (!filters.director || projectRegistryResources(project,data).some(({employee}) => assignedToDirector(employee,filters.director)));
};

export const projectRegistryResources = (project, data) => {
  if (!isProjectAvailableForPlanning(project,data.date,data.date)) return [];
  const assignments = data.allocationsByProject.get(project.id) ?? [];
  return assignments.flatMap(allocation => {
    const employee = data.employees.get(allocation.employeeId);
    return employee && allocation.status === 'Active' && overlapsDateRange(allocation.startDate,allocation.endDate,data.date,data.date)
      ? [{employee,allocation}] : [];
  }).sort((a,b) => b.allocation.percentage-a.allocation.percentage || a.employee.name.localeCompare(b.employee.name,'en'));
};

export const matchesAllocationRegister = (allocation, filters, data) => {
  const employee = data.employees.get(allocation.employeeId);
  const project = data.projects.get(allocation.projectId);
  return Boolean(employee && project
    && [employee.name,project.name,project.client].some(value => includes(value,filters.search))
    && (!filters.department || employee.department === filters.department)
    && (!filters.director || assignedToDirector(employee,filters.director))
    && matchesUtilization(employee.plannedUtilization,filters.utilization));
};

export function operationalRegisterData({employees, projects, allocations, directors, date}) {
  const allocationsByProject = new Map();
  for (const allocation of allocations) {
    const existing = allocationsByProject.get(allocation.projectId) ?? [];
    existing.push(allocation);
    allocationsByProject.set(allocation.projectId,existing);
  }
  return {
    date, allocationsByProject,
    employees:new Map(employees.map(employee => [employee.id,employee])),
    projects:new Map(projects.map(project => [project.id,project])),
    directors:new Map(directors.map(director => [director.id,director.name])),
  };
}

export function allocationRegisterScope(user, employees, projects, allocations) {
  if (user?.role === 'ProjectManager') {
    const visibleProjects = projects.filter(project =>
      project.managerId === user.id || project.managerId === user.employeeId || project.managerName === user.name);
    const projectIds = new Set(visibleProjects.map(project => project.id));
    const visibleAllocations = allocations.filter(allocation => projectIds.has(allocation.projectId));
    const workerIds = new Set(visibleAllocations.map(allocation => allocation.employeeId));
    return {employees:employees.filter(employee => workerIds.has(employee.id)),projects:visibleProjects,allocations:visibleAllocations};
  }
  if (user?.role === 'CountryDirector' && user.cdId) {
    const workers = employees.filter(employee => assignedToDirector(employee,user.cdId));
    const workerIds = new Set(workers.map(employee => employee.id));
    const visibleAllocations = allocations.filter(allocation => workerIds.has(allocation.employeeId));
    const projectIds = new Set(visibleAllocations.map(allocation => allocation.projectId));
    return {employees:workers,
      projects:projects.filter(project => projectIds.has(project.id) || project.status !== 'Completed'),allocations:visibleAllocations};
  }
  return {employees,projects,allocations};
}

const directorName = (data,id) => data.directors.get(id) || id;
const csvProjections = {
  'employee-master': (employee,data) => ({
    employeeId:employee.employeeId, name:employee.name, email:employee.email, designation:employee.designation,
    department:employee.department, country:employee.country,
    primaryCountryDirector:directorName(data,employee.primaryCountryDirectorId),
    mappedCountryDirectors:employee.mappedCountryDirectorIds.map(id => directorName(data,id)).join(' | '),
    status:employee.status, utilizationEligible:isUtilizationEligibleEmployee(employee) ? 'Yes' : 'No',
    plannedUtilization:employee.plannedUtilization, actualUtilization:employee.actualUtilization,
    activeProjectCount:employee.activeProjectCount,
  }),
  'project-registry': (project,data) => {
    const resources=projectRegistryResources(project,data);
    return {
      projectCode:project.projectCode, name:project.name, client:project.client, manager:project.managerName,
      startDate:project.startDate,endDate:project.endDate,status:project.status,billable:project.billable ? 'Yes' : 'No',
      assignedResources:resources.length,
      resourceNames:resources.map(({employee,allocation}) => employee.name + ' (' + allocation.percentage + '%)').join(' | '),
    };
  },
  'allocation-control': (allocation,data) => {
    const employee=data.employees.get(allocation.employeeId);
    const project=data.projects.get(allocation.projectId);
    return {
      employeeId:employee.employeeId,employeeName:employee.name,department:employee.department,
      primaryCountryDirector:directorName(data,employee.primaryCountryDirectorId),projectCode:project.projectCode,
      projectName:allocation.projectName,client:project.client,projectManager:allocation.projectManager,
      roleOnProject:allocation.roleOnProject || '',percentage:allocation.percentage,startDate:allocation.startDate,
      endDate:allocation.endDate,billable:allocation.billable ? 'Yes' : 'No',status:allocation.status,
    };
  },
};

export const operationalRegisterCsv = (register, selected, data) =>
  toCsv(selected.map(row => csvProjections[register](row,data)));
