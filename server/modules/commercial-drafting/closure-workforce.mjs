import {allocationReadScope} from '../work-capture/allocation-read-scope.mjs';
import {timesheetReadScope} from '../work-capture/timesheet-read-scope.mjs';

export async function readClosureWorkforce(client, req, projectIds, buildApprovalScopeWhere, getEffectivePermissionsForUser) {
  const {organizationId, legalEntityId} = req.organizationScope;
  const permissions = await getEffectivePermissionsForUser(client, req.user.sub, req.user.activeRole);
  const evidence = {openAssignments:null, draftSubmittedWorkLines:null, pendingTimesheetApprovals:null};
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
  return evidence;
}
