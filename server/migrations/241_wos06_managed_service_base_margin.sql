-- WOS-COM-004 and WOS-COM-011: translation revisions for immutable managed-service margin snapshots.
create table commercial_service_margin_base_versions (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null,
  legal_entity_id text not null,
  margin_id uuid not null references commercial_service_margin_versions(id),
  profile_id uuid not null references organization_profile_versions(id),
  rate_id uuid references commercial_exchange_rate_versions(id),
  rate_date date not null,
  revision int not null check (revision>0),
  previous_id uuid references commercial_service_margin_base_versions(id),
  precision smallint not null check (precision between 0 and 4),
  rounding text not null check (rounding in ('HALF_UP','HALF_EVEN','DOWN')),
  rate_evidence jsonb,
  result jsonb not null,
  reason text not null check (length(btrim(reason)) between 3 and 1000),
  actor_id uuid not null references users(id),
  active_role text not null,
  request_id uuid not null,
  operation_id text not null,
  created_at timestamptz not null default clock_timestamp(),
  foreign key (organization_id,legal_entity_id) references legal_entities(organization_id,id),
  unique (organization_id,legal_entity_id,margin_id,revision),
  unique (organization_id,legal_entity_id,actor_id,request_id),
  check ((rate_id is null)=(rate_evidence is null))
);

create function service_margin_base_rate_date(s commercial_service_margin_versions) returns date
language sql immutable set search_path=pg_catalog,public,pg_temp as $$
  select least((s.month_start + interval '1 month' - interval '1 day')::date,(s.created_at at time zone 'UTC')::date);
$$;

create function service_margin_base_offer(s commercial_service_margin_versions) returns jsonb
language sql stable set search_path=pg_catalog,public,pg_temp as $$
  select jsonb_build_object('profileId',p.id) ||
    commercial_base_rate_offer(s.organization_id,s.legal_entity_id,s.report->>'currency',service_margin_base_rate_date(s))
  from organization_profile_versions p
  where p.organization_id=s.organization_id
    and service_margin_base_rate_date(s) between p.effective_from and coalesce(p.effective_to,'infinity'::date);
$$;

create function service_margin_base_result(report jsonb,target_currency text,factor numeric,decimal_places int,rounding text)
returns jsonb language plpgsql immutable strict set search_path=pg_catalog,public,pg_temp as $$
declare
  billable text := commercial_tm_fixed((report->>'billable')::numeric*factor,decimal_places,rounding);
  cost text := commercial_tm_fixed((report->>'retainedCost')::numeric*factor,decimal_places,rounding);
  gross numeric;
  percent text;
  revenue numeric := billable::numeric;
begin
  if report->>'margin' is not null then
    gross := revenue-cost::numeric;
    if revenue>0 then
      percent := ((sign(gross)*(div(abs(gross)*10000,revenue)
        + case when mod(abs(gross)*10000,revenue)*2>=revenue then 1 else 0 end))::numeric(80,0)*0.01)::text;
    end if;
  end if;
  return jsonb_build_object('version','managed-service-base-month/1','currency',target_currency,
    'billable',billable,'retainedCost',cost,'margin',commercial_tm_fixed(gross,decimal_places,'DOWN'),'marginPercent',percent);
end $$;

create function guard_service_margin_base_version() returns trigger language plpgsql
set search_path=pg_catalog,public,pg_temp as $$
declare
  source commercial_service_margin_versions;
  prior commercial_service_margin_base_versions;
  offered jsonb;
  rate jsonb;
begin
  perform pg_advisory_xact_lock_shared(hashtext('organization-profile:'||new.organization_id));
  perform pg_advisory_xact_lock(hashtextextended('service-margin-base:'||new.margin_id::text,0));
  perform lock_commercial_candidate_identity(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role);

  select * into source from commercial_service_margin_versions
  where (organization_id,legal_entity_id,id)=(new.organization_id,new.legal_entity_id,new.margin_id);
  if source.id is null then raise exception 'An exact retained margin snapshot is required.' using errcode='SMB02';end if;

  if new.active_role in ('Employee','TeamLead','ProjectManager','CountryDirector')
    or exists(select from unnest(array['commercial.contracts.view','employees.view','reports.view_utilization',
      'commercial.cost_candidates.view','commercial.service_cost.view','commercial.service_margin.view',
      'commercial.service_margin.record']) p(key)
      where invoice_notice_actor_has(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role,p.key) is not true)
    or exists(select from jsonb_array_elements_text(source.report->'workers') as w(worker_id)
      where rate_candidate_worker_visible(jsonb_build_object('organizationId',new.organization_id,'legalEntityId',new.legal_entity_id,
        'actorId',new.actor_id,'activeRole',new.active_role),w.worker_id) is not true)
  then raise exception 'Current managed-service reporting and worker access required.' using errcode='SMB01';end if;

  select * into prior from commercial_service_margin_base_versions
    where (organization_id,legal_entity_id,margin_id)=(new.organization_id,new.legal_entity_id,new.margin_id)
    order by revision desc limit 1;
  new.rate_date:=service_margin_base_rate_date(source);
  offered:=service_margin_base_offer(source);
  rate:=nullif(offered->'rate','null'::jsonb);
  if offered is null or (offered->>'profileId')::uuid is distinct from new.profile_id
    or (rate->>'id')::uuid is distinct from new.rate_id
    or (rate is null and offered->>'baseCurrency' is distinct from source.report->>'currency')
    or new.previous_id is distinct from prior.id
  then raise exception 'The dated profile, exchange rate or previous revision changed.' using errcode='SMB02';end if;

  new.revision:=coalesce(prior.revision,0)+1;
  new.rate_evidence:=rate;
  new.result:=service_margin_base_result(source.report,offered->>'baseCurrency',coalesce((rate->>'rate')::numeric,1),
    new.precision,new.rounding);
  return new;
end $$;

create trigger guard_service_margin_base_version before insert on commercial_service_margin_base_versions
  for each row execute function guard_service_margin_base_version();
create trigger immutable_service_margin_base_version before update or delete on commercial_service_margin_base_versions
  for each row execute function reject_commercial_draft_rewrite();

create function require_service_margin_base_audit() returns trigger language plpgsql
set search_path=pg_catalog,public,pg_temp as $$
begin
  if not exists(select from audit_logs a where
    (a.organization_id,a.legal_entity_id,a.user_id,a.active_role,a.source,a.operation_id,a.entity_id)
      =(new.organization_id,new.legal_entity_id,new.actor_id::text,new.active_role,'Web',new.operation_id,new.id::text)
    and (a.module,a.entity_type,a.action)=('Commercial Drafting','Service Base Margin','Retain Base Currency Margin')
    and a.old_value is not distinct from case when new.previous_id is not null then jsonb_build_object('id',new.previous_id) end
    and a.new_value=jsonb_build_object('id',new.id,'marginId',new.margin_id,'profileId',new.profile_id,
      'rateId',new.rate_id,'rateDate',new.rate_date,'revision',new.revision))
  then raise exception 'Managed-service margin translation requires exact audit evidence.' using errcode='SMB03';end if;
  return null;
end $$;
create constraint trigger require_service_margin_base_audit after insert on commercial_service_margin_base_versions
  deferrable initially deferred for each row execute function require_service_margin_base_audit();
