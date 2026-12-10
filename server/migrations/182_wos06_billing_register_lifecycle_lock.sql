create function lock_billing_register_lifecycle() returns trigger language plpgsql as $$
begin
  if not pg_try_advisory_xact_lock(hashtextextended('commercial-lifecycle:' || new.organization_id || ':' || new.legal_entity_id, 0)) then
    raise exception 'Commercial lifecycle evidence is being checked. Retry the billing register operation.' using errcode='40001';
  end if;
  return new;
end $$;

-- PostgreSQL runs same-kind triggers by name. Acquire the lock before source,
-- financial-period and identity guards take their more specific locks.
-- A caller that already holds a narrower lock can retry without deadlocking.
create trigger a00_lock_billing_register_lifecycle
before insert on billing_eligibility_events
for each row execute function lock_billing_register_lifecycle();
