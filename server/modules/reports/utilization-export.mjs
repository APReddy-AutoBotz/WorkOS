import {createHash} from 'node:crypto';
import {canonicalHours} from '../../../shared/work-hours.mjs';
import {quoteCsvCell} from '../../../shared/csv-cell.mjs';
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

export function plannedUtilizationToken(report, req) {
  const {organizationId, legalEntityId} = req.organizationScope;
  const {sourceDate, expectedWeeklyHours, thresholds, rows} = report;
  const roster = rows.map(row => [
    row.id, ...commonCells(row), row.status, row.utilization_eligible, row.designation,
    row.primary_country_director_id, [...row.mapped_country_director_ids].sort(),
    row.country_director_name, ...measurements(row, expectedWeeklyHours), approvedWeek(row),
  ]);
  return digest(JSON.stringify([organizationId, legalEntityId, req.user.sub, req.user.activeRole,
    sourceDate, expectedWeeklyHours, thresholds, roster]));
}

async function analysisFile(client, req, report, _command, generatedDate) {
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
    filters: {date: sourceDate, roster: 'scoped eligible workers'},
  };
}

function plannedFile(_client, req, report, command) {
  const {sourceDate, expectedWeeklyHours, rows} = report;
  if (plannedUtilizationToken(report, req) !== command.expectedToken) return null;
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

export function exportUtilization({pool, commandSchema, audit, logError}, readFile) {
  return async (req, res) => {
    const parsed = commandSchema.safeParse(req.body ?? {});
    if (!parsed.success || Object.keys(req.query).length)
      return res.status(400).json({error:'Provide a valid utilization export request.'});

    let client;
    try {
      client = await pool.connect();
      await client.query('begin isolation level repeatable read');
      const {rows:[{stamp}]} = await client.query('select transaction_timestamp() stamp');
      const generatedAt = new Date(stamp).toISOString();
      const generatedDate = generatedAt.slice(0,10);
      const {organizationId, legalEntityId} = req.organizationScope;
      const file = await readFile(client, req, parsed.data, generatedDate);
      if (!file) {
        await client.query('rollback');
        return res.status(409).json({error:'Utilization changed or the selection is unavailable. Refresh the report before exporting.'});
      }

      const {channel, fileName, columns, rows, formatVersion, filters, reportToken, sourceDate, expectedWeeklyHours} = file;
      const csv = file.csv ?? [columns,...rows].map(row => row.map(quoteCsvCell).join(',')).join('\n');
      const recordCount = rows.length;
      const sha256 = digest(csv);
      const {rows:[history]} = await client.query(`
        insert into import_export_logs
          (operation, channel, file_name, status, total_rows, valid_rows, error_rows,
            user_name, organization_id, legal_entity_id)
        values('Export',$1,$2,'Success',$3,$3,0,$4,$5,$6) returning id
      `,[channel,fileName,recordCount,req.user.username,organizationId,legalEntityId]);
      await audit(client, req, {
        action: 'Export ' + channel,
        module: 'Reports',
        entityType: channel.toLowerCase() + ' report',
        entityId: req.operationId,
        importBatchId: history.id,
        details: 'Generated scoped ' + channel.toLowerCase() + ' CSV',
        newValue: {formatVersion, fileName, sourceDate, generatedAt, expectedWeeklyHours, filters,
          reportToken, recordCount, historyId:history.id, sha256, bytes:Buffer.byteLength(csv)},
      });
      await client.query('commit');
      return res.set('Cache-Control','no-store').json({fileName,formatVersion,sourceDate,generatedAt,recordCount,sha256,csv});
    } catch (error) {
      if (client) await client.query('rollback').catch(() => {});
      logError(error);
      return res.status(503).json({error:'Utilization export could not be confirmed. Check export history before retrying.'});
    } finally {
      client?.release();
    }
  };
}

function exportPlannedReport(options, makeFile) {
  return exportUtilization(options, async (client, req, command, generatedDate) => {
    const report = await options.readUtilizationReport(client, req, 'planned', {date:command.date ?? generatedDate});
    const file = await makeFile(client, req, report, command, generatedDate);
    return file && {...file, sourceDate:report.sourceDate, expectedWeeklyHours:report.expectedWeeklyHours};
  });
}

export const utilizationAnalysisExport = options => exportPlannedReport(options, analysisFile);
export const plannedUtilizationExport = options => exportPlannedReport(options, plannedFile);
