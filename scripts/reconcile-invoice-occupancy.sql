-- Run on an isolated restored database after migration 065g or later.
-- One snapshot, aggregate counts only. Every non-cancelled line, including a
-- delivered or confirmed line, must retain exactly its own reservation.
with active_lines as (
  select l.id as line_id, l.batch_id, l.item_id, l.item_version
  from invoice_draft_lines l
  where not exists (
    select 1 from invoice_draft_cancellations c
    where c.batch_id = l.batch_id and c.organization_id = l.organization_id
      and c.legal_entity_id = l.legal_entity_id
  )
), memberships as (
  select item_id, item_version, count(*) as lines, count(distinct batch_id) as batches
  from active_lines
  group by item_id, item_version
), repeated as (
  select count(*) as duplicate_reservations
  from (
    select item_id, item_version from invoice_draft_occupancies
    group by item_id, item_version having count(*) > 1
  ) duplicates
), differences as (
  select count(*) filter (where o.line_id is null) as missing_reservations,
         count(*) filter (where l.line_id is null) as unexpected_reservations
  from active_lines l full join invoice_draft_occupancies o
    using (line_id, batch_id, item_id, item_version)
), counts as (
  select count(*) filter (where lines > batches) as same_batch_duplicates,
         count(*) filter (where batches > 1) as cross_batch_duplicates
  from memberships
)
select c.*, d.*, r.*,
       c.same_batch_duplicates = 0 and c.cross_batch_duplicates = 0
       and r.duplicate_reservations = 0 and d.missing_reservations = 0 and d.unexpected_reservations = 0 as consistent
from counts c cross join differences d cross join repeated r;
