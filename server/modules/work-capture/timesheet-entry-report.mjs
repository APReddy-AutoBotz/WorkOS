// Worklog reports and the timesheet reader serialize the same entry fields.
export const timesheetEntryReport = `jsonb_build_object(
        'id', te.id,
        'employee_id', t.employee_id,
        'project_id', te.project_id,
        'project_name', p.name,
        'work_type', te.work_type,
        'client_name', te.client_name,
        'category', te.category,
        'work_date', te.work_date,
        'hours', te.hours,
        'hours_exact', te.hours::text,
        'remark', te.remark,
        'evidence_url', te.evidence_url,
        'work_reference', te.work_reference,'source_identity',te.source_identity,
        'status', t.status,
        'billable', te.billable,
        'week_ending', t.week_ending
      )||case when te.category_reference is not null then jsonb_build_object('category_code',te.category_code,'category_reference',te.category_reference)else '{}'::jsonb end`;
