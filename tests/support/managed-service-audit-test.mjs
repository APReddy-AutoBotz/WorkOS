import assert from 'node:assert/strict';

export async function refuseManagedServiceAudit(pool, entityType, field, send, {status=503, prior=false} = {}) {
  await pool.query(`
    create function omit_test_managed_audit_field() returns trigger language plpgsql as $$
    begin
      if tg_argv[1] = 'prior' then
        new.old_value := new.old_value - tg_argv[0];
      else
        new.new_value := new.new_value - tg_argv[0];
      end if;
      return new;
    end $$;
  `);
  try {
    const {rows:[{sql}]} = await pool.query(`select format(
      'create trigger omit_test_managed_audit_field before insert on audit_logs
       for each row when (new.entity_type = %L) execute function omit_test_managed_audit_field(%L,%L)',
      $1::text,$2::text,$3::text) sql`,[entityType,field,prior?'prior':'saved']);
    await pool.query(sql);
    const response=await send();
    assert.equal(response.status,status,JSON.stringify(response.body));
  } finally {
    await pool.query('drop trigger if exists omit_test_managed_audit_field on audit_logs; drop function omit_test_managed_audit_field()');
  }
}

export async function assertManagedServiceAudit(pool, scope, actor, entityType, id, action, oldValue, newValue) {
  const {rows}=await pool.query(`select user_id,active_role,organization_id,legal_entity_id,source,operation_id,correlation_id,old_value,new_value
    from audit_logs where module='Commercial Drafting' and entity_type=$1 and entity_id=$2 and action=$3`,[entityType,id,action]);
  assert.equal(rows.length,1,entityType);
  const [receipt]=rows;
  assert.deepEqual([receipt.user_id,receipt.active_role,receipt.organization_id,receipt.legal_entity_id,receipt.source],
    [actor.id,actor.role,scope.organizationId,scope.legalEntityId,'Web']);
  assert.ok(receipt.operation_id && receipt.correlation_id);
  assert.deepEqual(receipt.old_value,oldValue);
  assert.deepEqual(receipt.new_value,newValue);
  return receipt;
}
