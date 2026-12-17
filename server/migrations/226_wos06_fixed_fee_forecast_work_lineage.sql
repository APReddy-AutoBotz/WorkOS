-- Retain the source membership only when a forecast is written on this schema.
alter table commercial_fixed_fee_forecasts add column work_lineage jsonb;

create function fixed_fee_forecast_work_lineage_sha(lineage jsonb) returns text
language sql immutable strict set search_path=pg_catalog,public,pg_temp as $$
  select encode(sha256(convert_to(lineage::text,'UTF8')),'hex')
$$;

create or replace function complete_fixed_fee_forecast() returns trigger
language plpgsql set search_path=pg_catalog,public,pg_temp as $$
declare
  observed_work jsonb;
  expected_work jsonb;
  expected_costs jsonb;
  verified_hours numeric;
  work_count integer;
  unresolved_count integer;
  verified_sources_valid boolean;
begin
  if (jsonb_typeof(new.work_lineage)='object'
    and new.work_lineage ?& array['work','costs']
    and new.work_lineage-array['work','costs']='{}'::jsonb
    and jsonb_typeof(new.work_lineage->'work')='array'
    and jsonb_typeof(new.work_lineage->'costs')='array') is not true then
    raise exception 'Exact work and cost membership is required for a new forecast.' using errcode='MEC03';
  end if;

  if exists(select 1 from jsonb_array_elements(new.work_lineage->'work') member
    where jsonb_typeof(member->'verified') is distinct from 'boolean') then
    raise exception 'Forecast work members require a verification outcome.' using errcode='MEC03';
  end if;
  select coalesce(jsonb_agg(member-'verified' order by ordinal),'[]'::jsonb) into observed_work
    from jsonb_array_elements(new.work_lineage->'work') with ordinality members(member,ordinal);

  with verified as (
    select distinct member->>'entryId' entry_id
      from jsonb_array_elements(new.work_lineage->'work') member where member->'verified'='true'::jsonb
  ), observed as (
    select entry.id,entry.hours,submission.id submission_id,decision.id decision_id,verified.entry_id is not null counted,
      case when verified.entry_id is not null then
        decision.status='Approved' and entry.category_reference is not null
        and (select count(*) from jsonb_array_elements(submission.entries) item
          where item->>'entryId'=entry.id::text)=1
        and exists(select 1 from jsonb_array_elements(submission.entries) item
          where item->>'entryId'=entry.id::text and item->>'kind'='governed' and item->>'bindingId'=binding.id
            and commercial_tm_terms_match(binding,engagement,item->'references',entry.work_date)
            and item->>'projectId'=entry.project_id and item->>'workType'=entry.work_type
            and item->>'workDate'=entry.work_date::text and item->'billable'=to_jsonb(entry.billable)
            and case when item->>'hours' ~ '^[0-9]+([.][0-9]+)?$' then (item->>'hours')::numeric=entry.hours else false end
            and nullif(item->>'clientName','') is not distinct from nullif(entry.client_name,'')
            and nullif(item->>'category','') is not distinct from nullif(entry.category,'')
            and nullif(item->>'remark','') is not distinct from nullif(entry.remark,'')
            and nullif(item->>'evidenceUrl','') is not distinct from nullif(entry.evidence_url,'')
            and nullif(item->>'workReference','') is not distinct from nullif(entry.work_reference,'')
            and nullif(item->'sourceIdentity','null'::jsonb) is not distinct from entry.source_identity
            and item->>'categoryCode' is not distinct from entry.category_code
            and nullif(item->'categoryReference','null'::jsonb) is not distinct from entry.category_reference)
      else true end as valid
    from commercial_engagements engagement
    join commercial_project_bindings binding on binding.organization_id=engagement.organization_id
      and binding.legal_entity_id=engagement.legal_entity_id and binding.engagement_id=engagement.id and binding.model='fixed_fee'
    join timesheet_entries entry on entry.project_id=binding.project_id
    join timesheets sheet on sheet.id=entry.timesheet_id and sheet.organization_id=binding.organization_id
      and sheet.legal_entity_id=binding.legal_entity_id and sheet.status='Approved'
    join employees worker on worker.id=sheet.employee_id and worker.organization_id=sheet.organization_id
      and worker.legal_entity_id=sheet.legal_entity_id
    left join lateral(select s.id,s.entries from work_submission_evidence s where s.timesheet_id=sheet.id
      and s.organization_id=sheet.organization_id and s.legal_entity_id=sheet.legal_entity_id
      order by s.sequence desc limit 1) submission on true
    left join lateral(select d.id,d.status from work_submission_decisions d where d.submission_id=submission.id
      order by d.created_at desc,d.id desc limit 1) decision on true
    left join verified on verified.entry_id=entry.id::text
    where engagement.organization_id=new.organization_id and engagement.legal_entity_id=new.legal_entity_id
      and engagement.id=new.engagement_id and engagement.model='fixed_fee' and entry.work_date<=new.through_date
  )
  select coalesce(jsonb_agg(jsonb_build_object('entryId',id,'submissionId',submission_id,'decisionId',decision_id)
      order by id),'[]'::jsonb),
    coalesce(sum(hours) filter(where counted),0),count(*),count(*) filter(where not counted),coalesce(bool_and(valid is true),true)
  into expected_work,verified_hours,work_count,unresolved_count,verified_sources_valid from observed;

  select coalesce(jsonb_agg(jsonb_build_object('costId',id,'entryId',entry_id,'submissionId',submission_id,
    'decisionId',decision_id) order by id),'[]'::jsonb) into expected_costs
  from commercial_fixed_fee_work_costs where organization_id=new.organization_id and legal_entity_id=new.legal_entity_id
    and engagement_id=new.engagement_id and work_date<=new.through_date;

  if observed_work is distinct from expected_work or new.work_lineage->'costs' is distinct from expected_costs
    or not verified_sources_valid or (new.report->>'approvedEntries')::integer is distinct from work_count
    or (new.report->>'actualHours')::numeric is distinct from verified_hours
    or (new.report->>'hoursComplete')::boolean is distinct from (unresolved_count=0) then
    raise exception 'Forecast work or cost membership differs from the scoped source.' using errcode='MEC03';
  end if;

  if new.active_role in ('Employee','TeamLead','CountryDirector','ProjectManager') or
     exists(select from unnest(array['commercial.fixed_fee_forecast.record','employees.view','reports.view_utilization',
       'commercial.contracts.view','commercial.cost_candidates.view','commercial.fixed_fee_cost.view']) permission
       where invoice_notice_actor_has(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role,permission) is not true)
     or not exists(select from audit_logs where organization_id=new.organization_id and legal_entity_id=new.legal_entity_id
       and user_id=new.actor_id::text and active_role=new.active_role and operation_id=new.operation_id and entity_id=new.id::text
       and module='Commercial Drafting' and entity_type='Fixed Fee Completion Forecast' and action='Recorded' and source='Web'
       and new_value=jsonb_build_object('engagementId',new.engagement_id,'through',new.through_date,'version',new.version,
         'workLineageSha',fixed_fee_forecast_work_lineage_sha(new.work_lineage))) then
    raise exception 'Current forecast authority and matching audit required' using errcode='MEC01';
  end if;
  return null;
end $$;
