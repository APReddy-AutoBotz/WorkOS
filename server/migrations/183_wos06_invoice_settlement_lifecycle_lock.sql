-- The billing writer adopts the lifecycle lock before taking narrower locks.
-- An older or direct writer may already hold narrower locks and must retry.
create or replace function lock_billing_register_lifecycle() returns trigger language plpgsql as $$
begin
  if not pg_try_advisory_xact_lock(hashtextextended('commercial-lifecycle:' || new.organization_id || ':' || new.legal_entity_id, 0)) then
    raise exception 'Commercial lifecycle evidence is being checked. Retry the billing operation.' using errcode='40001';
  end if;
  return new;
end $$;

create trigger a00_lock_po_commitment_lifecycle
before insert on commercial_po_line_commitments
for each row execute function lock_billing_register_lifecycle();

create trigger a00_lock_invoice_confirmation_lifecycle
before insert on invoice_batch_confirmations
for each row execute function lock_billing_register_lifecycle();
