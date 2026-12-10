-- WOS-COM-004/012: retain an organization-base view of an exact fixed-fee forecast.
alter function tm_base_rate_offer(text,text,text,date) rename to commercial_base_rate_offer;

-- Earlier application versions and database guards still use the original name.
create function tm_base_rate_offer(org text, legal text, source_currency text, source_date date)
returns jsonb language sql stable set search_path=pg_catalog,public,pg_temp as $$
  select commercial_base_rate_offer(org,legal,source_currency,source_date);
$$;

create function commercial_base_margin(revenue numeric, cost numeric, rate numeric, digits_count int, rounding text)
returns jsonb language sql immutable strict set search_path=pg_catalog,public,pg_temp as $$
  with translated as (
    select commercial_tm_fixed(revenue*rate,digits_count,rounding) as revenue,
      commercial_tm_fixed(cost*rate,digits_count,rounding) as cost
  ), amounts as (
    select revenue,cost,revenue::numeric-cost::numeric as margin from translated
  ), margin as (
    select *,case when revenue::numeric>0 then sign(margin)*(div(abs(margin)*10000,revenue::numeric)
      + case when mod(abs(margin)*10000,revenue::numeric)*2>=revenue::numeric then 1 else 0 end) end as basis_points
    from amounts
  )
  select jsonb_build_object('expectedRevenue',revenue,'estimatedLaborCost',cost,
    'laborMargin',commercial_tm_fixed(margin,digits_count,'DOWN'),'marginPercent',(trim_scale(basis_points)*0.01)::text)
  from margin;
$$;

create table commercial_fixed_fee_base_forecasts (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null,
  legal_entity_id text not null,
  forecast_id uuid not null references commercial_fixed_fee_forecasts(id),
  rate_id uuid not null references commercial_exchange_rate_versions(id),
  revision int not null check (revision>0),
  previous_id uuid references commercial_fixed_fee_base_forecasts(id),
  precision smallint not null check (precision between 0 and 4),
  rounding text not null check (rounding in ('HALF_UP','HALF_EVEN','DOWN')),
  rate_evidence jsonb not null,
  result jsonb not null,
  reason text not null check (length(btrim(reason)) between 3 and 1000),
  actor_id uuid not null references users(id),
  active_role text not null,
  request_id uuid not null,
  operation_id text not null,
  created_at timestamptz not null default clock_timestamp(),
  foreign key (organization_id,legal_entity_id) references legal_entities(organization_id,id),
  unique (organization_id,legal_entity_id,forecast_id,revision),
  unique (organization_id,legal_entity_id,actor_id,request_id)
);

create function guard_fixed_fee_base_forecast() returns trigger language plpgsql
set search_path=pg_catalog,public,pg_temp as $$
declare
  f commercial_fixed_fee_forecasts;
  prior commercial_fixed_fee_base_forecasts;
  offer jsonb;
  revenue numeric;
  cost numeric;
begin
  perform lock_commercial_candidate_identity(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role);
  select * into f from commercial_fixed_fee_forecasts where
    (organization_id,legal_entity_id,id)=(new.organization_id,new.legal_entity_id,new.forecast_id);
  if f.id is null or new.active_role in ('Employee','TeamLead','CountryDirector','ProjectManager')
    or exists(select from unnest(array['commercial.fixed_fee_forecast.record','commercial.fixed_fee_margin.view',
      'commercial.contracts.view','employees.view','reports.view_utilization','commercial.fixed_fee_cost.view',
      'commercial.cost_candidates.view']) required(permission)
      where invoice_notice_actor_has(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role,required.permission) is not true)
  then
    raise exception 'Current scoped forecast and margin authority is required.' using errcode='FFC01';
  end if;

  perform pg_advisory_xact_lock_shared(hashtext('organization-profile:'||new.organization_id));
  perform pg_advisory_xact_lock(hashtextextended('fixed-fee-base-forecast:'||f.id::text,0));
  select * into prior from commercial_fixed_fee_base_forecasts where
    (organization_id,legal_entity_id,forecast_id)=(new.organization_id,new.legal_entity_id,new.forecast_id)
    order by revision desc limit 1;

  offer := commercial_base_rate_offer(new.organization_id,new.legal_entity_id,f.report->>'currency',f.through_date);
  new.rate_evidence := offer->'rate';
  revenue := (f.report->>'expectedTotalRevenue')::numeric;
  cost := (f.report->>'estimatedCost')::numeric;
  if (new.rate_evidence->>'id')::uuid is distinct from new.rate_id or new.previous_id is distinct from prior.id
    or revenue is null or cost is null
  then
    raise exception 'The forecast inputs, dated rate or prior revision are unavailable or changed.' using errcode='FFC02';
  end if;

  new.revision := coalesce(prior.revision,0)+1;
  new.result := jsonb_build_object('version','fixed-fee-base-forecast/1','currency',new.rate_evidence->>'toCurrency')
    || commercial_base_margin(revenue,cost,(new.rate_evidence->>'rate')::numeric,new.precision,new.rounding);
  return new;
end $$;

create trigger guard_fixed_fee_base_forecast before insert on commercial_fixed_fee_base_forecasts
  for each row execute function guard_fixed_fee_base_forecast();
create trigger immutable_fixed_fee_base_forecast before update or delete on commercial_fixed_fee_base_forecasts
  for each row execute function reject_commercial_draft_rewrite();

create function require_fixed_fee_base_forecast_audit() returns trigger language plpgsql
set search_path=pg_catalog,public,pg_temp as $$
begin
  if not exists(select from audit_logs a where
      (a.organization_id,a.legal_entity_id,a.user_id,a.active_role,a.source,a.operation_id,a.entity_id)
      =(new.organization_id,new.legal_entity_id,new.actor_id::text,new.active_role,'Web',new.operation_id,new.id::text)
      and (a.module,a.entity_type,a.action)=('Commercial Drafting','Fixed Fee Base Forecast','Retain Base Currency Forecast')
      and a.old_value is not distinct from case when new.previous_id is not null then jsonb_build_object('id',new.previous_id) end
      and a.new_value=jsonb_build_object('id',new.id,'forecastId',new.forecast_id,'rateId',new.rate_id,'revision',new.revision))
  then
    raise exception 'Base-currency forecast requires its audit receipt.' using errcode='FFC03';
  end if;
  return null;
end $$;
create constraint trigger require_fixed_fee_base_forecast_audit after insert on commercial_fixed_fee_base_forecasts
  deferrable initially deferred for each row execute function require_fixed_fee_base_forecast_audit();
