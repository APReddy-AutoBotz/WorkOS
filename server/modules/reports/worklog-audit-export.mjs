import {z} from 'zod';
import {toCsv} from '../../../shared/csv-records.mjs';
import {normalizeTimesheetReportFields} from '../../../shared/timesheet-report-fields.mjs';
import {brandedCsvFilename} from '../../../shared/report-filename.mjs';
import {readOrganizationReportBranding} from '../../organization-setup.mjs';
import {timesheetReadScope} from '../work-capture/timesheet-read-scope.mjs';
import {timesheetEntryReport} from '../work-capture/timesheet-entry-report.mjs';
import {scopedCsvExport} from './scoped-csv-export.mjs';

async function worklogRows(client, req, buildProjectScopeWhere) {
  const {params, where} = timesheetReadScope(req);
  const personal = ['Employee', 'TeamLead'].includes(req.user.activeRole);
  const canonicalWorker = personal ? 'and t.employee_id=$1' : '';
  const projectVisible = personal ? 'p.id is not null' : buildProjectScopeWhere(req, params, 'p');
  const internalVisible = req.user.activeRole !== 'ProjectManager';
  // Count withheld rows only to determine coverage. Aggregate hours and entry
  // details from the authorized project and worker scope before building the CSV.
  const {rows} = await client.query(`
    select t.id,t.employee_id,t.week_ending::text,t.status,
      trim_scale(t.total_hours)::text as total_hours,trim_scale(t.billable_hours)::text as billable_hours,
      t.submitted_at,t.approved_by,t.approved_at,t.rejected_by,t.rejected_at,t.rejection_reason,t.updated_at,
      visible_work.entries,visible_work.visible_hours,visible_work.visible_billable_hours,
      visible_work.visible_count=visible_work.entry_count as complete,
      submission.id as submission_id,submission.sequence as submission_sequence
    from timesheets t
    join employees e on (e.id,e.organization_id,e.legal_entity_id)=(t.employee_id,t.organization_id,t.legal_entity_id)
    cross join lateral (
      select count(*) as entry_count, count(*) filter (where scoped.included) as visible_count,
        trim_scale(coalesce(sum(te.hours) filter (where scoped.included),0))::text as visible_hours,
        trim_scale(coalesce(sum(te.hours) filter (where scoped.included and te.billable),0))::text as visible_billable_hours,
        coalesce(json_agg(${timesheetEntryReport} order by te.work_date,te.id) filter (where scoped.included),'[]') as entries
      from timesheet_entries te
      left join projects p on (p.id,p.organization_id,p.legal_entity_id)=(te.project_id,t.organization_id,t.legal_entity_id)
      cross join lateral (select (te.project_id is null and ${internalVisible})
        or (p.id is not null and (${projectVisible})) as included) scoped
      where te.timesheet_id=t.id
    ) visible_work
    left join lateral (
      select w.id,w.sequence from work_submission_evidence w
      where (w.organization_id,w.legal_entity_id,w.timesheet_id)=(t.organization_id,t.legal_entity_id,t.id)
        and visible_work.visible_count=visible_work.entry_count
      order by w.sequence desc limit 1
    ) submission on true
    ${where} ${canonicalWorker} and (visible_work.visible_count>0 or visible_work.entry_count=0)
    order by t.week_ending desc,
      case when visible_work.visible_count=visible_work.entry_count then t.updated_at end desc nulls last,t.id
  `, params);
  return rows;
}

const displayRow = (row, names, sourceDate) => {
  const sheet = normalizeTimesheetReportFields(row, names.get(row.employee_id));
  const {complete} = row;
  return {
    id: sheet.id, employeeId: sheet.employeeId, employeeName: sheet.employeeName, weekEnding: sheet.weekEnding,
    totalHours: complete ? row.total_hours : row.visible_hours,
    billableHours: complete ? row.billable_hours : row.visible_billable_hours,
    status: sheet.status, rejectionReason: complete ? sheet.rejectionReason : undefined,
    submittedAt: complete ? sheet.submittedAt : undefined, approvedAt: complete ? sheet.approvedAt : undefined,
    approvedBy: complete ? sheet.approvedBy : undefined, rejectedAt: complete ? sheet.rejectedAt : undefined,
    rejectedBy: complete ? sheet.rejectedBy : undefined, updatedAt: complete ? sheet.updatedAt : undefined,
    entries: JSON.stringify(sheet.entries),
    submissionId: row.submission_id, submissionSequence: row.submission_sequence,
    coverage: complete ? 'Complete timesheet' : 'Visible entries only', sourceDate,
  };
};

export const worklogAuditExport = options => scopedCsvExport({
  ...options, commandSchema: z.object({}).strict(), label: 'Worklog Audit',
}, async (client, req, _command, sourceDate) => {
  const rows = await worklogRows(client, req, options.buildProjectScopeWhere);
  const directory = options.employeeDirectoryScope(req);
  const workerIds = '$' + directory.params.push([...new Set(rows.map(row => row.employee_id))]);
  const {rows: workers} = await client.query(`select e.id,e.name from employees e ${directory.where}
    and e.id=any(${workerIds}::text[])`,directory.params);
  const names = new Map(workers.map(row => [row.id,row.name]));
  const profile = await readOrganizationReportBranding(client, req.organizationScope.organizationId, sourceDate);
  return {
    formatVersion: 'workos.worklog-audit/1', channel: 'Worklog Audit', sourceDate,
    fileName: brandedCsvFilename('timesheets.csv', profile?.branding?.reportBrand),
    filters: {roster: 'scoped worklogs', coverage: 'authorized entries'},
    recordCount: rows.length,
    csv: toCsv(rows.map(row => displayRow(row, names, sourceDate))),
  };
});
