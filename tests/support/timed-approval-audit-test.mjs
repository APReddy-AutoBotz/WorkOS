import assert from 'node:assert/strict';

export async function assertTimedApprovalAudits(pool,scope,instanceId,sourceKind,expected) {
  const {rows}=await pool.query(`select user_id,active_role,source,organization_id,legal_entity_id,
    entity_id,operation_id,correlation_id,old_value,new_value,reason
    from audit_logs where action='Deliver Timed Approval Notice' and entity_type='ApprovalStageNotice'
      and new_value->>'approvalInstanceId'=$1 and new_value->>'sourceKind'=$2
    order by (new_value->>'stage')::int,(new_value->>'noticeKind'='Overdue'),(new_value->>'attempt')::int`,
  [instanceId,sourceKind]);
  assert.deepEqual(rows.map(({new_value,reason})=>[
    new_value.noticeKind,new_value.attempt,new_value.receiptCount,reason,
  ]),expected);
  assert.equal(new Set(rows.map(row=>row.operation_id)).size,rows.length);

  for(const row of rows){
    const {old_value:before,new_value:after}=row;
    assert.deepEqual([row.user_id,row.active_role,row.source,row.organization_id,row.legal_entity_id],
      ['system','system','System',scope.organizationId,scope.legalEntityId]);
    assert.equal(row.entity_id,after.noticeId);
    assert.match(row.operation_id,/^approval-stage-delivery\//);
    assert.equal(row.correlation_id,after.sourceOperationId);
    assert.equal(after.approvalInstanceId,instanceId);
    assert.match(after.dueAt,/^\d{4}-\d{2}-\d{2}T.*Z$/);
    assert.equal(after.status,after.receiptCount?'Delivered':'Failed');
    assert.deepEqual(before,{...after,attempt:after.attempt-1,receiptCount:0,
      status:after.attempt===1?'Pending':'Failed'});
    assert.deepEqual(Object.keys(after).sort(),[
      'approvalInstanceId','attempt','dueAt','noticeId','noticeKind','policyId','receiptCount',
      'sourceActionId','sourceKind','sourceOperationId','sourceType','stage','status',
    ]);
  }
  return rows;
}
