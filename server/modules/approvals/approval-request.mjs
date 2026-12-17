import {recordAuditEvent} from '../audit/audit-record.mjs';

// Earlier writers reused the compatibility record and left the last decision
// attached to a pending timesheet. Preserve the stored history on read.
export function currentApprovalRecord(row) {
  if (row.entity_type === 'Timesheet' && row.status === 'Pending' && row.decided_at) {
    return {...row, approver_id: null, approver_name: null, approver_role: null, decided_at: null};
  }
  return row;
}

function decisionState(row) {
  return {
    timesheet_id: row.entity_id,
    status: row.status,
    approver_id: row.approver_id,
    approver_name: row.approver_name,
    approver_role: row.approver_role,
    decided_at: row.decided_at,
    comments: row.comments,
  };
}

export async function saveApprovalRequest(client, req, {
  entityType, entityId, subjectEmployeeId, requesterId, requesterName, approverRole = null,
  status = 'Pending', comments = null, source = 'Web', dueAt = null, importBatchId = null,
}) {
  let previous;
  if (entityType === 'Timesheet' && status === 'Pending') {
    // The caller holds the scoped work lock and the timesheet header lock.
    const {rows} = await client.query(`
      select ar.* from approval_records ar join timesheets t on t.id::text=ar.entity_id
      where ar.entity_type='Timesheet' and t.id=$1 and t.organization_id=$2 and t.legal_entity_id=$3
        and (ar.status <> 'Pending' or ar.decided_at is not null)
      for update of ar`, [entityId, req.organizationScope.organizationId, req.organizationScope.legalEntityId]);
    [previous] = rows;
  }
  const result = await client.query(`
    insert into approval_records (
      entity_type, entity_id, subject_employee_id, requester_id, requester_name,
      approver_role, active_role, status, comments, source, due_at
    )
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
    on conflict (entity_type, entity_id) do update set
      subject_employee_id = excluded.subject_employee_id,
      requester_id = excluded.requester_id,
      requester_name = excluded.requester_name,
      approver_id = case when $12 then null else approval_records.approver_id end,
      approver_name = case when $12 then null else approval_records.approver_name end,
      approver_role = case when $12 then excluded.approver_role else coalesce(excluded.approver_role, approval_records.approver_role) end,
      decided_at = case when $12 then null else approval_records.decided_at end,
      active_role = excluded.active_role,
      status = excluded.status,
      comments = excluded.comments,
      source = excluded.source,
      due_at = excluded.due_at,
      updated_at = now()
    returning *
  `, [
    entityType,
    entityId,
    subjectEmployeeId,
    requesterId,
    requesterName,
    approverRole,
    req.user?.activeRole || null,
    status,
    comments,
    source,
    dueAt,
    Boolean(previous),
  ]);
  const [saved] = result.rows;
  if (previous) {
    await recordAuditEvent(client, req, {
      module: 'Approvals', action: 'Resubmit Timesheet Approval', entityType: 'ApprovalRecord', entityId: saved.id,
      oldValue: decisionState(previous), newValue: decisionState(saved),
      details: 'Submitted corrected work for a new decision.', source,
      importBatchId, importProcessingResult: importBatchId ? 'Success' : null,
    });
  }
  return saved;
}
