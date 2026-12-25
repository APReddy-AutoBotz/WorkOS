import 'dotenv/config';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import pg from 'pg';
import {checkCommercialCoverage, checkCommercialRouting, readRoutingInventory, reconcileCommercialSources} from './modules/commercial-drafting/risk-routing-check.mjs';
import {validateRuntimeEnvironment} from './environment.mjs';
import {databaseConnectionOptions} from './database-connection.mjs';

// Column-level grants are sufficient, but a row-filtered table can make an
// incident appear resolved. Check every input within the sampling statement.
function completeSample(rows) {
  if (rows.length !== 1 || rows[0].filtered !== false) {
    throw new Error('Incomplete delivery monitoring snapshot');
  }
  return rows[0].health;
}

// One statement gives every gauge the same MVCC snapshot and window boundary.
export async function readDeliveryHealth(db) {
  const {rows} = await db.query(`
    with bounds as (select statement_timestamp() as sampled, statement_timestamp() - interval '15 minutes' as since)
    select json_build_object(
      'sampledAt', sampled,
      'pendingInvoiceAlerts', count(q.status),
      'oldestPendingSeconds', case when min(q.created_at) is not null then
        greatest(0, floor(extract(epoch from sampled - min(q.created_at)))) end,
      'integrationFailures15m', (select count(status) from public.integration_event_logs
        where status = 'Failed' and created_at between since and sampled),
      'notificationFailures15m', (select count(status) from public.notification_delivery_attempts
        where status = 'Failed' and attempted_at between since and sampled),
      'invoiceNoticeProducerFailures15m', (select count(created_at) from public.invoice_export_notice_producer_failures
        where created_at between since and sampled),
      'invoiceNoticePersistenceFailures15m', (select count(created_at) from public.invoice_export_notice_failures
        where created_at between since and sampled)
    ) as health,
      (pg_catalog.row_security_active('public.invoice_export_alert_outbox')
        or pg_catalog.row_security_active('public.invoice_export_operational_alert_attempts')
        or pg_catalog.row_security_active('public.integration_event_logs')
        or pg_catalog.row_security_active('public.notification_delivery_attempts')
        or pg_catalog.row_security_active('public.invoice_export_notice_producer_failures')
        or pg_catalog.row_security_active('public.invoice_export_notice_failures')) as filtered
    from bounds left join public.invoice_export_alert_outbox q on q.status = 'Pending'
      and not exists (select from public.invoice_export_operational_alert_attempts a
        where a.outbox_id = q.id and a.result = 'accepted')
    group by sampled, since`);
  return completeSample(rows);
}

// Fixed worker ledgers only. An approval can have several attempts, so aggregate
// the queue and its receipts separately to avoid multiplying delivery counts.
const channelQueues = [
  ['corrections', 'protected_approval_channel'],
  ['workPeriods', 'work_period_channel'],
  ['approvalStages', 'approval_stage_channel'],
  ['assignments', 'assignment_notice_channel'],
  ['commercialPrompts', 'commercial_prompt_channel'],
  ['commercialRisks', 'commercial_risk_channel'],
  ['invoiceActions', 'invoice_action_channel'],
  ['approvalCompletions', 'approval_completion_channel'],
  ['invoiceSuccesses', 'invoice_success_channel'],
  ['legacy', 'legacy_notification_channel'],
  ['digests', 'informational_digest'],
];

export async function readChannelHealth(db) {
  // Migration 171 parks daily items in these two source queues indefinitely.
  // Only their assembled bundle can be sent. Keep finite scheduled retries.
  const digestSources = new Set(['approvalCompletions', 'invoiceSuccesses']);
  const counts = channelQueues.map(([name, prefix]) => `
    select '${name}' as source, json_build_object(
      'pending', count(*) filter (where status = 'Pending'),
      'retrying', count(*) filter (where status = 'Pending' and attempt_count > 0),
      'due', count(*) filter (where status = 'Pending' and next_attempt_at <= statement_timestamp()),
      'oldestDueSeconds', floor(extract(epoch from statement_timestamp() -
        min(next_attempt_at) filter (where status = 'Pending' and next_attempt_at <= statement_timestamp()))),
      'sending', count(*) filter (where status = 'Sending'),
      'failed', count(*) filter (where status = 'Failed'),
      'unconfirmed', count(*) filter (where status = 'Unconfirmed'),
      'attempts15m', (select json_build_object(
          'refused', count(*) filter (where outcome = 'NotDelivered'),
          'unconfirmed', count(*) filter (where outcome = 'Unconfirmed'))
        from public.${prefix}_attempts
        where settled_at between statement_timestamp() - interval '15 minutes' and statement_timestamp()
          and outcome in ('NotDelivered', 'Unconfirmed'))
    ) as gauges, (pg_catalog.row_security_active('public.${prefix}_deliveries')
      or pg_catalog.row_security_active('public.${prefix}_attempts')) as filtered
    from public.${prefix}_deliveries
    where status in ('Pending', 'Sending', 'Failed', 'Unconfirmed')
      ${digestSources.has(name) ? "and not (status = 'Pending' and next_attempt_at = 'infinity'::timestamptz)" : ''}
  `).join(' union all ');
  const {rows} = await db.query(`
    select json_build_object('sampledAt', statement_timestamp(),
      'queues', json_object_agg(source, gauges)) as health, bool_or(filtered) as filtered
    from (${counts}) queues
  `);
  return completeSample(rows);
}

const riskQueues = [
  ['fixedFee', 'fixed_fee_risk_dispatch'],
  ['purchaseOrder', 'po_risk_dispatch'],
  ['retainer', 'retainer_risk_dispatch'],
  ['serviceMargin', 'service_margin_risk_dispatch'],
];

export async function readCommercialRiskHealth(db) {
  const counts = riskQueues.map(([name, table]) => `
    select '${name}' as source, json_build_object(
      'pending', count(next_attempt),
      'due', count(next_attempt) filter (where next_attempt <= statement_timestamp()),
      'retrying', count(failure),
      'oldestDueSeconds', floor(extract(epoch from statement_timestamp() -
        min(next_attempt) filter (where next_attempt <= statement_timestamp())))
    ) as gauges, pg_catalog.row_security_active('public.${table}') as filtered
    from public.${table} where delivered_at is null
  `).join(' union all ');
  const {rows} = await db.query(`
    select json_build_object('sampledAt', statement_timestamp(),
      'queues', json_object_agg(source, gauges)) as health, bool_or(filtered) as filtered
    from (${counts}) queues
  `);
  return completeSample(rows);
}

async function sample(readHealth, {routing = false} = {}) {
  const env = validateRuntimeEnvironment(process.env, {purpose: 'migration'});
  const client = new pg.Client({
    ...databaseConnectionOptions({databaseUrl: env.databaseUrl, sslMode: env.pgSslMode, sslRootCert: env.pgSslRootCert}),
    connectionTimeoutMillis: 5000, statement_timeout: 5000, query_timeout: 7000,
  });
  try {
    await client.connect();
    if (routing) {
      await client.query('begin isolation level repeatable read read only');
      await client.query('set local search_path = pg_catalog, public, pg_temp');
    } else {
      await client.query('begin read only');
    }
    const health = await readHealth(client);
    await client.query('commit');
    return health;
  } finally {
    await client.end();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (args.length === 1 && ['--commercial-routing', '--commercial-coverage', '--commercial-reconcile'].includes(args[0])) {
      const reconcile = args[0] === '--commercial-reconcile';
      const inventory = await readRoutingInventory(process.stdin, {reconcile});
      const check = reconcile ? reconcileCommercialSources
        : args[0] === '--commercial-coverage' ? checkCommercialCoverage : checkCommercialRouting;
      const result = await sample(client => check(client, inventory), {routing:true});
      console.log(JSON.stringify(result));
      if (!(args[0] === '--commercial-routing' ? result.allListedResolved : result.complete)) process.exitCode = 2;
    } else {
      const modes = new Map([['--commercial-risk', readCommercialRiskHealth], ['--channels', readChannelHealth]]);
      const reader = args.length ? modes.get(args[0]) : readDeliveryHealth;
      if (!reader || args.length > 1) throw new Error('Unknown monitoring mode');
      console.log(JSON.stringify(await sample(reader)));
    }
  } catch {
    console.error(JSON.stringify({error: 'DELIVERY_HEALTH_UNAVAILABLE'}));
    process.exitCode = 1;
  }
}
