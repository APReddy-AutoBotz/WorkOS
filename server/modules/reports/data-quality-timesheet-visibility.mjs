// Both retained and current entries can contribute to a whole-sheet control.
export const dataQualityTimesheetVisibility = `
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
`;
