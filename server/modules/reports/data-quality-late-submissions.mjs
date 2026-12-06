// A sheet-level deadline can reflect any entry in the submitted work.
export const dataQualityLateSubmissionIssues = projectOnly => `
  select 'Timesheet' as entity_type, sheet.id::text as entity_id,
    worker.name || ' (week ending ' || sheet.week_ending::text || ')' as entity,
    'Late timesheet submission' as issue_type, worker.id as owner,
    'Work arrived after the configured submission deadline and grace period.' as impact,
    'Review the saved submission timing with the worker.' as suggested_action
  from scoped_employees worker
  join timesheets sheet on (sheet.organization_id,sheet.legal_entity_id,sheet.employee_id) =
    (worker.organization_id,worker.legal_entity_id,worker.id)
    and sheet.status in ('Submitted','Approved')
  join lateral (
    select evidence.entries,evidence.submission_timing
    from work_submission_evidence evidence
    where (evidence.organization_id,evidence.legal_entity_id,evidence.timesheet_id) =
      (sheet.organization_id,sheet.legal_entity_id,sheet.id)
    order by evidence.sequence desc limit 1
  ) submission on submission.submission_timing @>
    '[{"version":"submission-deadline/1","state":"overdue","lateTreatment":"warn"}]'::jsonb
  cross join lateral (
    select bool_and(reference.project_id is null or project.id is not null) as fully_visible,
      bool_or(project.id is not null) as has_visible_project
    from (
      select entry->>'projectId' as project_id from jsonb_array_elements(submission.entries) entry
      union
      select entry.project_id from timesheet_entries entry where entry.timesheet_id=sheet.id
    ) reference
    left join scoped_projects project on (project.organization_id,project.legal_entity_id,project.id) =
      (sheet.organization_id,sheet.legal_entity_id,reference.project_id)
  ) visibility
  where visibility.fully_visible and (not ${projectOnly}::boolean or visibility.has_visible_project)
`;
