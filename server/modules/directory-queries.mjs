import {createHash} from 'node:crypto';
import {allocationReadScope} from './work-capture/allocation-read-scope.mjs';

// Match the fields written by the profile editor. Provider links, reporting
// metrics and timestamps change independently and are never replayed by it.
export function employeeProfileRevision(row) {
  return createHash('sha256').update(JSON.stringify([
    row.organization_id, row.legal_entity_id, row.id, row.employee_id, row.name, row.email,
    row.designation, row.department, row.country, row.region, row.business_unit,
    row.reporting_manager_id, row.primary_country_director_id, row.mapped_country_director_ids,
    row.status, row.utilization_eligible, row.joining_date, row.exit_date,
    row.standard_weekly_hours, row.capacity_type, row.contract_type, row.leave_policy_id,
  ])).digest('hex');
}

export function employeeDirectoryQuery(req, employeeDirectoryScope, {datesAsText = false} = {}) {
  const {params, where} = employeeDirectoryScope(req);
  return {params, sql: `
    select e.*, ${datesAsText ? 'e.joining_date::text, e.exit_date::text,' : ''}
      coalesce(json_agg(m.country_director_id order by m.country_director_id)
        filter (where m.country_director_id is not null),'[]') as mapped_country_director_ids
    from employees e left join employee_country_director_map m on m.employee_id=e.id
    ${where} group by e.id order by e.name,e.id
  `};
}

export function projectDirectoryQuery(req, projectDirectoryScope) {
  const {params, where} = projectDirectoryScope(req);
  return {params, sql: `select projects.*, start_date::text, end_date::text from projects ${where} order by name,id`};
}

export function allocationDirectoryQuery(req) {
  const {params,where} = allocationReadScope(req);
  return {params, sql: `select *, start_date::text, end_date::text from project_allocations
    ${where} order by project_allocations.start_date desc,project_allocations.id`};
}
