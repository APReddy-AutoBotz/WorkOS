/** @typedef {import('../src/types').Allocation} Allocation */
/** @typedef {import('../src/types').Employee} Employee */
/** @typedef {import('../src/types').Project} Project */
/** @typedef {import('../src/types').UserSession} UserSession */

/** @param {Employee[]} employees @param {string} employeeId */
export const getDirectReports = (employees, employeeId) =>
  employees.filter(employee => employee.reportingManagerId === employeeId);

const collectManagerChain = (employeesById, employee) => {
  const chain = new Set();
  let current = employee;
  while (current?.reportingManagerId && !chain.has(current.reportingManagerId)) {
    chain.add(current.reportingManagerId);
    current = employeesById.get(current.reportingManagerId);
  }
  return chain;
};

/** @param {{user:UserSession|null|undefined,employees:Employee[],allocations:Allocation[],projects:Project[]}} data */
export const filterEmployeesByOrgVisibility = ({
  user,
  employees,
  allocations,
  projects,
}) => {
  if (!user) return [];
  if (user.role === 'Admin' || user.role === 'HR') return employees;

  if (user.role === 'CountryDirector' && user.cdId) {
    return employees.filter(employee =>
      employee.primaryCountryDirectorId === user.cdId ||
      employee.mappedCountryDirectorIds.includes(user.cdId)
    );
  }

  const employeesById = new Map(employees.map(employee => [employee.id, employee]));
  const self = employees.find(employee => employee.id === user.id || employee.employeeId === user.employeeId);

  if (user.role === 'ProjectManager') {
    const managedProjectIds = new Set(projects
      .filter(project => project.managerId === user.id || project.managerId === user.employeeId || project.managerName === user.name)
      .map(project => project.id));
    const projectEmployeeIds = new Set(allocations
      .filter(allocation => managedProjectIds.has(allocation.projectId))
      .map(allocation => allocation.employeeId));
    if (self) {
      projectEmployeeIds.add(self.id);
      collectManagerChain(employeesById, self).forEach(id => projectEmployeeIds.add(id));
    }
    return employees.filter(employee => projectEmployeeIds.has(employee.id));
  }

  if (user.role === 'TeamLead' || user.role === 'Employee') {
    const visible = new Set();
    if (self) {
      visible.add(self.id);
      collectManagerChain(employeesById, self).forEach(id => visible.add(id));
      getDirectReports(employees, self.id).forEach(report => visible.add(report.id));
    }
    return employees.filter(employee => visible.has(employee.id));
  }

  return [];
};

/** @param {{user:UserSession|null|undefined,employees:Employee[],allocations:Allocation[],projects:Project[]}} data */
export const filterProjectsByOrgVisibility = ({
  user,
  projects,
  allocations,
  employees,
}) => {
  if (!user) return [];
  if (user.role === 'Admin' || user.role === 'HR') return projects;

  const userEmployeeIds = new Set([user.id, user.employeeId].filter(Boolean));
  const self = employees.find(employee =>
    employee.id === user.id ||
    employee.id === user.employeeId ||
    employee.employeeId === user.employeeId ||
    employee.employeeId === user.id
  );
  if (self) {
    userEmployeeIds.add(self.id);
    userEmployeeIds.add(self.employeeId);
  }

  if (user.role === 'ProjectManager') {
    const userNames = new Set([user.name, user.userName]
      .filter(Boolean)
      .map(value => value.toLowerCase()));
    const assignedProjectIds = new Set(allocations
      .filter(allocation => userEmployeeIds.has(allocation.employeeId))
      .map(allocation => allocation.projectId));

    return projects.filter(project =>
      userEmployeeIds.has(project.managerId) ||
      userNames.has(project.managerName.toLowerCase()) ||
      assignedProjectIds.has(project.id)
    );
  }

  if (user.role === 'CountryDirector' && user.cdId) {
    const scopedEmployeeIds = new Set(employees
      .filter(employee =>
        employee.primaryCountryDirectorId === user.cdId ||
        employee.mappedCountryDirectorIds.includes(user.cdId)
      )
      .map(employee => employee.id));
    const scopedProjectIds = new Set(allocations
      .filter(allocation => scopedEmployeeIds.has(allocation.employeeId))
      .map(allocation => allocation.projectId));
    return projects.filter(project => scopedProjectIds.has(project.id));
  }

  if (user.role === 'TeamLead' || user.role === 'Employee') {
    const ownProjectIds = new Set(allocations
      .filter(allocation => userEmployeeIds.has(allocation.employeeId))
      .map(allocation => allocation.projectId));
    return projects.filter(project => ownProjectIds.has(project.id));
  }

  return [];
};
