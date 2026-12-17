create or replace function valid_invoice_batch_approval_policy(d jsonb) returns boolean language plpgsql immutable set search_path=pg_catalog,public,pg_temp as $$
begin
 if not valid_approval_stage_duration(d) or not valid_approval_stage_reminder(d)
   or not valid_approval_escalation_target(d) or not valid_stage_overdue_message(d) then return false; end if;
 if coalesce(d->'overdueTemplate'->>'subject','') ~ '[{][{](workerCode|decisionReason)[}][}]'
   or coalesce(d->'overdueTemplate'->>'body','') ~ '[{][{](workerCode|decisionReason)[}][}]' then return false; end if;
 d := d - array['stageDueMinutes','reminderLeadMinutes','escalationUserId','overdueTemplate'];
 if d ? 'namedChargeAdjustments' then
   if d->'namedChargeAdjustments' is distinct from 'true'::jsonb then return false; end if;
   if exists(select 1 from jsonb_array_elements(d->'stages') s group by (s->>'userId')::uuid having count(*)>1) then return false; end if;
   d := d - 'namedChargeAdjustments';
 end if;
 if d ? 'fullLineReversals' then
   if d->'fullLineReversals' is distinct from 'true'::jsonb then return false; end if;
   if exists (select 1 from jsonb_array_elements(d->'stages') stage
     group by (stage->>'userId')::uuid having count(*)>1) then return false; end if;
   d := d - 'fullLineReversals';
 end if;
 if jsonb_typeof(d) is distinct from 'object' or not(d?&array['entityType','engagementId','stages','locale','templates','completionInApp']) or (select count(*) from jsonb_object_keys(d))<>6 or d->>'entityType' is distinct from 'InvoiceBatch' or jsonb_typeof(d->'engagementId') is distinct from 'string' or length(btrim(d->>'engagementId')) not between 1 and 200 then return false;end if;
 if not valid_work_approval_definition((d-'engagementId')||jsonb_build_object('entityType','Timesheet','workerIds','[]'::jsonb)) then return false;end if;
 if exists(select 1 from jsonb_array_elements(d->'templates') t where regexp_replace(t->>'subject','\{\{(sourceRef|stageNumber)\}\}','','g') ~ '[{}]' or regexp_replace(t->>'body','\{\{(sourceRef|stageNumber)\}\}','','g') ~ '[{}]') then return false;end if;
 return true;
exception when others then return false;end $$;

create function invoice_stage_notice_audit_settings(d jsonb) returns jsonb language sql immutable as $$
  select jsonb_build_object('reminderLeadMinutes',d->'reminderLeadMinutes',
    'escalationUserId',d->'escalationUserId','overdueTemplateConfigured',d ? 'overdueTemplate');
$$;

-- Keep the policy's invoice audit receipt compact. Templates themselves remain on the retained policy.
create function verify_invoice_stage_notice_settings() returns trigger language plpgsql as $$
declare before_policy jsonb; target uuid; target_role text; engagement_model text;
begin
  select definition into before_policy from invoice_batch_approval_policies
    where id=new.previous_id and organization_id=new.organization_id and legal_entity_id=new.legal_entity_id and engagement_id=new.engagement_id;
  if not (new.definition ?| array['reminderLeadMinutes','escalationUserId','overdueTemplate']
    or coalesce(before_policy ?| array['reminderLeadMinutes','escalationUserId','overdueTemplate'],false)) then return null; end if;
  if not exists (select from audit_logs a where a.module='Invoice Batch Approval' and a.action='Configure Stage Notifications'
    and a.organization_id=new.organization_id and a.legal_entity_id=new.legal_entity_id and a.user_id=new.actor_id::text
    and a.active_role=new.active_role and a.entity_id=new.id::text and a.operation_id=new.operation_id
    and a.old_value is not distinct from case when before_policy is not null then invoice_stage_notice_audit_settings(before_policy) end
    and a.new_value=invoice_stage_notice_audit_settings(new.definition)) then
    raise exception 'Invoice stage notification settings require their scoped audit.' using errcode='IBA03';
  end if;
  target := (new.definition->>'escalationUserId')::uuid;
  if target is null then return null; end if;
  select model into strict engagement_model from commercial_engagements
    where id=new.engagement_id and organization_id=new.organization_id and legal_entity_id=new.legal_entity_id;
  for target_role in select r.name from roles r join user_roles ur on ur.role_id=r.id
    where ur.user_id=target order by r.name loop
    perform lock_commercial_candidate_identity(new.organization_id,new.legal_entity_id,target,target_role);
    if invoice_draft_actor_valid(new.organization_id,new.legal_entity_id,target,target_role,'view')
      and (case engagement_model
        when 'time_and_materials' then true
        when 'milestone' then invoice_notice_actor_has(new.organization_id,new.legal_entity_id,target,target_role,'commercial.milestone_billing.view')
        when 'fixed_fee' then invoice_notice_actor_has(new.organization_id,new.legal_entity_id,target,target_role,'commercial.fixed_fee_eligibility.issue')
        when 'retainer' then invoice_notice_actor_has(new.organization_id,new.legal_entity_id,target,target_role,'commercial.retainer_eligibility.issue')
        when 'managed_service' then invoice_notice_actor_has(new.organization_id,new.legal_entity_id,target,target_role,'commercial.service_units.issue')
          or invoice_notice_actor_has(new.organization_id,new.legal_entity_id,target,target_role,'commercial.service_periods.issue')
        else false end) then return null; end if;
  end loop;
  raise exception 'Invoice escalation recipient requires active source read authority in this scope.' using errcode='IBA01';
end $$;
create constraint trigger verify_invoice_stage_notice_settings after insert on invoice_batch_approval_policies
  deferrable initially deferred for each row execute function verify_invoice_stage_notice_settings();

-- Stage timing notices are driven by the pinned policy and the action that opened the stage.
create view invoice_stage_notice_clocks as
select i.id as instance_id, i.batch_id, i.organization_id, i.legal_entity_id,
  p.id as policy_id, p.definition, n.id as action_id, n.stage, n.locale as action_locale,
  n.title as action_title, n.body as action_body,
  (p.definition->'stages'->n.stage->>'userId')::uuid as named_id,
  p.definition->'stages'->n.stage->>'role' as named_role,
  (p.definition->>'escalationUserId')::uuid as escalation_id,
  date_trunc('milliseconds', coalesce(opened.created_at, i.created_at))
    + make_interval(mins => (p.definition->>'stageDueMinutes')::numeric::integer) as due_at,
  decided.created_at as decided_at,
  decided.id is null and invoice_batch_approval_review_current(i) as is_open
from invoice_batch_approval_notices n
join invoice_batch_approval_instances i on i.id=n.instance_id
join invoice_batch_approval_policies p on p.id=i.policy_id
left join invoice_batch_approval_transitions opened
  on opened.instance_id=i.id and opened.sequence=n.stage and opened.decision='Approved'
left join invoice_batch_approval_transitions decided on decided.instance_id=i.id and decided.stage=n.stage
where n.event_key='approval.action_required' and p.definition ? 'stageDueMinutes'
  and (n.stage=0 or opened.id is not null);

create function invoice_stage_notice_eligible(c invoice_stage_notice_clocks, notice_kind text, observed_at timestamptz)
returns boolean language sql stable as $$
  select case notice_kind
    when 'Reminder' then c.is_open and c.definition ? 'reminderLeadMinutes'
      and observed_at >= c.due_at - make_interval(mins => (c.definition->>'reminderLeadMinutes')::numeric::integer)
      and observed_at < c.due_at
    when 'Overdue' then c.due_at < observed_at and (c.is_open or date_trunc('milliseconds', c.decided_at) > c.due_at)
    else false end;
$$;

create table invoice_stage_notice_events (
  id uuid primary key default gen_random_uuid(),
  action_id text not null references invoice_batch_approval_notices(id),
  kind text not null check (kind in ('Reminder','Overdue')),
  created_at timestamptz not null default clock_timestamp(),
  unique(action_id,kind)
);
create table invoice_stage_notice_attempts (
  event_id uuid not null references invoice_stage_notice_events(id),
  attempt integer not null check (attempt>0),
  failure text check (failure='RECIPIENT_UNAVAILABLE'),
  created_at timestamptz not null default clock_timestamp(),
  primary key(event_id,attempt)
);
create unique index invoice_stage_notice_accepted on invoice_stage_notice_attempts(event_id) where failure is null;
create table invoice_stage_notice_receipts (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null,
  attempt integer not null,
  user_id uuid not null references users(id),
  reasons text[] not null,
  template_id uuid not null,
  locale text not null,
  title text not null check (work_period_notice_units(title) between 1 and 1200),
  body text not null check (work_period_notice_units(body) between 1 and 12000),
  unique(event_id,user_id),
  foreign key(event_id,attempt) references invoice_stage_notice_attempts(event_id,attempt)
);
create table invoice_stage_notice_reads (
  recipient_id uuid primary key references invoice_stage_notice_receipts(id),
  user_id uuid not null references users(id),
  read_at timestamptz not null default clock_timestamp()
);

-- Source permissions alone do not grant visibility into a T&M worker or a correction.
create function invoice_timing_reader(b invoice_draft_batches, who uuid, held_role text)
returns boolean language sql stable as $$
  select invoice_draft_actor_valid(b.organization_id,b.legal_entity_id,who,held_role,'view')
    and invoice_notice_source_authorized(b,who,held_role)
    and not exists (select from invoice_draft_lines l where l.batch_id=b.id
      and invoice_source_historical_visible(b.organization_id,b.legal_entity_id,l,who,held_role) is not true);
$$;

create function guard_invoice_stage_notice_event() returns trigger language plpgsql as $$
declare stage_clock invoice_stage_notice_clocks;
begin
  if tg_op<>'INSERT' then raise exception 'Invoice timing evidence is immutable.'; end if;
  perform b.id from invoice_batch_approval_notices n join invoice_batch_approval_instances i on i.id=n.instance_id
    join invoice_draft_batches b on b.id=i.batch_id where n.id=new.action_id for update of b;
  select * into stage_clock from invoice_stage_notice_clocks where action_id=new.action_id;
  new.created_at := clock_timestamp();
  if not found or invoice_stage_notice_eligible(stage_clock,new.kind,new.created_at) is not true then return null; end if;
  return new;
end $$;
create trigger guard_invoice_stage_notice_event before insert or update or delete on invoice_stage_notice_events
for each row execute function guard_invoice_stage_notice_event();

create function guard_invoice_stage_notice_attempt() returns trigger language plpgsql as $$
declare stage_clock invoice_stage_notice_clocks; notice invoice_stage_notice_events;
  previous invoice_stage_notice_attempts; b invoice_draft_batches; escalation_role text;
begin
  if tg_op<>'INSERT' then raise exception 'Invoice delivery attempts are immutable.'; end if;
  select * into strict notice from invoice_stage_notice_events where id=new.event_id;
  select d.* into strict b from invoice_batch_approval_notices n
    join invoice_batch_approval_instances i on i.id=n.instance_id join invoice_draft_batches d on d.id=i.batch_id
    where n.id=notice.action_id for update of d;
  select * into strict stage_clock from invoice_stage_notice_clocks where action_id=notice.action_id;
  select * into previous from invoice_stage_notice_attempts where event_id=notice.id order by attempt desc limit 1;
  new.attempt := coalesce(previous.attempt,0)+1;
  new.created_at := clock_timestamp();
  new.failure := null;
  if (previous.attempt is not null and (previous.failure is null or new.created_at < previous.created_at
      + interval '1 minute'*power(2,least(previous.attempt-1,6)))) or
      (notice.kind='Reminder' and invoice_stage_notice_eligible(stage_clock,notice.kind,new.created_at) is not true)
    then return null; end if;
  perform lock_commercial_candidate_identity(b.organization_id,b.legal_entity_id,stage_clock.named_id,stage_clock.named_role);
  if notice.kind='Overdue' and stage_clock.escalation_id is not null then
    select min(r.name) into escalation_role from user_roles ur join roles r on r.id=ur.role_id
      where ur.user_id=stage_clock.escalation_id and invoice_timing_reader(b,stage_clock.escalation_id,r.name);
    if escalation_role is not null then
      perform lock_commercial_candidate_identity(b.organization_id,b.legal_entity_id,stage_clock.escalation_id,escalation_role);
    end if;
  end if;
  if invoice_batch_approval_actor_valid(b.organization_id,b.legal_entity_id,stage_clock.named_id,stage_clock.named_role,'decider') is not true
    or invoice_timing_reader(b,stage_clock.named_id,stage_clock.named_role) is not true
    or (notice.kind='Overdue' and stage_clock.escalation_id is not null and
      (escalation_role is null or invoice_timing_reader(b,stage_clock.escalation_id,escalation_role) is not true)) then
    new.failure := 'RECIPIENT_UNAVAILABLE';
  end if;
  return new;
end $$;
create trigger guard_invoice_stage_notice_attempt before insert or update or delete on invoice_stage_notice_attempts
for each row execute function guard_invoice_stage_notice_attempt();

create function deliver_invoice_stage_notice() returns trigger language plpgsql as $$
declare stage_clock invoice_stage_notice_clocks; notice invoice_stage_notice_events;
  template jsonb; template_id uuid; locale text; title text; body text;
begin
  if new.failure is not null then return null; end if;
  select * into strict notice from invoice_stage_notice_events where id=new.event_id;
  select * into strict stage_clock from invoice_stage_notice_clocks where action_id=notice.action_id;
  if notice.kind='Reminder' then
    template_id := stage_clock.policy_id;
    locale := stage_clock.action_locale;
    title := stage_clock.action_title;
    body := stage_clock.action_body;
  else
    template := stage_clock.definition->'overdueTemplate';
    template_id := case when template is not null then stage_clock.policy_id else '7eb63d57-cf80-45b9-9f36-3eb664a0e534'::uuid end;
    locale := case when template is not null then stage_clock.definition->>'locale' else 'en' end;
    title := render_stage_overdue_text(coalesce(template->>'subject','Invoice approval overdue'),'','invoice-batch/'||stage_clock.batch_id,stage_clock.stage+1);
    body := render_stage_overdue_text(coalesce(template->>'body','Stage {{stageNumber}} for {{sourceRef}} exceeded its deadline.'),
      '','invoice-batch/'||stage_clock.batch_id,stage_clock.stage+1);
  end if;
  insert into invoice_stage_notice_receipts(event_id,attempt,user_id,reasons,template_id,locale,title,body)
    select new.event_id,new.attempt,actor,array_agg(reason order by reason),template_id,locale,title,body
    from (select stage_clock.named_id as actor,'current_stage_approver' as reason
      union all select stage_clock.escalation_id,'escalation_target' where notice.kind='Overdue' and stage_clock.escalation_id is not null) r
    group by actor;
  return null;
end $$;
create trigger deliver_invoice_stage_notice after insert on invoice_stage_notice_attempts
for each row execute function deliver_invoice_stage_notice();

create function guard_invoice_stage_notice_receipt() returns trigger language plpgsql as $$
begin
  if tg_op<>'INSERT' or pg_trigger_depth()<>2 then raise exception 'Invoice timing receipts require an accepted attempt.'; end if;
  return new;
end $$;
create trigger guard_invoice_stage_notice_receipt before insert or update or delete on invoice_stage_notice_receipts
for each row execute function guard_invoice_stage_notice_receipt();

create function guard_invoice_stage_notice_read() returns trigger language plpgsql as $$
declare ctx jsonb;
begin
  if tg_op<>'INSERT' then raise exception 'Acknowledgement evidence is immutable.'; end if;
  ctx := nullif(current_setting('workos.invoice_batch_approval_context',true),'')::jsonb;
  if ctx->>'actorId' is distinct from new.user_id::text then
    raise exception 'Read only your scoped invoice timing receipt.' using errcode='IBA01';
  end if;
  perform lock_commercial_candidate_identity(ctx->>'organizationId',ctx->>'legalEntityId',new.user_id,ctx->>'activeRole');
  if not exists (
    select from invoice_stage_notice_receipts r join invoice_stage_notice_events e on e.id=r.event_id
    join invoice_stage_notice_clocks c on c.action_id=e.action_id join invoice_draft_batches b on b.id=c.batch_id
    where r.id=new.recipient_id and r.user_id=new.user_id and c.organization_id=ctx->>'organizationId'
      and c.legal_entity_id=ctx->>'legalEntityId' and invoice_timing_reader(b,r.user_id,ctx->>'activeRole')
  ) then raise exception 'Read only your scoped invoice timing receipt.' using errcode='IBA01'; end if;
  new.read_at := clock_timestamp();
  return new;
end $$;
create trigger guard_invoice_stage_notice_read before insert or update or delete on invoice_stage_notice_reads
for each row execute function guard_invoice_stage_notice_read();
