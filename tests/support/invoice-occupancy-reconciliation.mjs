import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const sql = await readFile(new URL('../../scripts/reconcile-invoice-occupancy.sql', import.meta.url), 'utf8');

async function check(client, expected = {}) {
  const counts = {
    same_batch_duplicates: '0', cross_batch_duplicates: '0', missing_reservations: '0',
    unexpected_reservations: '0', duplicate_reservations: '0', ...expected,
  };
  const result = await client.query(sql);
  assert.equal(result.command, 'SELECT');
  assert.deepEqual(result.rows, [{...counts, consistent: Object.values(counts).every(n => n === '0')}]);
}

export async function checkInvoiceOccupancy(pool) {
  const client = await pool.connect();
  try {
    await client.query('begin read only');
    await check(client);
  } finally {
    await client.query('rollback');
    client.release();
  }
}

// Model ambiguous restored data with transaction-local tables. Keep all
// constraints and triggers on the migrated product tables intact.
export async function checkAmbiguousInvoiceHistory(pool) {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query(`
      create temporary table invoice_draft_lines (
        id int, batch_id int, item_id int, item_version int, organization_id text, legal_entity_id text
      ) on commit drop;
      create temporary table invoice_draft_cancellations (
        batch_id int, organization_id text, legal_entity_id text
      ) on commit drop;
      create temporary table invoice_draft_occupancies (
        line_id int, batch_id int, item_id int, item_version int
      ) on commit drop;
    `);
    await client.query(`
      insert into pg_temp.invoice_draft_lines values
        (1,10,100,1,'org','a'), (2,10,100,1,'org','a'),
        (3,11,100,1,'org','a'), (4,11,100,2,'org','a');
      insert into pg_temp.invoice_draft_occupancies values (3,11,100,1), (4,11,100,2);
      insert into pg_temp.invoice_draft_cancellations values (10,'org','b');
    `);
    await check(client, {same_batch_duplicates:'1', cross_batch_duplicates:'1', missing_reservations:'2'});
    await client.query("insert into pg_temp.invoice_draft_cancellations values (10,'org','a')");
    await check(client);
    await client.query('insert into pg_temp.invoice_draft_occupancies values (1,10,100,1)');
    await check(client, {unexpected_reservations:'1', duplicate_reservations:'1'});
    await client.query('delete from pg_temp.invoice_draft_occupancies where line_id = 1');
    await client.query('update pg_temp.invoice_draft_occupancies set item_version = 3 where line_id = 4');
    await check(client, {missing_reservations:'1', unexpected_reservations:'1'});
  } finally {
    await client.query('rollback');
    client.release();
  }
}
