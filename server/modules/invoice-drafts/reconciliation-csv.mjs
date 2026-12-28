import { quoteCsvCell } from '../../../shared/csv-cell.mjs';
import { capacityCanonical, capacityHash } from '../planning/worker-capacity-service.mjs';

export const RECONCILIATION_VERSION = 'workos.tm-reconciliation/1';
export const MILESTONE_RECONCILIATION_VERSION = 'workos.milestone-reconciliation/1';
export const SIGNED_DECIMAL = 'signed-decimal-v1';

// Only the server's monetary columns can contain signed numbers. Do not coerce,
// trim or round the decimal strings, or relax the shared protection for text.
function encodeRow(columns, cells, amountEncoding) {
  return cells.map((value, index) => {
    const column = columns[index];
    if (amountEncoding === SIGNED_DECIMAL && (column === 'amount' || column === 'base_amount') &&
        typeof value === 'string' && /^-(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(value)) {
      return '"' + value + '"';
    }
    return quoteCsvCell(value);
  }).join(',');
}

export const reconciliationToken = (scope, report) =>
  capacityHash(
    capacityCanonical({
      version: report.version ?? RECONCILIATION_VERSION,
      scope,
      engagementId: report.engagementId,
      items: report.items,
      missingEvents: report.missingEvents,
      totals: report.totals,
      controls: report.controls,
      exceptionCount: report.exceptionCount,
    }),
  );

export const reconciliationCsv = (scope, report, token, amountEncoding) => {
  const fields = [
    'record_type',
    'report_version',
    'organization_id',
    'legal_entity_id',
    'engagement_id',
    'as_of_utc',
    'source_token',
    'currency',
    'boundary_or_status',
    'count',
    'amount',
    'item_id',
    'event_id',
    report.version === MILESTONE_RECONCILIATION_VERSION ? 'milestone_id' : 'snapshot_id',
    'approval_id',
    'decision_id',
    'batch_id',
    'line_id',
    'batch_state',
    'artifact_id',
    'artifact_sha256',
    'manual_confirmation_id',
    'control_ok',
  ];
  const base = [
    report.version ?? RECONCILIATION_VERSION,
    scope.organizationId,
    scope.legalEntityId,
    report.engagementId,
    new Date(report.asOf).toISOString(),
    token,
  ];
  const encode = (values) =>
    encodeRow(fields, [...values, ...Array(fields.length - values.length).fill('')], amountEncoding);
  const lines = [encode(fields), encode(['REPORT', ...base])];
  for (const control of report.controls)
    lines.push(
      encode(['CONTROL', ...base, control.currency, control.boundary, control.lineCount, control.amount]),
    );
  for (const item of report.items)
    lines.push(
      encode([
        'ITEM',
        ...base,
        item.currency,
        item.status,
        1,
        item.amount,
        item.itemId,
        item.eventId,
        item.milestoneId ?? item.snapshotId,
        item.eligibilityApprovalId,
        item.eligibilityDecisionId,
        item.batchId,
        item.lineId,
        item.batchState,
        item.artifactId,
        item.artifactHash,
        item.confirmationId,
        item.controlOk,
      ]),
    );
  for (const item of report.items)
    for (const line of item.history)
      lines.push(
        encode([
          'HISTORY',
          ...base,
          line.currency,
          'HISTORICAL_RELEASED_LINE',
          1,
          line.amount,
          item.itemId,
          item.eventId,
          item.milestoneId ?? item.snapshotId,
          item.eligibilityApprovalId,
          item.eligibilityDecisionId,
          line.batchId,
          line.lineId,
          line.batchState,
          '',
          '',
          '',
          line.matches,
        ]),
      );
  return lines.join('\r\n') + '\r\n';
};

export const portfolioReconciliationCsv = (scope, report, amountEncoding) => {
  const columns = [
    'record_type',
    'report_version',
    'organization_id',
    'legal_entity_id',
    'eligible_from',
    'eligible_through',
    'source_models',
    'as_of_utc',
    'source_token',
    'currency',
    'boundary_or_status',
    'count',
    'amount',
  ];
  const metadata = [
    report.version,
    scope.organizationId,
    scope.legalEntityId,
    report.start,
    report.end,
    report.source,
    new Date(report.asOf).toISOString(),
    report.reportToken,
  ];
  const charges=!['both','time_and_materials','milestone'].includes(report.source);
  const combined=report.source==='all';
  if (charges) columns.push('expected_records','exceptions');
  if (combined) columns.push('billing_source');
  const extras = [...(charges ? ['', ''] : []), ...(combined ? [''] : [])];
  const rows = [columns, ['REPORT', ...metadata, '', '', '', '', ...extras]];
  for (const row of report.controls)
    rows.push(['CONTROL', ...metadata, row.currency, row.boundary, row.lineCount, row.amount,
      ...(charges ? [row.expected ?? '', row.exceptions ?? ''] : []), ...(combined ? [row.billingSource] : [])]);
  for (const row of report.totals)
    rows.push(['REGISTER_STATE', ...metadata, row.currency, row.status, row.lineCount, row.amount,
      ...(charges ? ['', ''] : []), ...(combined ? [row.billingSource] : [])]);
  if (report.aging) {
    const {asOf, maxAgeDays, after, next, signals} = report.aging;
    const agingColumns = ['aging_as_of_date','max_age_days','aging_after','next_aging_cursor','engagement_id',
      'register_item_id','register_item_version','eligibility_event_id','eligibility_event_version',
      'eligibility_source_type','eligible_on','age_days','severity','owner','reason','suggested_action'];
    columns.push(...agingColumns);
    for (const row of rows.slice(1)) row.push(...Array(agingColumns.length).fill(''));
    rows.push(['AGING_POLICY', ...metadata, '', '', signals.length, '', ...extras,
      asOf, maxAgeDays, after ?? '', next ?? '', ...Array(agingColumns.length - 4).fill('')]);
    for (const signal of signals) {
      rows.push(['UNBATCHED_AGING', ...metadata, signal.currency, '', '', signal.amount, ...extras,
        asOf, maxAgeDays, '', '', signal.engagementId, signal.itemId, signal.itemVersion, signal.eventId,
        signal.eventVersion, signal.sourceType, signal.eligibleOn, signal.ageDays, signal.severity,
        signal.owner, signal.reason, signal.action]);
    }
  }
  if (report.baseCurrency) {
    const {fxRateOn,fxPrecision,fxRounding,target,profileId,rates,controls,totals}=report.baseCurrency;
    const byCurrency=new Map(rates.map(rate=>[rate.currency,rate]));
    columns.push('base_currency','base_profile_id','fx_rate_date','fx_precision','fx_rounding','fx_rate_id',
      'fx_rate_revision','fx_rate_source','fx_units_per_source','base_amount');
    const currencyColumn=columns.indexOf('currency');
    let control=0, total=0;
    for (const row of rows.slice(1)) {
      const amount=row[0]==='CONTROL' ? controls[control++] : row[0]==='REGISTER_STATE' ? totals[total++] : null;
      const rate=amount===null ? null : byCurrency.get(row[currencyColumn]);
      row.push(target??'',profileId??'',fxRateOn,fxPrecision,fxRounding,rate?.rateId??'',rate?.revision??'',
        rate?.sourceReference??'',rate?.rate??'',amount??'');
    }
  }
  return rows.map((cells) => encodeRow(columns, cells, amountEncoding)).join('\r\n') + '\r\n';
};
