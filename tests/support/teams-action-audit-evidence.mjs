import assert from 'node:assert/strict';
import {commercialFixture as fixture} from './commercial-drafting-test.mjs';

const actionPath = '/api/integrations/teams-action-tokens';

export async function verifyTeamsActionAuditEvidence({pool, request, actor}) {
  const target = 'synthetic-teams-audit-approval';
  await pool.query(`insert into role_permissions (role_name, permission_key, enabled) values ('Admin','integrations.teams_actions',true)
    on conflict (role_name,permission_key) do update set enabled=true`);
  await pool.query(`insert into approval_records (id, entity_type, entity_id, subject_employee_id, requester_name)
    values ($1,'AllocationChange','synthetic-teams-audit-source',$2,'Synthetic requester')`, [target, fixture.ownerId]);
  const issued = await request(actionPath, {method:'POST', body:{entity_type:'ApprovalRecord', entity_id:target,
    action:'reject', expires_at:new Date(Date.now()+3600000).toISOString()}});
  assert.equal(issued.status, 200, JSON.stringify(issued.body));
  const token = issued.body;
  const auditFor = async operation => (await pool.query(`select user_id,active_role,source,entity_type,entity_id,
    organization_id,legal_entity_id,correlation_id,old_value,new_value,reason
    from audit_logs where operation_id=$1 and module='Integrations'`, [operation])).rows;
  const eventsFor = async operation => (await pool.query(`select event_type,response_payload,organization_id,legal_entity_id
    from integration_event_logs where response_payload->>'operationId'=$1`, [operation])).rows;
  const assertContext = (audit, response) => {
    assert.equal(audit.user_id, actor.id);
    assert.equal(audit.active_role, actor.role);
    assert.equal(audit.source, 'Teams');
    assert.equal(audit.entity_type, 'ApprovalRecord');
    assert.equal(audit.entity_id, target);
    assert.equal(audit.organization_id, fixture.organizationId);
    assert.equal(audit.legal_entity_id, fixture.legalEntityId);
    assert.ok(audit.correlation_id);
    assert.equal(audit.correlation_id, response.headers.get('x-correlation-id'));
  };
  const createOperation = issued.response.headers.get('x-operation-id');
  assert.ok(createOperation);
  const createdReceipts = await auditFor(createOperation);
  assert.equal(createdReceipts.length, 1);
  const [createAudit] = createdReceipts;
  assertContext(createAudit, issued.response);
  assert.equal(createAudit.old_value, null);
  const unused = {actionReference:token.id, action:'reject', expires_at:token.expires_at, used_at:null};
  assert.deepEqual(createAudit.new_value, unused);
  const creation = await eventsFor(createOperation);
  assert.equal(creation.length, 1);
  assert.equal(creation[0].event_type, 'TeamsActionTokenCreated');
  assert.equal(creation[0].response_payload.actionReference, token.id);
  assert.equal(creation[0].organization_id, fixture.organizationId);
  assert.equal(creation[0].legal_entity_id, fixture.legalEntityId);

  const path = `${actionPath}/${token.token}/execute`;
  const comments = `Synthetic Teams rejection ${token.token}`;
  await pool.query(`create function reject_teams_action_audit() returns trigger language plpgsql as $$
    begin raise exception 'Synthetic Teams audit refusal'; end $$;
    create trigger reject_teams_action_audit before insert on audit_logs for each row
    when (new.action='Execute Teams Action Token') execute function reject_teams_action_audit()`);
  try {
    const refused = await request(path,{method:'POST',body:{comments}});
    assert.equal(refused.status, 500);
    const operation = refused.response.headers.get('x-operation-id');
    assert.ok(operation);
    assert.deepEqual(await auditFor(operation), []);
    assert.deepEqual(await eventsFor(operation), []);
    assert.equal((await pool.query('select status from approval_records where id=$1',[target])).rows[0].status,'Pending');
    assert.equal((await pool.query('select used_at from teams_action_tokens where id=$1',[token.id])).rows[0].used_at,null);
  } finally {
    await pool.query('drop trigger reject_teams_action_audit on audit_logs; drop function reject_teams_action_audit()');
  }

  const attempts = await Promise.all([request(path,{method:'POST',body:{comments}}),request(path,{method:'POST',body:{comments}})]);
  assert.deepEqual(attempts.map(result=>result.status).sort(), [200,409]);
  const [executed] = attempts.filter(result=>result.status===200);
  const executeOperation = executed.response.headers.get('x-operation-id');
  assert.ok(executeOperation);
  const receipts = await auditFor(executeOperation);
  assert.equal(receipts.length, 1);
  const [decision] = receipts;
  assertContext(decision, executed.response);
  assert.equal(decision.reason, 'Synthetic Teams rejection [redacted action token]');
  const stored = (await pool.query('select status,decided_at from approval_records where id=$1',[target])).rows[0];
  assert.equal(stored.status, 'Rejected');
  assert.deepEqual(decision.old_value, {...unused,approval:{id:target,status:'Pending',decided_at:null}});
  assert.deepEqual(decision.new_value, {...unused,used_at:executed.body.used_at,
    approval:{id:target,status:'Rejected',decided_at:stored.decided_at.toISOString()}});
  const events = await eventsFor(executeOperation);
  assert.equal(events.length, 1);
  assert.equal(events[0].event_type, 'TeamsActionTokenExecuted');
  assert.equal(events[0].response_payload.actionReference, token.id);
  assert.equal((await pool.query(`select count(*)::int as total from audit_logs
    where action='Execute Teams Action Token' and entity_id=$1`,[target])).rows[0].total,1);
  const evidence = JSON.stringify([createAudit, creation, decision, events]);
  assert.ok(!evidence.includes(token.token));
  assert.ok(!evidence.includes(token.action_url));
  console.log('Teams action creation, approval transition, scoped operation IDs, bearer redaction, audit rollback and concurrent replay passed.');
}
