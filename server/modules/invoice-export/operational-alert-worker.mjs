import {startPeriodicWorker} from '../../runtime-lifecycle.mjs';
import {integrationAlertTransaction} from '../integrations/integration-alert-service.mjs';

async function dispatchInvoiceAlert(client, {route, audit}) {
  const {rows:[pending]} = await client.query(`
    select q.id, e.id as event_id, e.event_key, e.policy_class, e.created_at as observed_at,
      r.id as route_id, r.route_key, r.destination_hash, b.organization_id, b.legal_entity_id
    from invoice_export_alert_outbox q
    join invoice_export_notice_events e on e.id = q.event_id
    join invoice_export_notice_policies p on p.id = e.policy_id and p.route_id = q.route_id
    join invoice_draft_batches b on b.id = e.batch_id
    join invoice_alert_route_versions r on r.id = q.route_id
      and (r.organization_id, r.legal_entity_id) = (b.organization_id, b.legal_entity_id)
    left join lateral (
      select attempt, result, next_attempt_at from invoice_export_operational_alert_attempts a
      where a.outbox_id = q.id order by a.attempt desc limit 1
    ) last on true
    where q.status = 'Pending' and r.route_kind = 'OPS_HTTPS'
      and e.event_key = 'invoice_batch.export_failed' and e.policy_class = 'OPERATIONAL_CRITICAL'
      and last.result is distinct from 'accepted'
      and coalesce(last.next_attempt_at, q.created_at) <= clock_timestamp()
    order by coalesce(last.next_attempt_at, q.created_at), q.id
    limit 1 for update of q skip locked
  `);
  if (!pending) return false;
  // A competing worker may commit its receipt immediately before this row lock
  // is acquired. Recheck from a fresh statement before calling the receiver.
  const {rows:[previous]} = await client.query(`
    select attempt, result, next_attempt_at <= clock_timestamp() as due
    from invoice_export_operational_alert_attempts where outbox_id = $1 order by attempt desc limit 1
  `, [pending.id]);
  if (previous && (previous.result === 'accepted' || !previous.due)) return false;

  const scope = {organizationId:pending.organization_id, legalEntityId:pending.legal_entity_id};
  await client.query('select pg_advisory_xact_lock(hashtext($1))',
    [`invoice-alert-route:${scope.organizationId}:${scope.legalEntityId}:${pending.route_key}`]);
  const {rows:[version]} = await client.query(`
    select invoice_alert_route_current($1,$2,$3) and exists (
      select from organizations o join legal_entities l on l.organization_id = o.id
      where (o.id, l.id) = ($2, $3) and o.status = 'Active' and l.status = 'Active'
        and (clock_timestamp() at time zone 'UTC')::date between o.effective_from and coalesce(o.effective_to, 'infinity'::date)
        and (clock_timestamp() at time zone 'UTC')::date between l.effective_from and coalesce(l.effective_to, 'infinity'::date)
    ) as current
  `, [pending.route_id, scope.organizationId, scope.legalEntityId]);
  const operationId = `invoice-export-alert/${pending.event_id}`;
  let result = 'route_unavailable';
  if (version.current && route?.destinationHash === pending.destination_hash) {
    const accepted = await route.deliver({
      schemaVersion:'workos-invoice-export-alert/1', operationId, correlationId:pending.event_id,
      eventKey:pending.event_key, policyClass:pending.policy_class, ...scope, observedAt:pending.observed_at,
    });
    result = accepted ? 'accepted' : 'unconfirmed';
  }

  const previousAttempt = previous?.attempt ?? 0;
  const attempt = previousAttempt + 1;
  const retryMinutes = result === 'accepted' ? null : Math.min(60, 2 ** Math.min(6, attempt - 1));
  await client.query(`
    with scheduled as (select clock_timestamp() as attempted_at)
    insert into invoice_export_operational_alert_attempts (outbox_id, attempt, result, attempted_at, next_attempt_at)
    select $1, $2, $3, attempted_at, attempted_at + make_interval(mins => $4::int) from scheduled
  `, [pending.id, attempt, result, retryMinutes]);
  await audit(client, {operationId, correlationId:pending.event_id, organizationScope:scope}, {
    module:'Integrations', action:'Dispatch Invoice Export Alert', entityType:'InvoiceExportAlert', entityId:pending.id,
    source:'System', oldValue:{attempt:previousAttempt},
    newValue:{attempt, result, routeId:pending.route_id},
    details:'Recorded the scoped operational receiver result.',
  });
  return true;
}

export async function processInvoiceOperationalAlerts(pool, options) {
  const {rows:[schema]} = await pool.query("select to_regclass('public.invoice_export_operational_alert_attempts') as ready");
  if (!schema.ready) return false;
  return integrationAlertTransaction(pool, client => dispatchInvoiceAlert(client, options));
}

export function startInvoiceOperationalAlertWorker(pool, server, options) {
  const stop = startPeriodicWorker(async () => {
    try {
      if (pool) await processInvoiceOperationalAlerts(pool, options);
    } catch {
      console.error('Invoice export alert processing unavailable.');
    }
  });
  server.once('close', stop);
  return stop;
}
