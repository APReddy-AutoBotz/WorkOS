import {workApprovalScope} from './work-approval-service.mjs';

export async function workApprovalInboxRows(client, req, {buildEmployeeScopeWhere}, {after = null, id = null, completionReceipt = false} = {}) {
  const completionOnly = completionReceipt && id;
  const parameters = [req.user.sub, ...workApprovalScope(req), after, id];
  const sourceScope = buildEmployeeScopeWhere(req, parameters, 'e');
  const {rows} = await client.query(`
    select r.id, r.event_id "eventId", w.id "instanceId", w.timesheet_id "timesheetId", w.submission_id "submissionId",
      ev.transition_sequence "transitionSequence", ev.event_key "eventKey", ev.policy_class "policyClass",
      ev.template_id "templateId", ev.operation_id "operationId", ev.locale, ev.title, ev.body, r.reasons,
      r.channel_decision "channelDecision", coalesce((to_jsonb(r)->>'reassigned_at')::timestamptz,ev.created_at) "createdAt", rd.read_at "readAt"
    from work_approval_recipients r
    join work_approval_events ev on ev.id = r.event_id
    join work_approval_instances w on w.id = ev.instance_id
    join employees e on e.id = w.employee_id and e.organization_id = w.organization_id and e.legal_entity_id = w.legal_entity_id
    left join work_approval_reads rd on rd.recipient_id = r.id and rd.user_id = r.user_id
    where r.user_id = $1 and w.organization_id = $2 and w.legal_entity_id = $3 and ${completionOnly ? "ev.event_key='approval.completed'" : 'r.in_app'}
      and ($4::uuid is null or r.id > $4) and ($5::uuid is null or r.id = $5) and ${sourceScope}
    order by r.id limit 21
  `, parameters);
  return rows;
}
