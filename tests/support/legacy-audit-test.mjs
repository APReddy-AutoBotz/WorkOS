import assert from 'node:assert/strict';

export async function rejectLegacyAudit(pool, entityId, send) {
  await pool.query(`
    create function reject_test_legacy_audit() returns trigger language plpgsql as $$
    begin
      raise exception 'Synthetic legacy audit refusal';
    end $$;
  `);
  try {
    const {rows:[{sql}]}=await pool.query(`select format(
      'create trigger reject_test_legacy_audit before insert on audit_logs for each row when (new.entity_id = %L) execute function reject_test_legacy_audit()',
      $1::text) sql`,[entityId]);
    await pool.query(sql);
    const denied=await send();
    assert.equal(denied.status,500,await denied.text());
    assert.equal((await pool.query('select from audit_logs where operation_id=$1',[denied.headers.get('x-operation-id')])).rowCount,0);
  } finally {
    await pool.query('drop trigger if exists reject_test_legacy_audit on audit_logs; drop function reject_test_legacy_audit()');
  }
}

export async function verifyLegacyAudit(pool, response, expected) {
  const operation=response.headers.get('x-operation-id');
  const correlation=response.headers.get('x-correlation-id');
  assert.ok(operation && correlation);
  const {rows}=await pool.query(`select action,entity_id,user_id,active_role,source,organization_id,legal_entity_id,
    correlation_id,old_value,new_value from audit_logs where operation_id=$1 and action=$2`,[operation,expected.action]);
  assert.deepEqual(rows,[{...expected,correlation_id:correlation}]);
}
