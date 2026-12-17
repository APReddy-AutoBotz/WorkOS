import {recordAuditEvent} from '../audit/audit-record.mjs';
import {retainWorkDecision} from './assignment-work-policy.mjs';

// Callers authorize the decision and lock the submitted timesheet in this transaction.
export async function applyTimesheetDecision(client, req, previous, decision, reason, source) {
  if (!['Approved', 'Rejected', 'Cancelled'].includes(decision)) throw new Error('Unknown timesheet approval decision.');
  const approved = decision === 'Approved';
  // The legacy desk may cancel an approval record. Its timesheet returns to Rejected for correction.
  const status = approved ? 'Approved' : 'Rejected';
  const {rows: [saved]} = await client.query(`
    update timesheets
    set status = $2,
        rejection_reason = case when $2 = 'Rejected' then $3 else null end,
        approved_at = case when $2 = 'Approved' then now() else approved_at end,
        approved_by = case when $2 = 'Approved' then $4 else approved_by end,
        rejected_at = case when $2 = 'Rejected' then now() else rejected_at end,
        rejected_by = case when $2 = 'Rejected' then $4 else rejected_by end,
        updated_at = now()
    where id = $1 and status = 'Submitted' and organization_id = $5 and legal_entity_id = $6
    returning *, week_ending::text
  `, [previous.id, status, reason || null, req.user.username, req.organizationScope.organizationId, req.organizationScope.legalEntityId]);
  if (!saved) throw new Error('The locked timesheet could not be decided.');
  await retainWorkDecision(client, req, previous, decision, reason, source);
  await recordAuditEvent(client, req, {
    module: 'Timesheets',
    action: approved ? 'Approve Timesheet' : 'Reject Timesheet',
    entityType: 'Timesheet',
    entityId: saved.id,
    oldValue: previous,
    newValue: saved,
    details: `${saved.status} timesheet ${saved.id}`,
    reason,
  });
  return saved;
}
