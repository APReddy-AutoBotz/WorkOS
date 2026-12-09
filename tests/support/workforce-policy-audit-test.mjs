import assert from 'node:assert/strict';
import {commercialFixture as scope} from './commercial-drafting-test.mjs';

const publications = {
  overlap: ['assignment_overlap_policy_versions', 'Allocations', 'Adopt Assignment Overlap Policy', 'AssignmentOverlapPolicy'],
  category: ['work_category_catalog_versions', 'Timesheets', 'Adopt Work Category Catalog', 'WorkCategoryCatalog'],
  modes: ['work_capture_mode_versions', 'Work Capture', 'Append Capture Modes', 'Work Capture Modes'],
  capture: ['work_capture_policy_versions', 'Work Capture', 'Append Capture Policy', 'Work Capture Policy'],
};

export async function assertWorkforcePolicyAudit(pool, publication, actorId, response, before) {
  const [, module, action, entityType] = publications[publication];
  assert.equal(response.status, 201, JSON.stringify(response.body));
  const after = response.body.version ?? response.body;
  const {rows} = await pool.query(`select organization_id,legal_entity_id,user_id,active_role,source,entity_type,
    operation_id,correlation_id,reason,old_value,new_value from audit_logs where (module,action,entity_id)=($1,$2,$3)`,
  [module,action,after.id]);
  assert.deepEqual(rows, [{
    organization_id:scope.organizationId, legal_entity_id:scope.legalEntityId, user_id:actorId,
    active_role:'Admin', source:'Web', entity_type:entityType,
    operation_id:response.response.headers.get('x-operation-id'),
    correlation_id:response.response.headers.get('x-correlation-id'),
    reason:after.reason ?? null, old_value:before, new_value:after,
  }]);
}

export async function assertIncompleteWorkforcePolicyAuditRejected(pool, publication, submit) {
  const [table, , action] = publications[publication];
  const snapshot = async () => (await pool.query(`select
    (select coalesce(jsonb_agg(to_jsonb(p) order by p.sequence),'[]') from ${table} p) as versions,
    (select count(*)::int from audit_logs where action=$1) as audits`, [action])).rows[0];
  const before = await snapshot();
  await pool.query(`create function refuse_incomplete_workforce_policy_audit() returns trigger
    language plpgsql as $$ begin
      if new.action=tg_argv[0] then new.new_value:=new.new_value-'sequence'; end if;
      return new;
    end $$;
    create trigger refuse_incomplete_workforce_policy_audit before insert on audit_logs
    for each row execute function refuse_incomplete_workforce_policy_audit('${action}')`);
  try {
    const rejected = await submit();
    assert.equal(rejected.status, 503, JSON.stringify(rejected.body));
    assert.deepEqual(await snapshot(), before);
  } finally {
    await pool.query(`drop trigger refuse_incomplete_workforce_policy_audit on audit_logs;
      drop function refuse_incomplete_workforce_policy_audit()`);
  }
}
