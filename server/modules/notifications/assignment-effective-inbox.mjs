import {assignmentEffectiveTemplateId} from '../../../shared/assignment-effective-notice.mjs';

export async function assignmentEffectiveInboxRows(client, req, options, {after = null, id = null} = {}) {
  if (!['notifications.view', 'employees.view', 'projects.view'].every(permission => req.user.permissions.includes(permission))) return [];
  if (!(await client.query("select to_regclass('public.assignment_effective_notice_recipients') as ready")).rows[0]?.ready) return [];
  const {organizationId, legalEntityId} = req.organizationScope;
  const parameters = [req.user.sub, organizationId, legalEntityId, after, id, assignmentEffectiveTemplateId,
    req.user.permissions.includes('allocations.view')];
  const employeeScope = options.buildEmployeeScopeWhere(req, parameters, 'worker');
  const projectScope = options.buildProjectScopeWhere(req, parameters, 'p');
  return (await client.query(`
    select 'assignment-effective' as kind, r.id, ev.version_id as "eventId", v.assignment_id as "assignmentId",
        v.id as "sourceVersion", ev.event_key as "eventKey", ev.policy_class as "policyClass", $6::text as "templateId",
        s.operation_id as "operationId", ev.locale, ev.title, ev.body, r.reasons, 'Required' as "channelDecision",
        r.id as "deliveryId", 'Delivered' as "deliveryStatus", ev.created_at as "createdAt", a.read_at as "readAt"
    from assignment_effective_notice_recipients r
    join assignment_effective_notice_events ev on ev.version_id = r.version_id
    join assignment_notice_sources s on s.version_id = ev.version_id
    join assignment_versions v on v.id = s.version_id
    join project_allocations pa on (pa.organization_id, pa.legal_entity_id, pa.id) = (v.organization_id, v.legal_entity_id, v.assignment_id)
        and pa.employee_id = v.snapshot->>'employeeId' and pa.project_id = v.snapshot->>'projectId'
    join employees worker on (worker.organization_id, worker.legal_entity_id, worker.id) = (v.organization_id, v.legal_entity_id, pa.employee_id)
    join projects p on (p.organization_id, p.legal_entity_id, p.id) = (v.organization_id, v.legal_entity_id, pa.project_id)
    join users u on u.id = r.user_id and u.status = 'Active'
    join employees receiver on (receiver.organization_id, receiver.legal_entity_id, receiver.id) = (v.organization_id, v.legal_entity_id, u.employee_record_id)
    join user_organization_scopes scope on (scope.user_id, scope.organization_id, scope.legal_entity_id) = (u.id, $2, $3) and scope.active
    left join assignment_effective_notice_reads a on a.recipient_id = r.id
    where r.user_id = $1 and (v.organization_id, v.legal_entity_id) = ($2, $3)
        and ($4::uuid is null or r.id > $4) and ($5::uuid is null or r.id = $5)
        and (('affected_worker' = any(r.reasons) and receiver.id = worker.id)
          or ('assignment_manager' = any(r.reasons) and $7 and p.manager_id in (receiver.id, receiver.employee_id)))
        and ${employeeScope} and ${projectScope}
    order by r.id limit 21
  `, parameters)).rows;
}
