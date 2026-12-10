import {createHash} from 'node:crypto';
import {quoteCsvCell} from '../../../shared/csv-cell.mjs';

export function scopedCsvExport({pool, commandSchema, audit, logError, label, auditModule = 'Reports'}, readFile) {
  return async (req, res) => {
    const parsed = commandSchema.safeParse(req.body ?? {});
    if (!parsed.success || Object.keys(req.query).length)
      return res.status(400).json({error:`Provide a valid ${label.toLowerCase()} export request.`});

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
        return res.status(409).json({error:`${label} changed or the selection is unavailable. Refresh the report before exporting.`});
      }

      const {channel, fileName, columns, rows, formatVersion, filters, reportToken, sourceDate, expectedWeeklyHours} = file;
      const csv = file.csv ?? [columns,...rows].map(row => row.map(quoteCsvCell).join(',')).join('\n');
      const recordCount = file.recordCount ?? rows.length;
      const sha256 = createHash('sha256').update(csv).digest('hex');
      const {rows:[history]} = await client.query(`
        insert into import_export_logs
          (operation, channel, file_name, status, total_rows, valid_rows, error_rows,
            user_name, organization_id, legal_entity_id)
        values('Export',$1,$2,'Success',$3,$3,0,$4,$5,$6) returning id
      `,[channel,fileName,recordCount,req.user.username,organizationId,legalEntityId]);
      await audit(client, req, {
        action: 'Export ' + channel,
        module: auditModule,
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
      return res.status(503).json({error:`${label} export could not be confirmed. Check export history before retrying.`});
    } finally {
      client?.release();
    }
  };
}
