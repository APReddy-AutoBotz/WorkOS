import {allocationReadScope} from '../work-capture/allocation-read-scope.mjs';
import {timesheetReadScope} from '../work-capture/timesheet-read-scope.mjs';

const pendingAssignmentProposal = `from assignment_approval_instances i
  join employees e on e.id=i.employee_id and e.organization_id=i.organization_id and e.legal_entity_id=i.legal_entity_id
  join projects p on p.id=i.project_id and p.organization_id=i.organization_id and p.legal_entity_id=i.legal_entity_id
  join assignment_approval_policies policy on policy.id=i.policy_id
  left join project_allocations a on a.id=i.assignment_id
  where i.organization_id=$1 and i.legal_entity_id=$2 and i.project_id=any($3::text[])
    and ((i.operation_kind='Creation' and a.id is null) or
         (a.employee_id=e.id and a.project_id=p.id and a.organization_id=i.organization_id and a.legal_entity_id=i.legal_entity_id))
    and not exists (select from approval_records r where r.entity_type='AssignmentProposal'
      and r.entity_id=i.id::text and r.status='Cancelled')
    and not exists (select 1 from assignment_approval_transitions t where t.instance_id=i.id
      and (t.decision='Rejected' or t.stage+1=jsonb_array_length(policy.definition->'stages')))`;

const pendingStagedWork = `from work_approval_instances instance
  join work_submission_evidence submission
    on (submission.organization_id,submission.legal_entity_id,submission.id,submission.timesheet_id,submission.sequence)
      =(instance.organization_id,instance.legal_entity_id,instance.submission_id,instance.timesheet_id,instance.submission_sequence)
  left join work_approval_policy_versions policy
    on (policy.organization_id,policy.legal_entity_id,policy.id)
      =(instance.organization_id,instance.legal_entity_id,instance.policy_id)
  where instance.organization_id=$1 and instance.legal_entity_id=$2
    and not exists (select 1 from work_submission_decisions cancelled
      where cancelled.submission_id=instance.submission_id and cancelled.status='Cancelled'
        and cancelled.source='Governed requester withdrawal')
    and not exists (select 1 from work_approval_transitions decision where decision.instance_id=instance.id
      and (decision.decision='Rejected' or (decision.decision='Approved'
        and decision.sequence=jsonb_array_length(policy.definition->'stages'))))
    and exists (select 1 from jsonb_array_elements(submission.entries) retained
      where retained->>'projectId'=any($3::text[]))`;

export async function readClosureWorkforceDependencies(client, {organizationId, legalEntityId}, projectIds) {
  const {rows} = await client.query(`select
    exists(select 1 from project_allocations a
      where a.organization_id=$1 and a.legal_entity_id=$2 and a.project_id=any($3::text[]) and a.status<>'Completed') "openAssignments",
    exists(select 1 from timesheets t
      join timesheet_entries te on te.timesheet_id=t.id
      where t.organization_id=$1 and t.legal_entity_id=$2 and te.project_id=any($3::text[])
        and t.status in ('Draft','Submitted')) "draftSubmittedWork",
    (exists(select 1 from approval_records ar
      join timesheets t on t.id::text=ar.entity_id and t.employee_id=ar.subject_employee_id
      where ar.entity_type='Timesheet' and ar.status='Pending'
        and t.organization_id=$1 and t.legal_entity_id=$2
        and exists(select 1 from timesheet_entries te where te.timesheet_id=t.id and te.project_id=any($3::text[])))
      or exists(select 1 ${pendingStagedWork})) "pendingTimesheetApprovals",
    exists(select 1 ${pendingAssignmentProposal}) "pendingAssignmentApprovals"`,
  [organizationId, legalEntityId, projectIds]);
  return rows[0];
}

export async function readClosureWorkforce(client, req, projectIds, {buildApprovalScopeWhere, getEffectivePermissionsForUser, buildEmployeeScopeWhere, buildProjectScopeWhere}) {
  const {organizationId, legalEntityId} = req.organizationScope;
  const permissions = await getEffectivePermissionsForUser(client, req.user.sub, req.user.activeRole);
  const evidence = {openAssignments:null, draftSubmittedWorkLines:null, pendingTimesheetApprovals:null, pendingAssignmentApprovals:null};
  if (permissions.includes('timesheets.submit')) {
    const assignments = allocationReadScope(req);
    evidence.openAssignments = (await client.query(`select count(*)::int as total
      from project_allocations ${assignments.where}
      and project_id=any($${assignments.params.length+1}::text[]) and status<>'Completed'`,
    [...assignments.params, projectIds])).rows[0].total;
    const sheets = timesheetReadScope(req);
    evidence.draftSubmittedWorkLines = (await client.query(`select count(*)::int as total
      from timesheets t join employees e on e.id=t.employee_id join timesheet_entries te on te.timesheet_id=t.id
      ${sheets.where} and t.status in ('Draft','Submitted') and te.project_id=any($${sheets.params.length+1}::text[])`,
    [...sheets.params, projectIds])).rows[0].total;
  }
  if (permissions.includes('approvals.view')) {
    const params = [organizationId, legalEntityId, projectIds];
    const visible = buildApprovalScopeWhere(req, params);
    evidence.pendingTimesheetApprovals = (await client.query(`select count(*)::int as total
      from approval_records ar join employees e on e.id=ar.subject_employee_id
      join timesheets t on ar.entity_id=t.id::text and t.employee_id=e.id
      where ar.entity_type='Timesheet' and ar.status='Pending'
        and t.organization_id=$1 and t.legal_entity_id=$2 and (${visible})
        and exists(select 1 from timesheet_entries te where te.timesheet_id=t.id and te.project_id=any($3::text[]))`, params)).rows[0].total;
  }
  if (['employees.view','projects.view','allocations.view'].every(key => permissions.includes(key))) {
    evidence.pendingAssignmentApprovals = await countPendingAssignmentApprovals(client,req,projectIds,buildEmployeeScopeWhere,buildProjectScopeWhere);
  }
  return evidence;
}

export async function countPendingAssignmentApprovals(client,req,projectIds,buildEmployeeScopeWhere,buildProjectScopeWhere) {
  const {organizationId, legalEntityId} = req.organizationScope;
  const params = [organizationId, legalEntityId, projectIds];
  const worker = buildEmployeeScopeWhere(req, params, 'e');
  const project = buildProjectScopeWhere(req, params, 'p');
  return (await client.query(`select count(*)::int as total ${pendingAssignmentProposal}
    and (${worker}) and (${project})`, params)).rows[0].total;
}
