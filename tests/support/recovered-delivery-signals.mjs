import assert from 'node:assert/strict';
import {readCommercialRiskHealth, readDeliveryHealth} from '../../server/delivery-health.mjs';

// One recent failure, one expired failure and one success on each channel.
// Timestamps come from the database clock and survive the archive round trip.
export async function seedDeliverySignals(pool) {
  const {rows:[{at}]} = await pool.query(`
    with sample as (select date_trunc('second',now()) - interval '10 seconds' as at),
    signals as (
      select 'Failed' as status, at from sample union all
      select 'Failed', at - interval '1 hour' from sample union all
      select 'Success', at from sample
    ), integrations as (
      insert into integration_event_logs(provider,event_type,status,created_at,request_payload)
      select 'synthetic','pilot-recovery',status,at,'{"example":"private integration detail"}' from signals
    ), notice as (
      insert into notification_events(event_type,title,body)
      values ('synthetic','Recovery rehearsal','Private notice detail') returning id
    ), attempts as (
      insert into notification_delivery_attempts(notification_id,channel,status,attempted_at)
      select notice.id,'InApp',case when status='Success' then 'Delivered' else status end,at
      from notice cross join signals
    ) select at from sample`);
  return at;
}

export async function verifyRecoveredSignals(pool, at) {
  const {sampledAt, ...health} = await readDeliveryHealth(pool);
  const age = Date.parse(sampledAt) - at.getTime();
  assert.ok(Number.isFinite(age) && age >= 0);
  // A slow restore can legitimately outlive the monitoring window.
  const expected = age <= 15 * 60 * 1000 ? 1 : 0;
  assert.deepEqual(health, {
    pendingInvoiceAlerts:0, oldestPendingSeconds:null,
    integrationFailures15m:expected, notificationFailures15m:expected,
    invoiceNoticeProducerFailures15m:0, invoiceNoticePersistenceFailures15m:0,
  });
  const {queues} = await readCommercialRiskHealth(pool);
  assert.deepEqual(Object.keys(queues).sort(), ['fixedFee','purchaseOrder','retainer','serviceMargin']);
  for (const gauges of Object.values(queues)) {
    assert.deepEqual(gauges,{pending:0,due:0,retrying:0,oldestDueSeconds:null});
  }
  // The same high-level samples must not change any notification state.
  const {rows} = await pool.query(`
    select count(*)::int as attempts, count(*) filter (where status='Failed')::int as failed
    from notification_delivery_attempts`);
  assert.deepEqual(rows,[{attempts:3,failed:2}]);
}
