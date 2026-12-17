import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {assertInvoiceActionAudit,invoiceActionAssessmentSnapshot} from './invoice-action-audit-test.mjs';

const route = '/api/v1/invoice-action-notices';
const ok = (response, status = 200) => {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body;
};

// Isolated fixture changes exercise deficiencies that guarded write paths prevent.
const perturb = async (pool, statement, parameters) => {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query("set local session_replication_role='replica'");
    const changed = await client.query(statement, parameters);
    assert.equal(changed.rowCount, 1);
    await client.query('commit');
    return changed.rows[0];
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
};

export async function withBrokenInvoiceEvidence(pool, batchId, check) {
  const {rows:[line]} = await pool.query(`select v.entry_id from invoice_draft_lines l
    join commercial_tm_valuations v on v.id=l.snapshot_id where l.batch_id=$1`, [batchId]);
  const setBillable = (billable) => perturb(pool, 'update timesheet_entries set billable=$2 where id=$1',
    [line.entry_id, billable]);
  await setBillable(false);
  try {
    await check();
  } finally {
    await setBillable(true);
  }
}

export async function withMissingInvoiceReservation(pool, batchId, check) {
  const occupancy = await perturb(pool, 'delete from invoice_draft_occupancies where batch_id=$1 returning *', [batchId]);
  try {
    await check();
  } finally {
    await perturb(pool, `insert into invoice_draft_occupancies(item_id,item_version,batch_id,line_id,created_at)
      values($1,$2,$3,$4,$5)`, [occupancy.item_id, occupancy.item_version, occupancy.batch_id, occupancy.line_id, occupancy.created_at]);
  }
}

export async function verifyInvoiceRemediation({pool, request, identity, batchId, engagementId, today}) {
  const get = (path) => request(route + path, {identity});
  const create = (path, body) => request(route + path, {method:'POST', identity, body});
  const inspect = async () => ok(await get('/sources/' + batchId));
  let current = await inspect();
  assert.equal(current.source.triggerKind, null);
  assert.equal(current.source.lineCount, 1);
  const {template} = ok(await create('/templates', {
    expectedOwnerKey:current.ownerKey, requestId:randomUUID(), expectedLatestId:null, effectiveFrom:today,
    definition:{entityType:'InvoiceBatch', engagementId, key:'invoice_batch.action_required', locale:'en-US',
      subject:'Invoice draft needs attention', body:'Inspect {{sourceRef}}.'},
    reason:'Synthetic nonempty allocation assessment',
  }), 201);
  const assess = (snapshot, expectedTrigger) => ({
    expectedOwnerKey:snapshot.ownerKey, requestId:randomUUID(), batchId, templateId:template.id,
    lineageHash:snapshot.source.lineageHash, expectedTrigger, reason:'Synthetic invoice readiness assessment',
  });
  const opening = assess(current, 'EVIDENCE_REQUIRED');
  assert.equal((await create('/assessments', opening)).status, 409);
  const record = async kind => {
    current = await inspect();
    assert.equal(current.source.triggerKind, kind);
    const {expectedTrigger: _pinnedCause, ...legacy} = assess(current, kind);
    assert.equal((await create('/assessments', legacy)).status, 409);
    const command = assess(current, kind);
    const response=await create('/assessments',command);
    const {event}=ok(response,201);
    assert.equal(event.triggerKind, kind);
    assert.equal(event.lineCount, 1);
    assert.equal(ok(await create('/assessments', command)).event.id, event.id);
    const {rows} = await pool.query(`select r.reasons,r.channel_decision,d.status
      from invoice_action_recipients r join invoice_action_deliveries d on d.recipient_id=r.id
      where r.event_id=$1 order by r.reasons::text`, [event.id]);
    assert.deepEqual(rows, [
      {reasons:['finance_preparer','invoice_batch_owner'], channel_decision:'Required', status:'Delivered'},
    ]);
    await assertInvoiceActionAudit(pool,{recordId:event.id,actor:identity,headers:response.response.headers,
      kind:'assessment',before:null,after:invoiceActionAssessmentSnapshot(event,template,
        {requiredRecipientCount:1,inAppDeliveryCount:1,externalChannelReceiptCount:0})});
  };
  await withBrokenInvoiceEvidence(pool, batchId, () => record('EVIDENCE_REQUIRED'));
  // Discrepancy against the retained billing event is independently observable.
  const setAmount = (delta) => perturb(pool, 'update invoice_draft_lines set amount=amount+$2 where batch_id=$1',
    [batchId, delta]);
  await setAmount('0.01');
  try {
    await record('RECONCILIATION_REQUIRED');
  } finally {
    await setAmount('-0.01');
  }
  await withMissingInvoiceReservation(pool, batchId, () => record('VALIDATION_REQUIRED'));
  const {rows:[renderer]} = await pool.query(`select pg_get_functiondef('invoice_csv_bytes(invoice_draft_batches)'::regprocedure) def`);
  await pool.query(`create or replace function invoice_csv_bytes(b invoice_draft_batches)
    returns bytea language sql stable as $$ select null::bytea $$`);
  try {
    await record('EXPORT_PREPARATION_REQUIRED');
  } finally {
    await pool.query(renderer.def);
  }
  const restored = await inspect();
  assert.equal(restored.source.triggerKind, null);
  assert.equal(restored.source.lineageHash, opening.lineageHash);
  assert.equal((await pool.query('select 1 from invoice_csv_artifacts where batch_id=$1', [batchId])).rowCount, 0);
  assert.equal((await pool.query('select 1 from invoice_batch_approval_instances where batch_id=$1', [batchId])).rowCount, 0);
  return async (state) => {
    await withBrokenInvoiceEvidence(pool, batchId, async () => {
      const current = await inspect();
      assert.equal(current.source.state, state);
      assert.equal(current.source.triggerKind, null);
      assert.equal((await create('/assessments', assess(current, 'EVIDENCE_REQUIRED'))).status, 409);
      assert.equal((await pool.query('select 1 from invoice_action_events where batch_id=$1',[batchId])).rowCount, 4);
    });
  };
}
