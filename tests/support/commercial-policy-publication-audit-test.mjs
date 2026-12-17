import assert from 'node:assert/strict';
import { commercialFixture as fixture } from './commercial-drafting-test.mjs';

const policyTables = {
  CommercialCandidateApproval: 'commercial_candidate_approval_policies',
  TmBillingPolicy: 'tm_billing_eligibility_policies',
  MilestoneBillingPolicy: 'milestone_billing_policies',
  InvoiceBatchPolicy: 'invoice_batch_approval_policies',
};

function version(policy, effectiveFrom) {
  const definition = policy.definition;
  const fields = ['evidenceKinds', 'stageDueMinutes', 'reminderLeadMinutes', 'fullLineReversals', 'namedChargeAdjustments'];
  return {
    id: policy.id, sequence: policy.sequence, previousPolicyId: policy.previousId, effectiveFrom,
    stageRoles: definition.stages.map(stage => stage.role),
    locale: definition.locale, completionInApp: definition.completionInApp,
    ...Object.fromEntries(fields.filter(key => Object.hasOwn(definition, key)).map(key => [key, definition[key]])),
    ...(Object.hasOwn(definition, 'escalationUserId') ? { escalationConfigured: true } : {}),
    ...(Object.hasOwn(definition, 'overdueTemplate') ? { overdueTemplateConfigured: true } : {}),
  };
}

export async function assertCommercialPolicyPublication(pool, {
  entityType, policy, date, actor, prior = null, priorDate, changedRules = [],
  legacyBefore = {}, legacyAfter,
}) {
  const action = entityType === 'CommercialCandidateApproval' ? 'Configure Candidate Approval' : 'Configure Policy';
  const { rows } = await pool.query(`
    select user_id, active_role, source, organization_id, legal_entity_id, operation_id, correlation_id, created_at,
      old_value, new_value
    from audit_logs where entity_type=$1 and entity_id=$2 and action=$3
  `, [entityType, policy.id, action]);
  assert.equal(rows.length, 1, entityType);
  const [audit] = rows;
  assert.deepEqual([audit.user_id, audit.active_role, audit.source, audit.organization_id, audit.legal_entity_id],
    [actor.id, actor.role, 'Web', fixture.organizationId, fixture.legalEntityId]);
  assert.ok(audit.operation_id && audit.correlation_id);
  assert.ok(audit.created_at instanceof Date);
  assert.deepEqual(audit.old_value, prior ? { ...legacyBefore, policy: version(prior, priorDate) } : null);
  assert.deepEqual(audit.new_value, { ...legacyAfter, policy: version(policy, date), changedRules });
}

export async function assertIncompletePolicyRejected(pool, entityType, requestId, submit) {
  assert.ok(Object.hasOwn(policyTables, entityType));
  await pool.query(`
    create function strip_commercial_policy_publication() returns trigger language plpgsql as $$
    begin
      new.old_value := nullif(new.old_value - 'policy', '{}'::jsonb);
      new.new_value := new.new_value - array['policy', 'changedRules'];
      return new;
    end $$;
    create trigger strip_commercial_policy_publication before insert on audit_logs for each row
      when (new.action in ('Configure Policy', 'Configure Candidate Approval'))
      execute function strip_commercial_policy_publication()
  `);
  let refused;
  try {
    refused = await submit();
    assert.equal(refused.status, 409, JSON.stringify(refused.body));
  } finally {
    await pool.query(`
      drop trigger strip_commercial_policy_publication on audit_logs;
      drop function strip_commercial_policy_publication()
    `);
  }
  const operationId = refused.response.headers.get('x-operation-id');
  assert.ok(operationId);
  assert.equal((await pool.query(`select count(*)::int n from ${policyTables[entityType]} where request_id=$1`, [requestId])).rows[0].n, 0);
  assert.equal((await pool.query('select count(*)::int n from audit_logs where operation_id=$1', [operationId])).rows[0].n, 0);
}
