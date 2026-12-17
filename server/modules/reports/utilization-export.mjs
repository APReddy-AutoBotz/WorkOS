import {createHash} from 'node:crypto';
import {canonicalHours} from '../../../shared/work-hours.mjs';
import {scopedCsvExport} from './scoped-csv-export.mjs';
import {brandedCsvFilename} from '../../../shared/report-filename.mjs';
import {readOrganizationReportBranding} from '../../organization-setup.mjs';

const analysisColumns = [
  'employeeId', 'name', 'department', 'country', 'plannedUtilization', 'actualUtilization',
  'activeProjectCount', 'status', 'sourceDate', 'latestApprovedWeek', 'expectedWeeklyHours',
];
const plannedColumns = [
  'employeeId', 'name', 'department', 'country', 'countryDirector', 'plannedUtilization',
  'actualUtilization', 'activeProjectCount', 'status', 'utilizationEligible', 'sourceDate',
  'latestApprovedWeek', 'expectedWeeklyHours',
];

const digest = content => createHash('sha256').update(content).digest('hex');
const approvedWeek = row => row.latest_approved_week
  ? new Date(row.latest_approved_week).toISOString().slice(0, 10) : null;
const measurements = (row, weeklyHours) => [
  row.planned_utilization === null ? null : canonicalHours(row.planned_utilization),
  approvedWeek(row) && weeklyHours > 0 ? canonicalHours(row.actual_utilization) : null,
  row.active_project_count,
];
const commonCells = row => [row.employee_id, row.name, row.department, row.country];

export function utilizationRosterToken(report, req) {
  const {organizationId, legalEntityId} = req.organizationScope;
  const {sourceDate, expectedWeeklyHours, thresholds, rows} = report;
  const roster = rows.map(row => [
    row.id, ...commonCells(row), row.status, row.utilization_eligible, row.designation,
    row.primary_country_director_id, [...row.mapped_country_director_ids].sort(),
    row.country_director_name, ...measurements(row, expectedWeeklyHours), approvedWeek(row),
  ]);
  return digest(JSON.stringify([organizationId, legalEntityId, req.user.sub, req.user.activeRole,
    sourceDate, expectedWeeklyHours, thresholds, roster,
    // Keep planned report tokens stable while separating the weekly report.
    ...(report.mode === 'actual' ? ['latest-approved-week/1'] : [])]));
}

async function analysisFile(client, req, report, command, generatedDate) {
  const {expectedWeeklyToken} = command;
  if (expectedWeeklyToken && utilizationRosterToken(report, req) !== expectedWeeklyToken) return null;
  const {sourceDate, expectedWeeklyHours} = report;
  const profile = await readOrganizationReportBranding(client, req.organizationScope.organizationId, generatedDate);
  return {
    formatVersion: 'workos.utilization-analysis/1',
    channel: 'Utilization Analysis',
    fileName: brandedCsvFilename('utilization-report.csv', profile?.branding?.reportBrand),
    columns: analysisColumns,
    rows: report.rows.map(row => [
      ...commonCells(row), ...measurements(row, expectedWeeklyHours), row.status,
      sourceDate, approvedWeek(row), expectedWeeklyHours,
    ]),
    filters: {date: sourceDate, roster: 'scoped eligible workers',
      ...(expectedWeeklyToken ? {basis: 'latest approved week'} : {})},
    reportToken: expectedWeeklyToken,
  };
}

function plannedFile(_client, req, report, command) {
  const {sourceDate, expectedWeeklyHours, rows} = report;
  if (utilizationRosterToken(report, req) !== command.expectedToken) return null;
  const available = new Map(rows.filter(row =>
    row.planned_utilization !== null && row.active_project_count !== null).map(row => [row.id, row]));
  if (command.workerIds.some(id => !available.has(id))) return null;
  return {
    formatVersion: 'workos.planned-utilization/1',
    channel: 'Planned Utilization',
    fileName: 'planned-utilization-export.csv',
    columns: plannedColumns,
    rows: command.workerIds.map(id => {
      const row = available.get(id);
      return [
        ...commonCells(row), row.country_director_name || row.primary_country_director_id,
        ...measurements(row, expectedWeeklyHours), row.status, 'Yes',
        sourceDate, approvedWeek(row), expectedWeeklyHours,
      ];
    }),
    filters: {date: sourceDate, workerIds: command.workerIds},
    reportToken: command.expectedToken,
  };
}

export const exportUtilization = (options, readFile) => scopedCsvExport({
  ...options,
  label:'Utilization',
}, readFile);

function exportRoster(options, makeFile) {
  return exportUtilization(options, async (client, req, command, generatedDate) => {
    const mode = command.expectedWeeklyToken ? 'actual' : 'planned';
    const report = await options.readUtilizationReport(client, req, mode, {date:command.date ?? generatedDate});
    const file = await makeFile(client, req, report, command, generatedDate);
    return file && {...file, sourceDate:report.sourceDate, expectedWeeklyHours:report.expectedWeeklyHours};
  });
}

export const utilizationAnalysisExport = options => exportRoster(options, analysisFile);
export const plannedUtilizationExport = options => exportRoster(options, plannedFile);
