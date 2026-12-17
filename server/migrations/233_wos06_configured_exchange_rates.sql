-- WOS-COM-004: exact, dated, directed exchange-rate inputs for organization-base previews.
create table commercial_exchange_rate_versions (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null,
  legal_entity_id text not null,
  from_currency text not null check (from_currency ~ '^[A-Z]{3}$'),
  to_currency text not null check (to_currency ~ '^[A-Z]{3}$' and to_currency <> from_currency),
  rate_on date not null check (isfinite(rate_on)),
  revision integer not null check (revision > 0),
  units_per_source numeric not null check (units_per_source > 0 and units_per_source < 10000000000
    and scale(units_per_source) <= 12),
  source_reference text not null check (length(btrim(source_reference)) between 1 and 200),
  reason text not null check (length(btrim(reason)) between 3 and 1000),
  actor_id uuid not null references users(id),
  active_role text not null,
  request_id uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  foreign key (organization_id, legal_entity_id) references legal_entities(organization_id, id),
  unique (organization_id, legal_entity_id, from_currency, rate_on, revision),
  unique (organization_id, legal_entity_id, actor_id, request_id)
);

create trigger immutable_commercial_exchange_rate_versions
  before update or delete on commercial_exchange_rate_versions
  for each row execute function prevent_audit_log_mutation();

create function guard_commercial_exchange_rate_version() returns trigger language plpgsql as $$
declare base text;
begin
  perform lock_commercial_candidate_identity(new.organization_id, new.legal_entity_id, new.actor_id, new.active_role);
  if invoice_notice_actor_has(new.organization_id, new.legal_entity_id, new.actor_id, new.active_role, 'settings.manage')
      is not true then
    raise exception 'Current exchange-rate setup authority is required.' using errcode='FX001';
  end if;
  select p.base_currency into base from organization_profile_versions p
    where p.organization_id=new.organization_id and new.rate_on between p.effective_from and coalesce(p.effective_to, 'infinity')
    for share;
  if new.to_currency is distinct from base then
    raise exception 'The dated organization base currency has changed.' using errcode='FX002';
  end if;
  if new.revision <> 1 + coalesce((select max(r.revision) from commercial_exchange_rate_versions r
    where (r.organization_id,r.legal_entity_id,r.from_currency,r.rate_on) =
          (new.organization_id,new.legal_entity_id,new.from_currency,new.rate_on)), 0) then
    raise exception 'An exchange-rate revision is stale.' using errcode='FX002';
  end if;
  return new;
end;
$$;

create trigger guard_commercial_exchange_rate_version
  before insert on commercial_exchange_rate_versions
  for each row execute function guard_commercial_exchange_rate_version();
