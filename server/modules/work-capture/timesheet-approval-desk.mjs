import {timesheetReadScope} from './timesheet-read-scope.mjs';
import {projectTimesheetDuplicateCheck} from './duplicate-entry-check.mjs';

const approvalRoles = new Set(['Admin', 'CountryDirector', 'ProjectManager', 'TeamLead']);
export const approvalDeskStatuses = Object.freeze(['All', 'Submitted', 'Approved', 'Rejected']);
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const pageSize = 100;

// The legacy reader and approval workspace share the full work evidence projection.
const timesheetRowsSql = where => `
    with visible as (select
      t header,t.id,t.updated_at,t.week_ending::text,work_capture_write_token(t.id) write_token,
      (select json_build_object('id',w.id,'sequence',w.sequence,'policyVersion',w.policy_version,'entryCount',jsonb_array_length(w.entries),'governedEntryCount',(select count(*) from jsonb_array_elements(w.entries) x where x->>'kind'='governed'),'submissionTiming',w.submission_timing,'duplicateCheck',case when w.duplicate_entry_check is not null then json_build_object('version',w.duplicate_entry_check->>'version','groupCount',jsonb_array_length(w.duplicate_entry_check->'groups')) else null end) from work_submission_evidence w where w.timesheet_id=t.id and w.organization_id=t.organization_id and w.legal_entity_id=t.legal_entity_id order by w.sequence desc limit 1) work_assurance,
      coalesce(json_agg((jsonb_build_object(
        'id', te.id,
        'employee_id', t.employee_id,
        'project_id', te.project_id,
        'project_name', p.name,
        'work_type', te.work_type,
        'client_name', te.client_name,
        'category', te.category,
        'work_date', te.work_date,
        'hours', te.hours,
        'hours_exact', te.hours::text,
        'remark', te.remark,
        'evidence_url', te.evidence_url,
        'work_reference', te.work_reference,'source_identity',te.source_identity,
        'status', t.status,
        'billable', te.billable,
        'week_ending', t.week_ending
      )||case when te.category_reference is not null then jsonb_build_object('category_code',te.category_code,'category_reference',te.category_reference)else '{}'::jsonb end) order by te.work_date, te.id) filter (where te.id is not null), '[]') as entries
    from timesheets t
    join employees e on e.id = t.employee_id
    left join timesheet_entries te on te.timesheet_id = t.id
    left join projects p on p.id = te.project_id
    ${where}
    group by t.id
    order by t.week_ending desc, t.updated_at desc)
    select (v.header).*,v.week_ending,v.write_token,v.work_assurance,v.entries,coalesce(w.value->v.id::text,'[]'::jsonb) capture_warnings from visible v
    cross join (select work_capture_overtime_warnings(array_agg(id)) value from visible) w
    order by v.week_ending desc,v.updated_at desc,v.id
  `;

export function timesheetListQuery(req, month = 'all') {
  const {params, where} = timesheetReadScope(req);
  const start = month === 'all' ? null : '$' + params.push(month + '-01');
  return {
    params,
    sql: timesheetRowsSql(start
      ? `${where} and t.week_ending >= ${start}::date and t.week_ending < ${start}::date + interval '1 month'`
      : where),
  };
}

export const createTimesheetListHandler = run => (req, res) => {
  const {params, sql} = timesheetListQuery(req);
  return run(res, sql, params, rows => rows.map(projectTimesheetDuplicateCheck));
};

const canReadApprovalDesk = ({activeRole,permissions}) => approvalRoles.has(activeRole)
  && (activeRole !== 'TeamLead' || permissions.includes('timesheets.approve'));

const refuseApprovalDesk = res =>
  res.status(403).json({error: 'Timesheet approval workspace is unavailable for the active role.'});

export const requireApprovalDeskAccess = (req, res, next) =>
  canReadApprovalDesk(req.user) ? next() : refuseApprovalDesk(res);

export const approvalDeskScope = req => timesheetReadScope({
  user:req.user,
  organizationScope:req.organizationScope,
  query:req.user.activeRole === 'TeamLead' ? {view:'direct-report-review'} : {},
});

export const createTimesheetApprovalDeskHandler = (run, isStrictIsoDate) => (req, res) => {
  if (!canReadApprovalDesk(req.user)) return refuseApprovalDesk(res);
  const {status = 'Submitted', ids, after, week} = req.query;
  const selected = typeof ids === 'string' ? ids.toLowerCase().split(',') : [];
  if (Object.keys(req.query).some(key => !['status', 'ids', 'after', 'week'].includes(key)) ||
      !approvalDeskStatuses.includes(status) ||
      week !== undefined && !isStrictIsoDate(week) ||
      after !== undefined && (typeof after !== 'string' || !uuid.test(after)) ||
      ids !== undefined && (req.query.status !== undefined || after !== undefined || week !== undefined ||
        !selected.length || selected.length > 25 || selected.some(id => !uuid.test(id)) ||
        new Set(selected).size !== selected.length)) {
    return res.status(400).json({error: 'Timesheet approval selection is invalid.'});
  }
  const {params, where} = approvalDeskScope(req);
  const append = value => {
    params.push(value);
    return '$' + params.length;
  };
  const statusOrIds = selected.length
    ? `and t.id = any(${append(selected)}::uuid[])`
    : status === 'All' ? '' : `and t.status = ${append(status)}`;
  const weekFilter = week ? `and t.week_ending = ${append(week)}::date` : '';
  const cursor = after ? `and t.id > ${append(after)}::uuid` : '';
  const weeks = selected.length || after ? "'[]'::json" : `
    coalesce((select json_agg(week order by week desc) from (
      select distinct t.week_ending::text as week
      from timesheets t join employees e on e.id=t.employee_id ${where}
    ) visible_weeks), '[]'::json)`;
  return run(res, `
    with candidates as (
      select t.id from timesheets t join employees e on e.id=t.employee_id
      ${where} ${statusOrIds} ${weekFilter} ${cursor}
      order by t.id limit ${pageSize + 1}
    ), page as (
      select id from candidates order by id limit ${pageSize}
    )
    select coalesce((select json_agg(sheet) from (
      ${timesheetRowsSql('where t.id in (select id from page)')}
    ) sheet), '[]'::json) as rows,
      ${weeks} as weeks,
      case when (select count(*) from candidates) > ${pageSize}
        then (select id from page order by id desc limit 1) end as next_cursor
  `, params, ([result]) => ({
    rows: result.rows.map(projectTimesheetDuplicateCheck), weeks: result.weeks, nextCursor: result.next_cursor,
  }));
};
