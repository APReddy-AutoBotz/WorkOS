-- These sources create or resolve preflight obligations. API writers already
-- take the lifecycle lock first. Other writers must retry the full transaction
-- on contention before entering their narrower source and identity guards.
create trigger a00_lock_retainer_statement_lifecycle
before insert on commercial_retainer_statements
for each row execute function lock_billing_register_lifecycle();

create trigger a00_lock_retainer_review_lifecycle
before insert on commercial_retainer_reviews
for each row execute function lock_billing_register_lifecycle();

create trigger a00_lock_service_period_review_lifecycle
before insert on commercial_service_period_reviews
for each row execute function lock_billing_register_lifecycle();

create trigger a00_lock_service_unit_evidence_lifecycle
before insert on commercial_service_unit_evidence
for each row execute function lock_billing_register_lifecycle();

create trigger a00_lock_service_unit_review_lifecycle
before insert on commercial_service_unit_reviews
for each row execute function lock_billing_register_lifecycle();
