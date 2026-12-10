create function invoice_draft_lifecycle_audit_matches(
  old_value jsonb, new_value jsonb, legacy_receipt jsonb, batch invoice_draft_batches, action_name text
) returns boolean language plpgsql stable as $$
declare
  ctx jsonb := nullif(current_setting('workos.invoice_draft_context',true),'')::jsonb;
  before_state jsonb;
  after_state jsonb;
  line invoice_draft_lines;
  cancellation invoice_draft_cancellations;
  review_id uuid;
begin
  -- Earlier application releases retain the original reference-only receipt.
  if ctx->>'draftAuditVersion' is null then
    return old_value is null and new_value=legacy_receipt;
  end if;

  case action_name
    when 'Create Draft' then
      before_state:=jsonb_build_object('state',null,'reservedLineCount',0);
      after_state:=jsonb_build_object('state','Draft','reservedLineCount',0,
        'ownerUserId',batch.owner_user_id,'ownerRole',batch.owner_role);
    when 'Acquire Item' then
      select * into strict line from invoice_draft_lines where id=(legacy_receipt->>'lineId')::uuid;
      before_state:=jsonb_build_object('state','Draft','reservedLineCount',line.sequence-1);
      after_state:=jsonb_build_object('state','Draft','reservedLineCount',line.sequence,
        'itemVersion',line.item_version,'eventId',line.event_id);
    when 'Cancel Draft' then
      select * into strict cancellation from invoice_draft_cancellations where id=(legacy_receipt->>'cancellationId')::uuid;
      select id into review_id from invoice_batch_approval_instances where batch_id=batch.id order by sequence desc limit 1;
      before_state:=jsonb_build_object('state',ctx->>'priorState',
        'reservedLineCount',cancellation.expected_line_count,'reviewId',review_id);
      after_state:=jsonb_build_object('state','Cancelled','reservedLineCount',0,
        'releasedLineCount',cancellation.expected_line_count);
    else return false;
  end case;
  return old_value=before_state
    and new_value=legacy_receipt || after_state || jsonb_build_object('sourceType',batch.source_type);
end $$;

create function verify_invoice_draft_cancellation_audit_state() returns trigger language plpgsql as $$
declare
  ctx jsonb:=nullif(current_setting('workos.invoice_draft_context',true),'')::jsonb;
  prior_state text;
begin
  if ctx->>'draftAuditVersion' is null then return new; end if;
  prior_state:=invoice_batch_governed_state(new.batch_id);
  -- A pending review is invalidated before the cancellation row is inserted.
  if prior_state='Draft' and exists (
    select 1 from invoice_batch_approval_invalidations i
    join invoice_batch_approval_instances r on r.id=i.instance_id
    where r.batch_id=new.batch_id and i.operation_id=new.operation_id and i.request_id=new.request_id
      and i.actor_id=new.actor_id and i.active_role=new.active_role
  ) then prior_state:='Under Review'; end if;
  if prior_state is distinct from ctx->>'priorState' then
    raise exception 'Retained draft cancellation state must match the inspected state.' using errcode='IDR03';
  end if;
  return new;
end $$;

create trigger verify_invoice_draft_cancellation_audit_state before insert on invoice_draft_cancellations
for each row when(new.source_type<>'FULL_LINE_REVERSAL') execute function verify_invoice_draft_cancellation_audit_state();

-- Keep the existing source-specific authority and occupancy protections.

create or replace function complete_invoice_draft_commit() returns trigger language plpgsql as $$
declare b invoice_draft_batches;v commercial_tm_valuations;action_name text;actor uuid;role_name text;op text;expected jsonb;begin
 if tg_table_name='invoice_draft_batches' then b=new;actor=new.preparer_user_id;role_name=new.preparer_role;op=new.operation_id;action_name='Create Draft';expected=jsonb_build_object('batchId',new.id);
  if not invoice_draft_owner_current(b) or not invoice_draft_actor_valid(b.organization_id,b.legal_entity_id,actor,role_name,'prepare') then raise exception 'Draft owner and preparer must remain eligible through commit.' using errcode='IDR03';end if;
 elsif tg_table_name='invoice_draft_lines' then select * into b from invoice_draft_batches where id=new.batch_id;actor=new.actor_id;role_name=new.active_role;op=new.operation_id;action_name='Acquire Item';expected=jsonb_build_object('batchId',new.batch_id,'lineId',new.id,'itemId',new.item_id);
  select * into v from commercial_tm_valuations where id=new.snapshot_id;
  if not invoice_draft_owner_current(b) or not invoice_draft_actor_valid(b.organization_id,b.legal_entity_id,actor,role_name,'prepare') or not tm_billing_source_valid(b.organization_id,b.legal_entity_id,b.engagement_id,v.id) or not tm_billing_worker_visible(b.organization_id,b.legal_entity_id,v.id,actor,role_name) or not tm_billing_worker_visible(b.organization_id,b.legal_entity_id,v.id,b.owner_user_id,b.owner_role) or not exists(select 1 from invoice_draft_occupancies o where o.item_id=new.item_id and o.item_version=new.item_version and o.batch_id=b.id and o.line_id=new.id) then raise exception 'Current source, scoped owner and unique occupancy must commit together.' using errcode='IDR03';end if;
 else select * into b from invoice_draft_batches where id=new.batch_id;actor=new.actor_id;role_name=new.active_role;op=new.operation_id;action_name='Cancel Draft';expected=jsonb_build_object('batchId',new.batch_id,'cancellationId',new.id);
  if not invoice_draft_actor_valid(b.organization_id,b.legal_entity_id,actor,role_name,'cancel') or exists(select 1 from invoice_draft_occupancies o where o.batch_id=b.id) or exists(select 1 from invoice_draft_lines l join commercial_tm_valuations w on w.id=l.snapshot_id join work_submission_evidence s on s.id=w.submission_id join timesheets h on h.id=s.timesheet_id where l.batch_id=b.id and not invoice_historical_worker_visible(b.organization_id,b.legal_entity_id,h.employee_id,actor,role_name)) or(select count(*) from invoice_draft_lines l where l.batch_id=b.id)<>new.expected_line_count then raise exception 'Cancellation, retained lines and complete release must commit together.' using errcode='IDR03';end if;
 end if;
 if b.id is null or not exists(select 1 from audit_logs a where a.organization_id=b.organization_id and a.legal_entity_id=b.legal_entity_id and a.user_id=actor::text and a.active_role=role_name and a.module='Invoice Draft' and a.action=action_name and a.entity_id=new.id::text and a.operation_id=op and invoice_draft_lifecycle_audit_matches(a.old_value,a.new_value,expected,b,action_name)) then raise exception 'Invoice draft operation and redacted audit must commit together.' using errcode='IDR03';end if;return null;
end $$;

create or replace function complete_milestone_invoice_draft() returns trigger language plpgsql as $$
declare b invoice_draft_batches;actor uuid;role_name text;op text;action_name text;expected jsonb;begin
 if tg_table_name='invoice_draft_batches' then b=new;actor=new.preparer_user_id;role_name=new.preparer_role;op=new.operation_id;action_name='Create Draft';expected=jsonb_build_object('batchId',new.id);
  if not invoice_draft_owner_current(b) or not invoice_draft_actor_valid(b.organization_id,b.legal_entity_id,actor,role_name,'prepare') or not milestone_billing_actor_valid(b.organization_id,b.legal_entity_id,actor,role_name,'viewer') then raise exception 'Current owner and preparer are required.' using errcode='IDR03';end if;
 elsif tg_table_name='invoice_draft_lines' then select * into b from invoice_draft_batches where id=new.batch_id;actor=new.actor_id;role_name=new.active_role;op=new.operation_id;action_name='Acquire Item';expected=jsonb_build_object('batchId',new.batch_id,'lineId',new.id,'itemId',new.item_id);
  if not invoice_draft_owner_current(b) or not invoice_draft_actor_valid(b.organization_id,b.legal_entity_id,actor,role_name,'prepare') or not milestone_invoice_item_current(b,new.item_id,actor,role_name) or not exists(select 1 from invoice_draft_occupancies o where o.item_id=new.item_id and o.item_version=new.item_version and o.batch_id=b.id and o.line_id=new.id) then raise exception 'Current milestone source and unique occupancy must commit together.' using errcode='IDR03';end if;
 else select * into b from invoice_draft_batches where id=new.batch_id;actor=new.actor_id;role_name=new.active_role;op=new.operation_id;action_name='Cancel Draft';expected=jsonb_build_object('batchId',new.batch_id,'cancellationId',new.id);
  if not invoice_draft_actor_valid(b.organization_id,b.legal_entity_id,actor,role_name,'cancel') or not milestone_billing_actor_valid(b.organization_id,b.legal_entity_id,actor,role_name,'viewer') or exists(select 1 from invoice_draft_occupancies o where o.batch_id=b.id) or (select count(*) from invoice_draft_lines l where l.batch_id=b.id)<>new.expected_line_count then raise exception 'Cancellation and release must commit together.' using errcode='IDR03';end if;
 end if;
 if not exists(select 1 from audit_logs a where a.organization_id=b.organization_id and a.legal_entity_id=b.legal_entity_id and a.user_id=actor::text and a.active_role=role_name and a.module='Invoice Draft' and a.action=action_name and a.entity_id=new.id::text and a.operation_id=op and invoice_draft_lifecycle_audit_matches(a.old_value,a.new_value,expected,b,action_name)) then raise exception 'Invoice draft and audit must commit together.' using errcode='IDR03';end if;return null;
end $$;

create or replace function complete_fixed_fee_invoice_draft() returns trigger language plpgsql as $$
declare b invoice_draft_batches;actor uuid;role_name text;op text;action_name text;expected jsonb;begin
 if tg_table_name='invoice_draft_batches' then b=new;actor=new.preparer_user_id;role_name=new.preparer_role;op=new.operation_id;action_name='Create Draft';expected=jsonb_build_object('batchId',new.id);
  if not invoice_draft_owner_current(b) or not invoice_draft_actor_valid(b.organization_id,b.legal_entity_id,actor,role_name,'prepare') or not invoice_notice_actor_has(b.organization_id,b.legal_entity_id,actor,role_name,'commercial.fixed_fee_eligibility.issue') then raise exception 'Current owner and preparer are required.' using errcode='IDR03';end if;
 elsif tg_table_name='invoice_draft_lines' then select * into b from invoice_draft_batches where id=new.batch_id;actor=new.actor_id;role_name=new.active_role;op=new.operation_id;action_name='Acquire Item';expected=jsonb_build_object('batchId',new.batch_id,'lineId',new.id,'itemId',new.item_id);
  if not invoice_draft_owner_current(b) or not invoice_draft_actor_valid(b.organization_id,b.legal_entity_id,actor,role_name,'prepare') or not fixed_fee_invoice_item_current(b,new.item_id,actor,role_name) or not exists(select 1 from invoice_draft_occupancies o where o.item_id=new.item_id and o.item_version=new.item_version and o.batch_id=b.id and o.line_id=new.id) then raise exception 'Current fixed-fee source and unique occupancy must commit together.' using errcode='IDR03';end if;
 else select * into b from invoice_draft_batches where id=new.batch_id;actor=new.actor_id;role_name=new.active_role;op=new.operation_id;action_name='Cancel Draft';expected=jsonb_build_object('batchId',new.batch_id,'cancellationId',new.id);
  if not invoice_draft_actor_valid(b.organization_id,b.legal_entity_id,actor,role_name,'cancel') or not invoice_notice_actor_has(b.organization_id,b.legal_entity_id,actor,role_name,'commercial.fixed_fee_eligibility.issue') or exists(select 1 from invoice_draft_occupancies o where o.batch_id=b.id) or (select count(*) from invoice_draft_lines l where l.batch_id=b.id)<>new.expected_line_count then raise exception 'Cancellation and release must commit together.' using errcode='IDR03';end if;
 end if;
 if not exists(select 1 from audit_logs a where a.organization_id=b.organization_id and a.legal_entity_id=b.legal_entity_id and a.user_id=actor::text and a.active_role=role_name and a.module='Invoice Draft' and a.action=action_name and a.entity_id=new.id::text and a.operation_id=op and invoice_draft_lifecycle_audit_matches(a.old_value,a.new_value,expected,b,action_name)) then raise exception 'Invoice draft and audit must commit together.' using errcode='IDR03';end if;return null;
end $$;

create or replace function complete_retainer_invoice_draft() returns trigger language plpgsql as $$
declare b invoice_draft_batches;actor uuid;role_name text;op text;action_name text;expected jsonb;begin
 if tg_table_name='invoice_draft_batches' then b=new;actor=new.preparer_user_id;role_name=new.preparer_role;op=new.operation_id;action_name='Create Draft';expected=jsonb_build_object('batchId',new.id);
  if not invoice_draft_owner_current(b)
     or not invoice_draft_actor_valid(b.organization_id,b.legal_entity_id,actor,role_name,'prepare')
     or not invoice_notice_actor_has(b.organization_id,b.legal_entity_id,actor,role_name,'commercial.retainer_eligibility.issue') then
    raise exception 'Current owner and preparer are required.' using errcode='IDR03';
  end if;
 elsif tg_table_name='invoice_draft_lines' then select * into b from invoice_draft_batches where id=new.batch_id;actor=new.actor_id;role_name=new.active_role;op=new.operation_id;action_name='Acquire Item';expected=jsonb_build_object('batchId',new.batch_id,'lineId',new.id,'itemId',new.item_id);
  if not invoice_draft_owner_current(b)
     or not invoice_draft_actor_valid(b.organization_id,b.legal_entity_id,actor,role_name,'prepare')
     or not retainer_invoice_item_current(b,new.item_id,actor,role_name)
     or not exists(select 1 from invoice_draft_occupancies o where o.item_id=new.item_id and o.item_version=new.item_version and o.batch_id=b.id and o.line_id=new.id) then
    raise exception 'Current retainer source and unique occupancy must commit together.' using errcode='IDR03';
  end if;
 else select * into b from invoice_draft_batches where id=new.batch_id;actor=new.actor_id;role_name=new.active_role;op=new.operation_id;action_name='Cancel Draft';expected=jsonb_build_object('batchId',new.batch_id,'cancellationId',new.id);
  if not invoice_draft_actor_valid(b.organization_id,b.legal_entity_id,actor,role_name,'cancel')
     or not invoice_notice_actor_has(b.organization_id,b.legal_entity_id,actor,role_name,'commercial.retainer_eligibility.issue')
     or exists(select 1 from invoice_draft_occupancies o where o.batch_id=b.id)
     or (select count(*) from invoice_draft_lines l where l.batch_id=b.id)<>new.expected_line_count then
    raise exception 'Cancellation and release must commit together.' using errcode='IDR03';
  end if;
 end if;
 if not exists(select 1 from audit_logs a where a.organization_id=b.organization_id and a.legal_entity_id=b.legal_entity_id and a.user_id=actor::text and a.active_role=role_name and a.module='Invoice Draft' and a.action=action_name and a.entity_id=new.id::text and a.operation_id=op and invoice_draft_lifecycle_audit_matches(a.old_value,a.new_value,expected,b,action_name)) then
    raise exception 'Invoice draft and audit must commit together.' using errcode='IDR03';
  end if;return null;
end $$;

create or replace function complete_service_unit_invoice_draft() returns trigger language plpgsql as $$
declare b invoice_draft_batches;actor uuid;role_name text;op text;action_name text;expected jsonb;begin
 if tg_table_name='invoice_draft_batches' then b=new;actor=new.preparer_user_id;role_name=new.preparer_role;op=new.operation_id;action_name='Create Draft';expected=jsonb_build_object('batchId',new.id);
  if not invoice_draft_owner_current(b)
     or not invoice_draft_actor_valid(b.organization_id,b.legal_entity_id,actor,role_name,'prepare')
     or not invoice_notice_actor_has(b.organization_id,b.legal_entity_id,actor,role_name,'commercial.service_units.issue') then
    raise exception 'Current owner and preparer are required.' using errcode='IDR03';
  end if;
 elsif tg_table_name='invoice_draft_lines' then select * into b from invoice_draft_batches where id=new.batch_id;actor=new.actor_id;role_name=new.active_role;op=new.operation_id;action_name='Acquire Item';expected=jsonb_build_object('batchId',new.batch_id,'lineId',new.id,'itemId',new.item_id);
  if not invoice_draft_owner_current(b)
     or not invoice_draft_actor_valid(b.organization_id,b.legal_entity_id,actor,role_name,'prepare')
     or not service_unit_invoice_item_current(b,new.item_id,actor,role_name)
     or not exists(select 1 from invoice_draft_occupancies o where o.item_id=new.item_id and o.item_version=new.item_version and o.batch_id=b.id and o.line_id=new.id) then
    raise exception 'Current service_unit source and unique occupancy must commit together.' using errcode='IDR03';
  end if;
 else select * into b from invoice_draft_batches where id=new.batch_id;actor=new.actor_id;role_name=new.active_role;op=new.operation_id;action_name='Cancel Draft';expected=jsonb_build_object('batchId',new.batch_id,'cancellationId',new.id);
  if not invoice_draft_actor_valid(b.organization_id,b.legal_entity_id,actor,role_name,'cancel')
     or not invoice_notice_actor_has(b.organization_id,b.legal_entity_id,actor,role_name,'commercial.service_units.issue')
     or exists(select 1 from invoice_draft_occupancies o where o.batch_id=b.id)
     or (select count(*) from invoice_draft_lines l where l.batch_id=b.id)<>new.expected_line_count then
    raise exception 'Cancellation and release must commit together.' using errcode='IDR03';
  end if;
 end if;
 if not exists(select 1 from audit_logs a where a.organization_id=b.organization_id and a.legal_entity_id=b.legal_entity_id and a.user_id=actor::text and a.active_role=role_name and a.module='Invoice Draft' and a.action=action_name and a.entity_id=new.id::text and a.operation_id=op and invoice_draft_lifecycle_audit_matches(a.old_value,a.new_value,expected,b,action_name)) then
    raise exception 'Invoice draft and audit must commit together.' using errcode='IDR03';
  end if;return null;
end $$;

create or replace function complete_service_period_invoice_draft() returns trigger language plpgsql as $$
declare b invoice_draft_batches;actor uuid;role_name text;op text;action_name text;expected jsonb;begin
 if tg_table_name='invoice_draft_batches' then b=new;actor=new.preparer_user_id;role_name=new.preparer_role;op=new.operation_id;action_name='Create Draft';expected=jsonb_build_object('batchId',new.id);
  if not invoice_draft_owner_current(b)
     or not invoice_draft_actor_valid(b.organization_id,b.legal_entity_id,actor,role_name,'prepare')
     or not invoice_notice_actor_has(b.organization_id,b.legal_entity_id,actor,role_name,'commercial.service_periods.issue') then
    raise exception 'Current owner and preparer are required.' using errcode='IDR03';
  end if;
 elsif tg_table_name='invoice_draft_lines' then select * into b from invoice_draft_batches where id=new.batch_id;actor=new.actor_id;role_name=new.active_role;op=new.operation_id;action_name='Acquire Item';expected=jsonb_build_object('batchId',new.batch_id,'lineId',new.id,'itemId',new.item_id);
  if not invoice_draft_owner_current(b)
     or not invoice_draft_actor_valid(b.organization_id,b.legal_entity_id,actor,role_name,'prepare')
     or not service_period_invoice_item_current(b,new.item_id,actor,role_name)
     or not exists(select 1 from invoice_draft_occupancies o where o.item_id=new.item_id and o.item_version=new.item_version and o.batch_id=b.id and o.line_id=new.id) then
    raise exception 'Current service_period source and unique occupancy must commit together.' using errcode='IDR03';
  end if;
 else select * into b from invoice_draft_batches where id=new.batch_id;actor=new.actor_id;role_name=new.active_role;op=new.operation_id;action_name='Cancel Draft';expected=jsonb_build_object('batchId',new.batch_id,'cancellationId',new.id);
  if not invoice_draft_actor_valid(b.organization_id,b.legal_entity_id,actor,role_name,'cancel')
     or not invoice_notice_actor_has(b.organization_id,b.legal_entity_id,actor,role_name,'commercial.service_periods.issue')
     or exists(select 1 from invoice_draft_occupancies o where o.batch_id=b.id)
     or (select count(*) from invoice_draft_lines l where l.batch_id=b.id)<>new.expected_line_count then
    raise exception 'Cancellation and release must commit together.' using errcode='IDR03';
  end if;
 end if;
 if not exists(select 1 from audit_logs a where a.organization_id=b.organization_id and a.legal_entity_id=b.legal_entity_id and a.user_id=actor::text and a.active_role=role_name and a.module='Invoice Draft' and a.action=action_name and a.entity_id=new.id::text and a.operation_id=op and invoice_draft_lifecycle_audit_matches(a.old_value,a.new_value,expected,b,action_name)) then
    raise exception 'Invoice draft and audit must commit together.' using errcode='IDR03';
  end if;return null;
end $$;
