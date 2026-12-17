create function tm_publication_audit_values(
  saved_id uuid, org text, legal text, kind text
) returns table(old_value jsonb, new_value jsonb)
language plpgsql stable set search_path=pg_catalog,public,pg_temp as $$
begin
  if kind='policy' then
    return query select
      case when prior.id is not null then jsonb_build_object(
        'policyId',prior.id,'engagementId',prior.engagement_id,'sequence',prior.sequence,
        'effectiveFrom',prior.effective_from,'definition',prior.definition - 'capAmount'
      ) end,
      jsonb_build_object(
        'policyId',saved.id,'engagementId',saved.engagement_id,'sequence',saved.sequence,
        'effectiveFrom',saved.effective_from,'definition',saved.definition - 'capAmount',
        'capChanged',(saved.definition->'capAmount') is distinct from (prior.definition->'capAmount')
      )
    from commercial_tm_policy_versions saved
    left join commercial_tm_policy_versions prior on
      (prior.organization_id,prior.legal_entity_id,prior.engagement_id,prior.id)=
      (saved.organization_id,saved.legal_entity_id,saved.engagement_id,saved.previous_id)
    where (saved.organization_id,saved.legal_entity_id,saved.id)=(org,legal,saved_id)
      and (saved.previous_id is null or prior.id is not null);
  elsif kind='period' then
    return query select
      case when prior.id is not null then jsonb_build_object(
        'periodId',prior.id,'engagementId',prior.engagement_id,'sequence',prior.sequence,
        'startsOn',prior.starts_on,'endsOn',prior.ends_on,'calculationVersion',prior.calculation_version,
        'membershipKey',prior.membership_key,'valuationCount',cardinality(prior.valuation_ids)
      ) end,
      jsonb_build_object(
        'periodId',saved.id,'engagementId',saved.engagement_id,'sequence',saved.sequence,
        'startsOn',saved.starts_on,'endsOn',saved.ends_on,'calculationVersion',saved.calculation_version,
        'membershipKey',saved.membership_key,'valuationCount',cardinality(saved.valuation_ids)
      )
    from commercial_tm_period_versions saved
    left join commercial_tm_period_versions prior on
      (prior.organization_id,prior.legal_entity_id,prior.engagement_id,prior.starts_on,prior.ends_on,prior.sequence)=
      (saved.organization_id,saved.legal_entity_id,saved.engagement_id,saved.starts_on,saved.ends_on,saved.sequence-1)
    where (saved.organization_id,saved.legal_entity_id,saved.id)=(org,legal,saved_id)
      and (saved.sequence=1 or prior.id is not null);
  end if;
end $$;

create function tm_publication_audit_matches(a audit_logs, kind text, legacy_value jsonb)
returns boolean language sql stable set search_path=pg_catalog,public,pg_temp as $$
  with context as (select nullif(current_setting('workos.tm_publication_audit',true),'')::jsonb request)
  select case
    when request is null then a.new_value=legacy_value
    when request->>'recordKind'=kind
      and a.entity_type=case kind when 'policy' then 'TMPolicy' when 'period' then 'TMPeriod' end
      and a.source='Web' and a.correlation_id=request->>'correlationId' then exists (
        select from tm_publication_audit_values(a.entity_id::uuid,a.organization_id,a.legal_entity_id,kind) expected
        where a.old_value is not distinct from expected.old_value and a.new_value=expected.new_value
      )
    else false
  end from context;
$$;

create or replace function complete_commercial_tm_append() returns trigger language plpgsql
set search_path=pg_catalog,public,pg_temp as $$
declare
  expected jsonb;
  action_name text;
  version text;
begin
  if tg_table_name='commercial_tm_policy_versions' then
    expected := jsonb_build_object('policyId',new.id,'engagementId',new.engagement_id);
    action_name := 'Configure Policy';
  else
    action_name := 'Calculate Work';
    version := nullif(current_setting('workos.commercial_source_lineage_audit', true), '');
    if version is null then
      expected := jsonb_build_object('valuationId',new.id,'submissionId',new.submission_id,'entryId',new.entry_id);
    else
      select commercial_tm_valuation_audit_value(new, p) into expected
      from commercial_tm_policy_versions p
      where p.id=new.policy_id and p.organization_id=new.organization_id and p.legal_entity_id=new.legal_entity_id;
    end if;
  end if;

  if not exists (
    select 1 from audit_logs a
    where a.organization_id=new.organization_id and a.legal_entity_id=new.legal_entity_id
      and a.user_id=new.actor_id::text and a.active_role=new.active_role
      and a.module='T&M Valuation' and a.action=action_name
      and a.entity_id=new.id::text and a.operation_id=new.operation_id
      and case when tg_table_name='commercial_tm_policy_versions'
        then tm_publication_audit_matches(a,'policy',expected)
        else commercial_source_lineage_audit_matches(a,version,'TMValuation',expected)
      end
  ) then
    raise exception 'Protected valuation and redacted audit must commit together.' using errcode='CTM03';
  end if;
  return null;
end $$;

create or replace function require_tm_period_audit() returns trigger language plpgsql as $$
begin
  if new.sequence <> (select coalesce(max(sequence),0)+1 from commercial_tm_period_versions
    where organization_id=new.organization_id and legal_entity_id=new.legal_entity_id and engagement_id=new.engagement_id
    and starts_on=new.starts_on and ends_on=new.ends_on and id<>new.id) then
    raise exception 'Period sequence changed' using errcode='CTM03';
  end if;
  if not commercial_tm_actor_valid(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role,false) then
    raise exception 'Current valuation authority required' using errcode='CTM01';
  end if;
  if not exists (
    with entries as (
      select v.id,v.result,t.employee_id from commercial_tm_valuations v
      join work_submission_evidence s on s.id=v.submission_id and s.organization_id=v.organization_id and s.legal_entity_id=v.legal_entity_id
      join timesheets t on t.id=s.timesheet_id and t.organization_id=s.organization_id and t.legal_entity_id=s.legal_entity_id
      where v.organization_id=new.organization_id and v.legal_entity_id=new.legal_entity_id and v.engagement_id=new.engagement_id
        and (v.source_evidence->>'workDate')::date between new.starts_on and new.ends_on
    ), by_currency as (
      select result->>'currency' currency,count(*) n,sum((result->>'hoursExact')::numeric) hours,
        sum((result->>'billableValue')::numeric) billable,sum((result->>'costValue')::numeric) cost,
        sum((result->>'marginValue')::numeric) margin from entries group by result->>'currency'
    ), checked as (
      select *, case when billable>0 then sign(margin)*(div(abs(margin)*10000,billable)
        + case when mod(abs(margin)*10000,billable)*2>=billable then 1 else 0 end) end as basis_points from by_currency
    )
    select 1 where (select array_agg(id order by id) from entries)=new.valuation_ids
      and (select count(distinct employee_id) from entries)=cardinality(new.worker_ids)
      and (select bool_and(employee_id=any(new.worker_ids)) from entries)
      and (select jsonb_agg(jsonb_build_object('currency',currency,'entryCount',n::text,'hours',hours::text,
        'billable',billable::text,'cost',cost::text,'margin',margin::text,'marginPercent',
        case when basis_points is not null then (trim_scale(basis_points) * 0.01)::text end) order by currency)
        from checked)=new.totals
  ) then raise exception 'Period membership or totals changed' using errcode='CTM03'; end if;
  if not exists (
    select 1 from audit_logs a where a.organization_id=new.organization_id and a.legal_entity_id=new.legal_entity_id
    and a.user_id=new.actor_id::text and a.active_role=new.active_role and a.operation_id=new.operation_id
    and a.module='T&M Valuation' and a.action='Retain Period' and a.entity_id=new.id::text
    and tm_publication_audit_matches(a,'period',
      jsonb_build_object('engagementId',new.engagement_id,'sequence',new.sequence,'membershipKey',new.membership_key))
  ) then raise exception 'Retained period requires matching audit evidence' using errcode='CTM03'; end if;
  return null;
end $$;
