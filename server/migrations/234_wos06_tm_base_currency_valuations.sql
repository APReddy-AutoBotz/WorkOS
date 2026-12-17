-- WOS-COM-004: retain organization-base reporting evidence alongside the native T&M valuation.
create table commercial_tm_base_valuations (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null,
  legal_entity_id text not null,
  valuation_id uuid not null references commercial_tm_valuations(id),
  rate_id uuid not null references commercial_exchange_rate_versions(id),
  revision integer not null check (revision > 0),
  previous_id uuid references commercial_tm_base_valuations(id),
  precision smallint not null check (precision between 0 and 4),
  rounding text not null check (rounding in ('HALF_UP','HALF_EVEN','DOWN')),
  rate_evidence jsonb not null,
  result jsonb not null,
  actor_id uuid not null references users(id),
  active_role text not null,
  request_id uuid not null,
  operation_id text not null,
  reason text not null check (length(btrim(reason)) between 3 and 1000),
  created_at timestamptz not null default clock_timestamp(),
  foreign key (organization_id, legal_entity_id) references legal_entities(organization_id, id),
  unique (organization_id, legal_entity_id, valuation_id, revision),
  unique (organization_id, legal_entity_id, actor_id, request_id)
);

create function tm_base_rate_offer(org text, legal text, source_currency text, source_date date)
returns jsonb language sql stable set search_path=pg_catalog,public,pg_temp as $$
  select jsonb_build_object('baseCurrency',profile.base_currency, 'rate',
    case when rate.to_currency=profile.base_currency then jsonb_build_object(
      'id',rate.id,'revision',rate.revision,'rate',rate.units_per_source::text,'rateOn',rate.rate_on,
      'fromCurrency',rate.from_currency,'toCurrency',rate.to_currency,'sourceReference',rate.source_reference
    ) end)
  from organization_profile_versions profile
  left join lateral (
    select * from commercial_exchange_rate_versions candidate
    where (candidate.organization_id,candidate.legal_entity_id,candidate.from_currency,candidate.rate_on)
      =(org,legal,source_currency,source_date)
    order by candidate.revision desc limit 1
  ) rate on true
  where profile.organization_id=org
    and source_date between profile.effective_from and coalesce(profile.effective_to,'infinity');
$$;

create function guard_tm_base_valuation() returns trigger language plpgsql
set search_path=pg_catalog,public,pg_temp as $$
declare
  valuation commercial_tm_valuations;
  prior commercial_tm_base_valuations;
  worker_id text;
  rate_offer jsonb;
  billable text;
  cost text;
  work_on date;
begin
  perform lock_commercial_candidate_identity(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role);
  select v.* into valuation from commercial_tm_valuations v
    where (v.organization_id,v.legal_entity_id,v.id)=(new.organization_id,new.legal_entity_id,new.valuation_id);
  select h.employee_id into worker_id from work_submission_evidence s
    join timesheets h on (h.id,h.organization_id,h.legal_entity_id)=(s.timesheet_id,s.organization_id,s.legal_entity_id)
    where (s.id,s.organization_id,s.legal_entity_id)=(valuation.submission_id,new.organization_id,new.legal_entity_id);
  if not commercial_tm_actor_valid(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role,false)
    or worker_id is null or rate_candidate_worker_visible(jsonb_build_object('actorId',new.actor_id,
      'activeRole',new.active_role,'organizationId',new.organization_id,'legalEntityId',new.legal_entity_id),worker_id) is not true
  then
    raise exception 'Current valuation and worker authority is required.' using errcode='CTM01';
  end if;

  work_on := (valuation.source_evidence->>'workDate')::date;
  perform assert_tm_financial_period(new.organization_id,new.legal_entity_id,work_on);
  perform pg_advisory_xact_lock_shared(hashtext('organization-profile:'||new.organization_id));
  perform pg_advisory_xact_lock(hashtextextended('tm-base-valuation:'||valuation.id::text,0));
  select v.* into prior from commercial_tm_base_valuations v
    where (v.organization_id,v.legal_entity_id,v.valuation_id)=(new.organization_id,new.legal_entity_id,new.valuation_id)
    order by v.revision desc limit 1;

  rate_offer := tm_base_rate_offer(new.organization_id,new.legal_entity_id,valuation.result->>'currency',work_on);
  new.rate_evidence := rate_offer->'rate';
  if (new.rate_evidence->>'id')::uuid is distinct from new.rate_id
    or new.previous_id is distinct from prior.id or new.revision<>coalesce(prior.revision,0)+1
  then
    raise exception 'Inspect the current base rate and prior valuation again.' using errcode='CTM05';
  end if;

  billable := commercial_tm_fixed((valuation.result->>'billableValue')::numeric
    *(new.rate_evidence->>'rate')::numeric,new.precision,new.rounding);
  cost := commercial_tm_fixed((valuation.result->>'costValue')::numeric
    *(new.rate_evidence->>'rate')::numeric,new.precision,new.rounding);
  new.result := jsonb_build_object('version','tm-base-valuation/1','currency',new.rate_evidence->>'toCurrency',
    'billable',billable,'cost',cost,'margin',commercial_tm_fixed(billable::numeric-cost::numeric,new.precision,'DOWN'));
  return new;
end $$;

create trigger guard_tm_base_valuation before insert on commercial_tm_base_valuations
  for each row execute function guard_tm_base_valuation();
create trigger immutable_tm_base_valuation before update or delete on commercial_tm_base_valuations
  for each row execute function reject_commercial_draft_rewrite();

create function require_tm_base_valuation_audit() returns trigger language plpgsql
set search_path=pg_catalog,public,pg_temp as $$
begin
  if not exists(select from audit_logs a where
      (a.organization_id,a.legal_entity_id,a.user_id,a.active_role,a.source,a.operation_id,a.entity_id)
      =(new.organization_id,new.legal_entity_id,new.actor_id::text,new.active_role,'Web',new.operation_id,new.id::text)
      and (a.module,a.entity_type,a.action)=('T&M Valuation','TMBaseValuation','Retain Base Currency Valuation')
      and a.old_value is not distinct from case when new.previous_id is not null then jsonb_build_object('id',new.previous_id) end
      and a.new_value=jsonb_build_object('id',new.id,'valuationId',new.valuation_id,'rateId',new.rate_id,'revision',new.revision))
  then
    raise exception 'Base-currency valuation requires its audit receipt.' using errcode='CTM03';
  end if;
  return null;
end $$;

create constraint trigger require_tm_base_valuation_audit after insert on commercial_tm_base_valuations
  deferrable initially deferred for each row execute function require_tm_base_valuation_audit();
