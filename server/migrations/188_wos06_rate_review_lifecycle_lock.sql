-- Rate source commands acquire the scope lock before their stream and row locks.
-- Older callers may already hold a narrower lock, so a contending write retries.
create trigger a00_lock_rate_candidate_lifecycle before insert on commercial_rate_candidates
for each row execute function lock_billing_register_lifecycle();

create trigger a00_lock_rate_owner_lifecycle before insert on commercial_candidate_owners
for each row execute function lock_billing_register_lifecycle();

create trigger a00_lock_rate_policy_lifecycle before insert on commercial_candidate_approval_policies
for each row execute function lock_billing_register_lifecycle();

create trigger a00_lock_rate_review_lifecycle before insert on commercial_candidate_approval_instances
for each row execute function lock_billing_register_lifecycle();

create trigger a00_lock_rate_adoption_lifecycle before insert on commercial_rate_adoptions
for each row execute function lock_billing_register_lifecycle();

create function lock_rate_review_parent_lifecycle() returns trigger language plpgsql as $$
declare
  org text;
  legal text;
begin
  select review.organization_id,review.legal_entity_id into org,legal
    from commercial_candidate_approval_instances review where review.id=new.instance_id;
  if org is not null and not pg_try_advisory_xact_lock(hashtextextended('commercial-lifecycle:' || org || ':' || legal,0)) then
    raise exception 'Commercial lifecycle evidence is being checked. Retry the rate approval operation.' using errcode='40001';
  end if;
  return new;
end $$;

create trigger a00_lock_rate_decision_lifecycle before insert on commercial_candidate_approval_transitions
for each row execute function lock_rate_review_parent_lifecycle();

create trigger a00_lock_rate_invalidation_lifecycle before insert on commercial_candidate_approval_invalidations
for each row execute function lock_rate_review_parent_lifecycle();
