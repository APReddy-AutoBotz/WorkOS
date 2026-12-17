import assert from 'node:assert/strict';

export async function assertRiskRoutingAssignmentAudits({pool,scope,actor,sourceId,family}, expectedSets) {
  const {table,sourceKey,action,entityType}=family==='purchase_order'
    ? {table:'po_risk_engagement_assignments',sourceKey:'purchase_order_id',
      action:'Assign PO Risk Engagements',entityType:'Purchase Order Risk Assignment'}
    : {table:'retainer_risk_assignments',sourceKey:'contract_version_id',
      action:'Assign Retainer Risk Engagements',entityType:'Retainer Risk Assignment'};
  const {rows}=await pool.query(`
    select r.id,r.version,r.engagement_ids,r.operation_id as assignment_operation_id,
      a.module,a.entity_type,a.user_id,a.active_role,a.organization_id,a.legal_entity_id,a.source,
      a.correlation_id,a.operation_id,a.reason,a.old_value,a.new_value
    from ${table} r left join audit_logs a on a.entity_id=r.id::text and a.action=$4
    where r.organization_id=$1 and r.legal_entity_id=$2 and r.${sourceKey}=$3 order by r.version
  `,[scope.organizationId,scope.legalEntityId,sourceId,action]);
  assert.equal(rows.length,expectedSets.length);
  let prior=null;
  for (const [index,row] of rows.entries()) {
    const engagementIds=[...expectedSets[index]].sort();
    const expected={versionId:row.id,sourceId,version:index+1,engagementIds};
    assert.deepEqual([row.version,row.engagement_ids],[expected.version,engagementIds]);
    assert.deepEqual([row.module,row.entity_type,row.user_id,row.active_role,row.organization_id,row.legal_entity_id,row.source],
      ['Commercial Notifications',entityType,actor.id,actor.role,scope.organizationId,scope.legalEntityId,'Web']);
    assert.ok(row.correlation_id && row.operation_id);
    assert.equal(row.operation_id,row.assignment_operation_id);
    assert.equal(row.reason,'Buyer reason retained on the protected assignment.');
    assert.deepEqual(row.old_value,prior);
    assert.deepEqual(row.new_value,expected);
    prior=expected;
  }
}

export async function rejectIncompleteRiskRoutingAudit({pool,publish,read,clearCommand}) {
  const before=await read();
  assert.equal(before.status,200,JSON.stringify(before.body));
  await pool.query(`
    create function discard_test_risk_routing_audit_set() returns trigger language plpgsql as $$
    begin
      new.new_value := new.new_value - 'engagementIds';
      return new;
    end $$;
    create trigger discard_test_risk_routing_audit_set before insert on audit_logs for each row
      when(new.module='Commercial Notifications' and new.action in ('Assign PO Risk Engagements','Assign Retainer Risk Engagements'))
      execute function discard_test_risk_routing_audit_set();
  `);
  try {
    const denied=await publish(clearCommand);
    assert.equal(denied.status,409,JSON.stringify(denied.body));
    assert.deepEqual((await read()).body,before.body);
  } finally {
    await pool.query('drop trigger discard_test_risk_routing_audit_set on audit_logs; drop function discard_test_risk_routing_audit_set()');
  }
}
