import {createHash} from 'node:crypto';
import {z} from 'zod';
import {quoteCsvCell} from '../../../shared/csv-cell.mjs';
import {redactAuditHistoryRows, redactIdentityFields} from './scoped-history-view.mjs';

const selection = z.object({
  rowIds: z.array(z.string().uuid().transform(id=>id.toLowerCase())).min(1).max(500)
    .refine(ids=>new Set(ids).size===ids.length),
}).strict();
const headers = ['timestamp','user','role','module','action','target','oldValue','newValue','details'];
const snapshot = (value, fallback) => {
  if (value === null || value === undefined || value === '') return fallback;
  return typeof value === 'string' ? value : JSON.stringify(value);
};
const renderCsv = rows => [headers, ...rows.map(row => [
  new Date(row.created_at).toISOString(), row.user_name, row.user_role, row.module, row.action,
  row.entity_id || row.details, snapshot(row.old_value, 'N/A'),
  snapshot(row.new_value, row.action), row.reason || row.details,
].map(redactIdentityFields))].map(row => row.map(quoteCsvCell).join(',')).join('\n');

export const createAuditCsvExport = ({pool, audit, logError, auditHistoryQuery}) => async (req, res) => {
  res.set('Cache-Control','no-store');
  const command = selection.safeParse(req.body);
  if (!command.success || Object.keys(req.query).length) {
    return res.status(400).json({error:'Select unique audit entries from the current history.'});
  }
  const {rowIds} = command.data;
  const {organizationId,legalEntityId} = req.organizationScope;
  let client;
  try {
    client = await pool.connect();
    await client.query('begin isolation level repeatable read');
    const {rows} = await client.query(`select recent.* from (${auditHistoryQuery}) recent
      where recent.id=any($3::uuid[]) order by recent.created_at desc,recent.id desc`,
    [organizationId,legalEntityId,rowIds]);
    if (rows.length !== rowIds.length) {
      await client.query('rollback');
      return res.status(409).json({error:'Audit selection is unavailable. Reload the history before exporting.'});
    }
    const [{generated_at}] = (await client.query('select transaction_timestamp() generated_at')).rows;
    const generatedAt = new Date(generated_at).toISOString();
    const fileName = 'audit-logs-' + generatedAt.slice(0,10) + '.csv';
    const csv = renderCsv(redactAuditHistoryRows(rows));
    const sha256 = createHash('sha256').update(csv).digest('hex');
    const recordCount = rows.length;
    await audit(client,req,{
      action:'Export Audit History', module:'Audit Trail', entityType:'Audit history export',
      entityId:req.operationId, details:'Generated selected-scope audit CSV', source:'Web',
      newValue:{generatedAt, fileName, recordCount, rowIds:rows.map(row=>row.id), sha256,
        bytes:Buffer.byteLength(csv)},
    });
    await client.query('commit');
    return res.json({fileName,generatedAt,recordCount,sha256,csv});
  } catch (error) {
    if (client) await client.query('rollback').catch(()=>{});
    logError(error);
    return res.status(503).json({error:'Audit export could not be confirmed. Check audit history before retrying.'});
  } finally {
    client?.release();
  }
};
