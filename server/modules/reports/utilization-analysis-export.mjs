import {createHash} from 'node:crypto';
import {canonicalHours} from '../../../shared/work-hours.mjs';
import {quoteCsvCell} from '../../../shared/csv-cell.mjs';
import {brandedCsvFilename} from '../../../shared/report-filename.mjs';
import {readOrganizationReportBranding} from '../../organization-setup.mjs';

const formatVersion = 'workos.utilization-analysis/1';
const channel = 'Utilization Analysis';
const columns = [
  'employeeId', 'name', 'department', 'country', 'plannedUtilization', 'actualUtilization',
  'activeProjectCount', 'status', 'sourceDate', 'latestApprovedWeek', 'expectedWeeklyHours',
];

export function utilizationAnalysisExport({pool, readUtilizationReport, dateSchema, audit, logError}) {
  return async (req, res) => {
    const parsed = dateSchema.safeParse(req.body ?? {});
    if (!parsed.success || Object.keys(req.query).length)
      return res.status(400).json({error:'Provide an optional utilization report date.'});

    let client;
    try {
      client = await pool.connect();
      await client.query('begin isolation level repeatable read');
      const {rows:[{stamp}]} = await client.query('select transaction_timestamp() stamp');
      const generatedAt = new Date(stamp).toISOString();
      const generatedDate = generatedAt.slice(0,10);
      const {organizationId, legalEntityId} = req.organizationScope;
      const profile = await readOrganizationReportBranding(client, organizationId, generatedDate);
      const fileName = brandedCsvFilename('utilization-report.csv', profile?.branding?.reportBrand);
      const report = await readUtilizationReport(client, req, 'planned', {date: parsed.data.date ?? generatedDate});
      const {sourceDate, expectedWeeklyHours} = report;
      const rows = report.rows.map(row => {
        const latestApprovedWeek = row.latest_approved_week
          ? new Date(row.latest_approved_week).toISOString().slice(0,10) : null;
        return [
          row.employee_id, row.name, row.department, row.country,
          row.planned_utilization === null ? null : canonicalHours(row.planned_utilization),
          latestApprovedWeek && expectedWeeklyHours > 0 ? canonicalHours(row.actual_utilization) : null,
          row.active_project_count, row.status, sourceDate, latestApprovedWeek, expectedWeeklyHours,
        ];
      });
      const csv = [columns,...rows].map(row => row.map(quoteCsvCell).join(',')).join('\n');
      const recordCount = rows.length;
      const sha256 = createHash('sha256').update(csv).digest('hex');
      const {rows:[history]} = await client.query(`
        insert into import_export_logs
          (operation, channel, file_name, status, total_rows, valid_rows, error_rows,
            user_name, organization_id, legal_entity_id)
        values('Export',$1,$2,'Success',$3,$3,0,$4,$5,$6) returning id
      `,[channel,fileName,recordCount,req.user.username,organizationId,legalEntityId]);
      await audit(client, req, {
        action: 'Export Utilization Analysis',
        module: 'Reports',
        entityType: 'Utilization analysis report',
        entityId: req.operationId,
        importBatchId: history.id,
        details: 'Generated scoped utilization analysis CSV',
        newValue: {formatVersion, fileName, sourceDate, generatedAt, expectedWeeklyHours,
          filters:{date: sourceDate, roster:'scoped eligible workers'}, recordCount,
          historyId:history.id, sha256, bytes:Buffer.byteLength(csv)},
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
