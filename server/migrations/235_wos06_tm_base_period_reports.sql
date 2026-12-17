-- WOS-COM-004/011: freeze organization-base totals for the exact retained T&M period membership.
create table commercial_tm_base_period_versions (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null,
  legal_entity_id text not null,
  period_id uuid not null references commercial_tm_period_versions(id),
  revision integer not null check (revision > 0),
  previous_id uuid references commercial_tm_base_period_versions(id),
  evidence_key text not null check (evidence_key ~ '^[0-9a-f]{64}$'),
  summary jsonb not null,
  members jsonb not null,
  actor_id uuid not null references users(id),
  active_role text not null,
  operation_id text not null,
  created_at timestamptz not null default clock_timestamp(),
  foreign key (organization_id,legal_entity_id) references legal_entities(organization_id,id),
  unique (organization_id,legal_entity_id,period_id,revision),
  unique (organization_id,legal_entity_id,period_id,evidence_key)
);

create function tm_base_period_evidence(org text, legal text, source_period uuid) returns jsonb
language sql stable set search_path=pg_catalog,public,pg_temp as $$
  with entries as (
    select v.id, v.source_evidence->>'workDate' as work_date, (v.result->>'hoursExact')::numeric as hours,
      v.result->>'currency' as native_currency, profile.id as profile_id, profile.base_currency,
      case when v.result->>'currency'<>profile.base_currency then base.id end as conversion_id,
      case when v.result->>'currency'<>profile.base_currency then base.rate_id end as rate_id,
      case when v.result->>'currency'=profile.base_currency then (v.result->>'billableValue')::numeric
        else (base.result->>'billable')::numeric end as billable,
      case when v.result->>'currency'=profile.base_currency then (v.result->>'costValue')::numeric
        else (base.result->>'cost')::numeric end as cost
    from commercial_tm_period_versions p
    cross join lateral unnest(p.valuation_ids) member(id)
    join commercial_tm_valuations v on (v.id,v.organization_id,v.legal_entity_id)=(member.id,org,legal)
    left join organization_profile_versions profile on profile.organization_id=org
      and (v.source_evidence->>'workDate')::date between profile.effective_from and coalesce(profile.effective_to,'infinity')
    left join lateral (
      select s.id,s.rate_id,s.result from commercial_tm_base_valuations s
      where (s.organization_id,s.legal_entity_id,s.valuation_id)=(org,legal,v.id)
      order by s.revision desc limit 1
    ) base on base.result->>'currency'=profile.base_currency
    where (p.organization_id,p.legal_entity_id,p.id)=(org,legal,source_period)
  ), coverage as (
    select count(*)::int as source_count,
      count(*) filter(where profile_id is null)::int as missing_profiles,
      count(*) filter(where profile_id is not null and native_currency<>base_currency and conversion_id is null)::int as missing_conversions
    from entries
  ), amounts as (
    select base_currency as currency,count(*)::text as entry_count,sum(hours) as hours,
      sum(billable) as billable,sum(cost) as cost,sum(billable)-sum(cost) as margin
    from entries group by base_currency
  ), totals as (
    select *,case when billable>0 then sign(margin)*(div(abs(margin)*10000,billable)
      + case when mod(abs(margin)*10000,billable)*2>=billable then 1 else 0 end) end as basis_points
    from amounts
  ), covered as (
    select jsonb_build_object('version','tm-base-period/1','sourceCount',source_count,
      'missingBaseProfiles',missing_profiles,'missingConversions',missing_conversions,
      'totals', case when source_count>0 and missing_profiles=0 and missing_conversions=0 then
        (select jsonb_agg(jsonb_build_object('currency',currency,'entryCount',entry_count,'hours',hours::text,
          'billable',billable::text,'cost',cost::text,'margin',margin::text,
          'marginPercent',(trim_scale(basis_points)*0.01)::text) order by currency) from totals)
        else '[]'::jsonb end) as summary
    from coverage
  )
  select jsonb_build_object('summary',summary,'members',
    coalesce((select jsonb_agg(jsonb_build_object('valuationId',id,'workDate',work_date,
      'baseProfileId',profile_id,'baseCurrency',base_currency,'baseValuationId',conversion_id,'rateId',rate_id,
      'hours',hours::text,'billable',billable::text,'cost',cost::text) order by work_date,id) from entries),'[]'::jsonb))
  from covered;
$$;

create function tm_base_period_key(source_period uuid, evidence jsonb) returns text
language sql immutable strict set search_path=pg_catalog,public,pg_temp as $$
  select encode(sha256(convert_to(jsonb_build_array(source_period,evidence)::text,'UTF8')),'hex');
$$;

create function guard_tm_base_period_version() returns trigger language plpgsql
set search_path=pg_catalog,public,pg_temp as $$
declare
  p commercial_tm_period_versions;
  prior commercial_tm_base_period_versions;
  evidence jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended('tm-base-period:'||new.period_id::text,0));
  perform lock_commercial_candidate_identity(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role);
  select * into p from commercial_tm_period_versions where
    (organization_id,legal_entity_id,id)=(new.organization_id,new.legal_entity_id,new.period_id);
  if p.id is null or not commercial_tm_actor_valid(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role,false)
    or exists(select 1 from unnest(p.worker_ids) worker(id) where
      invoice_historical_worker_visible(new.organization_id,new.legal_entity_id,worker.id,new.actor_id,new.active_role) is not true)
  then
    raise exception 'Current complete period authority is required.' using errcode='CTM01';
  end if;
  evidence := tm_base_period_evidence(new.organization_id,new.legal_entity_id,p.id);
  if jsonb_array_length(evidence->'summary'->'totals')=0
    or (evidence->'summary'->>'sourceCount')::int<>cardinality(p.valuation_ids)
    or new.evidence_key<>tm_base_period_key(p.id,evidence)
  then
    raise exception 'The inspected base-currency period evidence changed or is incomplete.' using errcode='CTM06';
  end if;
  select * into prior from commercial_tm_base_period_versions where
    (organization_id,legal_entity_id,period_id)=(new.organization_id,new.legal_entity_id,new.period_id)
    order by revision desc limit 1;
  new.revision := coalesce(prior.revision,0)+1;
  new.previous_id := prior.id;
  new.summary := evidence->'summary';
  new.members := evidence->'members';
  return new;
end $$;

create trigger guard_tm_base_period_version before insert on commercial_tm_base_period_versions
  for each row execute function guard_tm_base_period_version();
create trigger immutable_tm_base_period_version before update or delete on commercial_tm_base_period_versions
  for each row execute function reject_commercial_draft_rewrite();

create function require_tm_base_period_audit() returns trigger language plpgsql
set search_path=pg_catalog,public,pg_temp as $$
begin
  if not exists(select from audit_logs a where
      (a.organization_id,a.legal_entity_id,a.user_id,a.active_role,a.source,a.operation_id,a.entity_id)
      =(new.organization_id,new.legal_entity_id,new.actor_id::text,new.active_role,'Web',new.operation_id,new.id::text)
      and (a.module,a.entity_type,a.action)=('T&M Valuation','TMBasePeriod','Retain Base Currency Period')
      and a.old_value is not distinct from case when new.previous_id is not null then jsonb_build_object('id',new.previous_id) end
      and a.new_value=jsonb_build_object('id',new.id,'periodId',new.period_id,'revision',new.revision,'evidenceKey',new.evidence_key))
  then
    raise exception 'Base-currency period requires its audit receipt.' using errcode='CTM03';
  end if;
  return null;
end $$;
create constraint trigger require_tm_base_period_audit after insert on commercial_tm_base_period_versions
  deferrable initially deferred for each row execute function require_tm_base_period_audit();
