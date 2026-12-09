import {workApprovalFail, workApprovalScope} from './work-approval-service.mjs';

export async function readApprovedWorkCorrectionEvidence(client, req, approval) {
  if (approval.state.status !== 'Approved')
    workApprovalFail('WORK_CORRECTION_SOURCE_UNAVAILABLE','Select a retained approved work instance.');

  const {i} = approval;
  const {rows:[observed]} = await client.query(`
    with current_work as materialized (
      select t.week_ending,s.entries
      from timesheets t join work_submission_evidence s
        on s.timesheet_id=t.id and s.organization_id=t.organization_id and s.legal_entity_id=t.legal_entity_id
      where t.id=$1 and t.organization_id=$3 and t.legal_entity_id=$4 and t.status='Approved' and s.id=$2
        and not exists (
          select 1 from work_submission_evidence newer
          where newer.timesheet_id=t.id and newer.sequence>s.sequence
        )
        and (select d.status from work_submission_decisions d where d.submission_id=s.id
          order by d.created_at desc,d.id desc limit 1)='Approved'
    ), work_entries as materialized (
      select entry->>'entryId' as entry_id,(entry->>'workDate')::date as work_date,
        entry->>'bindingId' as binding_id
      from current_work w cross join lateral jsonb_array_elements(w.entries) entry
    ), work_dates as (
      select week_ending as work_date from current_work
      union select work_date from work_entries
    ), period_coverage as (
      select d.work_date,count(*) filter(where p.frequency='Weekly') as weekly_count,
        coalesce(bool_or(p.status<>'Open'),false) as closed
      from work_dates d left join reporting_periods p
        on p.organization_id=$3 and p.legal_entity_id=$4 and d.work_date between p.starts_on and p.ends_on
      group by d.work_date
    ), ambiguous_period as (
      select 1 from work_dates d join reporting_periods p
        on p.organization_id=$3 and p.legal_entity_id=$4 and d.work_date between p.starts_on and p.ends_on
      group by d.work_date,p.frequency having count(*)>1
    ), bound_work as (
      select e.entry_id,e.work_date,b.engagement_id,b.model
      from work_entries e join commercial_project_bindings b
        on b.id=e.binding_id and b.organization_id=$3 and b.legal_entity_id=$4
    )
    select
      case when exists(select 1 from period_coverage where weekly_count<>1) or exists(select 1 from ambiguous_period)
        then 'unverified'
        when exists(select 1 from period_coverage where closed) then 'closed'
        else 'open' end as periods,
      array_remove(array[
        case when exists(select 1 from commercial_tm_valuations v
          where v.organization_id=$3 and v.legal_entity_id=$4 and v.submission_id=$2) then 'tmValuation' end,
        case when exists(select 1 from commercial_fixed_fee_work_costs c
          where c.organization_id=$3 and c.legal_entity_id=$4 and c.submission_id=$2) then 'fixedFeeCost' end,
        case when exists(select 1 from commercial_fixed_fee_progress_values p
          where p.organization_id=$3 and p.legal_entity_id=$4
            and p.sources @> jsonb_build_array(jsonb_build_object('submissionId',$2::text))) then 'fixedFeeProgress' end,
        case when exists(select 1 from commercial_retainer_statements r
          where r.organization_id=$3 and r.legal_entity_id=$4 and r.evidence->'periods' @>
            jsonb_build_array(jsonb_build_object('entries',jsonb_build_array(jsonb_build_object('submissionId',$2::text)))))
          then 'retainerStatement' end,
        case when exists(select 1 from commercial_service_margin_versions m
          where m.organization_id=$3 and m.legal_entity_id=$4
            and exists(select 1 from jsonb_array_elements(m.report->'work') reference
              where reference->>1=$2)) then 'managedServiceMargin' end,
        case when exists(select 1 from commercial_fixed_fee_forecasts f
          where f.organization_id=$3 and f.legal_entity_id=$4
            and (f.work_lineage->'work' @> jsonb_build_array(jsonb_build_object('submissionId',$2::text))
              or f.work_lineage->'costs' @> jsonb_build_array(jsonb_build_object('submissionId',$2::text))))
          then 'fixedFeeForecast' end
      ],null) as "retainedReferences",
      array_remove(array[
        case when exists(select 1 from bound_work w join commercial_fixed_fee_forecasts f
          on f.engagement_id=w.engagement_id and f.organization_id=$3 and f.legal_entity_id=$4
          where w.model='fixed_fee' and w.work_date<=f.through_date and (f.work_lineage is null
            or exists(select 1 from jsonb_array_elements(f.work_lineage->'work') member
              where member->>'entryId'=w.entry_id and member->>'verified'='false'
                and member->>'submissionId' is distinct from $2))) then 'fixedFeeForecast' end
      ],null) as "overlappingAggregates"
    from current_work
  `, [i.timesheet_id, i.submission_id, ...workApprovalScope(req)]);
  if (!observed)
    workApprovalFail('WORK_CORRECTION_SOURCE_UNAVAILABLE','The inspected approval is historical or lacks matching source evidence.');
  return {instanceId:i.id, sourceToken:i.source_token, ...observed, policyAuthority:'unconfigured'};
}
