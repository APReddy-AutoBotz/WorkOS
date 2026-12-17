import {allocationReadScope} from '../work-capture/allocation-read-scope.mjs';

// The project and assignment directories can have different row scopes. Count
// only what the caller can see and make the sample from that same snapshot.
export async function readDashboardStaffing(pool, req, buildProjectScopeWhere) {
  const permissions = ['dashboard.view', 'projects.view', 'allocations.view', 'timesheets.submit'];
  if (!permissions.every(key => req.user.permissions.includes(key))) return null;
  const {params, where} = allocationReadScope(req);
  const projectScope = buildProjectScopeWhere(req, params, 'p');
  const {rows: [row]} = await pool.query(`
    with cutoff as (
      select (statement_timestamp() at time zone 'UTC')::date as day
    ), visible_assignments as (
      select project_id from project_allocations cross join cutoff
      ${where}
        and status = 'Active' and cutoff.day between start_date and end_date
    ), gaps as (
      select p.id, p.name from projects p cross join cutoff
      where (${projectScope})
        and p.status = 'Active' and cutoff.day between p.start_date and p.end_date
        and not exists (select 1 from visible_assignments a where a.project_id = p.id)
    ), sample as (
      select id, name from gaps order by name, id limit 3
    )
    select day::text as "sourceDate",
      (select count(*)::int from gaps) as "unassignedCount",
      coalesce((select jsonb_agg(sample order by name, id) from sample), '[]'::jsonb) as projects
    from cutoff
  `, params);
  return row;
}
