import assert from 'node:assert/strict';
import {commercialFixture as scope} from './commercial-drafting-test.mjs';

export async function assertCanonicalRevocationAudit(pool, {grant, result, actor}) {
  const revoked = result.body.delegation;
  const {rows} = await pool.query(`select a.old_value,a.new_value,a.reason,a.user_id,a.active_role,a.source,
    a.organization_id,a.legal_entity_id,a.operation_id,a.correlation_id,r.created_at,r.operation_id as revocation_operation
    from canonical_delegation_revocations r join audit_logs a on a.entity_id=r.delegation_id::text
    where r.delegation_id=$1 and a.module='Approvals' and a.entity_type='CanonicalDelegation'
    and a.action='Revoke Canonical Delegation'`, [grant.id]);
  assert.equal(rows.length,1);
  const [audit] = rows;
  assert.equal(audit.created_at.toISOString(),revoked.revokedAt);
  assert.equal(audit.revocation_operation,result.response.headers.get('x-operation-id'));
  assert.equal(audit.operation_id,audit.revocation_operation);
  assert.equal(audit.correlation_id,result.response.headers.get('x-correlation-id'));
  assert.deepEqual([audit.user_id,audit.active_role,audit.source,audit.organization_id,audit.legal_entity_id],
    [actor.id,actor.role,'Web',scope.organizationId,scope.legalEntityId]);
  const {definition} = grant;
  const protectedSources = definition.commercialCandidateIds ?? definition.commercialReviewPolicyIds;
  if (protectedSources) {
    const initial = {delegationId:grant.id,delegatorUserId:grant.delegatorUserId,
      delegateUserId:definition.delegateUserId,role:definition.role,sourceCount:protectedSources.length,
      startsAt:definition.startsAt,endsAt:definition.endsAt,revokedAt:null};
    assert.deepEqual(audit.old_value,initial);
    assert.deepEqual(audit.new_value,{...initial,revokedAt:revoked.revokedAt});
    assert.equal(audit.reason,'Protected commercial delegation evidence retained.');
  } else {
    assert.deepEqual(audit.old_value,grant);
    assert.deepEqual(audit.new_value,revoked);
    assert.equal(audit.reason,revoked.revocation.reason);
  }
}
