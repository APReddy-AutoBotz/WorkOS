export const tmValuationReadPermissions = [
  'commercial.contracts.view', 'commercial.rate_candidates.view', 'commercial.cost_candidates.view',
  'employees.view', 'commercial.tm_valuation.view',
];

// Shared population for the valuation source list and pre-registration review.
export const approvedTmWorkSources = `
  from work_submission_evidence s
  join work_submission_decisions d on d.submission_id=s.id and d.status='Approved'
  join timesheets t on t.id=s.timesheet_id and t.status='Approved'
    and t.organization_id=s.organization_id and t.legal_entity_id=s.legal_entity_id
  join employees worker on worker.id=t.employee_id
  join timesheet_entries entry on entry.timesheet_id=t.id and entry.billable and entry.hours>0
  join lateral(select x from jsonb_array_elements(s.entries) x
    where x->>'entryId'=entry.id::text and x->>'kind'='governed') retained on true
  join commercial_project_bindings b on b.id=retained.x->>'bindingId' and b.project_id=entry.project_id
    and b.organization_id=s.organization_id and b.legal_entity_id=s.legal_entity_id and b.model='time_and_materials'
  left join commercial_tm_valuations v on v.entry_id=entry.id
    and v.organization_id=s.organization_id and v.legal_entity_id=s.legal_entity_id`;

export async function readTmPreRegistration(client, req, engagementIds, projectId, buildEmployeeScopeWhere) {
  const {organizationId, legalEntityId} = req.organizationScope;
  const args = [organizationId, legalEntityId, engagementIds, projectId, req.user.sub, req.user.activeRole, tmValuationReadPermissions];
  const visible = buildEmployeeScopeWhere(req, args, 'worker');
  const {rows} = await client.query(`
    select case when tm_billing_actor_valid($1,$2,$5::uuid,$6,'viewer') and not exists (
      select 1 from unnest($7::text[]) required(permission)
      where not invoice_notice_actor_has($1,$2,$5::uuid,$6,required.permission)
    ) then (
      select jsonb_build_object(
        'withoutValuation',count(distinct entry.id) filter(where v.id is null),
        'valuedWithoutRegistration',count(distinct entry.id) filter(where v.id is not null)
      ) ${approvedTmWorkSources}
      where s.organization_id=$1 and s.legal_entity_id=$2 and b.engagement_id=any($3::text[])
        and ($4::text is null or entry.project_id=$4) and (${visible})
        and not exists (
          select 1 from billing_eligibility_events ev
          join approved_unbilled_items item on item.event_id=ev.id and item.source_type=ev.source_type
            and item.organization_id=ev.organization_id and item.legal_entity_id=ev.legal_entity_id
          where ev.organization_id=s.organization_id and ev.legal_entity_id=s.legal_entity_id
            and ev.engagement_id=b.engagement_id and ev.snapshot_id=v.id and ev.source_type='TM_SNAPSHOT'
        )
    ) end as counts`, args);
  return rows[0].counts;
}
