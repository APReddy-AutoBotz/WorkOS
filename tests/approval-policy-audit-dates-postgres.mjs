import assert from 'node:assert/strict';
import {shiftCapacityDate} from '../shared/worker-capacity.mjs';
import {assignmentApprovalDefinition} from './support/assignment-approval-test.mjs';
import {commercialFixture as scope, migrateCommercialDatabase, withCommercialApi, withCommercialDatabase} from './support/commercial-drafting-test.mjs';
import {leaveDefinition} from './support/leave-approval-test.mjs';
import {noticeDefinition} from './support/work-period-notice-test.mjs';
import {readApprovalOwner, seedWorkApproval, stagedDefinition, WORK_APPROVAL_BASE} from './support/work-approval-test.mjs';

const policies = [
  {path:'/policies', table:'work_approval_policy_versions', action:'Adopt Work Approval Policy', definition:stagedDefinition},
  {path:'/leave/policies', table:'leave_approval_policies', action:'Adopt Prospective Leave Approval Policy', definition:leaveDefinition},
  {path:'/assignments/policies', table:'assignment_approval_policies', action:'Adopt Material Assignment Approval Policy', definition:assignmentApprovalDefinition},
  {path:'/deadlines/policies', table:'work_period_notice_policies', action:'Adopt Work Period Notice Policy', definition:noticeDefinition},
];

await withCommercialDatabase(async ({pool, databaseUrl}) => {
  await migrateCommercialDatabase(pool);
  const {identities, today} = await seedWorkApproval(pool);
  const {manager, second, reader} = identities;
  await pool.query(`create function refuse_approval_policy_audit() returns trigger language plpgsql as $$
    begin raise exception 'Synthetic approval policy audit refusal'; end $$;
    create trigger refuse_approval_policy_audit before insert on audit_logs for each row
    when (new.reason='Synthetic policy audit refused') execute function refuse_approval_policy_audit()`);
  await withCommercialApi({databaseUrl, identities, enableLeave:true, timeZone:'Pacific/Kiritimati'}, async ({request}) => {
    const keys = new Map(await Promise.all([manager, second, reader].map(async actor => [actor.id, await readApprovalOwner(request, actor)])));
    const mismatches = [];
    for (const policy of policies) {
      const save = (actor, expectedLatestId, effectiveFrom, reason) => request(WORK_APPROVAL_BASE + policy.path, {
        method:'POST', identity:actor, body:{expectedOwnerKey:keys.get(actor.id), expectedLatestId,
          effectiveFrom, reason, definition:policy.definition(identities)},
      });
      const versions = async () => (await pool.query(`select id, effective_from::text from `+policy.table+
        ' where organization_id=$1 and legal_entity_id=$2 order by sequence', [scope.organizationId, scope.legalEntityId])).rows;
      const auditFor = async result => (await pool.query(`select user_id,active_role,source,organization_id,legal_entity_id,
        entity_id,reason,old_value,new_value from audit_logs where action=$1 and operation_id=$2`,
      [policy.action,result.response.headers.get('x-operation-id')])).rows;

      const opened = await save(manager, null, today, 'Synthetic first approval policy');
      assert.equal(opened.status, 201, JSON.stringify(opened.body));
      const prior = opened.body.policy;
      const firstAudit = await auditFor(opened);
      assert.equal(firstAudit.length, 1);
      assert.equal(firstAudit[0].old_value, null);
      assert.deepEqual(firstAudit[0].new_value, prior);
      const tomorrow = shiftCapacityDate(today, 1);

      const denied = await save(reader, prior.id, tomorrow, 'Synthetic denied approval policy');
      assert.equal(denied.status, 403);
      const stale = await save(second, null, tomorrow, 'Synthetic stale approval policy');
      assert.equal(stale.status, 409);
      const refused = await save(second, prior.id, tomorrow, 'Synthetic policy audit refused');
      assert.equal(refused.status, 503);
      for (const result of [denied, stale, refused]) assert.deepEqual(await auditFor(result), []);
      assert.deepEqual(await versions(), [{id:prior.id,effective_from:today}]);

      const reason = 'Synthetic replacement approval policy';
      const replaced = await save(second, prior.id, tomorrow, reason);
      assert.equal(replaced.status, 201, JSON.stringify(replaced.body));
      const saved = replaced.body.policy;
      assert.deepEqual(await versions(), [{id:prior.id,effective_from:today},{id:saved.id,effective_from:tomorrow}]);
      const history = await auditFor(replaced);
      assert.equal(history.length, 1);
      const [receipt] = history;
      assert.deepEqual([receipt.user_id,receipt.active_role,receipt.source,receipt.organization_id,receipt.legal_entity_id,receipt.entity_id,receipt.reason],
        [second.id,second.role,'Web',scope.organizationId,scope.legalEntityId,saved.id,reason]);
      assert.deepEqual(receipt.new_value, saved);
      assert.deepEqual({...receipt.old_value,effectiveFrom:today}, prior);
      if (receipt.old_value.effectiveFrom !== today) {
        mismatches.push({route:policy.path, expected:today, actual:receipt.old_value.effectiveFrom});
      }
    }
    assert.deepEqual(mismatches, [], 'a previous policy should keep its exact stored calendar date in audit history');
  });
});
console.log('Work, leave, assignment and deadline policy history retained both exact effective dates, scoped attribution, and atomic refusal.');
