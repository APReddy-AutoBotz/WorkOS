// Record only the server-owned outcome. Each accepted row keeps its own domain audit.
export function recordAppliedImportBatch(audit, client, req, batch, source, previewBatchId) {
  return audit(client, req, {
    module: 'Import',
    action: 'Record Import Batch Outcome',
    entityType: 'ImportBatch',
    entityId: batch.id,
    oldValue: null,
    newValue: {
      channel: batch.channel,
      schemaVersion: batch.schema_version,
      status: batch.status,
      totalRows: batch.total_rows,
      validRows: batch.valid_rows,
      errorRows: batch.error_rows,
      ...(previewBatchId && {previewBatchId}),
    },
    details: 'Recorded CSV import batch outcome',
    source,
    importBatchId: batch.id,
    importProcessingResult: batch.status,
  });
}
