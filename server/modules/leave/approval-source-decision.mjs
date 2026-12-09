const auditState = ({status, approver_id, decided_at}) => ({status, approver_id, decided_at});

// Both approval paths hold a lock on the authorized leave row in the decision transaction.
export async function applyLeaveApprovalDecision(client, req, previous, status, reason, audit) {
  const {rows:[saved]} = await client.query(`
    update leave_requests
    set status = $2, comments = $3, approver_id = $4, approver_name = $5,
        decided_at = now(), updated_at = now()
    where id = $1 and status = $6
    returning status, approver_id, decided_at
  `, [previous.id, status, reason, req.user.employeeRecordId || req.user.sub, req.user.username, previous.status]);
  if (!saved) throw new Error('The locked leave request could not be decided.');
  await audit(client, req, {
    module: 'Leave',
    action: `${status} Leave`,
    entityType: 'LeaveRequest',
    entityId: previous.id,
    oldValue: auditState(previous),
    newValue: auditState(saved),
    reason,
    details: `${status} leave request ${previous.id}`,
  });
}
