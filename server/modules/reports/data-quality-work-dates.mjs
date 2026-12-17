// Read each scoped sheet's retained submission once, then join its entries to visible projects.
// Materialize before the lateral issue checks so project scoping cannot repeat the entry scan.
export const dataQualityWorkDateIssues = `
  (
  with worker_sheets as materialized (
    select sheet.id, sheet.organization_id, sheet.legal_entity_id, sheet.employee_id, submission.entries
    from scoped_employees worker
    join timesheets sheet on (sheet.organization_id,sheet.legal_entity_id,sheet.employee_id) =
      (worker.organization_id,worker.legal_entity_id,worker.id) and sheet.status in ('Submitted','Approved')
    left join lateral (
      select evidence.entries from work_submission_evidence evidence
      where (evidence.organization_id,evidence.legal_entity_id,evidence.timesheet_id) =
        (sheet.organization_id,sheet.legal_entity_id,sheet.id)
      order by evidence.sequence desc limit 1
    ) submission on true
  ),
  sheet_work as materialized (
    select entry.id, entry.work_date, entry.project_id, sheet.organization_id,
      sheet.legal_entity_id, sheet.employee_id, sheet.entries
    from worker_sheets sheet
    join timesheet_entries entry on entry.timesheet_id=sheet.id and entry.hours>0
  )
  select 'Work entry' as entity_type, work.id::text as entity_id,
    project.name || ' (' || work.work_date::text || ')' as entity,
    issue.issue_type, work.employee_id as owner, issue.impact, issue.suggested_action
  from sheet_work work
  join scoped_projects project on (project.organization_id,project.legal_entity_id,project.id) =
    (work.organization_id,work.legal_entity_id,work.project_id)
  left join lateral (
    select count(*) as matches, (jsonb_agg(item)->0) as entry
    from jsonb_array_elements(work.entries) item
    where item->>'entryId'=work.id::text
  ) retained on work.entries is not null
  cross join lateral (
    select work.entries is not null as pinned,
      coalesce(retained.matches=1 and retained.entry->>'workDate'=work.work_date::text
        and retained.entry->>'projectId'=project.id
        and retained.entry->>'kind' in ('legacy-neutral','governed'),false) as valid
  ) evidence
  cross join lateral (
    select case
      when not evidence.pinned then exists(
        select from project_allocations assignment
        where (assignment.organization_id,assignment.legal_entity_id,assignment.employee_id,assignment.project_id) =
          (work.organization_id,work.legal_entity_id,work.employee_id,project.id)
          and assignment.status in ('Active','Completed')
          and work.work_date between assignment.start_date and assignment.end_date
      )
      when evidence.valid and jsonb_typeof(retained.entry->'assignmentSnapshots')='array' then (
        select case when bool_and(coalesce(
          assignment->>'workerId'=work.employee_id and assignment->>'projectId'=project.id
          and valid_capability_date(assignment->>'startsOn') and valid_capability_date(assignment->>'endsOn')
          and assignment->>'startsOn'<=assignment->>'endsOn'
          and assignment->>'status' in ('Active','Paused','Completed'),false))
          then bool_or(assignment->>'status'='Active'
            and work.work_date::text between assignment->>'startsOn' and assignment->>'endsOn') end
        from jsonb_array_elements(retained.entry->'assignmentSnapshots') assignment
      )
    end as covered
  ) assignment_check
  left join commercial_project_bindings binding on (binding.organization_id,binding.legal_entity_id,binding.project_id) =
    (work.organization_id,work.legal_entity_id,project.id)
  left join commercial_engagements engagement on (engagement.organization_id,engagement.legal_entity_id,engagement.id) =
    (binding.organization_id,binding.legal_entity_id,binding.engagement_id)
  left join lateral (
    -- An unpinned row uses the effective terms for its work date. A retained row
    -- uses the recorded amendment or root. Later amendments never reinterpret it.
    select bool_or(work.work_date not between term.starts_on and term.ends_on
      or work.work_date < term.effective_from) as outside_terms,
      bool_or(term.starts_on is null or term.ends_on is null) as missing_terms
    from (values
      ('Project',binding.project_id,binding.starts_on,binding.ends_on),
      ('Engagement',binding.engagement_id,engagement.starts_on,engagement.ends_on),
      ('Contract',binding.contract_id,null::date,null::date)
    ) entity(kind,id,starts_on,ends_on)
    left join lateral (
      select count(*) as matches, jsonb_agg(ref)->0 as ref
      from jsonb_array_elements(case when jsonb_typeof(retained.entry->'references')='array'
        then retained.entry->'references' else '[]'::jsonb end) ref
      where (ref->>'entityType',ref->>'entityId')=(entity.kind,entity.id)
    ) pin on evidence.pinned
    left join lateral (
      select a.id,a.starts_on,a.ends_on,a.effective_on
      from commercial_amendments a
      where (a.organization_id,a.legal_entity_id,a.entity_type,a.entity_id,a.contract_id) =
        (binding.organization_id,binding.legal_entity_id,entity.kind,entity.id,binding.contract_id)
        and case when evidence.pinned then a.id=pin.ref->>'amendmentId'
          and a.contract_version_id=pin.ref->>'contractVersionId'
          else a.effective_on<=work.work_date end
      order by a.sequence desc limit 1
    ) amendment on true
    left join commercial_lifecycle_events activation on entity.kind='Contract'
      and (activation.organization_id,activation.legal_entity_id,activation.entity_type,activation.entity_id) =
        (binding.organization_id,binding.legal_entity_id,'Contract',entity.id) and activation.sequence=1
    left join commercial_contract_versions version on entity.kind='Contract'
      and (version.organization_id,version.legal_entity_id,version.contract_id,version.id) =
        (binding.organization_id,binding.legal_entity_id,entity.id,
          case when evidence.pinned then pin.ref->>'contractVersionId' else activation.contract_version_id end)
    left join lateral (
      select coalesce(amendment.starts_on,entity.starts_on,version.starts_on) as starts_on,
        coalesce(amendment.ends_on,entity.ends_on,version.ends_on) as ends_on,
        coalesce(amendment.effective_on,version.effective_from) as effective_from
      where (entity.kind<>'Contract' or version.id is not null)
        and (not evidence.pinned or (evidence.valid and retained.entry->>'bindingId'=binding.id
          and pin.matches=1 and pin.ref ? 'amendmentId'
          and (pin.ref->>'amendmentId' is null or amendment.id is not null)))
    ) term on true
    where entity.id is not null
  ) commercial on binding.id is not null
    and (not evidence.pinned or retained.entry->>'kind'='governed')
  cross join lateral (values
    (assignment_check.covered=false,
      'Work date outside assignment coverage',
      'Recorded assignment dates do not cover this submitted work date.',
      'Review the worker’s assignment dates and retained submission evidence.'),
    ((not evidence.pinned and binding.id is null and work.work_date not between project.start_date and project.end_date)
      or commercial.outside_terms=true,
      'Work date outside project or commercial terms',
      'The recorded project, engagement or contract dates do not cover this submitted work date.',
      'Review the applicable project and commercial terms with the project owner.'),
    (assignment_check.covered is null or commercial.missing_terms=true or (evidence.pinned and evidence.valid
      and retained.entry->>'kind'='governed' and (commercial.missing_terms is distinct from false
        or binding.id is distinct from retained.entry->>'bindingId')),
      'Work-date evidence unavailable',
      'The retained assignment or commercial date evidence is incomplete.',
      'Inspect the original submission and its scoped source records before relying on the work date.')
  ) issue(applies,issue_type,impact,suggested_action)
  where issue.applies
  )
`;
