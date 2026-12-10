export const tmValuationReadPermissions = [
  'commercial.contracts.view', 'commercial.rate_candidates.view', 'commercial.cost_candidates.view',
  'employees.view', 'commercial.tm_valuation.view',
];

const preRegistrationAuthority = `tm_billing_actor_valid($1,$2,$5::uuid,$6,'viewer') is true
  and not exists (select 1 from unnest($7::text[]) required(permission)
    where invoice_notice_actor_has($1,$2,$5::uuid,$6,required.permission) is not true)`;

export const retainedTmLineMatches = `retained.x->>'projectId'=entry.project_id
  and retained.x->>'workDate'=to_char(entry.work_date,'YYYY-MM-DD')
  and case when retained.x->>'hours' ~ '^[0-9]{1,6}([.][0-9]{1,4})?$'
    then (retained.x->>'hours')::numeric=entry.hours else false end
  and retained.x->>'billable'='true'`;

export const currentTmValuationMatches = `v.submission_id=s.id and v.decision_id=d.id and v.engagement_id=b.engagement_id
  and v.source_evidence->>'bindingId'=b.id and v.source_evidence->>'projectId'=entry.project_id
  and v.result->>'currency'=b.currency and v.result->>'billableValue' ~ '^(0|[1-9][0-9]{0,15})([.][0-9]{1,4})?$'`;

export const latestApprovedTmSubmission = `not exists (
  select 1 from work_submission_evidence latest
  where (latest.organization_id,latest.legal_entity_id,latest.timesheet_id) =
    (s.organization_id,s.legal_entity_id,s.timesheet_id) and latest.sequence>s.sequence
)`;

const valuationRegistered = valuationId => `exists (
  select 1 from billing_eligibility_events ev
  join approved_unbilled_items item on item.event_id=ev.id and item.source_type=ev.source_type
    and item.organization_id=ev.organization_id and item.legal_entity_id=ev.legal_entity_id and item.version=ev.version
  where ev.organization_id=s.organization_id and ev.legal_entity_id=s.legal_entity_id
    and ev.engagement_id=b.engagement_id and ev.snapshot_id=${valuationId} and ev.source_type='TM_SNAPSHOT'
)`;

// Shared population for the valuation source list and pre-registration review.
export const approvedTmWorkSources = `
  from work_submission_evidence s
  join work_submission_decisions d on d.submission_id=s.id and d.status='Approved'
  join timesheets t on t.id=s.timesheet_id and t.status='Approved'
    and t.organization_id=s.organization_id and t.legal_entity_id=s.legal_entity_id
  join employees worker on worker.id=t.employee_id
  join timesheet_entries entry on entry.timesheet_id=t.id and entry.billable and entry.hours>0
  join lateral (
    select min(x::text)::jsonb x from jsonb_array_elements(s.entries) x
    where x->>'entryId'=entry.id::text having count(*)=1
  ) retained on retained.x->>'kind'='governed'
  join commercial_project_bindings b on b.id=retained.x->>'bindingId' and b.project_id=entry.project_id
    and b.organization_id=s.organization_id and b.legal_entity_id=s.legal_entity_id and b.model='time_and_materials'
  left join commercial_tm_valuations v on v.entry_id=entry.id
    and v.organization_id=s.organization_id and v.legal_entity_id=s.legal_entity_id`;

export async function readTmPreRegistration(client, req, engagementIds, projectId, buildEmployeeScopeWhere) {
  const {organizationId, legalEntityId} = req.organizationScope;
  const args = [organizationId, legalEntityId, engagementIds, projectId, req.user.sub, req.user.activeRole, tmValuationReadPermissions];
  const visible = buildEmployeeScopeWhere(req, args, 'worker');
  const {rows} = await client.query(`
    select case when ${preRegistrationAuthority} then (
      with scoped as (
        select distinct entry.id, current_value.id as valuation_id, current_value.currency, current_value.amount
        ${approvedTmWorkSources}
        left join lateral (
          select v.id,v.result->>'currency' as currency,(v.result->>'billableValue')::numeric as amount
          where ${currentTmValuationMatches}
        ) current_value on true
        where s.organization_id=$1 and s.legal_entity_id=$2 and b.engagement_id=any($3::text[])
          and ($4::text is null or entry.project_id=$4) and (${visible})
          and (${retainedTmLineMatches})
          and (${latestApprovedTmSubmission})
          and not ${valuationRegistered('current_value.id')}
      ), totals as (
        select currency,count(*) as count,trim_scale(sum(amount))::text as amount
        from scoped where valuation_id is not null group by currency
      )
      select jsonb_build_object(
        'withoutValuation',count(*) filter(where valuation_id is null),
        'valuedWithoutRegistration',count(*) filter(where valuation_id is not null),
        'valuedTotals',(select coalesce(jsonb_agg(to_jsonb(totals) order by currency),'[]'::jsonb) from totals)
      ) from scoped
    ) end as counts`, args);
  return rows[0].counts;
}

// Start from approved source rows so incomplete retained approval evidence is
// itself a blocker. The caller holds the lifecycle lock and full worker scope.
export async function readApprovedTmWorkDependencies(client, req, engagementIds, projectId) {
  const {organizationId, legalEntityId} = req.organizationScope;
  const {rows} = await client.query(`
    with engagements as materialized (
      select id from commercial_engagements where organization_id=$1 and legal_entity_id=$2
        and id=any($3::text[]) and model='time_and_materials'
    )
    select case when not exists(select 1 from engagements) then array[]::text[]
      when ${preRegistrationAuthority} then (
      with evidence as (
        select case
          when d.id is null or b.model is distinct from 'time_and_materials' or b.billable is not true
            or retained.x->>'kind' is distinct from 'governed'
            or retained.x->>'bindingId' is distinct from b.id or (${retainedTmLineMatches}) is not true
            then 'unverifiedApprovedTmWork'
          when v.id is null then 'approvedTmWorkAwaitingValuation'
          when not ${valuationRegistered('v.id')} then 'valuedTmWorkAwaitingRegistration'
        end as blocker
        from engagements e
        join commercial_project_bindings b on b.engagement_id=e.id and b.organization_id=$1 and b.legal_entity_id=$2
        join timesheet_entries entry on entry.project_id=b.project_id and entry.billable and entry.hours>0
        join timesheets t on t.id=entry.timesheet_id and t.organization_id=$1 and t.legal_entity_id=$2 and t.status='Approved'
        left join lateral (
          select latest.id,latest.organization_id,latest.legal_entity_id,latest.entries from work_submission_evidence latest
          where latest.organization_id=$1 and latest.legal_entity_id=$2 and latest.timesheet_id=t.id
          order by latest.sequence desc limit 1
        ) s on true
        left join work_submission_decisions d on d.submission_id=s.id and d.status='Approved'
        left join lateral (
          select case when count(*)=1 then min(x::text)::jsonb end as x
          from jsonb_array_elements(case when jsonb_typeof(s.entries)='array' then s.entries else '[]'::jsonb end) x
          where x->>'entryId'=entry.id::text
        ) retained on true
        left join commercial_tm_valuations v on v.entry_id=entry.id and v.organization_id=$1 and v.legal_entity_id=$2
          and (${currentTmValuationMatches})
        where $4::text is null or entry.project_id=$4
      ) select coalesce(array_agg(distinct blocker order by blocker) filter(where blocker is not null),array[]::text[]) from evidence
    ) end as blockers`, [organizationId,legalEntityId,engagementIds,projectId,req.user.sub,req.user.activeRole,tmValuationReadPermissions]);
  return rows[0].blockers;
}
