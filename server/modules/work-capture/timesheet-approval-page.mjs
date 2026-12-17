import {z} from 'zod';
import {approvalDeskScope, approvalDeskStatuses, timesheetRowsSql} from './timesheet-approval-desk.mjs';
import {projectTimesheetDuplicateCheck} from './duplicate-entry-check.mjs';

const pageSize = 100;
const search = z.string().max(200).refine(text => !text.includes('\0'));
const filters = z.object({
  workerSearch: search,
  projectSearch: search,
  cursor: z.object({
    id: z.string().uuid(),
    revision: z.string().regex(/^[a-f0-9]{64}$/),
  }).strict().nullable(),
}).strict();

// A single statement binds the page to the currently visible, matching headers.
// Work entries, submission history and warnings are projected only for this page.
export function approvalPageQuery(req, command, employeeDirectoryScope) {
  const {status, week, workerSearch, projectSearch, cursor} = command;
  const {params, where} = approvalDeskScope(req);
  const directory = employeeDirectoryScope(req);
  const offset = params.length;
  // Both scope builders number their own positional parameters starting at one.
  const directoryWhere = directory.where.replace(/\$(\d+)/g, (_, n) => '$' + (Number(n) + offset));
  params.push(...directory.params);
  const bind = value => '$' + params.push(value);
  // Enforce the former directory and managed-project checks before pagination.
  // A visible work record never grants access to an unrelated worker name.
  const {activeRole, employeeRecordId, employeeId} = req.user;
  let visibility = where + ' and e.organization_id=t.organization_id';
  if (activeRole === 'TeamLead') {
    visibility += ` and exists (
      select 1 from directory reviewer where reviewer.id=e.reporting_manager_id
        and (reviewer.id=${bind(employeeRecordId)} or reviewer.employee_id=${bind(employeeId)})
    )`;
  }
  if (activeRole === 'ProjectManager') {
    visibility += ` and exists (
      select 1 from timesheet_entries managed join projects project on project.id=managed.project_id
      where managed.timesheet_id=t.id and managed.work_type='Project Work'
        and project.organization_id=t.organization_id and project.legal_entity_id=t.legal_entity_id
        and project.manager_id in (${bind(employeeRecordId)},${bind(employeeId)})
    )`;
  }
  const statusFilter = status === 'All' ? '' : 'and t.status = ' + bind(status);
  const weekFilter = week ? 'and t.week_ending = ' + bind(week) + '::date' : '';
  // Match the literal, case-insensitive display fields used by the inspected CSV.
  const name = 'coalesce(d.name, t.employee_id)';
  const workerFilter = workerSearch
    ? `and strpos(lower(${name}), lower(${bind(workerSearch)}::text)) > 0` : '';
  const projectFilter = projectSearch ? `and exists (
    select 1 from timesheet_entries te
    left join projects p on p.id=te.project_id and p.organization_id=t.organization_id and p.legal_entity_id=t.legal_entity_id
    where te.timesheet_id=t.id and strpos(lower(coalesce(nullif(p.name,''),te.client_name,'')),
      lower(${bind(projectSearch)}::text)) > 0
  )` : '';
  const binding = bind(JSON.stringify([req.user.sub, req.user.activeRole, req.organizationScope.organizationId,
    req.organizationScope.legalEntityId, status, week, workerSearch, projectSearch]));
  const start = cursor ? `(select position_in_queue from matching where id=${bind(cursor.id)}::uuid)` : '0';
  const revisionCheck = cursor ? `and revision=${bind(cursor.revision)}` : '';
  const weeks = cursor ? "'[]'::json" : `
    coalesce((select json_agg(week order by week desc) from (
      select distinct t.week_ending::text as week
      from timesheets t join employees e on e.id=t.employee_id ${visibility}
    ) visible_weeks), '[]'::json)`;
  return {params, sql: `
    with directory as (
      select e.id,e.employee_id,e.name from employees e ${directoryWhere}
    ), matching as (
      select t.id,t.updated_at,t.week_ending,t.status,${name} worker_name,
        row_number() over (order by t.week_ending desc,t.updated_at desc,t.id) position_in_queue
      from timesheets t
      join employees e on e.id=t.employee_id
      left join directory d on d.id=t.employee_id
      ${visibility} ${statusFilter} ${weekFilter} ${workerFilter} ${projectFilter}
    ), selection as (
      select count(*) total, ${start} page_start,
        encode(sha256(convert_to(${binding}::text || coalesce(string_agg(
          json_build_array(id,week_ending,updated_at,status,worker_name)::text,',' order by position_in_queue
        ),''),'UTF8')),'hex') revision
      from matching
    ), page as (
      select m.* from matching m cross join selection
      where position_in_queue > page_start and position_in_queue <= page_start + ${pageSize} ${revisionCheck}
    )
    select revision, ${weeks} weeks,
      (page_start is not null ${revisionCheck}) valid,
      case when total > page_start + ${pageSize}
        then (select id from page order by position_in_queue desc limit 1) end next_id,
      coalesce((select json_agg(item order by item.position_in_queue) from (
        select sheet.*,p.worker_name,p.position_in_queue from (
          ${timesheetRowsSql('where t.id in (select id from page)')}
        ) sheet join page p on p.id=sheet.id
      ) item),'[]'::json) as rows
    from selection
  `};
}

export const createApprovalPageHandler = (run, isStrictIsoDate, employeeDirectoryScope) => (req, res) => {
  res.set('Cache-Control', 'no-store');
  const {status, week} = req.query;
  const parsed = filters.safeParse(req.body);
  if (!parsed.success || !approvalDeskStatuses.includes(status) ||
      Object.keys(req.query).some(key => !['status','week'].includes(key)) ||
      (week !== undefined && !isStrictIsoDate(week))) {
    return res.status(400).json({error:'Timesheet approval selection is invalid.'});
  }
  const {params, sql} = approvalPageQuery(req, {status, week, ...parsed.data}, employeeDirectoryScope);
  return run(res, sql, params, ([result]) => {
    if (!result.valid) {
      res.status(409);
      return {error:'Approval records changed. Reload approvals before continuing.'};
    }
    return {
      rows:result.rows.map(({position_in_queue, ...row}) => projectTimesheetDuplicateCheck(row)),
      weeks:result.weeks,
      nextCursor:result.next_id ? {id:result.next_id, revision:result.revision} : null,
    };
  });
};
