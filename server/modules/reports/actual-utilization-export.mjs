import {createHash} from 'node:crypto';
import {actualWorklogFilename, actualWorklogSelection} from '../../../shared/actual-worklog-report.mjs';
import {normalizeTimesheetReportFields} from '../../../shared/timesheet-report-fields.mjs';
import {exportUtilization} from './utilization-export.mjs';

export const actualUtilizationExport = options => exportUtilization(options, async (client, req, command) => {
  const scoped = options.timesheetListQuery(req, command.month);
  const {rows} = await client.query(scoped.sql, scoped.params);
  const {params, where} = options.employeeDirectoryScope(req);
  params.push([...new Set(rows.map(row => row.employee_id))]);
  const directory = await client.query(`select e.id,e.name from employees e ${where}
    and e.id = any($${params.length}::text[])`, params);
  const names = new Map(directory.rows.map(row => [row.id,row.name]));
  const sheets = rows.map(row => normalizeTimesheetReportFields(row, names.get(row.employee_id)));
  const {rows:[settings]} = await client.query("select value from system_settings where key='expectedWeeklyHours'");
  const expectedWeeklyHours = Number(settings?.value ?? 40);
  const {sourceDate, month, status, mode, search} = command;
  const selection = actualWorklogSelection(sheets, command, expectedWeeklyHours);
  if (createHash('sha256').update(selection.observation).digest('hex') !== command.expectedDigest) return null;
  return {
    sourceDate,
    expectedWeeklyHours,
    formatVersion: 'workos.actual-utilization/1',
    channel: 'Actual Utilization',
    fileName: actualWorklogFilename(mode),
    rows: selection.rows,
    csv: selection.csv,
    filters: {month, status, mode, ...(mode === 'visible' ? {search} : {}), timesheetIds:selection.ids},
    reportToken: command.expectedDigest,
  };
});
