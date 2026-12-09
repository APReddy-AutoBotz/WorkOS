-- A pending work stage keeps its policy, deadline, source and earlier decisions.
create table work_approval_reassignments (
  id uuid primary key,
  instance_id uuid not null references work_approval_instances(id),
  stage integer not null check(stage between 0 and 9),
  prior_id uuid references work_approval_reassignments(id),
  previous_reviewer_id uuid not null references users(id),
  reviewer_id uuid not null references users(id),
  reviewer_role text not null,
  actor_id uuid not null references users(id),
  active_role text not null check(active_role='Admin'),
  request_id uuid not null,
  source_token text not null check(source_token ~ '^[a-f0-9]{64}$'),
  reason text not null check(length(btrim(reason)) between 3 and 1000),
  operation_id text not null,
  created_at timestamptz not null default clock_timestamp(),
  check(previous_reviewer_id<>reviewer_id),
  unique(actor_id,request_id)
);
create index work_approval_reassignment_history on work_approval_reassignments(instance_id,stage,created_at desc,id desc);
create trigger immutable_work_approval_reassignments before update or delete on work_approval_reassignments
  for each row execute function reject_commercial_draft_rewrite();

alter table work_approval_recipients
  drop constraint work_approval_recipients_event_id_user_id_key,
  add column reassignment_id uuid unique references work_approval_reassignments(id),
  add column reassigned_at timestamptz,
  add constraint work_reassignment_recipient_date check((reassignment_id is null)=(reassigned_at is null));
create unique index work_approval_original_recipient
  on work_approval_recipients(event_id,user_id) where reassignment_id is null;

create function work_reassignment_at(approval_id uuid,stage_no integer,at_time timestamptz)
returns work_approval_reassignments language sql stable set search_path=pg_catalog,public,pg_temp as $$
  select r.* from work_approval_reassignments r
  where r.instance_id=approval_id and r.stage=stage_no and r.created_at<=at_time
  order by r.created_at desc,r.id desc limit 1
$$;

create function work_reassignment_reviewer_valid(approval_id uuid,reviewer uuid,held_role text)
returns boolean language sql stable set search_path=pg_catalog,public,pg_temp as $$
  select exists(select from work_approval_instances i
    where i.id=approval_id and reviewer<>i.requester_user_id
      and canonical_delegation_instance_account(reviewer,held_role,'Work',i.id) is true
      and not exists(select from users where id=reviewer and i.employee_id in(employee_record_id,employee_id)))
$$;

create trigger a00_lock_work_reassignment_lifecycle before insert on work_approval_reassignments
  for each row execute function lock_work_approval_parent_lifecycle();

create function guard_work_approval_reassignment() returns trigger language plpgsql set search_path=pg_catalog,public,pg_temp as $$
declare
  i work_approval_instances;
  prior work_approval_reassignments;
  p work_approval_policy_versions;
  source work_submission_evidence;
  header timesheets;
  n integer;
  rejected boolean;
  frequency text;
  actor uuid;
  ctx jsonb:=nullif(current_setting('workos.work_approval_context',true),'')::jsonb;
begin
  select * into strict i from work_approval_instances where id=new.instance_id for update;
  perform lock_work_approval_write(i.id);
  for actor in select distinct u from unnest(array[new.actor_id,new.previous_reviewer_id,new.reviewer_id]) u order by u loop
    perform lock_commercial_candidate_identity(i.organization_id,i.legal_entity_id,actor,
      case when actor=new.actor_id then new.active_role else new.reviewer_role end);
  end loop;
  if new.active_role<>'Admin' or new.actor_id in(i.requester_user_id,new.reviewer_id,new.previous_reviewer_id)
    or exists(select from users where id=new.actor_id and i.employee_id in(employee_record_id,employee_id))
    or exists(select from unnest(array['permissions.manage','settings.manage','employees.view',
        'approvals.view','timesheets.approve','timesheets.submit']) permission
      where invoice_notice_actor_has(i.organization_id,i.legal_entity_id,new.actor_id,new.active_role,permission) is not true)
    or invoice_historical_worker_visible(i.organization_id,i.legal_entity_id,i.employee_id,new.actor_id,new.active_role) is not true
    or ctx->>'instanceId' is distinct from i.id::text or ctx->>'actorId' is distinct from new.actor_id::text
    or ctx->>'operationId' is distinct from new.operation_id or ctx->>'activeRole' is distinct from new.active_role
    or ctx->>'organizationId' is distinct from i.organization_id or ctx->>'legalEntityId' is distinct from i.legal_entity_id then
    raise exception 'Current scoped independent work reassignment authority is required.' using errcode='WRA01';
  end if;
  select * into strict p from work_approval_policy_versions where id=i.policy_id;
  select * into prior from work_reassignment_at(i.id,new.stage,clock_timestamp());
  select count(*),coalesce(bool_or(decision='Rejected'),false) into n,rejected
    from work_approval_transitions where instance_id=i.id;
  select * into strict header from timesheets where id=i.timesheet_id for update;
  select * into strict source from work_submission_evidence where timesheet_id=header.id order by sequence desc limit 1;
  if n<>new.stage or n>=jsonb_array_length(p.definition->'stages') or rejected
    or exists(select from work_approval_withdrawals where instance_id=i.id)
    or header.status<>'Submitted' or i.submission_id<>source.id or i.source_token<>new.source_token
    or not exists(select from approval_records where entity_type='Timesheet' and entity_id=i.timesheet_id::text and status='Pending')
    or new.prior_id is distinct from prior.id
    or new.previous_reviewer_id is distinct from coalesce(prior.reviewer_id,(p.definition->'stages'->new.stage->>'userId')::uuid)
    or new.reviewer_role is distinct from p.definition->'stages'->new.stage->>'role'
    or work_reassignment_reviewer_valid(i.id,new.previous_reviewer_id,new.reviewer_role) is true
    or work_reassignment_reviewer_valid(i.id,new.reviewer_id,new.reviewer_role) is not true
    or exists(select from jsonb_array_elements(p.definition->'stages') with ordinality named(item,ordinal)
      where named.ordinal<>new.stage+1 and named.item->>'userId'=new.reviewer_id::text)
    or exists(select from work_approval_transitions d where d.instance_id=i.id and d.actor_id=new.reviewer_id) then
    raise exception 'Current stage, source and replacement reviewer are required.' using errcode='WRA02';
  end if;
  foreach frequency in array array['Fiscal','Monthly','Weekly'] loop
    if not pg_try_advisory_xact_lock_shared(hashtext('reporting-period:'||i.organization_id||':'||i.legal_entity_id||':'||frequency)) then
      raise exception 'Reporting periods are being updated.' using errcode='40001';
    end if;
  end loop;
  if exists(
    with dates as (
      select header.week_ending as work_date union select (entry->>'workDate')::date from jsonb_array_elements(source.entries) entry
    ), periods as materialized (
      select d.work_date,p0.frequency,p0.status from dates d join reporting_periods p0
        on p0.organization_id=i.organization_id and p0.legal_entity_id=i.legal_entity_id and d.work_date between p0.starts_on and p0.ends_on
      order by p0.id for share of p0
    )
    select from dates d where (select count(*) from periods p0 where p0.work_date=d.work_date and p0.frequency='Weekly')<>1
      or exists(select from periods p0 where p0.work_date=d.work_date group by p0.frequency
        having count(*)>1 or bool_or(p0.status not in ('Open','Submission Closed')))
  ) then
    raise exception 'Reporting periods must still allow the pending decision.' using errcode='WRA02';
  end if;
  new.created_at:=clock_timestamp();
  return new;
end $$;
create trigger guard_work_approval_reassignment before insert on work_approval_reassignments
  for each row execute function guard_work_approval_reassignment();

create function guard_work_reassignment_recipient() returns trigger language plpgsql set search_path=pg_catalog,public,pg_temp as $$
begin
  if new.reassignment_id is null then return new; end if;
  if not exists(select from work_approval_reassignments r join work_approval_events e
    on e.instance_id=r.instance_id and e.stage=r.stage and e.transition_sequence=r.stage and e.event_key='approval.action_required'
    where r.id=new.reassignment_id and r.xmin=pg_current_xact_id()::xid
      and e.id=new.event_id and r.reviewer_id=new.user_id and new.reassigned_at=r.created_at and new.in_app
      and new.reasons=array['current_stage_approver'] and new.channel_decision='Required') then
    raise exception 'The replacement handoff must match the current reassignment.' using errcode='WRA03';
  end if;
  return new;
end $$;
create trigger guard_work_reassignment_recipient before insert on work_approval_recipients
  for each row execute function guard_work_reassignment_recipient();

create function complete_work_approval_reassignment() returns trigger language plpgsql set search_path=pg_catalog,public,pg_temp as $$
declare i work_approval_instances;
begin
  select * into strict i from work_approval_instances where id=new.instance_id;
  if not exists(select from work_approval_recipients recipient join audit_logs a
    on a.organization_id=i.organization_id and a.legal_entity_id=i.legal_entity_id
      and a.user_id=new.actor_id::text and a.active_role=new.active_role and a.operation_id=new.operation_id and a.source='Web'
      and a.module='Approvals' and a.action='Reassign Work Approval Stage' and a.entity_type='WorkApprovalInstance'
      and a.entity_id=i.id::text and a.reason=new.reason
    where recipient.reassignment_id=new.id
      and a.old_value=jsonb_build_object('stage',new.stage,'reviewerId',new.previous_reviewer_id,
        'reviewerRole',new.reviewer_role,'reassignmentId',new.prior_id,'sourceToken',i.source_token)
      and a.new_value=jsonb_build_object('stage',new.stage,'reviewerId',new.reviewer_id,
        'reviewerRole',new.reviewer_role,'reassignmentId',new.id,'sourceToken',i.source_token,'recipientId',recipient.id)) then
    raise exception 'Reassignment requires its matching audit and in-app handoff.' using errcode='WRA03';
  end if;
  return null;
end $$;
create constraint trigger complete_work_approval_reassignment after insert on work_approval_reassignments
  deferrable initially deferred for each row execute function complete_work_approval_reassignment();

create or replace function canonical_delegation_eligible(b canonical_delegation_bindings,at_time timestamptz)
returns boolean language plpgsql stable as $$
declare d canonical_delegations;s record;
begin
 if b.origin='Work' and (work_reassignment_at(b.instance_id,b.stage,at_time)).id is not null then return false; end if;
 select * into d from canonical_delegations where id=b.delegation_id;
 select * into s from canonical_delegation_source(b.origin,b.instance_id);
 return coalesce(d.delegator_user_id::text=s.stages->b.stage->>'userId' and d.definition->>'role'=s.stages->b.stage->>'role'
   and at_time>=(d.definition->>'startsAt')::timestamptz and at_time<(d.definition->>'endsAt')::timestamptz
   and not exists(select from canonical_delegation_revocations where delegation_id=d.id and created_at<=at_time)
   and canonical_delegation_instance_account(d.delegator_user_id,d.definition->>'role',b.origin,b.instance_id)
   and canonical_delegation_instance_account((d.definition->>'delegateUserId')::uuid,d.definition->>'role',b.origin,b.instance_id)
   and (d.definition->>'delegateUserId')::uuid<>s.requester and not exists(select from users where id=(d.definition->>'delegateUserId')::uuid
     and (employee_record_id=s.worker or employee_id=s.worker)),false);
end $$;

create or replace function canonical_stage_actor(k text,iid uuid,stage_arg integer,named uuid,actor uuid,role_arg text)
returns boolean language sql stable as $$
  select actor=case when k='Work' then coalesce((work_reassignment_at(iid,stage_arg,clock_timestamp())).reviewer_id,named) else named end
    or exists(select from canonical_delegation_bindings b join canonical_delegations d on d.id=b.delegation_id
      where b.origin=k and b.instance_id=iid and b.stage=stage_arg and d.delegator_user_id=named
        and d.definition->>'delegateUserId'=actor::text and d.definition->>'role'=role_arg
        and canonical_delegation_eligible(b,clock_timestamp()))
$$;

create or replace function retain_canonical_delegate_decision() returns trigger language plpgsql as $$
declare k text;s record;b canonical_delegation_bindings;named uuid;
begin
  k=case when tg_table_name='work_approval_transitions' then 'Work'
    when tg_table_name='leave_approval_transitions' then 'Leave'
    else (select case when operation_kind='Creation' then 'Creation' else 'Material' end
      from assignment_approval_instances where id=new.instance_id) end;
  select * into s from canonical_delegation_source(k,new.instance_id);
  named:=(s.stages->new.stage->>'userId')::uuid;
  if k='Work' then
    named:=coalesce((work_reassignment_at(new.instance_id,new.stage,new.created_at)).reviewer_id,named);
  end if;
  if new.actor_id<>named then
    select b0.* into b from canonical_delegation_bindings b0 join canonical_delegations d on d.id=b0.delegation_id
    where b0.origin=k and b0.instance_id=new.instance_id and b0.stage=new.stage
      and d.definition->>'delegateUserId'=new.actor_id::text and canonical_delegation_eligible(b0,clock_timestamp());
    if b.id is null then
      raise exception 'Retained current actual delegate binding required.' using errcode='CDG03';
    end if;
    insert into canonical_delegation_decisions values(k,new.id,b.id,new.actor_id,clock_timestamp());
  end if;
  return null;
end $$;

create or replace view work_approval_timed_stages as
select i.organization_id,i.legal_entity_id,i.id as instance_id,a.stage,i.policy_id,
       coalesce((work_reassignment_at(i.id,a.stage,clock_timestamp())).reviewer_id,
         (p.definition->'stages'->a.stage->>'userId')::uuid) as approver_id,
       (p.definition->>'escalationUserId')::uuid as escalation_id,
       coalesce(started.created_at,i.created_at) +
         make_interval(mins=>(p.definition->>'stageDueMinutes')::numeric::integer) as due_at,
       ended.created_at as decided_at
from work_approval_instances i
join work_approval_policy_versions p on p.id=i.policy_id
join work_approval_events a on a.instance_id=i.id and a.event_key='approval.action_required'
left join work_approval_transitions started on started.instance_id=i.id and started.sequence=a.stage
left join work_approval_transitions ended on ended.instance_id=i.id and ended.sequence=a.stage+1
where p.definition ? 'stageDueMinutes';

create or replace view work_approval_reminder_candidates as
select r.id as recipient_id,i.id as instance_id,s.stage,s.due_at,
       s.due_at - make_interval(mins=>(p.definition->>'reminderLeadMinutes')::numeric::integer) as remind_at
from work_approval_timed_stages s
join work_approval_instances i on i.id=s.instance_id
join work_approval_policy_versions p on p.id=s.policy_id
join work_approval_events ev on ev.instance_id=s.instance_id and ev.stage=s.stage and ev.event_key='approval.action_required'
join work_approval_recipients r on r.event_id=ev.id and r.in_app
  and r.reassignment_id is not distinct from (work_reassignment_at(i.id,s.stage,clock_timestamp())).id
  and canonical_stage_actor('Work',i.id,s.stage,s.approver_id,r.user_id,p.definition->'stages'->s.stage->>'role')
join timesheets t on t.id=i.timesheet_id and t.organization_id=i.organization_id and t.legal_entity_id=i.legal_entity_id
join users approver on approver.id=r.user_id
left join employees actor on actor.id=approver.employee_record_id
join employees worker on worker.id=i.employee_id
where s.decided_at is null and p.definition ? 'reminderLeadMinutes' and t.status='Submitted'
  and i.submission_id=(select latest.id from work_submission_evidence latest where latest.timesheet_id=t.id
    and latest.organization_id=i.organization_id and latest.legal_entity_id=i.legal_entity_id order by latest.sequence desc limit 1)
  and r.user_id<>i.requester_user_id and worker.id is distinct from actor.id and worker.id is distinct from actor.employee_id
  and (p.definition->'stages'->s.stage->>'role'<>'TeamLead' or worker.reporting_manager_id in (actor.id,actor.employee_id))
  and (p.definition->'stages'->s.stage->>'role'<>'ProjectManager' or exists(select from timesheet_entries entry
    join projects project on project.id=entry.project_id and project.organization_id=i.organization_id and project.legal_entity_id=i.legal_entity_id
    where entry.timesheet_id=t.id and project.manager_id in (actor.id,actor.employee_id)))
  and not exists (select from unnest(array['timesheets.approve','timesheets.submit','projects.view','approvals.view','employees.view','notifications.view']) permission
    where invoice_notice_actor_has(i.organization_id,i.legal_entity_id,r.user_id,p.definition->'stages'->s.stage->>'role',permission) is not true)
  and invoice_historical_worker_visible(i.organization_id,i.legal_entity_id,i.employee_id,r.user_id,p.definition->'stages'->s.stage->>'role');

-- A reassignment must not redirect a previously recorded overdue receipt.
create or replace view work_approval_overdue_inbox as
select s.organization_id,s.legal_entity_id,i.employee_id,i.timesheet_id,i.submission_id,
       a.instance_id,a.stage,a.template_id,a.locale,a.title,a.body,a.created_at,r.*
from work_approval_overdue_attempts a join work_approval_timed_stages s using(instance_id,stage)
join work_approval_instances i on i.id=a.instance_id
join work_approval_policy_versions p on p.id=i.policy_id
left join canonical_delegation_bindings b on b.id=a.delegation_binding_id
left join canonical_delegations d on d.id=b.delegation_id
cross join lateral (select coalesce((work_reassignment_at(i.id,a.stage,a.created_at)).reviewer_id,
  (p.definition->'stages'->a.stage->>'userId')::uuid) as approver_id) historical
cross join lateral (values
  (a.approver_receipt,historical.approver_id,case when historical.approver_id=s.escalation_id
    then array['current_stage_approver','escalation_target'] else array['current_stage_approver'] end),
  (a.escalation_receipt,s.escalation_id,case when d.definition->>'delegateUserId'=s.escalation_id::text
    then array['current_stage_approver','escalation_target'] else array['escalation_target'] end),
  (a.delegate_receipt,(d.definition->>'delegateUserId')::uuid,array['current_stage_approver'])
) r(id,user_id,reasons)
where a.failure is null and r.id is not null;
