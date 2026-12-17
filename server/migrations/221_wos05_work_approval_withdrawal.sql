-- Preserve the submitted work and record requester withdrawal as a distinct outcome.
create table work_approval_withdrawals (
  id uuid primary key,
  instance_id uuid not null unique references work_approval_instances(id),
  actor_id uuid not null references users(id),
  active_role text not null,
  request_id uuid not null,
  source_token text not null check (source_token ~ '^[a-f0-9]{64}$'),
  stage_sequence integer not null check (stage_sequence between 0 and 9),
  reason text not null check (length(btrim(reason)) between 1 and 1000),
  operation_id text not null,
  created_at timestamptz not null default clock_timestamp(),
  unique (actor_id, request_id)
);
create trigger immutable_work_approval_withdrawals before update or delete on work_approval_withdrawals
  for each row execute function reject_commercial_draft_rewrite();

create table work_approval_write_locks (
  instance_id uuid primary key references work_approval_instances(id)
);
create function lock_work_approval_write(approval_id uuid) returns void language sql volatile as $$
  insert into work_approval_write_locks(instance_id) values(approval_id)
  on conflict(instance_id) do update set instance_id=excluded.instance_id
$$;

create function guard_work_decision_after_withdrawal() returns trigger language plpgsql as $$
begin
  perform lock_work_approval_write(new.instance_id);
  if exists(select from work_approval_withdrawals where instance_id=new.instance_id) then
    raise exception 'Withdrawn work submissions cannot be decided.' using errcode='WGA03';
  end if;
  return new;
end $$;
create trigger guard_work_decision_after_withdrawal before insert on work_approval_transitions
  for each row execute function guard_work_decision_after_withdrawal();

create trigger a00_lock_work_withdrawal_lifecycle before insert on work_approval_withdrawals
  for each row execute function lock_work_approval_parent_lifecycle();

create function guard_work_approval_withdrawal() returns trigger language plpgsql as $$
declare
  i work_approval_instances;
  s work_submission_evidence;
  sheet timesheets;
  ctx jsonb := nullif(current_setting('workos.work_approval_context',true),'')::jsonb;
  decisions integer;
  stages integer;
  rejected boolean;
  period_closed boolean;
begin
  select * into strict i from work_approval_instances where id=new.instance_id;
  perform lock_work_approval_write(i.id);
  select * into strict sheet from timesheets where id=i.timesheet_id for update;
  select * into strict s from work_submission_evidence where timesheet_id=sheet.id order by sequence desc limit 1;
  if i.submission_id<>s.id or i.requester_user_id<>new.actor_id or s.actor_id<>new.actor_id
    or s.active_role<>new.active_role or sheet.status<>'Submitted' or i.source_token<>new.source_token
    or ctx->>'instanceId' is distinct from i.id::text or ctx->>'actorId' is distinct from new.actor_id::text
    or ctx->>'activeRole' is distinct from new.active_role or ctx->>'operationId' is distinct from new.operation_id
    or ctx->>'organizationId' is distinct from i.organization_id or ctx->>'legalEntityId' is distinct from i.legal_entity_id
    or invoice_notice_actor_has(i.organization_id,i.legal_entity_id,new.actor_id,new.active_role,'timesheets.submit') is not true
    or invoice_historical_worker_visible(i.organization_id,i.legal_entity_id,i.employee_id,new.actor_id,new.active_role) is not true
    or not exists(select from approval_records where entity_type='Timesheet' and entity_id=sheet.id::text and status='Pending') then
    raise exception 'Current requester, role and submitted work are required.' using errcode='WGA04';
  end if;
  select count(*),coalesce(bool_or(decision='Rejected'),false) into decisions,rejected
    from work_approval_transitions where instance_id=i.id;
  select jsonb_array_length(definition->'stages') into strict stages from work_approval_policy_versions where id=i.policy_id;
  if rejected or decisions>=stages or decisions<>new.stage_sequence then
    raise exception 'Only the inspected pending work stage may be withdrawn.' using errcode='WGA04';
  end if;

  with dates as (
    select sheet.week_ending as day union select (entry->>'workDate')::date from jsonb_array_elements(s.entries) entry
  ), periods as materialized (
    select dates.day,p.frequency,p.status from dates join reporting_periods p
      on p.organization_id=i.organization_id and p.legal_entity_id=i.legal_entity_id
        and dates.day between p.starts_on and p.ends_on
    for share of p
  )
  select exists(select from dates d where (select count(*) from periods p where p.day=d.day and p.frequency='Weekly')<>1)
    or exists(select from periods group by day,frequency having count(*)>1 or bool_or(status<>'Open'))
    into period_closed;
  if period_closed then
    raise exception 'All applicable work periods must permit correction.' using errcode='WGA04';
  end if;
  return new;
end $$;
create trigger guard_work_approval_withdrawal before insert on work_approval_withdrawals
  for each row execute function guard_work_approval_withdrawal();

create or replace function require_governed_work_outcome() returns trigger language plpgsql as $$
declare
  i work_approval_instances;
  p work_approval_policy_versions;
  last work_approval_transitions;
  ctx jsonb;
begin
  if old.status<>'Submitted' or new.status not in ('Approved','Rejected') then return new; end if;
  select w.* into i from work_approval_instances w where w.timesheet_id=old.id and w.submission_id=(
    select id from work_submission_evidence where timesheet_id=old.id order by sequence desc limit 1);
  if i.id is null then return new; end if;
  begin ctx=nullif(current_setting('workos.work_approval_context',true),'')::jsonb;
  exception when others then ctx=null;
  end;
  if new.status='Rejected' and ctx->>'instanceId'=i.id::text and exists(
    select from work_approval_withdrawals w where w.instance_id=i.id and w.actor_id::text=ctx->>'actorId'
      and w.active_role=ctx->>'activeRole' and w.operation_id=ctx->>'operationId'
      and w.reason=new.rejection_reason
  ) then return new; end if;
  select * into p from work_approval_policy_versions where id=i.policy_id;
  select * into last from work_approval_transitions where instance_id=i.id order by sequence desc limit 1;
  if ctx->>'instanceId' is distinct from i.id::text or ctx->>'actorId' is distinct from last.actor_id::text
    or last.decision is distinct from new.status
    or (new.status='Approved' and last.sequence<>jsonb_array_length(p.definition->'stages')) then
    raise exception 'Use the exact governed current-stage work decision.' using errcode='WGA04';
  end if;
  return new;
end $$;

create function guard_governed_work_compatibility_withdrawal() returns trigger language plpgsql as $$
declare
  i work_approval_instances;
  ctx jsonb;
begin
  if old.entity_type<>'Timesheet' or old.status<>'Pending' or new.status<>'Cancelled' then return new; end if;
  select w.* into i from work_approval_instances w where w.timesheet_id::text=old.entity_id and w.submission_id=(
    select id from work_submission_evidence where timesheet_id=w.timesheet_id order by sequence desc limit 1);
  if i.id is null then return new; end if;
  ctx=nullif(current_setting('workos.work_approval_context',true),'')::jsonb;
  if not exists(select from work_approval_withdrawals w where w.instance_id=i.id and ctx->>'instanceId'=i.id::text
      and w.actor_id::text=ctx->>'actorId' and w.active_role=ctx->>'activeRole' and w.operation_id=ctx->>'operationId'
      and w.reason=new.comments)
    or new.due_at is not null or (to_jsonb(old)-'status'-'comments'-'due_at'-'updated_at')
      is distinct from (to_jsonb(new)-'status'-'comments'-'due_at'-'updated_at') then
    raise exception 'Use the governed requester withdrawal to cancel work review.' using errcode='WGA04';
  end if;
  return new;
end $$;
create trigger guard_governed_work_compatibility_withdrawal before update on approval_records
  for each row execute function guard_governed_work_compatibility_withdrawal();

create function validate_work_approval_withdrawal_commit() returns trigger language plpgsql as $$
declare i work_approval_instances;
begin
  select * into strict i from work_approval_instances where id=new.instance_id;
  if not exists(select from timesheets where id=i.timesheet_id and status='Rejected' and rejection_reason=new.reason)
    or not exists(select from approval_records where entity_type='Timesheet' and entity_id=i.timesheet_id::text
      and status='Cancelled' and comments=new.reason and due_at is null)
    or not exists(select from work_submission_decisions d where d.submission_id=i.submission_id and d.status='Cancelled'
      and d.actor_id=new.actor_id and d.active_role=new.active_role and d.reason=new.reason
      and d.operation_id=new.operation_id and d.source='Governed requester withdrawal')
    or not exists(select from audit_logs a where (a.organization_id,a.legal_entity_id)=(i.organization_id,i.legal_entity_id)
      and a.user_id=new.actor_id::text and a.active_role=new.active_role and a.source='Web'
      and a.module='Approvals' and a.action='Withdraw Work Approval' and a.entity_type='WorkApprovalInstance'
      and a.entity_id=i.id::text and a.operation_id=new.operation_id and a.reason=new.reason
      and a.old_value=jsonb_build_object('status','Pending','sequence',new.stage_sequence,'currentStage',new.stage_sequence)
      and a.new_value=jsonb_build_object('status','Cancelled','sequence',new.stage_sequence,'currentStage',null,
        'withdrawalId',new.id,'sourceToken',i.source_token,'submissionId',i.submission_id,'timesheetStatus','Rejected')) then
    raise exception 'Work withdrawal requires matching correction, cancellation and audit evidence.' using errcode='WGA05';
  end if;
  return null;
end $$;
create constraint trigger validate_work_approval_withdrawal_commit after insert on work_approval_withdrawals
  deferrable initially deferred for each row execute function validate_work_approval_withdrawal_commit();


-- Keep historical breach receipts readable while closing new delivery.
create function guard_work_overdue_after_withdrawal() returns trigger language plpgsql as $$
begin
  perform t.id from timesheets t join work_approval_instances i on i.timesheet_id=t.id
    where i.id=new.instance_id for share of t;
  if exists(select from work_approval_withdrawals where instance_id=new.instance_id) then
    raise exception 'Withdrawn work does not receive new overdue notices.' using errcode='WGA05';
  end if;
  return new;
end $$;
create trigger guard_work_overdue_detection_after_withdrawal before insert on work_approval_overdue_stages
  for each row execute function guard_work_overdue_after_withdrawal();
create trigger guard_work_overdue_delivery_after_withdrawal before insert on work_approval_overdue_attempts
  for each row execute function guard_work_overdue_after_withdrawal();
