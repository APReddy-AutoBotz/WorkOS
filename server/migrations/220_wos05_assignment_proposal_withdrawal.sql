-- Close the reviewed proposal while preserving the assignment and its history.
create table assignment_approval_withdrawals (
  id uuid primary key,
  instance_id uuid not null unique references assignment_approval_instances(id),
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
create trigger immutable_assignment_approval_withdrawals before update or delete on assignment_approval_withdrawals
  for each row execute function reject_commercial_draft_rewrite();

-- A write to this narrow row serializes both commands even with overlapping repeatable-read snapshots.
create table assignment_approval_write_locks (
  instance_id uuid primary key references assignment_approval_instances(id)
);
create function lock_assignment_approval_write(proposal_id uuid) returns void language sql volatile as $$
  insert into assignment_approval_write_locks(instance_id) values(proposal_id)
  on conflict(instance_id) do update set instance_id=excluded.instance_id
$$;
create function guard_assignment_transition_after_withdrawal() returns trigger language plpgsql as $$
begin
  perform lock_assignment_approval_write(new.instance_id);
  if exists(select from assignment_approval_withdrawals where instance_id=new.instance_id) then
    raise exception 'Withdrawn assignment proposals cannot be decided.' using errcode='ASA03';
  end if;
  return new;
end
$$;
create trigger guard_assignment_transition_after_withdrawal before insert on assignment_approval_transitions
  for each row execute function guard_assignment_transition_after_withdrawal();

create function guard_assignment_withdrawal() returns trigger language plpgsql as $$
declare
  proposal assignment_approval_instances;
  context jsonb := nullif(current_setting('workos.assignment_approval_context',true),'')::jsonb;
  decision_count integer;
  stage_count integer;
  rejected boolean;
begin
  select * into strict proposal from assignment_approval_instances where id=new.instance_id;
  perform lock_assignment_approval_write(proposal.id);
  perform u.id from users u where u.id=new.actor_id and u.status='Active' for share;
  if not found or not exists(
       select from user_roles ur join roles r on r.id=ur.role_id
       join user_organization_scopes s on s.user_id=ur.user_id
       where ur.user_id=new.actor_id and r.name=new.active_role
         and (s.organization_id,s.legal_entity_id)=(proposal.organization_id,proposal.legal_entity_id) and s.active
     ) or new.actor_id<>proposal.requester_user_id or new.active_role<>proposal.active_role
     or new.source_token<>proposal.source_token
     or context->>'actorId' is distinct from new.actor_id::text
     or context->>'activeRole' is distinct from new.active_role
     or context->>'instanceId' is distinct from proposal.id::text
     or context->>'operationId' is distinct from new.operation_id
     or context->>'organizationId' is distinct from proposal.organization_id
     or context->>'legalEntityId' is distinct from proposal.legal_entity_id then
    raise exception 'Assignment withdrawal requires its current scoped requester.' using errcode='ASA03';
  end if;
  select count(*),coalesce(bool_or(decision='Rejected'),false) into decision_count,rejected
    from assignment_approval_transitions where instance_id=proposal.id;
  select jsonb_array_length(definition->'stages') into strict stage_count
    from assignment_approval_policies where id=proposal.policy_id;
  if rejected or decision_count>=stage_count or decision_count<>new.stage_sequence
     or not exists(select from approval_records where entity_type='AssignmentProposal'
       and entity_id=proposal.id::text and status='Pending') then
    raise exception 'Only the inspected pending assignment stage can be withdrawn.' using errcode='ASA03';
  end if;
  return new;
end
$$;
create trigger guard_assignment_withdrawal before insert on assignment_approval_withdrawals
  for each row execute function guard_assignment_withdrawal();

create or replace function guard_assignment_compatibility_decision() returns trigger language plpgsql as $$
declare
  ctx jsonb;
  i assignment_approval_instances;
  t assignment_approval_transitions;
  p assignment_approval_policies;
begin
  if old.entity_type<>'AssignmentProposal' then
    if tg_op='DELETE' then return old; end if;
    return new;
  end if;
  if tg_op='DELETE' then raise exception 'Retain governed compatibility evidence.' using errcode='ASA03'; end if;
  select * into i from assignment_approval_instances where id::text=old.entity_id;
  begin ctx=nullif(current_setting('workos.assignment_approval_context',true),'')::jsonb;
  exception when others then ctx=null;
  end;
  if exists(select from assignment_approval_withdrawals w where w.instance_id=i.id) then
    if old.status='Pending' and new.status='Cancelled'
       and (to_jsonb(old)-'status'-'updated_at')=(to_jsonb(new)-'status'-'updated_at')
       and ctx->>'instanceId'=i.id::text
       and exists(select from assignment_approval_withdrawals w where w.instance_id=i.id
         and w.operation_id=ctx->>'operationId' and w.actor_id::text=ctx->>'actorId'
         and w.active_role=ctx->>'activeRole') then
      return new;
    end if;
    raise exception 'Keep the withdrawn assignment compatibility record.' using errcode='ASA03';
  end if;
  select * into t from assignment_approval_transitions where instance_id=i.id order by sequence desc limit 1;
  select * into p from assignment_approval_policies where id=i.policy_id;
  if i.id is null or ctx->>'instanceId' is distinct from i.id::text or ctx->>'actorId' is distinct from t.actor_id::text
     or new.status is distinct from(case when t.decision='Rejected' then 'Rejected'
       when t.sequence=jsonb_array_length(p.definition->'stages') then 'Approved' else 'Pending' end) then
    raise exception 'Use the exact governed assignment stage command.' using errcode='ASA03';
  end if;
  return new;
end
$$;

create function validate_assignment_withdrawal_commit() returns trigger language plpgsql as $$
declare
  proposal assignment_approval_instances;
  before_state jsonb := jsonb_build_object('status','Pending','sequence',new.stage_sequence,'currentStage',new.stage_sequence);
  after_state jsonb := jsonb_build_object('status','Cancelled','sequence',new.stage_sequence,'currentStage',null);
begin
  select * into strict proposal from assignment_approval_instances where id=new.instance_id;
  if not exists(select from approval_records where entity_type='AssignmentProposal'
       and entity_id=proposal.id::text and status='Cancelled')
     or not exists(select from audit_logs a where a.user_id=new.actor_id::text and a.active_role=new.active_role and a.source='Web'
       and (a.organization_id,a.legal_entity_id)=(proposal.organization_id,proposal.legal_entity_id)
       and a.module='Approvals' and a.action='Withdraw Assignment Proposal' and a.entity_type='AssignmentProposal'
       and a.entity_id=proposal.id::text and a.operation_id=new.operation_id and a.reason=new.reason
       and a.old_value=before_state and a.new_value=(after_state ||
         jsonb_build_object('withdrawalId',new.id,'sourceToken',proposal.source_token))) then
    raise exception 'Assignment withdrawal must commit with its status and matching audit.' using errcode='ASA04';
  end if;
  return null;
end
$$;
create constraint trigger validate_assignment_withdrawal_commit after insert on assignment_approval_withdrawals
  deferrable initially deferred for each row execute function validate_assignment_withdrawal_commit();

create or replace view assignment_leave_open_stage_clocks as
with pending as (
  select case when i.operation_kind='Creation' then 'Creation' else 'Material' end as kind,
    i.id as instance_id,i.organization_id,i.legal_entity_id,i.employee_id,i.requester_user_id,
    null::text as request_id,p.definition,e.stage,e.id as event_id,coalesce(t.created_at,i.created_at) as opened_at
  from assignment_approval_instances i
  join assignment_approval_policies p on p.id=i.policy_id
  join assignment_approval_events e on e.instance_id=i.id and e.event_key='approval.action_required'
  left join assignment_approval_transitions t on t.instance_id=i.id and t.sequence=e.stage and t.decision='Approved'
  left join project_allocations a on a.id=i.assignment_id
  left join lateral (select v.id,v.source_revision from assignment_versions v where v.assignment_id=i.assignment_id
    and v.organization_id=i.organization_id and v.legal_entity_id=i.legal_entity_id order by v.sequence desc limit 1) latest on true
  where p.definition ? 'stageDueMinutes' and (e.stage=0 or t.id is not null)
    and not exists (select from assignment_approval_withdrawals w where w.instance_id=i.id)
    and not exists (select from assignment_approval_transitions n where n.instance_id=i.id and n.stage=e.stage)
    and (case when i.operation_kind='Creation' then a.id is null and latest.id is null
         else a.organization_id=i.organization_id and a.legal_entity_id=i.legal_entity_id and a.employee_id=i.employee_id
           and a.project_id=i.project_id and resource_assignment_revision(a)=i.source_revision
           and latest.id is not distinct from i.source_version_id and (latest.id is null or latest.source_revision=i.source_revision) end)
  union all
  select 'Leave',i.id,i.organization_id,i.legal_entity_id,i.employee_id,i.requester_user_id,
    i.request_id,p.definition,e.stage,e.id,coalesce(t.created_at,i.created_at)
  from leave_approval_instances i
  join leave_approval_policies p on p.id=i.policy_id
  join leave_approval_events e on e.instance_id=i.id and e.event_key='approval.action_required'
  left join leave_approval_transitions t on t.instance_id=i.id and t.sequence=e.stage and t.decision='Approved'
  where p.definition ? 'stageDueMinutes' and leave_approval_current(i.id) and (e.stage=0 or t.id is not null)
    and not exists (select from leave_approval_transitions n where n.instance_id=i.id and n.stage=e.stage)
)
select pending.*, case when kind='Leave' then 'Leave' else 'Assignment' end as origin,
  opened_at + interval '1 minute' * (definition->>'stageDueMinutes')::integer as due_at
from pending;

create or replace view assignment_leave_overdue_pending as
select s.breach_id,s.organization_id,s.legal_entity_id,s.due_at
from assignment_leave_overdue_sources s left join lateral (
 select a.created_at,a.attempt,a.failure from assignment_leave_overdue_attempts a
 where a.breach_id=s.breach_id order by attempt desc limit 1
) last on true where not (s.kind in ('Creation','Material') and exists (select from assignment_approval_withdrawals w where w.instance_id=s.instance_id))
  and (last.attempt is null or (last.failure is not null and
 last.created_at+interval '1 minute'*power(2,least(last.attempt-1,6))<=now()));
