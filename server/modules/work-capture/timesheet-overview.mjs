import {timesheetReadScope} from './timesheet-read-scope.mjs';

export const createTimesheetOverviewHandler = run => async (req, res) => {
  const {params, where} = timesheetReadScope(req);
  await run(res, `
    with visible as materialized (
      select t.employee_id, t.week_ending, t.billable_hours, t.status
      from timesheets t join employees e on e.id = t.employee_id
      ${where} and t.status in ('Submitted','Approved')
    ), latest_approved as (
      select distinct on (employee_id) employee_id, week_ending::text as week_ending, billable_hours
      from visible where status = 'Approved'
      order by employee_id, visible.week_ending desc
    )
    select
      (select count(*)::int from visible where status = 'Submitted') as pending_timesheets,
      coalesce((select json_agg(latest_approved order by employee_id) from latest_approved), '[]') as latest_approved
  `, params, rows => rows[0]);
};
