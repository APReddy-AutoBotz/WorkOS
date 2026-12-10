create function valid_commercial_review_stage_notices(settings jsonb, duration integer) returns boolean
language plpgsql immutable set search_path=pg_catalog,public,pg_temp as $$
declare target jsonb := settings->'escalation'; template jsonb := settings->'overdueTemplate';
begin
  if settings is null then return true; end if;
  if duration is null or jsonb_typeof(settings) is distinct from 'object'
    or settings-array['locale','reminderLeadMinutes','escalation','overdueTemplate'] <> '{}'::jsonb
    or jsonb_typeof(settings->'locale') is distinct from 'string'
    or settings->>'locale' !~ '^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8}){0,4}$' then
    return false;
  end if;
  if target is not null and (jsonb_typeof(target) is distinct from 'object'
    or target-array['userId','role'] <> '{}'::jsonb
    or not (target ?& array['userId','role'])
    or jsonb_typeof(target->'userId') is distinct from 'string'
    or target->>'userId' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or jsonb_typeof(target->'role') is distinct from 'string'
    or length(target->>'role') not between 1 and 80 or btrim(target->>'role') <> target->>'role') then
    return false;
  end if;
  return valid_approval_stage_reminder(settings||jsonb_build_object('stageDueMinutes',duration))
    and valid_stage_overdue_message(settings||jsonb_build_object('stageDueMinutes',duration))
    and coalesce(template->>'subject','') !~ '[{][{](workerCode|decisionReason)[}][}]'
    and coalesce(template->>'body','') !~ '[{][{](workerCode|decisionReason)[}][}]';
end $$;

alter table budget_approval_policies add column stage_notices jsonb;
alter table budget_approval_policies add constraint commercial_review_stage_notices_valid
  check (valid_commercial_review_stage_notices(stage_notices,stage_due_minutes));
create index commercial_review_timed_notice_policies on budget_approval_policies(id)
  where stage_notices is not null;

create function commercial_review_notice_reader(org text, legal text, kind text, source text, who uuid, held_role text,
  must_decide boolean default false)
returns boolean language sql stable set search_path=pg_catalog,public,pg_temp as $$
  select budget_approval_actor_valid(org,legal,who,held_role,
    array['commercial.contracts.view','notifications.view'] ||
    case when kind='TmValuationPolicy' then array[
      'commercial.rate_candidates.view','commercial.cost_candidates.view','employees.view','commercial.tm_valuation.view']
      else array[]::text[] end ||
    case when must_decide then array['approvals.view',case kind
      when 'Engagement' then 'commercial.budget_approvals.decide'
      when 'Project' then 'commercial.budget_approvals.decide'
      when 'PurchaseOrder' then 'commercial.purchase_orders.release'
      when 'ContractTerms' then 'commercial.contract_term_reviews.decide'
      when 'TmValuationPolicy' then 'commercial.tm_policy_reviews.decide' end]
      else array[]::text[] end)
    and case kind
      when 'Engagement' then exists(select from commercial_engagements e
        where (e.organization_id,e.legal_entity_id,e.id)=(org,legal,source) and e.origin='manual')
      when 'Project' then exists(select from commercial_project_bindings b
        where (b.organization_id,b.legal_entity_id,b.project_id)=(org,legal,source))
      when 'PurchaseOrder' then exists(select from commercial_purchase_orders p
        where (p.organization_id,p.legal_entity_id,p.id)=(org,legal,source))
      when 'ContractTerms' then exists(select from commercial_contracts c
        where (c.organization_id,c.legal_entity_id,c.id)=(org,legal,source))
      when 'TmValuationPolicy' then exists(select from commercial_engagements e
        where (e.organization_id,e.legal_entity_id,e.id)=(org,legal,source) and e.model='time_and_materials'
          and e.origin='manual' and e.contract_id is not null)
      else false end
$$;

create view commercial_review_stage_notice_clocks as
select d.id as draft_id, p.id as policy_id, p.organization_id, p.legal_entity_id, p.entity_type, p.entity_id,
  p.stage_notices, opened.sequence as stage, opened.operation_id as opened_operation_id,
  (p.stages->opened.sequence->>'userId')::uuid as approver_id,
  p.stages->opened.sequence->>'role' as approver_role,
  (p.stage_notices->'escalation'->>'userId')::uuid as escalation_id,
  p.stage_notices->'escalation'->>'role' as escalation_role,
  opened.created_at+make_interval(mins=>p.stage_due_minutes) as due_at,
  decision.created_at as decided_at,
  decision.sequence is null and p.id=budget_approval_current_policy(p.organization_id,p.legal_entity_id,p.entity_type,p.entity_id) as is_open
from budget_approval_policies p
join budget_approval_drafts d on d.policy_id=p.id
join budget_approval_transitions opened on opened.draft_id=d.id and opened.outcome in ('Submitted','Approved')
  and opened.sequence<jsonb_array_length(p.stages)
left join budget_approval_transitions decision on decision.draft_id=d.id and decision.sequence=opened.sequence+1
where p.stage_notices is not null;

create function commercial_review_stage_notice_eligible(c commercial_review_stage_notice_clocks, kind text, observed_at timestamptz)
returns boolean language sql stable set search_path=pg_catalog,public,pg_temp as $$
  select case kind
    when 'Reminder' then c.is_open and c.stage_notices?'reminderLeadMinutes'
      and observed_at>=c.due_at-make_interval(mins=>(c.stage_notices->>'reminderLeadMinutes')::numeric::integer)
      and observed_at<c.due_at
    when 'Overdue' then observed_at>=c.due_at and (c.is_open or c.decided_at>=c.due_at)
    else false end
$$;

create table commercial_review_stage_notice_events (
  id uuid primary key default gen_random_uuid(),
  draft_id uuid not null,
  stage integer not null,
  kind text not null check (kind in ('Reminder','Overdue')),
  created_at timestamptz not null default clock_timestamp(),
  foreign key (draft_id,stage) references budget_approval_transitions(draft_id,sequence),
  unique (draft_id,stage,kind)
);

create table commercial_review_stage_notice_attempts (
  event_id uuid not null references commercial_review_stage_notice_events(id),
  attempt integer not null check (attempt>0),
  failure text check (failure in ('RECIPIENT_UNAVAILABLE','TEMPLATE_UNAVAILABLE')),
  created_at timestamptz not null default clock_timestamp(),
  primary key (event_id,attempt)
);

create unique index commercial_review_stage_notice_accept_once
  on commercial_review_stage_notice_attempts(event_id) where failure is null;

create table commercial_review_stage_notice_receipts (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null,
  attempt integer not null,
  user_id uuid not null references users(id),
  roles text[] not null check (cardinality(roles) between 1 and 2),
  reasons text[] not null check (cardinality(reasons) between 1 and 2),
  locale text not null,
  title text not null check (work_period_notice_units(title) between 1 and 1200),
  body text not null check (work_period_notice_units(body) between 1 and 12000),
  foreign key (event_id,attempt) references commercial_review_stage_notice_attempts(event_id,attempt),
  unique (event_id,user_id)
);

create index commercial_review_stage_receipt_recipient on commercial_review_stage_notice_receipts(user_id,id);

create table commercial_review_stage_notice_reads (
  recipient_id uuid primary key references commercial_review_stage_notice_receipts(id),
  user_id uuid not null references users(id),
  read_at timestamptz not null default clock_timestamp()
);

create function lock_commercial_review_stage_notice(draft uuid, stage_number integer)
returns commercial_review_stage_notice_clocks language plpgsql set search_path=pg_catalog,public,pg_temp as $$
declare stage_clock commercial_review_stage_notice_clocks;
begin
  select * into stage_clock from commercial_review_stage_notice_clocks where draft_id=draft and stage=stage_number;
  if not found then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended('commercial-lifecycle:'||stage_clock.organization_id||':'||stage_clock.legal_entity_id,0));
  select * into stage_clock from commercial_review_stage_notice_clocks where draft_id=draft and stage=stage_number;
  return stage_clock;
end $$;

create function commercial_review_stage_notice_recipient_valid(c commercial_review_stage_notice_clocks, who uuid, held_role text,
  must_decide boolean)
returns boolean language plpgsql set search_path=pg_catalog,public,pg_temp as $$
begin
  perform lock_commercial_candidate_identity(c.organization_id,c.legal_entity_id,who,held_role);
  if must_decide and exists(select from budget_approval_drafts d
    join users approver on approver.id=who
    join users author on author.id=d.proposer_id
    join users owner_account on owner_account.id=d.owner_id
    where d.id=c.draft_id and (who in (d.proposer_id,d.owner_id) or
      approver.employee_record_id in (author.employee_record_id,owner_account.employee_record_id))) then
    return false;
  end if;
  return commercial_review_notice_reader(c.organization_id,c.legal_entity_id,c.entity_type,c.entity_id,who,held_role,must_decide) is true;
exception when sqlstate 'CCA02' then return false;
end $$;

create function commercial_review_stage_notice_message(c commercial_review_stage_notice_clocks, kind text)
returns table(locale text,title text,body text) language sql stable set search_path=pg_catalog,public,pg_temp as $$
  select case when kind='Overdue' and c.stage_notices?'overdueTemplate' then c.stage_notices->>'locale' else 'en' end,
    render_stage_overdue_text(case when kind='Reminder' then 'Commercial review assigned'
      else coalesce(c.stage_notices->'overdueTemplate'->>'subject','Commercial approval overdue') end,
      '',c.entity_type||'/'||c.entity_id,c.stage+1),
    render_stage_overdue_text(case when kind='Reminder' then 'Review the current stage for {{sourceRef}} before its deadline.'
      else coalesce(c.stage_notices->'overdueTemplate'->>'body','Stage {{stageNumber}} for {{sourceRef}} exceeded its deadline.') end,
      '',c.entity_type||'/'||c.entity_id,c.stage+1)
$$;

create function guard_commercial_review_stage_notice_event() returns trigger
language plpgsql set search_path=pg_catalog,public,pg_temp as $$
declare c commercial_review_stage_notice_clocks;
begin
  if tg_op<>'INSERT' then raise exception 'Commercial review timing events are immutable.'; end if;
  c := lock_commercial_review_stage_notice(new.draft_id,new.stage);
  new.created_at := clock_timestamp();
  if c.draft_id is null or commercial_review_stage_notice_eligible(c,new.kind,new.created_at) is not true then
    return null;
  end if;
  return new;
end $$;
create trigger guard_commercial_review_stage_notice_event before insert or update or delete on commercial_review_stage_notice_events
  for each row execute function guard_commercial_review_stage_notice_event();

create function guard_commercial_review_stage_notice_attempt() returns trigger
language plpgsql set search_path=pg_catalog,public,pg_temp as $$
declare c commercial_review_stage_notice_clocks; event commercial_review_stage_notice_events;
  last commercial_review_stage_notice_attempts; msg record;
begin
  if tg_op<>'INSERT' then raise exception 'Commercial review delivery attempts are immutable.'; end if;
  select * into strict event from commercial_review_stage_notice_events where id=new.event_id;
  c := lock_commercial_review_stage_notice(event.draft_id,event.stage);
  select * into last from commercial_review_stage_notice_attempts where event_id=event.id order by attempt desc limit 1;
  new.created_at := clock_timestamp();
  if c.draft_id is null
    or (last.attempt is not null and (last.failure is null or new.created_at<last.created_at
      + interval '1 minute'*power(2,least(last.attempt-1,6))))
    or (event.kind='Reminder' and commercial_review_stage_notice_eligible(c,event.kind,new.created_at) is not true) then
    return null;
  end if;
  new.attempt := coalesce(last.attempt,0)+1;
  new.failure := null;
  if not commercial_review_stage_notice_recipient_valid(c,c.approver_id,c.approver_role,true)
    or (event.kind='Overdue' and c.escalation_id is not null
      and not commercial_review_stage_notice_recipient_valid(c,c.escalation_id,c.escalation_role,false)) then
    new.failure := 'RECIPIENT_UNAVAILABLE';
  else
    select * into strict msg from commercial_review_stage_notice_message(c,event.kind);
    if work_period_notice_units(msg.title) not between 1 and 1200
       or work_period_notice_units(msg.body) not between 1 and 12000 then
      new.failure := 'TEMPLATE_UNAVAILABLE';
    end if;
  end if;
  return new;
end $$;
create trigger guard_commercial_review_stage_notice_attempt before insert or update or delete on commercial_review_stage_notice_attempts
  for each row execute function guard_commercial_review_stage_notice_attempt();

create function deliver_commercial_review_stage_notice() returns trigger
language plpgsql set search_path=pg_catalog,public,pg_temp as $$
declare c commercial_review_stage_notice_clocks; event commercial_review_stage_notice_events; msg record;
begin
  if new.failure is not null then return null; end if;
  select * into strict event from commercial_review_stage_notice_events where id=new.event_id;
  select * into strict c from commercial_review_stage_notice_clocks where draft_id=event.draft_id and stage=event.stage;
  select * into strict msg from commercial_review_stage_notice_message(c,event.kind);
  insert into commercial_review_stage_notice_receipts(event_id,attempt,user_id,roles,reasons,locale,title,body)
  select new.event_id,new.attempt,recipient,array_agg(distinct held_role order by held_role),array_agg(reason order by reason),
    msg.locale,msg.title,msg.body
  from (select c.approver_id as recipient,c.approver_role as held_role,'current_stage_approver' as reason
    union all select c.escalation_id,c.escalation_role,'escalation_target'
      where event.kind='Overdue' and c.escalation_id is not null) recipients
  group by recipient;
  return null;
end $$;
create trigger deliver_commercial_review_stage_notice after insert on commercial_review_stage_notice_attempts
  for each row execute function deliver_commercial_review_stage_notice();

create function guard_commercial_review_stage_notice_receipt() returns trigger
language plpgsql set search_path=pg_catalog,public,pg_temp as $$
begin
  if tg_op<>'INSERT' or pg_trigger_depth()<>2 then
    raise exception 'Commercial review timing receipts require an accepted attempt.';
  end if;
  return new;
end $$;
create trigger guard_commercial_review_stage_notice_receipt before insert or update or delete on commercial_review_stage_notice_receipts
  for each row execute function guard_commercial_review_stage_notice_receipt();

create function guard_commercial_review_stage_notice_read() returns trigger
language plpgsql set search_path=pg_catalog,public,pg_temp as $$
declare ctx jsonb:=nullif(current_setting('workos.work_approval_context',true),'')::jsonb;
  c commercial_review_stage_notice_clocks; event commercial_review_stage_notice_events;
begin
  if tg_op<>'INSERT' then raise exception 'Commercial review timing acknowledgements are immutable.'; end if;
  select e.* into event
    from commercial_review_stage_notice_receipts r join commercial_review_stage_notice_events e on e.id=r.event_id
    where r.id=new.recipient_id and r.user_id=new.user_id and ctx->>'activeRole'=any(r.roles);
  c := lock_commercial_review_stage_notice(event.draft_id,event.stage);
  if ctx->>'actorId' is distinct from new.user_id::text or c.draft_id is null
    or c.organization_id is distinct from ctx->>'organizationId' or c.legal_entity_id is distinct from ctx->>'legalEntityId'
    or not commercial_review_stage_notice_recipient_valid(c,new.user_id,ctx->>'activeRole',false) then
    raise exception 'Read only your scoped commercial review timing receipt.' using errcode='BAP01';
  end if;
  new.read_at := clock_timestamp();
  return new;
end $$;
create trigger guard_commercial_review_stage_notice_read before insert or update or delete on commercial_review_stage_notice_reads
  for each row execute function guard_commercial_review_stage_notice_read();
