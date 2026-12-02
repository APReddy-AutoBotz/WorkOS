alter table budget_approval_policies add column minimum_budget_value numeric,
  add column minimum_budget_currency text,
  add constraint budget_approval_minimum_value_valid check (
    (minimum_budget_value is null and minimum_budget_currency is null)
    or (entity_type in ('Engagement','Project') and enabled
      and minimum_budget_value is not null and minimum_budget_value>=0
      and minimum_budget_value<100000000000000 and scale(minimum_budget_value)<=4
      and minimum_budget_currency is not null and minimum_budget_currency ~ '^[A-Z]{3}$'));

create function budget_approval_source_currency(org text,legal text,kind text,entity text)
returns text language sql stable as $$
  select case kind
    when 'Engagement' then (select currency from commercial_engagements
      where (organization_id,legal_entity_id,id)=(org,legal,entity))
    when 'Project' then (select currency from commercial_project_bindings
      where (organization_id,legal_entity_id,project_id)=(org,legal,entity))
  end
$$;

create function budget_approval_value_requires_review(p budget_approval_policies,native_currency text,prior_terms jsonb,next_terms jsonb)
returns boolean language sql immutable as $$
  select case
    when not budget_approval_changed(prior_terms,next_terms) then false
    when p.minimum_budget_value is null or p.minimum_budget_currency is distinct from native_currency then true
    when budget_approval_changed(prior_terms-'budget',next_terms-'budget') then true
    else coalesce((next_terms->>'budget')::numeric>=p.minimum_budget_value,true)
  end
$$;

create function budget_approval_value_routing(org text,legal text,kind text,entity text,prior_terms jsonb,next_terms jsonb)
returns table(policy_id uuid,requires_review boolean) language sql stable as $$
  select p.id,budget_approval_value_requires_review(p,budget_approval_source_currency(org,legal,kind,entity),prior_terms,next_terms)
  from budget_approval_policies p
  where p.id=budget_approval_current_policy(org,legal,kind,entity) and p.minimum_budget_value is not null
$$;

create or replace function guard_budget_amendment_adoption() returns trigger language plpgsql as $$
declare policy uuid; d budget_approval_drafts; p budget_approval_policies; preceding commercial_amendments; initial numeric; native_currency text; prior_terms jsonb; next_terms jsonb; ctx jsonb;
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
      select budget,currency into initial,native_currency from commercial_engagements where (organization_id,legal_entity_id,id)=(new.organization_id,new.legal_entity_id,new.entity_id);
    else
      select budget_allocation,currency into initial,native_currency from commercial_project_bindings where (organization_id,legal_entity_id,project_id)=(new.organization_id,new.legal_entity_id,new.entity_id);
    end if;
  end if;
  prior_terms:=coalesce(preceding.after_value->'terms','{}') || jsonb_build_object('budget',coalesce(preceding.budget,initial));
  next_terms:=coalesce(new.after_value->'terms','{}') || jsonb_build_object('budget',new.budget);
  select * into p from budget_approval_policies where id=policy;
  if p.minimum_budget_value is not null then
    if preceding.id is not null then
      native_currency:=budget_approval_source_currency(new.organization_id,new.legal_entity_id,new.entity_type,new.entity_id);
    end if;
    if (new.after_value->'terms'->>'budget')::numeric is distinct from new.budget then
      raise exception 'Budget terms do not match the amendment' using errcode='BAP02';
    end if;
    if not budget_approval_value_requires_review(p,native_currency,prior_terms,next_terms) then
      if new.budget_approval_id is not null or new.approval_reference='Staged budget review' then
        raise exception 'The amendment requires its direct approval reference' using errcode='BAP02';
      end if;
      return new;
    end if;
  elsif new.budget_approval_id is null and not budget_approval_changed(prior_terms,next_terms) then
    return new;
  end if;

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

create function guard_budget_value_stage() returns trigger language plpgsql as $$
declare d budget_approval_drafts; p budget_approval_policies;
begin
  select * into d from budget_approval_drafts where id=new.draft_id;
  select * into p from budget_approval_policies where id=d.policy_id;
  if p.minimum_budget_value is not null and not budget_approval_value_requires_review(p,
    budget_approval_source_currency(p.organization_id,p.legal_entity_id,p.entity_type,p.entity_id),d.before_terms,d.after_terms) then
    raise exception 'Budget amendment falls outside the active review policy' using errcode='BAP02';
  end if;
  return new;
end $$;

-- The existing stage guard checks the current policy and acquires the scoped lock first.
create trigger budget_value_stage_guard before insert on budget_approval_transitions
  for each row execute function guard_budget_value_stage();
