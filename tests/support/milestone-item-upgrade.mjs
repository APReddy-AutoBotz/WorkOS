import assert from 'node:assert/strict';
import {runMigrations} from '../../server/migration-runner.mjs';
import {withCommercialMigrationsThrough} from './commercial-drafting-test.mjs';

const definition = async db => {
  const {rows} = await db.query(`
    select oid, proowner, proacl, provolatile, prosecdef, proconfig, prosrc,
      (select lanname from pg_language where oid = p.prolang) as language,
      pg_get_functiondef(oid) as ddl
    from pg_proc p
    where oid = 'public.milestone_invoice_item_current(invoice_draft_batches,uuid,uuid,text)'::regprocedure`);
  assert.equal(rows.length, 1);
  return rows[0];
};

// Keep a named statement on one backend across the upgrade and permission
// changes. Only the plan is reusable. Each new statement must see current access.
export async function verifyMilestoneItemUpgrade(pool, batchId, {manager, first: reader}) {
  const client = await pool.connect();
  const inspect = async (actor, role = actor.role) => {
    const {rows} = await client.query({
      name: 'read-mixed-milestone-items',
      text: `select l.sequence, l.billing_evidence, l.amount,
        milestone_invoice_item_current(b,l.item_id,$2,$3) as eligible,
        invoice_source_line_visible(b.organization_id,b.legal_entity_id,b.id,l.item_id,$2,$3) as visible,
        milestone_invoice_item_current(
          jsonb_populate_record(b,jsonb_build_object('legal_entity_id','outside')),
          l.item_id,$2,$3) as outside,
        milestone_invoice_item_current(
          jsonb_populate_record(b,jsonb_build_object('owner_user_id',$4::uuid,'owner_role','Employee')),
          l.item_id,$2,$3) as alternate_owner
        from invoice_draft_batches b join invoice_draft_lines l on l.batch_id=b.id
        where b.id=$1 order by l.sequence`,
      values: [batchId, actor.id, role, reader.id],
    });
    assert.equal(rows.length, 2);
    assert.ok(rows.every(row => row.outside === false));
    return rows;
  };
  const check = async (actor, expected, role) => {
    const rows = await inspect(actor, role);
    assert.ok(rows.every(row => row.eligible === expected && row.visible === expected));
    return rows;
  };
  try {
    const before = await definition(client);
    assert.equal(before.language, 'sql');
    const original = await check(manager, true);
    assert.deepEqual(original.map(row => row.billing_evidence.sourceVersion), [1, 2]);
    assert.ok(original.every(row => !row.alternate_owner));
    await check(reader, false);

    const upgraded = await withCommercialMigrationsThrough(244, rootDir =>
      runMigrations({pool, rootDir, logger: {log() {}}}));
    assert.deepEqual(upgraded.applied, ['244_wos06_milestone_invoice_item_plan']);
    const after = await definition(client);
    assert.equal(after.language, 'plpgsql');
    assert.equal(after.provolatile, 's');
    assert.equal(after.prosecdef, false);
    // Only the execution language changes. Preserve the entire eligibility expression.
    const predicate = before.prosrc.trim().replaceAll('\r\n', '\n').replace(/^select /, '');
    assert.equal(after.prosrc.trim().replaceAll('\r\n', '\n'), `begin\n return ${predicate};\nend`);
    for (const key of ['oid','proowner','proacl','proconfig']) assert.deepEqual(after[key], before[key], key);
    assert.deepEqual(await check(manager, true), original);
    await check(reader, false);

    // Exercise the recovery definition without changing the migration ledger.
    await client.query('begin');
    try {
      await client.query(before.ddl);
      assert.deepEqual(await definition(client), before);
      assert.deepEqual(await check(manager, true), original);
      await check(reader, false);
    } finally {
      await client.query('rollback');
    }
    assert.deepEqual(await definition(client), after);

    const view = 'commercial.milestone_billing.view';
    const grants = await client.query(
      'insert into user_permission_grants(user_id,permission_key) select $1,unnest($2::text[]) on conflict do nothing returning permission_key',
      [reader.id, [view,'commercial.contracts.view','employees.view','notifications.view']],
    );
    const added = grants.rows.map(row => row.permission_key);
    assert.ok(added.includes(view));
    try {
      await check(reader, true);
      await check(reader, false, 'Admin');
      assert.ok((await check(manager, true)).every(row => row.alternate_owner));
      const writer = await pool.connect();
      try {
        await writer.query('begin');
        const removed = await writer.query(
          'delete from user_permission_grants where user_id=$1 and permission_key=$2', [reader.id, view],
        );
        assert.equal(removed.rowCount, 1);
        await check(reader, true);
        await writer.query('commit');
      } catch (error) {
        await writer.query('rollback');
        throw error;
      } finally {
        writer.release();
      }
      await check(reader, false);
      assert.deepEqual(await check(manager, true), original);
    } finally {
      await client.query('delete from user_permission_grants where user_id=$1 and permission_key=any($2::text[])',
        [reader.id, added]);
    }
  } finally {
    client.release();
  }
}
