import {createHash} from 'node:crypto';
import {z} from 'zod';
import {quoteCsvCell} from '../../../shared/csv-cell.mjs';
import {redactAuditHistoryRows, redactIdentityFields} from './scoped-history-view.mjs';

const selectedRows = z.object({
  rowIds: z.array(z.string().uuid().transform(id=>id.toLowerCase())).min(1).max(500)
    .refine(ids=>new Set(ids).size===ids.length),
}).strict();
const selection = z.union([selectedRows,z.object({mode:z.literal('traceability')}).strict()]);
const headers = ['timestamp','user','role','module','action','target','oldValue','newValue','details'];
const provenanceColumns = {
  id:'id',userId:'user_id',userName:'user_name',userRole:'user_role',activeRole:'active_role',
  source:'source',correlationId:'correlation_id',operationId:'operation_id',importBatchId:'import_batch_id',
  sourceIdentifier:'source_identifier',importProcessingResult:'import_processing_result',action:'action',
  module:'module',details:'details',entityType:'entity_type',entityId:'entity_id',oldValue:'old_value',
  newValue:'new_value',reason:'reason',ipAddress:'ip_address',sessionId:'session_id',
};
const snapshot = (value, fallback, isChange = true) => {
  if (value === null || value === undefined) return fallback;
  if (isChange && value === '') return '""';
  return typeof value === 'string' ? value : JSON.stringify(value);
};
const selectedValues = row => [
  new Date(row.created_at).toISOString(), row.user_name, row.user_role, row.module, row.action,
  row.entity_id || row.details, snapshot(row.old_value, 'N/A'),
  snapshot(row.new_value, row.action), row.reason || row.details,
];
const traceabilityValues = row => [
  ...Object.values(provenanceColumns).map(key =>
    snapshot(row[key], '', key === 'old_value' || key === 'new_value')),
  new Date(row.created_at).toISOString(),
];
const renderCsv = (rows, full) => [
  full ? [...Object.keys(provenanceColumns),'timestamp'] : headers,
  ...rows.map(row=>(full ? traceabilityValues(row) : selectedValues(row)).map(redactIdentityFields)),
].map(row => row.map(quoteCsvCell).join(',')).join('\n');

export const createAuditCsvExport = ({pool, audit, logError, auditHistoryQuery}) => async (req, res) => {
  res.set('Cache-Control','no-store');
  const command = selection.safeParse(req.body);
  if (!command.success || Object.keys(req.query).length) {
    return res.status(400).json({error:'Select unique audit entries from the current history.'});
  }
  const rowIds = 'rowIds' in command.data ? command.data.rowIds : null;
  const {organizationId,legalEntityId} = req.organizationScope;
  let client;
  try {
    client = await pool.connect();
    await client.query('begin isolation level repeatable read');
    const scope = [organizationId,legalEntityId];
    const {rows} = rowIds
      ? await client.query(`select recent.* from (${auditHistoryQuery}) recent
          where recent.id=any($3::uuid[]) order by recent.created_at desc,recent.id desc`,[...scope,rowIds])
      : await client.query(auditHistoryQuery, scope);
    if (rowIds && rows.length !== rowIds.length) {
      await client.query('rollback');
      return res.status(409).json({error:'Audit selection is unavailable. Reload the history before exporting.'});
    }
    const [{generated_at}] = (await client.query('select transaction_timestamp() generated_at')).rows;
    const generatedAt = new Date(generated_at).toISOString();
    const fileName = 'audit-logs-' + generatedAt.slice(0,10) + '.csv';
    const csv = renderCsv(redactAuditHistoryRows(rows), !rowIds);
    const sha256 = createHash('sha256').update(csv).digest('hex');
    const recordCount = rows.length;
    const selected = {generatedAt,fileName,recordCount,rowIds:rows.map(row=>row.id),sha256,bytes:Buffer.byteLength(csv)};
    if (!rowIds) {
      const {rows:[history]} = await client.query(`insert into import_export_logs
        (operation,channel,file_name,status,total_rows,valid_rows,error_rows,user_name,organization_id,legal_entity_id)
        values('Export','Full Traceability Audit',$1,'Success',$2,$2,0,$3,$4,$5) returning id`,
      [fileName,recordCount,req.user.username,...scope]);
      selected.historyId = history.id;
    }
    await audit(client,req,{
      action:'Export Audit History', module:'Audit Trail', entityType:'Audit history export',
      entityId:req.operationId, details:'Generated selected-scope audit CSV', source:'Web',
      newValue:selected,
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
