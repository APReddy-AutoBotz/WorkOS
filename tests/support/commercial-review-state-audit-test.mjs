import assert from 'node:assert/strict';
import { commercialFixture as fixture } from './commercial-drafting-test.mjs';

const labels = {
  CommercialCandidateApproval: {
    request: 'Request Candidate Approval', decide: 'Decide Candidate Approval',
    reason: 'Protected commercial approval evidence retained.',
  },
  TmBillingEligibilityApproval: {
    request: 'Request Review', decide: 'Decide Review', reason: 'Scoped billing review retained.',
  },
  MilestoneBillingEligibilityApproval: {
    request: 'Request Review', decide: 'Decide Review', reason: 'Protected milestone billing review.',
  },
  InvoiceBatchApproval: {
    request: 'Request Review', decide: 'Decide Review', reason: 'Scoped invoice batch review retained.',
  },
};

export async function assertCommercialReviewStates(pool, entityType, refs, expected, { legacyRequest = false } = {}) {
  const { request, decide, reason } = labels[entityType];
  const { rows } = await pool.query(`
    select entity_id, action, user_id, active_role, source, operation_id, correlation_id,
      organization_id, legal_entity_id, old_value, new_value, created_at, reason
    from audit_logs
    where entity_type = $1 and action in ($2, $3) and new_value->>'instanceId' = $4
    order by created_at, id
  `, [entityType, request, decide, refs.instanceId]);
  assert.equal(rows.length, expected.length, entityType);
  const operations = new Set();
  const invoice = entityType === 'InvoiceBatchApproval';
  for (const [sequence, [actor, status, decision]] of expected.entries()) {
    const row = rows[sequence];
    assert.deepEqual([row.action, row.user_id, row.active_role, row.source, row.organization_id, row.legal_entity_id, row.reason],
      [sequence ? decide : request, actor.id, actor.role, 'Web', fixture.organizationId, fixture.legalEntityId, reason]);
    assert.ok(row.created_at instanceof Date);
    assert.ok(row.operation_id && row.correlation_id);
    operations.add(row.operation_id);
    if (sequence === 0) assert.equal(row.entity_id, refs.instanceId);
    else assert.notEqual(row.entity_id, refs.instanceId);

    const afterRefs = entityType === 'CommercialCandidateApproval' ? { ...refs, approvalEventId: row.entity_id } : refs;
    if (sequence === 0 && legacyRequest) {
      assert.equal(row.old_value, null);
      assert.deepEqual(row.new_value, afterRefs);
      continue;
    }
    const oldValue = sequence ? {
      ...refs, status: 'Pending', sequence: sequence - 1, currentStage: sequence - 1,
      ...(invoice ? { batchStatus: 'Under Review' } : {}),
    } : invoice ? { batchId: refs.batchId, batchStatus: 'Draft' } : null;
    const newValue = {
      ...afterRefs, status, sequence, currentStage: status === 'Pending' ? sequence : null,
      ...(decision ? { decision } : {}),
      ...(invoice ? { batchStatus: { Pending: 'Under Review', Approved: 'Approved', Rejected: 'Draft' }[status] } : {}),
    };
    assert.deepEqual(row.old_value, oldValue);
    assert.deepEqual(row.new_value, newValue);
  }
  assert.equal(operations.size, expected.length);
}

export async function withIncompleteCommercialReviewAudit(pool, run) {
  await pool.query(`
    create function strip_commercial_review_state() returns trigger language plpgsql as $$
    begin
      new.old_value := null;
      new.new_value := new.new_value - array['status', 'sequence', 'currentStage', 'decision', 'batchStatus'];
      return new;
    end $$;
    create trigger strip_commercial_review_state before insert on audit_logs for each row
      when (new.action in ('Request Review', 'Decide Review', 'Request Candidate Approval', 'Decide Candidate Approval'))
      execute function strip_commercial_review_state()
  `);
  try {
    return await run();
  } finally {
    await pool.query('drop trigger strip_commercial_review_state on audit_logs; drop function strip_commercial_review_state()');
  }
}

export async function assertCommercialPolicyAudit(pool, action, actor, response, {before, after}) {
  const {rows} = await pool.query(`select user_id,active_role,source,organization_id,legal_entity_id,operation_id,correlation_id,
    old_value,new_value,created_at,reason from audit_logs where action=$1 and entity_id=$2`,[action,after.policyId]);
  assert.equal(rows.length,1);
  const [audit] = rows;
  assert.deepEqual([audit.user_id,audit.active_role,audit.source,audit.organization_id,audit.legal_entity_id],
    [actor.id,actor.role,'Web',fixture.organizationId,fixture.legalEntityId]);
  assert.ok(audit.created_at instanceof Date);
  assert.equal(audit.operation_id,response.headers.get('x-operation-id'));
  assert.equal(audit.correlation_id,response.headers.get('x-correlation-id'));
  assert.ok(audit.operation_id && audit.correlation_id);
  const project = value => value && Object.fromEntries(Object.keys(after).map(key => [key,value[key]]));
  assert.deepEqual(project(audit.old_value),before);
  assert.deepEqual(project(audit.new_value),after);
  for (const snapshot of [audit.old_value,audit.new_value].filter(Boolean)) {
    for (const field of ['owner','ownerUserId','stages','command','reason']) assert.equal(Object.hasOwn(snapshot,field),false);
  }
  return audit;
}
