import {createHash} from 'node:crypto';
import {
  timesheetApprovalCsvFilename, timesheetApprovalCsvHeader, timesheetApprovalCsvLine,
  timesheetApprovalMatchesSearch, timesheetApprovalObservation,
} from '../../../shared/timesheet-approval-csv.mjs';
import {normalizeTimesheetReportFields} from '../../../shared/timesheet-report-fields.mjs';
import {scopedCsvExport} from '../reports/scoped-csv-export.mjs';
import {approvalDeskScope} from './timesheet-approval-desk.mjs';

const sha256 = text => createHash('sha256').update(text).digest('hex');

async function readTimesheetApprovalFile(client, req, command, generatedDate, employeeDirectoryScope) {
  const {status, week, workerSearch, projectSearch, timesheetIds, expectedDigest} = command;
  const {params,where} = approvalDeskScope(req);
  const ids = '$' + params.push(timesheetIds);
  const statusFilter = status === 'All' ? '' : 'and t.status = $' + params.push(status);
  const weekFilter = week ? 'and t.week_ending = $' + params.push(week) + '::date' : '';

  const {rows} = await client.query(`
    select t.id, t.employee_id, t.week_ending::text,
      t.status, t.approved_by, t.rejected_by, t.rejection_reason,
      coalesce(json_agg(json_build_object(
        'id', te.id, 'project_id', te.project_id, 'project_name', p.name,
        'work_type', te.work_type, 'client_name', te.client_name, 'category', te.category,
        'work_date', te.work_date::text, 'hours', te.hours, 'remark', te.remark
      ) order by te.work_date, te.id) filter (where te.id is not null), '[]') as entries
    from timesheets t
    join employees e on e.id=t.employee_id and e.organization_id=t.organization_id and e.legal_entity_id=t.legal_entity_id
    left join timesheet_entries te on te.timesheet_id=t.id
    left join projects p on p.id=te.project_id and p.organization_id=t.organization_id and p.legal_entity_id=t.legal_entity_id
    ${where} and t.id=any(${ids}::uuid[]) ${statusFilter} ${weekFilter}
    group by t.id
  `, params);
  if (rows.length !== timesheetIds.length) return null;

  const directory = employeeDirectoryScope(req);
  const workers = '$' + directory.params.push([...new Set(rows.map(row => row.employee_id))]);
  const {rows:employees} = await client.query(`
    select e.id,e.name from employees e ${directory.where} and e.id=any(${workers}::text[])
  `, directory.params);
  const names = new Map(employees.map(employee => [employee.id,employee.name]));
  const sheets = new Map(rows.map(row => [row.id,normalizeTimesheetReportFields(row,names.get(row.employee_id))]));
  const csvLines = [timesheetApprovalCsvHeader];
  for (const id of timesheetIds) {
    const sheet = sheets.get(id);
    if (!timesheetApprovalMatchesSearch(sheet, workerSearch, projectSearch)) return null;
    for (const entry of sheet.entries) csvLines.push(timesheetApprovalCsvLine(sheet,entry));
  }
  const csv = csvLines.join('');
  const digest = sha256(timesheetApprovalObservation(command,sha256(csv)));
  if (digest !== expectedDigest) return null;

  return {
    channel:'Timesheet Approval',
    sourceDate:generatedDate,
    formatVersion:'workos.timesheet-approval/1',
    fileName:timesheetApprovalCsvFilename(generatedDate),
    csv,
    recordCount:csvLines.length-1,
    filters:{status,week,workerSearch,projectSearch,timesheetIds},
    reportToken:digest,
  };
}

export const timesheetApprovalExport = options => scopedCsvExport({
  ...options, label:'Timesheet approval', auditModule:'Timesheet Governance',
}, (client, req, command, generatedDate) =>
  readTimesheetApprovalFile(client, req, command, generatedDate, options.employeeDirectoryScope));
