export function clientDirectoryQuery(req) {
  const {organizationId, legalEntityId} = req.organizationScope;
  const params = [organizationId, legalEntityId];
  const clientScope = 'c.organization_id=$1 and c.legal_entity_id=$2';
  const projectScope = 'p.organization_id=c.organization_id and p.legal_entity_id=c.legal_entity_id';
  let roleScope = '';
  if (req.user.activeRole === 'CountryDirector') {
    params.push(req.user.countryDirectorId);
    roleScope = `and exists (
      select 1 from client_country_director_map scope
      where scope.client_id=c.id and scope.country_director_id=$3
    )`;
  } else if (req.user.activeRole === 'ProjectManager') {
    params.push(req.user.employeeRecordId, req.user.employeeId);
    roleScope = `and exists (
      select 1 from projects p
      where p.client_id=c.id and ${projectScope} and p.manager_id in ($3,$4)
    )`;
  } else if (req.user.activeRole === 'Employee' || req.user.activeRole === 'TeamLead') {
    params.push(req.user.employeeRecordId, req.user.employeeId);
    roleScope = `and exists (
      select 1 from projects p join project_allocations pa
        on (pa.project_id,pa.organization_id,pa.legal_entity_id)=(p.id,p.organization_id,p.legal_entity_id)
      where p.client_id=c.id and ${projectScope} and pa.employee_id in ($3,$4)
    )`;
  }

  const sql = `select c.*,
      coalesce(json_agg(mapping.country_director_id order by mapping.country_director_id)
        filter (where mapping.country_director_id is not null), '[]') as country_director_ids
    from clients c
    left join client_country_director_map mapping on mapping.client_id=c.id
    where ${clientScope} ${roleScope}
    group by c.id order by c.name,c.id`;
  return {sql, params};
}
