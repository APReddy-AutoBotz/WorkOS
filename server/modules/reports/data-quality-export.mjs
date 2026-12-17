import {createHash} from 'node:crypto';
import {z} from 'zod';
import {quoteCsvCell} from '../../../shared/csv-cell.mjs';

const evidenceColumns = ['severity','workDate','rateKind','submissionId','decisionId','projectBindingId','engagementId',
  'approvalInstanceId','approvalStage','reviewStatus',
  'periodId','periodCode','periodStartsOn','periodEndsOn','submissionPolicyId','deadlineAt','graceEndsAt'];
const headers = ['generatedAt','confidenceScore','issueType','entityType','entityId','entity','owner','impact','suggestedAction',...evidenceColumns];

export const dataQualityIssueType = z.string().max(96).regex(/^[A-Za-z][A-Za-z0-9/-]*(?: [A-Za-z0-9/-]+)*$/);
const exportFilters = z.object({issueType:dataQualityIssueType.optional()}).strict();

export function dataQualityExport({pool, getDataQualityPayload, audit}) {
  return async (req, res, next) => {
    const input = exportFilters.safeParse(req.body ?? {});
    if (!input.success || Object.keys(req.query).length) {
      return res.status(400).json({error:'The Data Quality export accepts only an issue-type filter.'});
    }
    const issueType = input.data.issueType ?? null;
    let client;
    try {
      client = await pool.connect();
      await client.query('begin isolation level repeatable read');
      const report = await getDataQualityPayload(req, client, null, 0, issueType);
      const {generatedAt, score} = report;
      const rows = report.issues.map(issue => [
        generatedAt, score, issue.issue_type, issue.entity_type, issue.entity_id,
        issue.entity, issue.owner, issue.impact, issue.suggested_action,
        ...evidenceColumns.map(key => issue.evidence?.[key] ?? ''),
      ]);
      const issueCount = rows.length;
      if (!issueCount) rows.push([generatedAt,score,'No open issues',...Array(headers.length - 3).fill('')]);
      const records = issueType ? [[...headers,'filterIssueType'],...rows.map(row => [...row,issueType])] : [headers,...rows];
      const csv = records.map(row => row.map(quoteCsvCell).join(',')).join('\n');
      const fileName = 'data-quality-report-' + generatedAt.slice(0,10) + '.csv';
      const sha256 = createHash('sha256').update(csv).digest('hex');
      await audit(client,req,{
        action:'Export Data Quality', module:'Reports', entityType:'Data quality report', entityId:req.operationId,
        details:'Generated scoped data-quality CSV', source:'Web',
        newValue:{generatedAt, fileName, issueCount, totalRecords:report.totalRecords, score, filters:{issueType},
          sha256, bytes:Buffer.byteLength(csv)},
      });
      await client.query('commit');
      res.set('Cache-Control','no-store').json({fileName,generatedAt,issueCount,sha256,csv});
    } catch (error) {
      if (client) await client.query('rollback').catch(() => {});
      next(error);
    } finally {
      client?.release();
    }
  };
}
