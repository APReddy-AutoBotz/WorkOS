import {missingWeeklySubmission,uniqueWeeklyPeriod} from './missing-submissions.mjs';

export function dataQualityMissingSubmissionIssues(req,params) {
  // An absent timesheet is worker-wide evidence. Project-only access does not establish that scope.
  if (req.user.activeRole==='ProjectManager' ||
    !['employees.view','timesheets.submit'].every(permission=>req.user.permissions.includes(permission))) return '';

  const organization='$'+params.push(req.organizationScope.organizationId);
  const entity='$'+params.push(req.organizationScope.legalEntityId);
  return `
    union all
    select * from (
      with overdue_weeks as materialized (
        select week.id,week.code,week.starts_on,week.ends_on,week.organization_id,week.legal_entity_id,
          timing."policyId",timing."deadlineAt",timing."graceEndsAt"
        from reporting_periods week
        cross join lateral jsonb_to_recordset(work_submission_timing(week.organization_id,week.legal_entity_id,
          array[week.starts_on,week.ends_on],statement_timestamp()))
          timing("periodId" text,"policyId" text,"deadlineAt" timestamptz,"graceEndsAt" timestamptz,state text)
        where week.organization_id=${organization} and week.legal_entity_id=${entity}
          and week.frequency='Weekly' and week.status='Open'
          and week.ends_on<=(statement_timestamp() at time zone 'UTC')::date
          and ${uniqueWeeklyPeriod} and timing."periodId"=week.id and timing.state='overdue'
      )
      select 'Worker week' as entity_type, worker.id||'/'||week.id as entity_id,
        worker.name||' (week ending '||week.ends_on::text||')' as entity,
        'Missing timesheet submission' as issue_type, worker.employee_id as owner,
        'The configured submission deadline and grace period have passed.' as impact,
        'Check the open week with the worker and review reminder eligibility from the Dashboard.' as suggested_action,
        jsonb_build_object('severity','Warning','periodId',week.id,'periodCode',week.code,
          'periodStartsOn',week.starts_on,'periodEndsOn',week.ends_on,'submissionPolicyId',week."policyId",
          'deadlineAt',to_char(week."deadlineAt" at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
          'graceEndsAt',to_char(week."graceEndsAt" at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')) as evidence
      from overdue_weeks week join scoped_employees worker
        on (worker.organization_id,worker.legal_entity_id)=(week.organization_id,week.legal_entity_id)
      where ${missingWeeklySubmission}
    ) missing_submissions
  `;
}
