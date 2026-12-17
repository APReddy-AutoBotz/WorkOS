import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {
  migrateCommercialDatabase, seedCommercialIdentities, withCommercialApi, withCommercialDatabase,
} from './support/commercial-drafting-test.mjs';

const cases = [
  {
    entity: 'LeaveType', label: 'Leave Type', path: '/api/leave/types', table: 'leave_types',
    first: {code: 'SYNTHETIC-FIRST', paid: true}, second: {code: 'SYNTHETIC-SECOND', paid: false},
  },
  {
    entity: 'LeavePolicy', label: 'Leave Policy', path: '/api/leave/policies', table: 'leave_policies',
    first: {annual_allowance_days: 14, leave_type_ids: ['leave-type-annual']},
    second: {annual_allowance_days: 18, leave_type_ids: ['leave-type-sick']},
  },
  {
    entity: 'HolidayCalendar', label: 'Holiday Calendar', path: '/api/holiday-calendars', table: 'holiday_calendars',
    first: {year: 2098, holidays: [{name: 'First holiday', date: '2098-03-03', type: 'Regional'}]},
    second: {year: 2098, holidays: [{name: 'Replacement holiday', date: '2098-05-01', type: 'Public'}]},
  },
];

async function waitForWriters(pool, count) {
  const deadline = Date.now() + 8000;
  do {
    const result = await pool.query(`select count(*)::int as waiting from pg_stat_activity
      where datname = current_database() and wait_event_type = 'Lock'`);
    if (result.rows[0].waiting >= count) return;
    await delay(25);
  } while (Date.now() < deadline);
  assert.fail('Leave configuration writers did not reach the database lock');
}

async function raceSaves(pool, table, first, second) {
  const holder = await pool.connect();
  const pending = [];
  try {
    await holder.query('begin');
    // Let both writers enter their transactions before either can finish.
    await holder.query('lock table ' + table + ' in share mode');
    pending.push(first());
    await waitForWriters(pool, 1);
    pending.push(second());
    await waitForWriters(pool, 2);
  } finally {
    await holder.query('rollback');
    holder.release();
    await Promise.allSettled(pending);
  }
  return Promise.all(pending);
}

await withCommercialDatabase(async ({pool, databaseUrl}) => {
  await migrateCommercialDatabase(pool);
  const identities = await seedCommercialIdentities(pool);
  const secondAdmin = {...identities.denied, role: 'Admin'};
  await pool.query("insert into user_roles(user_id,role_id) select $1,id from roles where name='Admin'", [secondAdmin.id]);
  await pool.query(`create function reject_leave_configuration_audit() returns trigger language plpgsql as $$
    begin raise exception 'Synthetic audit persistence failure'; end $$`);
  await pool.query(`create trigger reject_leave_configuration_audit before insert on audit_logs
    for each row when (new.module = 'Leave' and new.new_value->>'name' = 'Synthetic refused save')
    execute function reject_leave_configuration_audit()`);

  await withCommercialApi({databaseUrl, identities, enableLeave: true}, async ({request}) => {
    for (const item of cases) {
      const id = 'synthetic-history-' + item.entity;
      const save = (name, values, identity) => request(item.path, {method: 'POST', identity, body: {id, name, ...values}});
      const read = async () => {
        const response = await request(item.path);
        assert.equal(response.status, 200);
        const row = response.body.find(record => record.id === id);
        if (item.entity !== 'HolidayCalendar') return row;
        return {...row, holidays: row.holidays.map(({id, name, holiday_date, holiday_type}) =>
          ({id, name, date: holiday_date, type: holiday_type}))};
      };
      const history = async () => (await pool.query(`select user_id, active_role, source, action, old_value,
        new_value, created_at, operation_id, organization_id, legal_entity_id from audit_logs
        where entity_type = $1 and entity_id = $2 order by created_at, id`, [item.entity, id])).rows;

      const results = await raceSaves(pool, item.table,
        () => save('First save', item.first, identities.manager),
        () => save('Second save', item.second, secondAdmin));
      for (const result of results) assert.equal(result.status, 200, JSON.stringify(result.body));
      const saved = await history();
      assert.deepEqual(saved.map(row => row.action), ['Create ' + item.label, 'Update ' + item.label]);
      const [created, updated] = saved;
      assert.equal(created.old_value, null);
      assert.equal(created.new_value.name, 'First save');
      assert.equal(updated.new_value.name, 'Second save');
      assert.deepEqual(updated.old_value, created.new_value);
      assert.deepEqual(updated.new_value, await read());
      assert.deepEqual(saved.map(row => row.user_id), [identities.manager.id, secondAdmin.id]);
      assert.notEqual(created.operation_id, updated.operation_id);
      for (const row of saved) {
        assert.ok(row.operation_id);
        assert.ok(Number.isFinite(row.created_at.getTime()));
        assert.equal(row.active_role, 'Admin');
        assert.equal(row.source, 'Web');
        assert.equal(row.organization_id, null);
        assert.equal(row.legal_entity_id, null);
      }
      if (item.entity === 'LeavePolicy') {
        assert.deepEqual(created.new_value.leave_type_ids, item.first.leave_type_ids);
        assert.deepEqual(updated.new_value.leave_type_ids, item.second.leave_type_ids);
      }
      if (item.entity === 'HolidayCalendar') {
        assert.deepEqual(results[0].body.holidays, item.first.holidays);
        assert.deepEqual(results[1].body.holidays, item.second.holidays);
        const [before] = updated.old_value.holidays, [after] = updated.new_value.holidays;
        assert.ok(before.id && after.id && before.id !== after.id);
        assert.equal(before.date, item.first.holidays[0].date);
        assert.equal(after.date, item.second.holidays[0].date);
      }
      assert.equal((await save('Unauthorized save', item.first, identities.reader)).status, 403);
      assert.equal((await save('Synthetic refused save', item.first, identities.manager)).status, 500);
      assert.deepEqual(await history(), saved);
      assert.deepEqual(await read(), updated.new_value, 'audit failure must preserve configuration and child rows');

      const edits = await raceSaves(pool, item.table,
        () => save('First amendment', item.second, secondAdmin),
        () => save('Second amendment', item.second, identities.manager));
      for (const result of edits) assert.equal(result.status, 200, JSON.stringify(result.body));
      const amendments = (await history()).slice(saved.length);
      assert.deepEqual(amendments.map(row => row.action), ['Update ' + item.label, 'Update ' + item.label]);
      assert.deepEqual(amendments[0].old_value, updated.new_value);
      assert.equal(amendments[0].new_value.name, 'First amendment');
      assert.deepEqual(amendments[1].old_value, amendments[0].new_value);
      assert.equal(amendments[1].new_value.name, 'Second amendment');
      assert.deepEqual(amendments[1].new_value, await read());

      const generated = await request(item.path, {method: 'POST', body: {
        ...item.first, ...(item.entity === 'LeaveType' ? {code: 'SYNTHETIC-GENERATED'} : {}), name: 'Synthetic generated ID',
      }});
      assert.equal(generated.status, 200, JSON.stringify(generated.body));
      const audit = await pool.query('select old_value, new_value from audit_logs where entity_type = $1 and entity_id = $2',
        [item.entity, generated.body.id]);
      assert.equal(audit.rowCount, 1);
      assert.equal(audit.rows[0].old_value, null);
      assert.equal(audit.rows[0].new_value.id, generated.body.id);
    }
  });
});
console.log('Leave configuration history passed concurrent creates and updates, generated IDs, persisted holiday rows, actor and deployment scope, permission refusal and audit-failure rollback.');
