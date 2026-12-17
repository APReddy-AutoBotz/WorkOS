-- The original decision history remains append-only. Withdrawal closes only the inspected pending review.
create table commercial_review_withdrawals (
  draft_id uuid primary key references budget_approval_drafts(id),
  id uuid not null unique,
  actor_id uuid not null references users(id),
  active_role text not null,
  request_id uuid not null,
  stage integer not null check(stage between 0 and 9),
  reason text not null check(length(btrim(reason)) between 3 and 1000),
  operation_id text not null,
  created_at timestamptz not null default clock_timestamp(),
  unique(actor_id,request_id)
);
create trigger immutable_commercial_review_withdrawals before update or delete on commercial_review_withdrawals
  for each row execute function reject_commercial_draft_rewrite();

create function commercial_review_withdrawal_actor_valid(p budget_approval_policies, actor uuid, held_role text)
returns boolean language sql stable set search_path=pg_catalog,public,pg_temp as $$
  select p.entity_type in ('Engagement','Project','PurchaseOrder','ContractTerms','TmValuationPolicy')
     and budget_approval_actor_valid(p.organization_id,p.legal_entity_id,actor,held_role,
    case p.entity_type
      when 'TmValuationPolicy' then array['commercial.contracts.view','commercial.contracts.manage','notifications.view',
        'commercial.tm_valuation.create','commercial.tm_valuation.view','commercial.rate_candidates.view',
        'commercial.cost_candidates.view','employees.view']
      when 'PurchaseOrder' then array['commercial.contracts.view','commercial.contracts.manage','notifications.view']
      when 'ContractTerms' then array['commercial.contracts.view','commercial.contracts.manage','notifications.view']
      when 'Project' then array['commercial.contracts.view','commercial.amendments.manage','commercial.lifecycle.manage','notifications.view']
      when 'Engagement' then array['commercial.contracts.view','commercial.amendments.manage','commercial.lifecycle.manage','notifications.view']
    end)
$$;

-- The write lock changes a row version so a concurrent repeatable-read writer
-- cannot continue with a stage snapshot from before a withdrawal or decision.
create table commercial_review_write_locks (draft_id uuid primary key references budget_approval_drafts(id));
create function lock_commercial_review_write(draft uuid) returns void language sql volatile as $$
  insert into commercial_review_write_locks(draft_id) values(draft)
  on conflict(draft_id) do update set draft_id=excluded.draft_id
$$;
create function guard_commercial_review_stage_after_withdrawal() returns trigger language plpgsql as $$
declare p budget_approval_policies;
begin
  select policy.* into p from budget_approval_drafts d join budget_approval_policies policy on policy.id=d.policy_id
    where d.id=new.draft_id;
  if not found then return new; end if;
  if not pg_try_advisory_xact_lock(hashtextextended('commercial-lifecycle:'||p.organization_id||':'||p.legal_entity_id,0)) then
    raise exception 'Commercial lifecycle evidence is being checked.' using errcode='40001';
  end if;
  perform lock_commercial_review_write(new.draft_id);
  if exists(select from commercial_review_withdrawals where draft_id=new.draft_id) then
    raise exception 'Withdrawn commercial reviews cannot receive decisions.' using errcode='BAP02';
  end if;
  return new;
end $$;
create trigger a00_guard_commercial_review_stage_after_withdrawal before insert on budget_approval_transitions
  for each row execute function guard_commercial_review_stage_after_withdrawal();

create function guard_commercial_review_withdrawal() returns trigger language plpgsql as $$
declare
  d budget_approval_drafts;
  p budget_approval_policies;
  latest budget_approval_transitions;
  ctx jsonb := nullif(current_setting('workos.budget_approval_transition_context',true),'')::jsonb;
begin
  select * into strict d from budget_approval_drafts where id=new.draft_id;
  select * into strict p from budget_approval_policies where id=d.policy_id;
  if not pg_try_advisory_xact_lock(hashtextextended('commercial-lifecycle:'||p.organization_id||':'||p.legal_entity_id,0)) then
    raise exception 'Commercial lifecycle evidence is being checked.' using errcode='40001';
  end if;
  perform lock_commercial_review_write(d.id);
  perform lock_commercial_candidate_identity(p.organization_id,p.legal_entity_id,new.actor_id,new.active_role);
  if (ctx->>'draftId',ctx->>'operationId',ctx->>'actorId',ctx->>'role') is distinct from
       (d.id::text,new.operation_id,new.actor_id::text,new.active_role)
    or (new.actor_id,new.active_role) is distinct from (d.proposer_id,d.proposer_role)
    or commercial_review_withdrawal_actor_valid(p,new.actor_id,new.active_role) is not true then
    raise exception 'Current original proposer and role are required.' using errcode='BAP01';
  end if;
  select * into latest from budget_approval_transitions where draft_id=d.id order by sequence desc limit 1;
  if latest.sequence is distinct from new.stage or latest.outcome not in ('Submitted','Approved')
    or latest.sequence>=jsonb_array_length(p.stages)
    or exists(select from commercial_amendments where budget_approval_id=d.id)
    or exists(select from commercial_purchase_order_releases where release_review_id=d.id)
    or exists(select from commercial_contract_versions where term_review_id=d.id)
    or exists(select from commercial_tm_policy_versions where policy_review_id=d.id) then
    raise exception 'Withdraw only the inspected pending commercial review.' using errcode='BAP02';
  end if;
  return new;
end $$;
create trigger guard_commercial_review_withdrawal before insert on commercial_review_withdrawals
  for each row execute function guard_commercial_review_withdrawal();

create function validate_commercial_review_withdrawal_audit() returns trigger language plpgsql as $$
declare
  d budget_approval_drafts;
  p budget_approval_policies;
  evidence jsonb;
begin
  select * into strict d from budget_approval_drafts where id=new.draft_id;
  select * into strict p from budget_approval_policies where id=d.policy_id;
  evidence:=jsonb_build_object('sourceType',p.entity_type,'sourceId',p.entity_id,'policyId',p.id,'termsWitness',d.witness);
  if not exists(select from audit_logs a where (a.organization_id,a.legal_entity_id)=(p.organization_id,p.legal_entity_id)
    and a.user_id=new.actor_id::text and a.active_role=new.active_role and a.source='Web'
    and a.entity_id=d.id::text and a.entity_type='Commercial Review' and a.module='Commercial Approvals'
    and a.action='Withdraw Commercial Review' and a.operation_id=new.operation_id and a.reason='See the protected review record.'
    and a.old_value=evidence||jsonb_build_object('status','Pending','stage',new.stage)
    and a.new_value=evidence||jsonb_build_object('status','Withdrawn','stage',null,'withdrawalId',new.id,'requestId',new.request_id)) then
    raise exception 'Commercial review withdrawal requires matching audit evidence.' using errcode='BAP03';
  end if;
  return null;
end $$;
create constraint trigger validate_commercial_review_withdrawal_audit after insert on commercial_review_withdrawals
  deferrable initially deferred for each row execute function validate_commercial_review_withdrawal_audit();

create or replace function commercial_review_stage_due_at(draft uuid, org text, legal text)
returns timestamptz language sql stable as $$
  select opened.created_at+make_interval(mins=>p.stage_due_minutes)
  from budget_approval_drafts d join budget_approval_policies p on p.id=d.policy_id
  join lateral (select sequence,outcome,created_at from budget_approval_transitions
    where draft_id=d.id order by sequence desc limit 1) opened on true
  where d.id=draft and (p.organization_id,p.legal_entity_id)=(org,legal)
    and p.stage_due_minutes is not null
    and p.id=budget_approval_current_policy(org,legal,p.entity_type,p.entity_id)
    and opened.outcome in ('Submitted','Approved') and opened.sequence<jsonb_array_length(p.stages)
    and not exists(select from commercial_review_withdrawals w where w.draft_id=d.id)
$$;

create or replace view commercial_review_stage_notice_clocks as
select d.id as draft_id,p.id as policy_id,p.organization_id,p.legal_entity_id,p.entity_type,p.entity_id,
  p.stage_notices,opened.sequence as stage,opened.operation_id as opened_operation_id,
  (p.stages->opened.sequence->>'userId')::uuid as approver_id,
  p.stages->opened.sequence->>'role' as approver_role,
  (p.stage_notices->'escalation'->>'userId')::uuid as escalation_id,
  p.stage_notices->'escalation'->>'role' as escalation_role,
  opened.created_at+make_interval(mins=>p.stage_due_minutes) as due_at,
  decision.created_at as decided_at,
  w.draft_id is null and decision.sequence is null
    and p.id=budget_approval_current_policy(p.organization_id,p.legal_entity_id,p.entity_type,p.entity_id) as is_open,
  w.draft_id is not null as withdrawn
from budget_approval_policies p
join budget_approval_drafts d on d.policy_id=p.id
join budget_approval_transitions opened on opened.draft_id=d.id and opened.outcome in ('Submitted','Approved')
  and opened.sequence<jsonb_array_length(p.stages)
left join budget_approval_transitions decision on decision.draft_id=d.id and decision.sequence=opened.sequence+1
left join commercial_review_withdrawals w on w.draft_id=d.id
where p.stage_notices is not null;

create function guard_withdrawn_commercial_review_notice() returns trigger language plpgsql as $$
declare proposal uuid;
begin
  if tg_table_name='commercial_review_stage_notice_events' then
    proposal:=new.draft_id;
  else
    select draft_id into strict proposal from commercial_review_stage_notice_events where id=new.event_id;
  end if;
  if exists(select from commercial_review_withdrawals where draft_id=proposal) then
    raise exception 'Withdrawn commercial reviews no longer open timed notices.' using errcode='BAP02';
  end if;
  return new;
end $$;
create trigger guard_withdrawn_commercial_review_notice_event before insert on commercial_review_stage_notice_events
  for each row execute function guard_withdrawn_commercial_review_notice();
create trigger guard_withdrawn_commercial_review_notice_attempt before insert on commercial_review_stage_notice_attempts
  for each row execute function guard_withdrawn_commercial_review_notice();

create or replace function commercial_review_delegated_pending_access(draft uuid, who uuid, held_role text)
returns boolean language sql stable set search_path=pg_catalog,public,pg_temp as $$
  select exists(select from budget_approval_drafts d join budget_approval_policies p on p.id=d.policy_id
    join lateral (select sequence,outcome from budget_approval_transitions where draft_id=d.id
      order by sequence desc limit 1) recent on true
    where d.id=draft and p.id=budget_approval_current_policy(p.organization_id,p.legal_entity_id,p.entity_type,p.entity_id)
      and recent.outcome in ('Submitted','Approved') and recent.sequence<jsonb_array_length(p.stages)
      and p.stages->recent.sequence->>'role'=held_role
      and who=commercial_review_stage_delegate(d.id,recent.sequence,statement_timestamp())
      and not exists(select from commercial_review_withdrawals w where w.draft_id=d.id))
$$;
