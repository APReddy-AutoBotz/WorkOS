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
    ), tm_valuations as materialized (
      select id,engagement_id from commercial_tm_valuations
      where organization_id=$3 and legal_entity_id=$4 and submission_id=$2
    ), fee_progress as materialized (
      select id,engagement_id from commercial_fixed_fee_progress_values
      where organization_id=$3 and legal_entity_id=$4
        and sources @> jsonb_build_array(jsonb_build_object('submissionId',$2::text))
    ), retainer_statements as materialized (
      select id,contract_id from commercial_retainer_statements
      where organization_id=$3 and legal_entity_id=$4 and evidence->'periods' @>
        jsonb_build_array(jsonb_build_object('entries',jsonb_build_array(jsonb_build_object('submissionId',$2::text))))
    ), retainer_reviews as materialized (
      -- A statement can include work from several engagements on the same contract.
      select review.id,statement.contract_id
      from retainer_statements statement join commercial_retainer_reviews review on review.statement_id=statement.id
      where review.organization_id=$3 and review.legal_entity_id=$4
    ), original_events as materialized (
      select event.id,event.engagement_id,event.source_type,event.version from billing_eligibility_events event
      join tm_valuations v on v.id=event.snapshot_id and v.engagement_id=event.engagement_id
      where event.organization_id=$3 and event.legal_entity_id=$4 and event.source_type='TM_SNAPSHOT'
      union all
      select event.id,event.engagement_id,event.source_type,event.version from billing_eligibility_events event
      join retainer_reviews review on review.id=event.retainer_review_id and review.contract_id=event.contract_id
      where event.organization_id=$3 and event.legal_entity_id=$4 and event.source_type='RETAINER_PERIOD'
    ), billing_corrections as materialized (
      select event.id,event.engagement_id,event.source_type,event.version
      from original_events original join billing_eligibility_events event
        on event.reverses_event_id=original.id and event.engagement_id=original.engagement_id
      where event.organization_id=$3 and event.legal_entity_id=$4
        and event.source_type in ('FULL_LINE_REVERSAL','CHARGE_ADJUSTMENT')
    ), linked_events as (
      select * from original_events union all select * from billing_corrections
    ), register_items as materialized (
      select item.id,item.event_id,item.version,item.source_type,event.engagement_id
      from linked_events event join approved_unbilled_items item
        on item.event_id=event.id and item.version=event.version and item.source_type=event.source_type
      where item.organization_id=$3 and item.legal_entity_id=$4
    ), linked_invoice_lines as materialized (
      select line.id,line.batch_id,line.item_id,line.item_version,line.source_type
      from register_items item join invoice_draft_lines line
        on line.item_id=item.id and line.item_version=item.version
        and line.event_id=item.event_id and line.source_type=item.source_type
      join invoice_draft_batches batch on batch.id=line.batch_id and batch.engagement_id=item.engagement_id
        and batch.source_type=item.source_type and batch.organization_id=$3 and batch.legal_entity_id=$4
      where line.organization_id=$3 and line.legal_entity_id=$4
    ), linked_exports as materialized (
      select art.id,art.batch_id,art.version,art.sha256
      from invoice_csv_artifacts art
      where art.organization_id=$3 and art.legal_entity_id=$4 and exists (
        select 1 from linked_invoice_lines line where line.batch_id=art.batch_id
      )
    )
    select
      case when exists(select 1 from period_coverage where weekly_count<>1) or exists(select 1 from ambiguous_period)
        then 'unverified'
        when exists(select 1 from period_coverage where closed) then 'closed'
        else 'open' end as periods,
      array_remove(array[
        case when exists(select 1 from tm_valuations) then 'tmValuation' end,
        case when exists(select 1 from commercial_fixed_fee_work_costs c
          where c.organization_id=$3 and c.legal_entity_id=$4 and c.submission_id=$2) then 'fixedFeeCost' end,
        case when exists(select 1 from fee_progress) then 'fixedFeeProgress' end,
        case when exists(select 1 from retainer_statements) then 'retainerStatement' end,
        case when exists(select 1 from commercial_service_margin_versions m
          where m.organization_id=$3 and m.legal_entity_id=$4
            and exists(select 1 from jsonb_array_elements(m.report->'work') reference
              where reference->>1=$2)) then 'managedServiceMargin' end,
        case when exists(select 1 from commercial_fixed_fee_forecasts f
          where f.organization_id=$3 and f.legal_entity_id=$4
            and (f.work_lineage->'work' @> jsonb_build_array(jsonb_build_object('submissionId',$2::text))
              or f.work_lineage->'costs' @> jsonb_build_array(jsonb_build_object('submissionId',$2::text))))
          then 'fixedFeeForecast' end,
        case when exists(select 1 from tm_valuations v join commercial_tm_period_versions p
          on p.engagement_id=v.engagement_id and p.valuation_ids @> array[v.id]
          where p.organization_id=$3 and p.legal_entity_id=$4) then 'tmPeriodSnapshot' end,
        case when exists(select 1 from fee_progress v join commercial_fixed_fee_transition_approvals transition
          on transition.engagement_id=v.engagement_id and transition.snapshot_id=v.id
          where transition.organization_id=$3 and transition.legal_entity_id=$4) then 'fixedFeeTransition' end,
        case when exists(select 1 from fee_progress v join commercial_fixed_fee_statements statement
          on statement.engagement_id=v.engagement_id
          where statement.organization_id=$3 and statement.legal_entity_id=$4
            and ((statement.report->'opening'->>'profile' in ('effort','transition')
                and statement.report->'opening'->'sources' @> jsonb_build_array(v.id))
              or (statement.report->'closing'->>'profile' in ('effort','transition')
                and statement.report->'closing'->'sources' @> jsonb_build_array(v.id)))) then 'fixedFeeStatement' end,
        case when exists(select 1 from tm_valuations v join tm_billing_eligibility_instances review
          on review.snapshot_id=v.id and review.engagement_id=v.engagement_id
          where review.organization_id=$3 and review.legal_entity_id=$4)
          or exists(select 1 from retainer_reviews) then 'billingReview' end,
        case when exists(select 1 from original_events) then 'billingEligibility' end,
        case when exists(select 1 from billing_corrections) then 'billingCorrection' end,
        case when exists(select 1 from register_items) then 'billingRegister' end,
        case when exists(select 1 from linked_invoice_lines) then 'invoiceDraftLine' end,
        case when exists(select 1 from linked_invoice_lines line join invoice_draft_occupancies occupancy
          on occupancy.line_id=line.id and occupancy.batch_id=line.batch_id
            and occupancy.item_id=line.item_id and occupancy.item_version=line.item_version) then 'invoiceReservation' end,
        case when exists(select 1 from linked_invoice_lines line join invoice_batch_approval_instances review
          on review.batch_id=line.batch_id where review.organization_id=$3 and review.legal_entity_id=$4) then 'invoiceReview' end,
        case when exists(select 1 from linked_exports) then 'invoiceExport' end,
        case when exists(select 1 from linked_exports art join invoice_batch_confirmations confirmation
          on confirmation.artifact_id=art.id and confirmation.batch_id=art.batch_id
            and confirmation.artifact_version=art.version and confirmation.artifact_sha256=art.sha256
          where confirmation.organization_id=$3 and confirmation.legal_entity_id=$4) then 'invoiceConfirmation' end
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
