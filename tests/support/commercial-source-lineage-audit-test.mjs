import assert from 'node:assert/strict';
import { commercialFixture as fixture } from './commercial-drafting-test.mjs';

export async function assertCommercialSourceLineageAudit(pool, {entityType, entityId, actor, expected}) {
  const { rows } = await pool.query(`
    select user_id, active_role, source, organization_id, legal_entity_id, operation_id, correlation_id, created_at,
      old_value, new_value
    from audit_logs where entity_type=$1 and entity_id=$2 and action in ('Adopt Approved Source', 'Calculate Work')
  `, [entityType, entityId]);
  assert.equal(rows.length, 1, entityType);
  const [audit] = rows;
  assert.deepEqual([audit.user_id, audit.active_role, audit.source, audit.organization_id, audit.legal_entity_id],
    [actor.id, actor.role, 'Web', fixture.organizationId, fixture.legalEntityId]);
  assert.ok(audit.operation_id && audit.correlation_id);
  assert.ok(audit.created_at instanceof Date);
  assert.equal(audit.old_value, null);
  assert.deepEqual(audit.new_value, expected);
}

export async function withMissingCommercialSourceLineage(pool, submit) {
  await pool.query(`
    create function strip_commercial_source_lineage() returns trigger language plpgsql as $$
    begin
      new.new_value := new.new_value - array['candidateVersion', 'policyVersion'];
      return new;
    end $$;
    create trigger strip_commercial_source_lineage before insert on audit_logs for each row
      when (new.action in ('Adopt Approved Source', 'Calculate Work'))
      execute function strip_commercial_source_lineage()
  `);
  try {
    const refused = await submit();
    assert.equal(refused.status, 409, JSON.stringify(refused.body));
    const operationId = refused.response.headers.get('x-operation-id');
    assert.ok(operationId);
    assert.equal((await pool.query('select count(*)::int n from audit_logs where operation_id=$1', [operationId])).rows[0].n, 0);
  } finally {
    await pool.query(`
      drop trigger strip_commercial_source_lineage on audit_logs;
      drop function strip_commercial_source_lineage()
    `);
  }
}
