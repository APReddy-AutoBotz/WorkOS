export function allocationReadScope(req) {
  const params = [];
  let where = '';
  if (req.user.activeRole === 'Employee' || req.user.activeRole === 'TeamLead') {
    params.push(req.user.employeeRecordId, req.user.employeeId);
    where = 'where employee_id = $1 or employee_id = $2';
  } else if (req.user.activeRole === 'ProjectManager') {
    params.push(req.user.employeeRecordId, req.user.employeeId);
    where = `
      where exists (
        select 1 from projects p
        where p.id = project_allocations.project_id
          and (p.manager_id = $1 or p.manager_id = $2)
      )
    `;
  } else if (req.user.activeRole === 'CountryDirector') {
    params.push(req.user.countryDirectorId);
    where = `
      where exists (
        select 1
        from employees e
        left join employee_country_director_map ecdm on ecdm.employee_id = e.id
        where e.id = project_allocations.employee_id
          and (e.primary_country_director_id = $1 or ecdm.country_director_id = $1)
      )
    `;
  }
  params.push(req.organizationScope.organizationId, req.organizationScope.legalEntityId);
  where = `where organization_id = $${params.length - 1} and legal_entity_id = $${params.length}${where ? ` and (${where.replace(/^\s*where\s+/, '').trim()})` : ''}`;
  return {params,where};
}
