alter table commercial_lifecycle_events drop constraint commercial_lifecycle_events_state_check;
alter table commercial_lifecycle_events add constraint commercial_lifecycle_events_state_check
  check(state in ('Active','On Hold','Closed'));

create unique index commercial_lifecycle_close_request on commercial_lifecycle_events
 (organization_id,legal_entity_id,actor_id,(after_value->'closure'->>'requestId')) where state='Closed';

-- Keep a mutable row for snapshot fencing without rewriting the lifecycle ledger.
create table commercial_lifecycle_admission_fences (
  organization_id text not null,
  legal_entity_id text not null,
  entity_type text not null check(entity_type in ('Contract','Engagement','Project')),
  entity_id text not null,
  closed boolean not null default false,
  primary key(organization_id,legal_entity_id,entity_type,entity_id),
  foreign key(organization_id,legal_entity_id) references legal_entities(organization_id,id) on delete restrict
);
insert into commercial_lifecycle_admission_fences(organization_id,legal_entity_id,entity_type,entity_id)
select organization_id,legal_entity_id,entity_type,entity_id from commercial_lifecycle_events where sequence=1;

create function commercial_scope_is_closed(org text,legal text,kind text,source_id text)
returns boolean language sql stable as $$
  select exists(select from commercial_lifecycle_events event
    where (event.organization_id,event.legal_entity_id,event.entity_type,event.entity_id)=(org,legal,kind,source_id)
      and event.state='Closed')
$$;

create function guard_terminal_lifecycle() returns trigger language plpgsql as $$
declare prior commercial_lifecycle_events;
        decision jsonb;
        context jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended('commercial-lifecycle:'||new.organization_id||':'||new.legal_entity_id,0));
  select * into prior from commercial_lifecycle_events event
    where (event.organization_id,event.legal_entity_id,event.entity_type,event.entity_id)
      =(new.organization_id,new.legal_entity_id,new.entity_type,new.entity_id)
    order by event.sequence desc limit 1;
  if prior.state='Closed' then
    raise exception 'The lifecycle is already closed.' using errcode='CLT01';
  end if;
  if new.state<>'Closed' then return new; end if;
  context:=nullif(current_setting('workos.lifecycle_close',true),'')::jsonb;
  decision:=new.after_value->'closure'->'evidence';
  if prior.id is null or new.sequence<>prior.sequence+1
    or context is distinct from jsonb_build_object('eventId',new.id,'organizationId',new.organization_id,
      'legalEntityId',new.legal_entity_id,'actorId',new.actor_id,'activeRole',new.active_role,'operationId',new.operation_id)
    or invoice_notice_actor_has(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role,'commercial.lifecycle.manage') is not true
    or invoice_notice_actor_has(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role,'commercial.contracts.view') is not true
    or jsonb_typeof(new.after_value->'closure'->'requestId') is distinct from 'string'
    or coalesce(new.after_value->'closure'->>'requestId','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or decision->'available' is distinct from 'true'::jsonb
    or decision->'terminalBlockers' is distinct from '[]'::jsonb
    or decision->'unresolvedChecks' is distinct from '[]'::jsonb
    or decision->>'checkedOn' is distinct from new.effective_on::text
    or decision->>'entityId' is distinct from new.entity_id
    or decision->>'entityType' is distinct from new.entity_type
    or decision->'sequence' is distinct from to_jsonb(prior.sequence)
    or decision->>'state' is distinct from prior.state
    or exists(select from project_allocations allocation where new.entity_type='Project'
      and (allocation.organization_id,allocation.legal_entity_id,allocation.project_id)=(new.organization_id,new.legal_entity_id,new.entity_id)
      and allocation.status<>'Completed')
    or exists(select from timesheet_entries entry join timesheets sheet on sheet.id=entry.timesheet_id
      where new.entity_type='Project' and (sheet.organization_id,sheet.legal_entity_id,entry.project_id)=(new.organization_id,new.legal_entity_id,new.entity_id)
        and sheet.status in ('Draft','Submitted'))
    or exists(select from commercial_engagements e where new.entity_type='Contract'
      and (e.organization_id,e.legal_entity_id,e.contract_id)=(new.organization_id,new.legal_entity_id,new.entity_id)
      and not commercial_scope_is_closed(e.organization_id,e.legal_entity_id,'Engagement',e.id))
    or exists(select from commercial_project_bindings p where (p.organization_id,p.legal_entity_id)=(new.organization_id,new.legal_entity_id)
      and (new.entity_type='Engagement' and p.engagement_id=new.entity_id or new.entity_type='Contract' and p.contract_id=new.entity_id)
      and not commercial_scope_is_closed(p.organization_id,p.legal_entity_id,'Project',p.project_id)) then
    raise exception 'A scoped closure decision and settled workforce and child records are required.' using errcode='CLT02';
  end if;
  return new;
end $$;
create trigger a00_guard_terminal_lifecycle before insert on commercial_lifecycle_events
for each row execute function guard_terminal_lifecycle();

create function maintain_commercial_admission_fence() returns trigger language plpgsql as $$
begin
  if new.sequence=1 then
    insert into commercial_lifecycle_admission_fences(organization_id,legal_entity_id,entity_type,entity_id)
    values(new.organization_id,new.legal_entity_id,new.entity_type,new.entity_id);
  elsif new.state='Closed' then
    update commercial_lifecycle_admission_fences set closed=true
      where (organization_id,legal_entity_id,entity_type,entity_id)=(new.organization_id,new.legal_entity_id,new.entity_type,new.entity_id);
    if not found then raise exception 'The lifecycle admission record is unavailable.' using errcode='CLT02'; end if;
  end if;
  return new;
end $$;
create trigger maintain_commercial_admission_fence after insert on commercial_lifecycle_events
for each row execute function maintain_commercial_admission_fence();

create function require_terminal_lifecycle_audit() returns trigger language plpgsql as $$
begin
  if not exists(select from audit_logs audit where (audit.organization_id,audit.legal_entity_id,audit.entity_type,audit.entity_id)
    =(new.organization_id,new.legal_entity_id,new.entity_type,new.entity_id)
    and audit.module='Commercial Lifecycle' and audit.action='Append Lifecycle' and audit.source='Web'
    and audit.user_id=new.actor_id::text and audit.active_role=new.active_role and audit.operation_id=new.operation_id
    and audit.new_value->>'commercialEventId'=new.id) then
    raise exception 'A terminal lifecycle must retain the matching audit entry.' using errcode='CLT02';
  end if;
  return null;
end $$;
create constraint trigger terminal_lifecycle_audit after insert on commercial_lifecycle_events
deferrable initially deferred for each row when (new.state='Closed') execute function require_terminal_lifecycle_audit();

create or replace function protect_governed_project_mutation() returns trigger language plpgsql as $$
declare expected text;
begin
  perform pg_advisory_xact_lock(hashtextextended('commercial-lifecycle:'||old.organization_id||':'||old.legal_entity_id,0));
  if exists(select from commercial_project_bindings where project_id=old.id) then
    if tg_op='UPDATE' and pg_trigger_depth()>1 then
      select case state when 'Closed' then 'Completed' else state end into expected
        from commercial_lifecycle_events where (organization_id,legal_entity_id,entity_type,entity_id)
          =(old.organization_id,old.legal_entity_id,'Project',old.id) order by sequence desc limit 1;
      if new.status=expected and (to_jsonb(new)-'status'-'updated_at')=(to_jsonb(old)-'status'-'updated_at')
        then return new; end if;
    end if;
    raise exception 'Use the governed project lifecycle command.' using errcode='WPG01';
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;

create or replace function project_lifecycle_status_projection() returns trigger language plpgsql as $$
begin
  if new.entity_type='Project' then
    update projects set status=case new.state when 'Closed' then 'Completed' else new.state end,updated_at=now()
      where (organization_id,legal_entity_id,id)=(new.organization_id,new.legal_entity_id,new.entity_id);
    if not found then raise exception 'Scoped project is unavailable.' using errcode='23503'; end if;
  end if;
  return new;
end $$;

create function assert_open_commercial_work_scope(org text,legal text,project text) returns void language plpgsql as $$
declare binding commercial_project_bindings;
begin
  if org is null or legal is null or project is null then return; end if;
  select b.* into binding from commercial_project_bindings b
    where (b.organization_id,b.legal_entity_id,b.project_id)=(org,legal,project);
  if binding.id is null then return; end if;
  if not pg_try_advisory_xact_lock(hashtextextended('commercial-lifecycle:'||org||':'||legal,0)) then
    raise exception 'Commercial lifecycle evidence is being checked. Retry the work operation.' using errcode='40001';
  end if;
  -- A terminal project projects its state onto the operational row. Taking the
  -- row lock also fences a direct writer using a pre-closure Repeatable Read snapshot.
  perform 1 from projects p where (p.organization_id,p.legal_entity_id,p.id)=(org,legal,project) for share;
  if commercial_scope_is_closed(org,legal,'Project',project)
    or commercial_scope_is_closed(org,legal,'Engagement',binding.engagement_id)
    or commercial_scope_is_closed(org,legal,'Contract',binding.contract_id) then
    raise exception 'The commercial work or assignment scope is closed.' using errcode='CLT01';
  end if;
end $$;

create function guard_closed_work_scope() returns trigger language plpgsql as $$
declare target record;
begin
  if tg_table_name='timesheet_entries' then
    for target in
      select distinct t.organization_id,t.legal_entity_id,entry.project
      from (values
        (case when tg_op<>'INSERT' then old.timesheet_id end,case when tg_op<>'INSERT' then old.project_id end),
        (case when tg_op<>'DELETE' then new.timesheet_id end,case when tg_op<>'DELETE' then new.project_id end)
      ) entry(sheet,project) join timesheets t on t.id=entry.sheet order by 1,2,3
    loop perform assert_open_commercial_work_scope(target.organization_id,target.legal_entity_id,target.project); end loop;
  elsif tg_table_name='timesheets' then
    for target in select distinct entry.project_id from timesheet_entries entry where entry.timesheet_id=old.id order by 1
    loop perform assert_open_commercial_work_scope(old.organization_id,old.legal_entity_id,target.project_id); end loop;
  else
    for target in select distinct v.org,v.legal,v.project from (values
      (case when tg_op<>'INSERT' then old.organization_id end,case when tg_op<>'INSERT' then old.legal_entity_id end,case when tg_op<>'INSERT' then old.project_id end),
      (case when tg_op<>'DELETE' then new.organization_id end,case when tg_op<>'DELETE' then new.legal_entity_id end,case when tg_op<>'DELETE' then new.project_id end)
    ) v(org,legal,project) order by 1,2,3
    loop perform assert_open_commercial_work_scope(target.org,target.legal,target.project); end loop;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;

create trigger closure_terminal_timesheet_entry before insert or update or delete on timesheet_entries
for each row execute function guard_closed_work_scope();
create trigger closure_terminal_timesheet before update or delete on timesheets
for each row execute function guard_closed_work_scope();
create trigger closure_terminal_assignment before insert or update or delete on project_allocations
for each row execute function guard_closed_work_scope();
create trigger a01_guard_closed_assignment_review before insert on assignment_approval_instances
for each row execute function guard_closed_work_scope();

create function assert_commercial_lifecycle_admission_open(org text,legal text,kind text,source_id text) returns void language plpgsql as $$
begin
  -- A direct Repeatable Read writer rejects a fence row changed after its snapshot.
  perform 1 from commercial_lifecycle_admission_fences fence
    where (fence.organization_id,fence.legal_entity_id,fence.entity_type,fence.entity_id)=(org,legal,kind,source_id) for share;
  if commercial_scope_is_closed(org,legal,kind,source_id) then
    raise exception 'The governed lifecycle is closed.' using errcode='CLT01';
  end if;
end $$;

create function guard_closed_commercial_admission() returns trigger language plpgsql as $$
begin
  if not pg_try_advisory_xact_lock(hashtextextended('commercial-lifecycle:'||new.organization_id||':'||new.legal_entity_id,0)) then
    raise exception 'Commercial lifecycle evidence is being checked. Retry the operation.' using errcode='40001';
  end if;
  perform assert_commercial_lifecycle_admission_open(new.organization_id,new.legal_entity_id,'Contract',new.contract_id);
  if tg_table_name in ('commercial_project_bindings','billing_eligibility_events','invoice_draft_batches') then
    perform assert_commercial_lifecycle_admission_open(new.organization_id,new.legal_entity_id,'Engagement',new.engagement_id);
  elsif tg_table_name='commercial_amendments' then
    perform assert_commercial_lifecycle_admission_open(new.organization_id,new.legal_entity_id,new.entity_type,new.entity_id);
  end if;
  return new;
end $$;

create trigger a01_guard_closed_engagement_admission before insert on commercial_engagements
for each row execute function guard_closed_commercial_admission();
create trigger a01_guard_closed_project_admission before insert on commercial_project_bindings
for each row execute function guard_closed_commercial_admission();
create trigger a01_guard_closed_amendment_admission before insert on commercial_amendments
for each row execute function guard_closed_commercial_admission();
create trigger a01_guard_closed_billing_admission before insert on billing_eligibility_events
for each row execute function guard_closed_commercial_admission();
create trigger a01_guard_closed_invoice_admission before insert on invoice_draft_batches
for each row execute function guard_closed_commercial_admission();
