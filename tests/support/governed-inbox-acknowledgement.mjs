import assert from 'node:assert/strict';
import {commercialFixture as scope} from './commercial-drafting-test.mjs';

export async function verifyGovernedAcknowledgement({pool, table, notice, actor, acknowledge, deny}) {
  const savedRead = async () => (await pool.query(
    `select user_id, read_at from ${table} where recipient_id=$1`, [notice.id],
  )).rows;
  const audit = async () => (await pool.query(`select user_id,active_role,source,organization_id,legal_entity_id,
    operation_id,correlation_id,old_value,new_value from audit_logs
    where module='Notifications' and entity_id=$1 and action like 'Read %'`, [notice.id])).rows;

  assert.equal((await deny()).status, 404);
  assert.deepEqual(await savedRead(), []);
  assert.deepEqual(await audit(), []);

  await pool.query(`create function refuse_governed_inbox_audit() returns trigger language plpgsql as $$
    begin raise exception 'Synthetic governed inbox audit refusal'; end $$;
    create trigger refuse_governed_inbox_audit before insert on audit_logs for each row
    when (new.module='Notifications' and new.action like 'Read %')
    execute function refuse_governed_inbox_audit()`);
  try {
    const refused = await acknowledge();
    assert.equal(refused.status, 503);
    assert.deepEqual(await savedRead(), []);
    assert.deepEqual(await audit(), []);
  } finally {
    await pool.query('drop trigger refuse_governed_inbox_audit on audit_logs; drop function refuse_governed_inbox_audit()');
  }

  const concurrent = await Promise.all([acknowledge(), acknowledge()]);
  for (const result of concurrent) assert.equal(result.status, 200, JSON.stringify(result.body));
  const rows = await savedRead();
  assert.equal(rows.length, 1);
  const [persisted] = rows;
  assert.equal(persisted.user_id, actor.id);
  const readAt = persisted.read_at.toISOString();
  for (const result of concurrent) assert.equal(result.body.notification.readAt, readAt);
  assert.equal((await acknowledge()).body.notification.readAt, readAt);

  const history = await audit();
  assert.equal(history.length, 1);
  const [record] = history;
  const winning = concurrent.find(result => result.response.headers.get('x-operation-id') === record.operation_id);
  assert.ok(winning, 'the one audit entry belongs to an actual first acknowledgement');
  assert.equal(record.correlation_id, winning.response.headers.get('x-correlation-id'));
  assert.deepEqual([record.user_id,record.active_role,record.source,record.organization_id,record.legal_entity_id],
    [actor.id,actor.role,'Web',scope.organizationId,scope.legalEntityId]);
  const identity = {recipientId:notice.id,eventId:notice.eventId};
  assert.deepEqual(record.old_value, {...identity,readAt:null});
  assert.deepEqual(record.new_value, {...identity,readAt});
}
