-- Preparation creates a closure dependency and a decision resolves it.
-- The normal financial routes acquire the lifecycle lock before their row and
-- period work. Older and direct writers must retry on contention.
create trigger a00_lock_project_cost_lifecycle
before insert or update on commercial_project_cost_entries
for each row execute function lock_billing_register_lifecycle();
