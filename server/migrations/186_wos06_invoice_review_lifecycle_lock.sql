-- Scope-bearing records acquire the lifecycle lock before their source guards.
create trigger a00_lock_invoice_draft_lifecycle before insert on invoice_draft_batches
for each row execute function lock_billing_register_lifecycle();
create trigger a00_lock_invoice_draft_line_lifecycle before insert on invoice_draft_lines
for each row execute function lock_billing_register_lifecycle();
create trigger a00_lock_invoice_draft_cancellation_lifecycle before insert on invoice_draft_cancellations
for each row execute function lock_billing_register_lifecycle();
create trigger a00_lock_invoice_policy_lifecycle before insert on invoice_batch_approval_policies
for each row execute function lock_billing_register_lifecycle();
create trigger a00_lock_invoice_approval_lifecycle before insert on invoice_batch_approval_instances
for each row execute function lock_billing_register_lifecycle();
create trigger a00_lock_invoice_reversal_request_lifecycle before insert on invoice_line_reversal_requests
for each row execute function lock_billing_register_lifecycle();
create trigger a00_lock_invoice_reversal_review_lifecycle before insert on invoice_reversal_reviews
for each row execute function lock_billing_register_lifecycle();

-- Resolve the authoritative scope of child rows through their retained parent.
-- Direct writers may already hold a narrower lock and must retry on contention.
create function lock_invoice_review_parent_lifecycle() returns trigger language plpgsql as $$
declare
  org text;
  legal text;
  source_batch_id uuid;
begin
  if tg_table_name='invoice_draft_occupancies' then
    source_batch_id:=case when tg_op='DELETE' then old.batch_id else new.batch_id end;
    select b.organization_id,b.legal_entity_id into org,legal from invoice_draft_batches b where b.id=source_batch_id;
  elsif tg_table_name='invoice_reversal_decisions' then
    select r.organization_id,r.legal_entity_id into org,legal from invoice_reversal_reviews r where r.id=new.review_id;
  else
    select i.organization_id,i.legal_entity_id into org,legal from invoice_batch_approval_instances i where i.id=new.instance_id;
  end if;
  if org is not null and not pg_try_advisory_xact_lock(hashtextextended('commercial-lifecycle:' || org || ':' || legal,0)) then
    raise exception 'Commercial lifecycle evidence is being checked. Retry the invoice review operation.' using errcode='40001';
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;

create trigger a00_lock_invoice_occupancy_lifecycle before insert or delete on invoice_draft_occupancies
for each row execute function lock_invoice_review_parent_lifecycle();
create trigger a00_lock_invoice_stage_lifecycle before insert on invoice_batch_approval_transitions
for each row execute function lock_invoice_review_parent_lifecycle();
create trigger a00_lock_invoice_invalidation_lifecycle before insert on invoice_batch_approval_invalidations
for each row execute function lock_invoice_review_parent_lifecycle();
create trigger a00_lock_invoice_reversal_decision_lifecycle before insert on invoice_reversal_decisions
for each row execute function lock_invoice_review_parent_lifecycle();
