-- Preserve the exact draft, ownership and effective policy that required a request.
create table commercial_approval_prompts (
  id uuid primary key,
  organization_id text not null,
  legal_entity_id text not null,
  candidate_id uuid not null references commercial_rate_candidates(id),
  owner_event_id uuid not null references commercial_candidate_owners(id),
  policy_id uuid not null references commercial_candidate_approval_policies(id),
  actor_id uuid not null references users(id),
  active_role text not null,
  request_id uuid not null,
  operation_id text not null unique,
  event_key text not null default 'commercial.approval_required' check (event_key = 'commercial.approval_required'),
  policy_class text not null default 'ACTION_REQUIRED' check (policy_class = 'ACTION_REQUIRED'),
  template_version integer not null default 1 check (template_version = 1),
  locale text not null check (locale in ('en', 'es', 'fr')),
  title text not null,
  body text not null,
  created_at timestamptz not null default clock_timestamp(),
  foreign key (organization_id, legal_entity_id) references legal_entities(organization_id, id),
  unique (organization_id, legal_entity_id, candidate_id, owner_event_id, policy_id),
  unique (organization_id, legal_entity_id, actor_id, request_id)
);

create table commercial_approval_prompt_recipients (
  id uuid primary key default gen_random_uuid(),
  prompt_id uuid not null references commercial_approval_prompts(id),
  user_id uuid not null references users(id),
  requester_role text,
  owner_role text,
  channel text not null default 'InApp' check (channel = 'InApp'),
  channel_decision text not null default 'Required' check (channel_decision = 'Required'),
  delivery_status text not null default 'Delivered' check (delivery_status = 'Delivered'),
  attempt integer not null default 1 check (attempt = 1),
  delivered_at timestamptz not null default clock_timestamp(),
  check (requester_role is not null or owner_role is not null),
  unique (prompt_id, user_id)
);
create index commercial_prompt_recipient_inbox on commercial_approval_prompt_recipients(user_id, id);
create index commercial_approval_event_operation on commercial_candidate_approval_events(operation_id);

create table commercial_approval_prompt_reads (
  recipient_id uuid primary key references commercial_approval_prompt_recipients(id),
  user_id uuid not null references users(id),
  read_at timestamptz not null default clock_timestamp()
);

create function guard_commercial_approval_prompt() returns trigger language plpgsql as $$
declare
  ctx jsonb := nullif(current_setting('workos.commercial_approval_context', true), '')::jsonb;
  source commercial_rate_candidates;
  ownership commercial_candidate_owners;
  policy commercial_candidate_approval_policies;
begin
  select * into source from commercial_rate_candidates where id = new.candidate_id
    and (organization_id, legal_entity_id) = (new.organization_id, new.legal_entity_id);
  select * into ownership from commercial_candidate_owners where id = new.owner_event_id
    and candidate_id = new.candidate_id and (organization_id, legal_entity_id) = (new.organization_id, new.legal_entity_id);
  select * into policy from commercial_candidate_approval_policies where id = new.policy_id
    and candidate_id = new.candidate_id and (organization_id, legal_entity_id) = (new.organization_id, new.legal_entity_id);
  if source.id is null or ownership.id is null or policy.id is null then
    raise exception 'Exact scoped commercial proposal, owner and policy required.' using errcode = 'CCA02';
  end if;

  -- Serialize with candidate revisions, owner changes, generic requests and adoption.
  perform pg_advisory_xact_lock(hashtext('rate-candidate:' || new.organization_id || ':' || new.legal_entity_id || ':' || source.stream_id));
  perform pg_advisory_xact_lock(hashtext('candidate-owner:' || new.organization_id || ':' || new.legal_entity_id || ':' || source.id));
  if new.organization_id is distinct from ctx->>'organizationId' or new.legal_entity_id is distinct from ctx->>'legalEntityId'
    or new.actor_id::text is distinct from ctx->>'actorId' or new.active_role is distinct from ctx->>'activeRole'
    or new.operation_id is distinct from ctx->>'operationId'
    or (new.actor_id, new.active_role) not in ((source.actor_id, source.active_role), (ownership.owner_user_id, ownership.owner_role)) then
    raise exception 'Current requester or commercial change owner required.' using errcode = 'CCA01';
  end if;

  perform lock_commercial_candidate_identity(new.organization_id, new.legal_entity_id, source.actor_id, source.active_role);
  perform lock_commercial_candidate_identity(new.organization_id, new.legal_entity_id, ownership.owner_user_id, ownership.owner_role);
  perform lock_commercial_candidate_worker_witness(source, source.actor_id, source.active_role);
  perform lock_commercial_candidate_worker_witness(source, ownership.owner_user_id, ownership.owner_role);
  if not commercial_candidate_manager_valid(new.organization_id, new.legal_entity_id, source, new.actor_id, new.active_role)
    or not commercial_approval_inbox_identity_valid(new.organization_id, new.legal_entity_id, source, source.actor_id, source.active_role)
    or not commercial_approval_inbox_identity_valid(new.organization_id, new.legal_entity_id, source, ownership.owner_user_id, ownership.owner_role) then
    raise exception 'Both mandatory relationships must retain scoped source and inbox access.' using errcode = 'CCA01';
  end if;

  if exists (select 1 from commercial_rate_candidates where (organization_id, legal_entity_id, stream_id) =
       (source.organization_id, source.legal_entity_id, source.stream_id) and sequence > source.sequence)
    or exists (select 1 from commercial_candidate_owners where (organization_id, legal_entity_id, candidate_id) =
       (source.organization_id, source.legal_entity_id, source.id) and sequence > ownership.sequence)
    or policy.effective_from > (clock_timestamp() at time zone 'UTC')::date
    or exists (select 1 from commercial_candidate_approval_policies where (organization_id, legal_entity_id, candidate_id) =
       (source.organization_id, source.legal_entity_id, source.id) and sequence > policy.sequence
       and effective_from <= (clock_timestamp() at time zone 'UTC')::date)
    or exists (select 1 from commercial_rate_adoptions where candidate_id = source.id)
    or exists (select 1 from commercial_candidate_approval_instances where candidate_id = source.id
       and owner_event_id = ownership.id and policy_id = policy.id)
    or exists (select 1 from commercial_candidate_approval_events where operation_id = new.operation_id) then
    raise exception 'The exact pre-submission state is unavailable.' using errcode = 'CCA02';
  end if;

  if exists (select 1 from jsonb_array_elements(policy.definition->'stages') stage
    where stage->>'userId' in (source.actor_id::text, ownership.owner_user_id::text)) then
    raise exception 'A reviewer cannot receive this pre-submission prompt.' using errcode = 'CCA01';
  end if;

  -- Version 1 contains no source data or recipient-supplied variables.
  case split_part(lower(policy.definition->>'locale'), '-', 1)
    when 'es' then
      new.locale := 'es';
      new.title := 'Se requiere aprobación comercial';
      new.body := 'Abra la propuesta en la entidad legal seleccionada y complete la solicitud de aprobación.';
    when 'fr' then
      new.locale := 'fr';
      new.title := 'Approbation commerciale requise';
      new.body := 'Ouvrez la proposition dans l’entité juridique sélectionnée et complétez la demande d’approbation.';
    else
      new.locale := 'en';
      new.title := 'Commercial approval required';
      new.body := 'Open the proposal in the selected legal entity and complete the approval request.';
  end case;
  new.created_at := clock_timestamp();
  return new;
end $$;

create function deliver_commercial_approval_prompt() returns trigger language plpgsql as $$
begin
  insert into commercial_approval_prompt_recipients(prompt_id, user_id, requester_role, owner_role)
  select new.id, user_id, max(requester_role), max(owner_role) from (
    select actor_id as user_id, active_role as requester_role, null as owner_role
      from commercial_rate_candidates where id = new.candidate_id
    union all
    select owner_user_id, null, owner_role from commercial_candidate_owners where id = new.owner_event_id
  ) relationships group by user_id;
  return null;
end $$;

create function guard_commercial_prompt_recipient() returns trigger language plpgsql as $$
begin
  if not exists (
    select 1 from commercial_approval_prompts p join commercial_rate_candidates c on c.id = p.candidate_id
      join commercial_candidate_owners o on o.id = p.owner_event_id
    where p.id = new.prompt_id and new.user_id in (c.actor_id, o.owner_user_id)
      and new.requester_role is not distinct from case when new.user_id = c.actor_id then c.active_role end
      and new.owner_role is not distinct from case when new.user_id = o.owner_user_id then o.owner_role end
  ) then
    raise exception 'Only the exact mandatory relationships may receive the prompt.' using errcode = 'CCA01';
  end if;
  new.delivered_at := clock_timestamp();
  return new;
end $$;

create function guard_commercial_prompt_read() returns trigger language plpgsql as $$
declare
  ctx jsonb := nullif(current_setting('workos.work_approval_context', true), '')::jsonb;
  source commercial_rate_candidates;
begin
  select c.* into source from commercial_approval_prompt_recipients r join commercial_approval_prompts p on p.id = r.prompt_id
    join commercial_rate_candidates c on c.id = p.candidate_id
    where r.id = new.recipient_id and r.user_id = new.user_id and r.user_id::text = ctx->>'actorId'
      and (p.organization_id, p.legal_entity_id) = (ctx->>'organizationId', ctx->>'legalEntityId')
      and (r.requester_role = ctx->>'activeRole' or r.owner_role = ctx->>'activeRole');
  if source.id is null then
    raise exception 'Only the named recipient may acknowledge the prompt in scope.' using errcode = 'CCA01';
  end if;
  perform lock_commercial_candidate_identity(source.organization_id, source.legal_entity_id, new.user_id, ctx->>'activeRole');
  perform lock_commercial_candidate_worker_witness(source, new.user_id, ctx->>'activeRole');
  if not commercial_approval_inbox_identity_valid(source.organization_id, source.legal_entity_id, source, new.user_id, ctx->>'activeRole') then
    raise exception 'Current commercial source and inbox access are required.' using errcode = 'CCA01';
  end if;
  new.read_at := clock_timestamp();
  return new;
end $$;

create function reject_commercial_prompt_approval_operation() returns trigger language plpgsql as $$
begin
  if exists (select 1 from commercial_approval_prompts where operation_id = new.operation_id) then
    raise exception 'Pre-submission and generic approval notices require separate operations.' using errcode = 'CCA02';
  end if;
  return new;
end $$;

create trigger commercial_prompt_validate before insert on commercial_approval_prompts
  for each row execute function guard_commercial_approval_prompt();
create trigger commercial_prompt_deliver after insert on commercial_approval_prompts
  for each row execute function deliver_commercial_approval_prompt();
create trigger commercial_prompt_recipient_validate before insert on commercial_approval_prompt_recipients
  for each row execute function guard_commercial_prompt_recipient();
create trigger commercial_prompt_read_validate before insert on commercial_approval_prompt_reads
  for each row execute function guard_commercial_prompt_read();
create trigger commercial_prompt_approval_operation before insert on commercial_candidate_approval_events
  for each row execute function reject_commercial_prompt_approval_operation();

create trigger commercial_prompt_immutable before update or delete on commercial_approval_prompts
  for each row execute function reject_commercial_draft_rewrite();
create trigger commercial_prompt_recipient_immutable before update or delete on commercial_approval_prompt_recipients
  for each row execute function reject_commercial_draft_rewrite();
create trigger commercial_prompt_read_immutable before update or delete on commercial_approval_prompt_reads
  for each row execute function reject_commercial_draft_rewrite();
