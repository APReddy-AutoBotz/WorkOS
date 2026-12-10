create or replace function complete_correction_draft() returns trigger language plpgsql as $$
declare
  ctx jsonb := nullif(current_setting('workos.invoice_draft_context',true),'')::jsonb;
  b invoice_draft_batches;
  action_name text;
  entity uuid;
  actor uuid;
  held_role text;
  op text;
  why text;
  n integer;
  original_batch text;
  item_ids jsonb;
  occupied_items jsonb;
  total text;
  prior_state text;
  prior_review uuid;
  saved_state text;
  legacy_receipt jsonb;
  before_value jsonb;
  after_value jsonb;
begin
  if tg_table_name='invoice_draft_batches' then
    b:=new;
    action_name:='Reserve Correction Credits';
    entity:=b.id;
    actor:=b.preparer_user_id;
    held_role:=b.preparer_role;
    op:=b.operation_id;
    why:=b.reason;
    select count(*) into n from invoice_draft_lines where batch_id=b.id;
    if n not between 1 and 50 or n<>(select count(*) from invoice_draft_occupancies where batch_id=b.id)
       or (select count(distinct billing_evidence->>'originalBatchId') from invoice_draft_lines where batch_id=b.id)<>1
    then raise exception 'Complete correction occupancy required' using errcode='23514'; end if;
  else
    select * into strict b from invoice_draft_batches where id=new.batch_id;
    action_name:='Cancel Correction Draft';
    entity:=new.id;
    actor:=new.actor_id;
    held_role:=new.active_role;
    op:=new.operation_id;
    why:=new.reason;
    if exists(select 1 from invoice_draft_occupancies where batch_id=b.id)
    then raise exception 'Release all correction reservations' using errcode='23514'; end if;
    -- The before-insert guard compares the command state and verifies any review invalidation.
    prior_state:=coalesce(ctx->>'expectedState','Draft');
    prior_review:=(ctx->>'expectedReviewId')::uuid;
    if prior_state='Approved' then
      select id into prior_review from invoice_batch_approval_instances where batch_id=b.id order by sequence desc limit 1;
    end if;
  end if;

  select min(billing_evidence->>'originalBatchId'),jsonb_agg(item_id order by item_id),trim_scale(sum(amount))::text
    into original_batch,item_ids,total from invoice_draft_lines where batch_id=b.id;
  select coalesce(jsonb_agg(item_id order by item_id),'[]'::jsonb)
    into occupied_items from invoice_draft_occupancies where batch_id=b.id;
  saved_state:=invoice_batch_governed_state(b.id);
  legacy_receipt:=jsonb_build_object('batchId',b.id,'itemIds',item_ids,'currency',b.currency,'total',total);
  before_value:=jsonb_build_object('state',prior_state,'reviewId',prior_review,'reservedItemIds',
    case when prior_state is null then '[]'::jsonb else item_ids end);
  after_value:=legacy_receipt || jsonb_build_object('originalBatchId',original_batch,'state',saved_state,'reservedItemIds',occupied_items);

  if not exists (
    select 1 from audit_logs a
    where a.entity_id=entity::text and a.entity_type='Correction Draft' and a.module='Invoice Corrections'
      and a.action=action_name and a.user_id=actor::text and a.active_role=held_role and a.operation_id=op and a.reason=why
      and a.organization_id=b.organization_id and a.legal_entity_id=b.legal_entity_id
      and ((a.old_value=before_value and a.new_value=after_value)
        -- Accept the exact prior receipt when an earlier application version is running.
        or (ctx->>'correctionAuditVersion' is null and a.old_value is null and a.new_value=legacy_receipt))
  ) then raise exception 'Matching correction audit receipt required' using errcode='23514'; end if;
  return null;
end $$;
