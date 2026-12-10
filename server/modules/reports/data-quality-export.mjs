import {createHash} from 'node:crypto';
import {quoteCsvCell} from '../../../shared/csv-cell.mjs';

const evidenceColumns = ['severity','workDate','rateKind','submissionId','decisionId','projectBindingId','engagementId',
  'approvalInstanceId','approvalStage','reviewStatus',
  'periodId','periodCode','periodStartsOn','periodEndsOn','submissionPolicyId','deadlineAt','graceEndsAt'];
const headers = ['generatedAt','confidenceScore','issueType','entityType','entityId','entity','owner','impact','suggestedAction',...evidenceColumns];

export function dataQualityExport({pool, getDataQualityPayload, audit}) {
  return async (req, res, next) => {
    if (Object.keys(req.body ?? {}).length || Object.keys(req.query).length) {
      return res.status(400).json({error:'The data-quality export accepts no report overrides.'});
    }
    let client;
    try {
      client = await pool.connect();
      await client.query('begin isolation level repeatable read');
      const report = await getDataQualityPayload(req, client, null);
      const {generatedAt, score, issueCount} = report;
      const rows = report.issues.map(issue => [
        generatedAt, score, issue.issue_type, issue.entity_type, issue.entity_id,
        issue.entity, issue.owner, issue.impact, issue.suggested_action,
        ...evidenceColumns.map(key => issue.evidence?.[key] ?? ''),
      ]);
      if (!rows.length) rows.push([generatedAt,score,'No open issues',...Array(headers.length - 3).fill('')]);
      const csv = [headers,...rows].map(row => row.map(quoteCsvCell).join(',')).join('\n');
      const fileName = 'data-quality-report-' + generatedAt.slice(0,10) + '.csv';
      await audit(client,req,{
        action:'Export Data Quality', module:'Reports', entityType:'Data quality report', entityId:req.operationId,
        details:'Generated scoped data-quality CSV', source:'Web',
        newValue:{generatedAt, fileName, issueCount, totalRecords:report.totalRecords, score,
          sha256:createHash('sha256').update(csv).digest('hex'), bytes:Buffer.byteLength(csv)},
      });
      await client.query('commit');
      res.set('Cache-Control','no-store').json({fileName,generatedAt,issueCount,csv});
    } catch (error) {
      if (client) await client.query('rollback').catch(() => {});
      next(error);
    } finally {
      client?.release();
    }
  };
}
