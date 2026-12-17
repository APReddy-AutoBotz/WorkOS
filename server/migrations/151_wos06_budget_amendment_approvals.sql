insert into permission_definitions(permission_key,module,label,description,protected) values
  ('commercial.budget_approvals.configure','Commercial','Configure budget approvals','Opt in governed budget amendments to effective-dated stage review.',false),
  ('commercial.budget_approvals.decide','Commercial','Decide budget amendments','Review an exact scoped budget amendment at an assigned stage.',false);

create table budget_approval_policies (
  id uuid primary key, organization_id text not null, legal_entity_id text not null,
  entity_type text not null check (entity_type in ('Engagement','Project')), entity_id text not null,
  version int not null check (version > 0), effective_from date not null, enabled boolean not null,
  owner_role text not null, stages jsonb not null check (jsonb_typeof(stages) = 'array' and jsonb_array_length(stages) between 1 and 10),
  actor_id uuid not null references users(id), active_role text not null, reason text not null,
  created_at timestamptz not null default clock_timestamp(),
  foreign key (organization_id,legal_entity_id) references legal_entities(organization_id,id),
  unique (organization_id,legal_entity_id,entity_type,entity_id,version)
);

create table budget_approval_drafts (
  id uuid primary key, policy_id uuid not null references budget_approval_policies(id),
  proposer_id uuid not null references users(id), proposer_role text not null,
  owner_id uuid not null references users(id), owner_employee_id text not null,
  command jsonb not null, before_terms jsonb not null, after_terms jsonb not null,
  witness text not null check (witness ~ '^[a-f0-9]{64}$'), created_at timestamptz not null default clock_timestamp()
);

create table budget_approval_transitions (
  draft_id uuid not null references budget_approval_drafts(id), sequence int not null check (sequence between 0 and 10),
  outcome text not null check ((sequence=0 and outcome='Submitted') or (sequence>0 and outcome in ('Approved','Rejected'))),
  request_id uuid not null, operation_id text not null, actor_id uuid not null references users(id), active_role text not null,
  reason text not null, created_at timestamptz not null default clock_timestamp(),
  primary key (draft_id,sequence), unique (draft_id,request_id)
);

create table budget_approval_notices (
  id uuid primary key default gen_random_uuid(), draft_id uuid not null references budget_approval_drafts(id),
  event_id text not null, operation_id text not null, transition_sequence integer,
  event_key text not null check (event_key in ('commercial.approval_required','approval.action_required',
    'approval.rejected_or_correction_required','approval.completed')),
  recipient_id uuid not null references users(id), roles text[] not null, reasons text[] not null,
  template_version integer not null check (template_version > 0),
  channel_decision text not null check (channel_decision in ('Required','Enabled','SuppressedPreference')),
  created_at timestamptz not null default clock_timestamp(), unique (draft_id,operation_id,recipient_id),
  foreign key (draft_id,transition_sequence) references budget_approval_transitions(draft_id,sequence),
  check ((transition_sequence is null) = (event_key='commercial.approval_required'))
);
create index budget_approval_notice_inbox on budget_approval_notices(recipient_id,id);
create table budget_approval_notice_reads (
  recipient_id uuid primary key references budget_approval_notices(id), user_id uuid not null references users(id),
  read_at timestamptz not null default clock_timestamp()
);
alter table commercial_amendments add column budget_approval_id uuid references budget_approval_drafts(id);
create unique index budget_approval_adopted_once on commercial_amendments(budget_approval_id) where budget_approval_id is not null;

create function budget_approval_actor_valid(org text,legal text,who uuid,held_role text,permissions text[]) returns boolean
language sql stable as $$
  select exists(select 1 from users u join user_roles ur on ur.user_id=u.id join roles r on r.id=ur.role_id
    join user_organization_scopes s on s.user_id=u.id
    where u.id=who and u.status='Active' and r.name=held_role and s.active
      and (s.organization_id,s.legal_entity_id)=(org,legal)
      and not exists(select 1 from unnest(permissions) needed(key)
        where not exists(select 1 from role_permissions rp where rp.role_name=held_role and rp.permission_key=needed.key and rp.enabled)
          and not exists(select 1 from user_permission_grants g where g.user_id=who and g.permission_key=needed.key)))
$$;

create function budget_approval_owner(org text,legal text,kind text,entity text) returns text language sql stable as $$
  select owner_id from commercial_engagements where kind='Engagement' and origin='manual'
    and (organization_id,legal_entity_id,id)=(org,legal,entity)
  union all
  select manager_id from commercial_project_bindings where kind='Project'
    and (organization_id,legal_entity_id,project_id)=(org,legal,entity)
$$;

create function budget_approval_current_policy(org text,legal text,kind text,entity text) returns uuid language sql stable as $$
  select case when enabled then id end from budget_approval_policies
  where (organization_id,legal_entity_id,entity_type,entity_id)=(org,legal,kind,entity)
    and effective_from <= (clock_timestamp() at time zone 'UTC')::date
  order by version desc limit 1
$$;

create function budget_approval_changed(prior jsonb,next jsonb) returns boolean language sql immutable as $$
  select exists(select 1 from unnest(array['budget','budgetHours','expenseBudget','laborCostBudget']) fields(key)
    where (prior->>fields.key)::numeric is distinct from (next->>fields.key)::numeric)
$$;

create function guard_budget_amendment_adoption() returns trigger language plpgsql as $$
declare policy uuid; d budget_approval_drafts; p budget_approval_policies; preceding commercial_amendments; initial numeric; ctx jsonb;
begin
  if new.entity_type='Contract' then
    if new.budget_approval_id is not null then raise exception 'Budget approval source mismatch' using errcode='BAP02'; end if;
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('commercial-lifecycle:'||new.organization_id||':'||new.legal_entity_id,0));
  policy:=budget_approval_current_policy(new.organization_id,new.legal_entity_id,new.entity_type,new.entity_id);
  if policy is null and new.budget_approval_id is null then return new; end if;
  select * into preceding from commercial_amendments where (organization_id,legal_entity_id,entity_type,entity_id)=
    (new.organization_id,new.legal_entity_id,new.entity_type,new.entity_id) order by sequence desc limit 1;
  if preceding.id is null then
    if new.entity_type='Engagement' then
      select budget into initial from commercial_engagements where (organization_id,legal_entity_id,id)=(new.organization_id,new.legal_entity_id,new.entity_id);
    else
      select budget_allocation into initial from commercial_project_bindings where (organization_id,legal_entity_id,project_id)=(new.organization_id,new.legal_entity_id,new.entity_id);
    end if;
  end if;
  if new.budget_approval_id is null and not budget_approval_changed(coalesce(preceding.after_value->'terms','{}') ||
    jsonb_build_object('budget',coalesce(preceding.budget,initial)),
    coalesce(new.after_value->'terms','{}') || jsonb_build_object('budget',new.budget)) then return new; end if;

  select * into d from budget_approval_drafts where id=new.budget_approval_id;
  select * into p from budget_approval_policies where id=d.policy_id;
  ctx:=nullif(current_setting('workos.budget_approval_context',true),'')::jsonb;
  if d.id is null or policy is distinct from p.id or ctx->>'draftId' is distinct from d.id::text
    or ctx->>'operationId' is distinct from new.operation_id or new.actor_id is distinct from d.proposer_id
    or new.active_role is distinct from d.proposer_role or new.approval_reference is distinct from d.id::text
    or (p.organization_id,p.legal_entity_id,p.entity_type,p.entity_id) is distinct from
       (new.organization_id,new.legal_entity_id,new.entity_type,new.entity_id)
    or new.before_value->'terms' is distinct from d.before_terms or new.after_value->'terms' is distinct from d.after_terms
    or new.budget is distinct from (d.after_terms->>'budget')::numeric or new.reason is distinct from d.command->>'reason'
    or new.effective_on is distinct from (d.command->>'effectiveOn')::date
    or new.starts_on is distinct from (d.command->>'startsOn')::date or new.ends_on is distinct from (d.command->>'endsOn')::date
    or new.contract_version_id is distinct from d.command->>'contractVersionId'
    or not exists(select 1 from budget_approval_transitions where draft_id=d.id and sequence=0)
    or (select count(*) from budget_approval_transitions where draft_id=d.id and outcome='Approved')<>jsonb_array_length(p.stages)
    or exists(select 1 from budget_approval_transitions where draft_id=d.id and outcome='Rejected') then
    raise exception 'A current approved budget amendment is required' using errcode='BAP02';
  end if;
  return new;
end $$;

create trigger budget_amendment_approval before insert on commercial_amendments
  for each row execute function guard_budget_amendment_adoption();

create function guard_budget_approval_transition() returns trigger language plpgsql as $$
declare d budget_approval_drafts; p budget_approval_policies; prev budget_approval_transitions; expected jsonb;
  ctx jsonb:=nullif(current_setting('workos.budget_approval_transition_context',true),'')::jsonb;
begin
  select * into d from budget_approval_drafts where id=new.draft_id;
  select * into p from budget_approval_policies where id=d.policy_id;
  if p.id is null or ctx->>'draftId' is distinct from d.id::text or ctx->>'operationId' is distinct from new.operation_id
    or ctx->>'actorId' is distinct from new.actor_id::text or ctx->>'role' is distinct from new.active_role then
    raise exception 'Budget approval command context required' using errcode='BAP01';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('commercial-lifecycle:'||p.organization_id||':'||p.legal_entity_id,0));
  select * into prev from budget_approval_transitions where draft_id=d.id order by sequence desc limit 1;
  if new.sequence<>coalesce(prev.sequence,-1)+1 or prev.outcome='Rejected' or new.sequence>jsonb_array_length(p.stages)
    or p.id is distinct from budget_approval_current_policy(p.organization_id,p.legal_entity_id,p.entity_type,p.entity_id)
    or d.owner_employee_id is distinct from budget_approval_owner(p.organization_id,p.legal_entity_id,p.entity_type,p.entity_id) then
    raise exception 'Budget approval stage or source has changed' using errcode='BAP02';
  end if;
  if new.sequence=0 then
    if (new.actor_id,new.active_role) is distinct from (d.proposer_id,d.proposer_role)
      or not budget_approval_actor_valid(p.organization_id,p.legal_entity_id,new.actor_id,new.active_role,
        array['commercial.contracts.view','commercial.amendments.manage','commercial.lifecycle.manage','notifications.view']) then
      raise exception 'Current budget proposer required' using errcode='BAP01';
    end if;
  else
    expected:=p.stages->(new.sequence-1);
    if (new.actor_id::text,new.active_role) is distinct from (expected->>'userId',expected->>'role')
      or new.actor_id in (d.proposer_id,d.owner_id)
      or not budget_approval_actor_valid(p.organization_id,p.legal_entity_id,new.actor_id,new.active_role,
        array['commercial.contracts.view','commercial.budget_approvals.decide','approvals.view','notifications.view']) then
      raise exception 'Current independent budget reviewer required' using errcode='BAP01';
    end if;
  end if;
  return new;
end $$;
create trigger budget_approval_stage_guard before insert on budget_approval_transitions
  for each row execute function guard_budget_approval_transition();

create function guard_budget_approval_read() returns trigger language plpgsql as $$
declare ctx jsonb:=nullif(current_setting('workos.work_approval_context',true),'')::jsonb;
begin
  if ctx->>'actorId' is distinct from new.user_id::text or not exists(
    select 1 from budget_approval_notices n join budget_approval_drafts d on d.id=n.draft_id join budget_approval_policies p on p.id=d.policy_id
    where n.id=new.recipient_id and n.recipient_id=new.user_id and n.channel_decision<>'SuppressedPreference' and ctx->>'activeRole'=any(n.roles)
    and (p.organization_id,p.legal_entity_id)=(ctx->>'organizationId',ctx->>'legalEntityId')
    and budget_approval_actor_valid(p.organization_id,p.legal_entity_id,new.user_id,ctx->>'activeRole',array['commercial.contracts.view','notifications.view'])) then
    raise exception 'Current budget approval recipient required' using errcode='BAP01';
  end if;
  return new;
end $$;
create trigger budget_approval_owned_read before insert on budget_approval_notice_reads for each row execute function guard_budget_approval_read();

do $$declare name text; begin
  foreach name in array array['budget_approval_policies','budget_approval_drafts','budget_approval_transitions','budget_approval_notices','budget_approval_notice_reads'] loop
    execute format('create trigger immutable_budget_approval before update or delete on %I for each row execute function reject_commercial_draft_rewrite()',name);
  end loop;
end $$;
