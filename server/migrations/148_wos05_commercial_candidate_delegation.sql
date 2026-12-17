-- A commercial grant is restricted to one candidate class and explicit source versions.
-- The existing invoice or worker predicate is wrapped without changing its callers.

create function worker_or_invoice_delegation_valid(d canonical_delegations) returns boolean language plpgsql stable as $$
declare x jsonb := d.definition; target uuid; held_role text; b invoice_draft_batches; batch_key text;
begin
 if x->'sourceKinds' is distinct from '["Invoice"]'::jsonb then return worker_canonical_delegation_valid(d); end if;
 if exists(select from unnest(array['delegateUserId','role','clockBasis','cohort','startsAt','endsAt']) key
     where jsonb_typeof(x->key) is distinct from 'string')
   or not(x?&array['delegateUserId','role','invoiceBatchIds','sourceKinds','clockBasis','cohort','startsAt','endsAt'])
   or (select count(*) from jsonb_object_keys(x))<>8 or x->>'clockBasis'<>'UTC' or x->>'cohort'<>'NewInstances'
   or x->>'delegateUserId' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   or length(x->>'role') not between 1 and 100 or jsonb_typeof(x->'invoiceBatchIds') is distinct from 'array'
   or jsonb_array_length(x->'invoiceBatchIds') not between 1 and 200
   or x->>'startsAt' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
   or x->>'endsAt' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
   or (x->>'startsAt')::timestamptz >= (x->>'endsAt')::timestamptz
   or x->'invoiceBatchIds' is distinct from (select jsonb_agg(id order by id collate "C")
      from (select distinct value id from jsonb_array_elements_text(x->'invoiceBatchIds')) ids)
 then return false; end if;
 target := (x->>'delegateUserId')::uuid;
 held_role := x->>'role';
 if target is null or target=d.delegator_user_id then return false; end if;
 if not exists(select from users u join employees worker on worker.id=u.employee_record_id
   where u.id=target and u.status='Active' and worker.status='Active'
     and worker.organization_id=d.organization_id and worker.legal_entity_id=d.legal_entity_id
     and not exists(select from users named where named.id=d.delegator_user_id and named.employee_record_id=worker.id))
 then return false; end if;
 for batch_key in select value from jsonb_array_elements_text(x->'invoiceBatchIds') loop
   if batch_key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return false; end if;
   select * into b from invoice_draft_batches where id=batch_key::uuid
     and organization_id=d.organization_id and legal_entity_id=d.legal_entity_id;
   if not found or invoice_batch_governed_state(b.id) not in ('Draft','Under Review')
     or invoice_delegation_role_can_review(b,d.delegator_user_id,held_role) is not true
     or invoice_delegation_role_can_review(b,target,held_role) is not true then return false; end if;
 end loop;
 return true;
exception when others then return false;
end $$;

create function commercial_delegation_kind(definition jsonb) returns text language sql immutable as $$
 select case definition->'sourceKinds' when '["CommercialBilling"]'::jsonb then 'billing'
   when '["CommercialCost"]'::jsonb then 'cost' end;
$$;

create function commercial_delegation_reader(d canonical_delegations, actor uuid, held_role text)
returns boolean language sql stable as $$
 select held_role=d.definition->>'role' and not exists (
   select from jsonb_array_elements_text(d.definition->'commercialCandidateIds') pick(id)
   left join commercial_rate_candidates c on c.id=pick.id::uuid and c.organization_id=d.organization_id
     and c.legal_entity_id=d.legal_entity_id and c.kind=commercial_delegation_kind(d.definition)
   where c.id is null or commercial_stage_notice_reader(c,actor,held_role) is not true);
$$;

create or replace function canonical_delegation_valid(d canonical_delegations) returns boolean language plpgsql stable as $$
declare x jsonb := d.definition; target uuid; held_role text; candidate_key text; c commercial_rate_candidates;
begin
 if commercial_delegation_kind(x) is null then return worker_or_invoice_delegation_valid(d); end if;
 if exists(select from unnest(array['delegateUserId','role','clockBasis','cohort','startsAt','endsAt']) key
       where jsonb_typeof(x->key) is distinct from 'string')
   or not(x?&array['delegateUserId','role','commercialCandidateIds','sourceKinds','clockBasis','cohort','startsAt','endsAt'])
   or (select count(*) from jsonb_object_keys(x))<>8 or x->>'clockBasis'<>'UTC' or x->>'cohort'<>'NewInstances'
   or x->>'delegateUserId' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   or length(x->>'role') not between 1 and 100 or jsonb_typeof(x->'commercialCandidateIds') is distinct from 'array'
   or jsonb_array_length(x->'commercialCandidateIds') not between 1 and 200
   or x->>'startsAt' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
   or x->>'endsAt' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
   or (x->>'startsAt')::timestamptz >= (x->>'endsAt')::timestamptz
   or x->'commercialCandidateIds' is distinct from (select jsonb_agg(id order by id collate "C")
     from (select distinct value id from jsonb_array_elements_text(x->'commercialCandidateIds')) ids)
 then return false; end if;
 target := (x->>'delegateUserId')::uuid;
 held_role := x->>'role';
 if target=d.delegator_user_id or not exists(
   select from users u join employees w on w.id=u.employee_record_id where u.id=target and u.status='Active'
     and w.status='Active' and (w.organization_id,w.legal_entity_id)=(d.organization_id,d.legal_entity_id)
     and not exists(select from users named where named.id=d.delegator_user_id and named.employee_record_id=w.id)
 ) then return false; end if;
 for candidate_key in select value from jsonb_array_elements_text(x->'commercialCandidateIds') loop
   if candidate_key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return false; end if;
   select * into c from commercial_rate_candidates where id=candidate_key::uuid
     and (organization_id,legal_entity_id)=(d.organization_id,d.legal_entity_id)
     and kind=commercial_delegation_kind(x);
   if not found or commercial_stage_notice_reader(c,d.delegator_user_id,held_role) is not true
     or commercial_stage_notice_reader(c,target,held_role) is not true
     or commercial_candidate_decider_valid(d.organization_id,d.legal_entity_id,c,d.delegator_user_id,held_role) is not true
     or commercial_candidate_decider_valid(d.organization_id,d.legal_entity_id,c,target,held_role) is not true
     or (c.kind='cost' and exists(select from users u where u.id=target and u.employee_record_id=c.binding_id))
   then return false; end if;
 end loop;
 return true;
exception when data_exception then return false;
end $$;

create function lock_commercial_grant_change() returns trigger language plpgsql as $$
declare kind text; c commercial_rate_candidates; target uuid; held text;
begin
 if tg_table_name='canonical_delegation_revocations' then
   perform d.id from canonical_delegations d where d.id=new.delegation_id
     and commercial_delegation_kind(d.definition) is not null for update;
   return new;
 end if;
 kind := commercial_delegation_kind(new.definition);
 if kind is null then return new; end if;
 target := (new.definition->>'delegateUserId')::uuid;
 held := new.definition->>'role';
 perform pg_advisory_xact_lock(hashtextextended('commercial-delegation:'||new.organization_id||':'||
   new.legal_entity_id||':'||new.delegator_user_id||':'||held||':'||kind,0));
 for c in select candidate.* from commercial_rate_candidates candidate
   join jsonb_array_elements_text(new.definition->'commercialCandidateIds') pick(id) on candidate.id=pick.id::uuid
   order by candidate.id loop
   if not lock_commercial_stage_notice_reader(c,new.delegator_user_id,held)
     or not lock_commercial_stage_notice_reader(c,target,held)
   then raise exception 'Commercial delegation source access changed.' using errcode='CDG01'; end if;
 end loop;
 perform w.id from employees w join users u on u.employee_record_id=w.id where u.id=target for share of w;
 if not canonical_delegation_valid(new) then
   raise exception 'Commercial delegation authority changed.' using errcode='CDG01';
 end if;
 if exists(select from canonical_delegations d where d.organization_id=new.organization_id
   and d.legal_entity_id=new.legal_entity_id and d.delegator_user_id=new.delegator_user_id
   and d.definition->>'role'=new.definition->>'role' and commercial_delegation_kind(d.definition)=kind
   and not exists(select from canonical_delegation_revocations r where r.delegation_id=d.id)
   and d.definition->'commercialCandidateIds' ?| array(select jsonb_array_elements_text(new.definition->'commercialCandidateIds'))
   and tstzrange((d.definition->>'startsAt')::timestamptz,(d.definition->>'endsAt')::timestamptz,'[)')
     && tstzrange((new.definition->>'startsAt')::timestamptz,(new.definition->>'endsAt')::timestamptz,'[)'))
 then raise exception 'Overlapping commercial delegation has ambiguous authority.' using errcode='CDG02'; end if;
 return new;
end $$;
-- The existing canonical guard validates the shape before these trigger names run.
create trigger retain_commercial_grant_overlap before insert on canonical_delegations
 for each row execute function lock_commercial_grant_change();
create trigger retain_commercial_grant_revocation_lock before insert on canonical_delegation_revocations
 for each row execute function lock_commercial_grant_change();

create table commercial_delegation_bindings (
 id uuid primary key default gen_random_uuid(),
 instance_id uuid not null references commercial_candidate_approval_instances(id),
 stage integer not null check(stage between 0 and 9),
 delegation_id uuid not null references canonical_delegations(id),
 delegate_generation bigint not null check(delegate_generation>=0),
 unique(instance_id,stage)
);
create table commercial_delegated_decisions (
 transition_id uuid primary key references commercial_candidate_approval_transitions(id),
 binding_id uuid not null references commercial_delegation_bindings(id)
);
create function guard_commercial_delegation_evidence() returns trigger language plpgsql as $$
begin
 if tg_op<>'INSERT' or pg_trigger_depth()<>2 then
   raise exception 'Commercial delegation evidence derives from the review transaction.' using errcode='CCA02';
 end if;
 return new;
end $$;
create trigger retain_commercial_delegation_binding before insert or update or delete on commercial_delegation_bindings
 for each row execute function guard_commercial_delegation_evidence();
create trigger retain_commercial_delegated_decision before insert or update or delete on commercial_delegated_decisions
 for each row execute function guard_commercial_delegation_evidence();

create function commercial_delegate_independent(i commercial_candidate_approval_instances, actor uuid)
returns boolean language sql stable as $$
 select exists(
   select from users u join employees w on w.id=u.employee_record_id
   join commercial_rate_candidates c on c.id=i.candidate_id
   join commercial_candidate_owners o on o.id=i.owner_event_id
   join commercial_candidate_approval_policies p on p.id=i.policy_id
   where u.id=actor and u.status='Active' and w.status='Active'
     and (w.organization_id,w.legal_entity_id)=(i.organization_id,i.legal_entity_id)
     and (c.kind<>'cost' or w.id<>c.binding_id)
     and not exists(select from users party where party.id in(i.requester_user_id,o.owner_user_id,c.actor_id,p.actor_id)
       and (party.id=u.id or party.employee_record_id=w.id))
     and not exists(select from jsonb_array_elements(p.definition->'stages') stage
       join users named on named.id=(stage->>'userId')::uuid
       where named.id=u.id or named.employee_record_id=w.id));
$$;

create function commercial_delegation_eligible(b commercial_delegation_bindings, observed_at timestamptz)
returns boolean language sql stable as $$
 select exists(select from canonical_delegations d
   join commercial_candidate_approval_instances i on i.id=b.instance_id
   join commercial_rate_candidates c on c.id=i.candidate_id
   join commercial_candidate_approval_policies p on p.id=i.policy_id
   where d.id=b.delegation_id and (d.organization_id,d.legal_entity_id)=(i.organization_id,i.legal_entity_id)
     and c.kind=commercial_delegation_kind(d.definition) and d.definition->'commercialCandidateIds'?c.id::text
     and p.definition->'stages'->b.stage->>'userId'=d.delegator_user_id::text
     and p.definition->'stages'->b.stage->>'role'=d.definition->>'role'
     and observed_at>=(d.definition->>'startsAt')::timestamptz and observed_at<(d.definition->>'endsAt')::timestamptz
     and not exists(select from canonical_delegation_revocations r where r.delegation_id=d.id)
     and b.delegate_generation=invoice_reviewer_generation((d.definition->>'delegateUserId')::uuid)
     and commercial_delegate_independent(i,(d.definition->>'delegateUserId')::uuid)
     and commercial_stage_notice_reader(c,(d.definition->>'delegateUserId')::uuid,d.definition->>'role')
     and commercial_stage_notice_reader(c,d.delegator_user_id,d.definition->>'role')
     and commercial_candidate_decider_valid(i.organization_id,i.legal_entity_id,c,(d.definition->>'delegateUserId')::uuid,d.definition->>'role')
     and commercial_candidate_decider_valid(i.organization_id,i.legal_entity_id,c,d.delegator_user_id,d.definition->>'role'));
$$;

create function bind_commercial_delegation() returns trigger language plpgsql as $$
declare c commercial_rate_candidates; configured record; d canonical_delegations; target uuid; held text;
begin
 select * into strict c from commercial_rate_candidates where id=new.candidate_id;
 for configured in select def,ordinality::integer-1 as stage from commercial_candidate_approval_policies p
   cross join lateral jsonb_array_elements(p.definition->'stages') with ordinality as s(def,ordinality)
   where p.id=new.policy_id loop
   held := configured.def->>'role';
   for d in select g.* from canonical_delegations g where (g.organization_id,g.legal_entity_id)=(new.organization_id,new.legal_entity_id)
     and g.delegator_user_id=(configured.def->>'userId')::uuid and g.definition->>'role'=held
     and commercial_delegation_kind(g.definition)=c.kind and g.definition->'commercialCandidateIds'?c.id::text
     and g.created_at<=new.created_at and new.created_at>=(g.definition->>'startsAt')::timestamptz
     and new.created_at<(g.definition->>'endsAt')::timestamptz
     order by g.id for share loop
     target := (d.definition->>'delegateUserId')::uuid;
     if not exists(select from canonical_delegation_revocations r where r.delegation_id=d.id)
       and lock_commercial_stage_notice_reader(c,d.delegator_user_id,held)
       and lock_commercial_stage_notice_reader(c,target,held)
       and commercial_candidate_decider_valid(new.organization_id,new.legal_entity_id,c,d.delegator_user_id,held)
       and commercial_delegate_independent(new,target)
       and commercial_candidate_decider_valid(new.organization_id,new.legal_entity_id,c,target,held)
     then
       perform w.id from employees w join users u on u.employee_record_id=w.id where u.id=target for share of w;
       if commercial_delegate_independent(new,target) then
         insert into commercial_delegation_bindings(instance_id,stage,delegation_id,delegate_generation)
           values(new.id,configured.stage,d.id,invoice_reviewer_generation(target));
       end if;
     end if;
   end loop;
 end loop;
 return null;
end $$;
create trigger retain_commercial_delegations after insert on commercial_candidate_approval_instances
 for each row execute function bind_commercial_delegation();

create function commercial_delegated_stage_actor(instance uuid, stage_no integer, observed_at timestamptz)
returns uuid language sql stable as $$
 select (d.definition->>'delegateUserId')::uuid from commercial_delegation_bindings b
 join canonical_delegations d on d.id=b.delegation_id where b.instance_id=instance and b.stage=stage_no
   and commercial_delegation_eligible(b,observed_at);
$$;

create function lock_commercial_stage_delegate(i commercial_candidate_approval_instances, stage_no integer, observed_at timestamptz)
returns uuid language plpgsql as $$
declare b commercial_delegation_bindings; d canonical_delegations; c commercial_rate_candidates; target uuid; held text;
begin
 select * into b from commercial_delegation_bindings where instance_id=i.id and stage=stage_no;
 if not found then return null; end if;
 select * into strict d from canonical_delegations where id=b.delegation_id for share;
 if not commercial_delegation_eligible(b,coalesce(observed_at,clock_timestamp())) then return null; end if;
 select * into strict c from commercial_rate_candidates where id=i.candidate_id;
 target := (d.definition->>'delegateUserId')::uuid;
 held := d.definition->>'role';
 if lock_commercial_stage_notice_reader(c,d.delegator_user_id,held)
   and lock_commercial_stage_notice_reader(c,target,held) then
   perform party.id from users party where party.id in(
     select owner_user_id from commercial_candidate_owners where id=i.owner_event_id
     union select actor_id from commercial_candidate_approval_policies where id=i.policy_id
     union select (stage->>'userId')::uuid from commercial_candidate_approval_policies p
       cross join lateral jsonb_array_elements(p.definition->'stages') stage where p.id=i.policy_id
     union select c.actor_id union select i.requester_user_id
   ) order by party.id for share;
   perform w.id from employees w join users u on u.employee_record_id=w.id where u.id=target for share of w;
   if commercial_delegation_eligible(b,coalesce(observed_at,clock_timestamp())) then return target; end if;
 end if;
 return null;
end $$;

create function retain_commercial_delegated_actor() returns trigger language plpgsql as $$
declare named uuid; pin uuid;
begin
 select (p.definition->'stages'->new.stage->>'userId')::uuid into strict named
 from commercial_candidate_approval_instances i join commercial_candidate_approval_policies p on p.id=i.policy_id
 where i.id=new.instance_id;
 if new.actor_id<>named then
   select id into strict pin from commercial_delegation_bindings where instance_id=new.instance_id and stage=new.stage;
   insert into commercial_delegated_decisions(transition_id,binding_id) values(new.id,pin);
 end if;
 return null;
end $$;
create trigger retain_commercial_delegated_actor after insert on commercial_candidate_approval_transitions
 for each row execute function retain_commercial_delegated_actor();

create function commercial_delegated_notice_visible(i commercial_candidate_approval_instances, stage_no integer,
  actor uuid, held text) returns boolean language sql stable as $$
 select not exists(select from commercial_delegation_bindings b join canonical_delegations d on d.id=b.delegation_id
   join commercial_rate_candidates c on c.id=i.candidate_id
   where b.instance_id=i.id and b.stage=stage_no and d.definition->>'delegateUserId'=actor::text
     and (d.definition->>'role' is distinct from held or commercial_stage_notice_reader(c,actor,held) is not true));
$$;

create function guard_commercial_delegated_action_read() returns trigger language plpgsql as $$
declare ctx jsonb; binding record;
begin
 select i as instance,e.stage,c as candidate into binding
 from commercial_candidate_approval_recipients r join commercial_candidate_approval_events e on e.id=r.event_id
 join commercial_candidate_approval_instances i on i.id=e.instance_id join commercial_rate_candidates c on c.id=i.candidate_id
 join commercial_delegation_bindings b on b.instance_id=i.id and b.stage=e.stage
 join canonical_delegations d on d.id=b.delegation_id
 where r.id=new.recipient_id and e.event_key='approval.action_required' and d.definition->>'delegateUserId'=new.user_id::text;
 if not found then return new; end if;
 ctx := nullif(current_setting('workos.commercial_approval_context',true),'')::jsonb;
 if not lock_commercial_stage_notice_reader(binding.candidate,new.user_id,ctx->>'activeRole') or
   commercial_delegated_notice_visible(binding.instance,binding.stage,new.user_id,ctx->>'activeRole') is not true
 then raise exception 'Current delegated candidate scope is required.' using errcode='CCA01'; end if;
 return new;
end $$;
create trigger guard_commercial_delegated_action_read before insert on commercial_candidate_approval_reads
 for each row execute function guard_commercial_delegated_action_read();

-- Preserve the prior stage and convergence checks while admitting an eligible bound actor.
create or replace function guard_commercial_candidate_approval_append() returns trigger language plpgsql as $$
declare ctx jsonb;i commercial_candidate_approval_instances;p commercial_candidate_approval_policies;c commercial_rate_candidates;o commercial_candidate_owners;last commercial_candidate_approval_transitions;subject_user uuid;subject_role text;n int;stage_def jsonb;
begin
 begin ctx=nullif(current_setting('workos.commercial_approval_context',true),'')::jsonb;exception when others then ctx=null;end;
 if ctx is null or not exists(select 1 from users u join user_roles ur on ur.user_id=u.id join roles r on r.id=ur.role_id join user_organization_scopes s on s.user_id=u.id where u.id::text=ctx->>'actorId' and u.status='Active' and r.name=ctx->>'activeRole' and s.organization_id=ctx->>'organizationId' and s.legal_entity_id=ctx->>'legalEntityId' and s.active) then raise exception 'Use the scoped commercial approval command.' using errcode='CCA01';end if;
 if tg_table_name='commercial_candidate_approval_policies' then
  select * into c from commercial_rate_candidates where id=new.candidate_id and organization_id=new.organization_id and legal_entity_id=new.legal_entity_id;
  if c.id is not null then perform pg_advisory_xact_lock(hashtext('rate-candidate:'||new.organization_id||':'||new.legal_entity_id||':'||c.stream_id::text));perform pg_advisory_xact_lock(hashtext('candidate-owner:'||new.organization_id||':'||new.legal_entity_id||':'||c.id::text));end if;
  perform lock_commercial_candidate_identity(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role);if c.id is not null then perform lock_commercial_candidate_worker_witness(c,new.actor_id,new.active_role);end if;
  select * into p from commercial_candidate_approval_policies where organization_id=new.organization_id and legal_entity_id=new.legal_entity_id and candidate_id=new.candidate_id order by sequence desc limit 1;
  if c.id is null or new.organization_id is distinct from ctx->>'organizationId' or new.legal_entity_id is distinct from ctx->>'legalEntityId' or new.actor_id::text is distinct from ctx->>'actorId' or new.active_role is distinct from ctx->>'activeRole' or new.operation_id is distinct from ctx->>'operationId' or not commercial_candidate_manager_valid(new.organization_id,new.legal_entity_id,c,new.actor_id,new.active_role) or new.definition->>'candidateId'<>new.candidate_id::text or new.definition->>'kind'<>c.kind or new.sequence<>coalesce(p.sequence,0)+1 or new.previous_id is distinct from p.id or new.effective_from<(clock_timestamp() at time zone 'UTC')::date then raise exception 'Explicit current scoped commercial policy required.' using errcode='CCA01';end if;
  for stage_def in select value from jsonb_array_elements(new.definition->'stages') loop perform lock_commercial_candidate_identity(new.organization_id,new.legal_entity_id,(stage_def->>'userId')::uuid,stage_def->>'role');perform lock_commercial_candidate_worker_witness(c,(stage_def->>'userId')::uuid,stage_def->>'role');if not commercial_candidate_decider_valid(new.organization_id,new.legal_entity_id,c,(stage_def->>'userId')::uuid,stage_def->>'role') then raise exception 'Every named approver must retain independent source and decision authority.' using errcode='CCA01';end if;end loop;return new;
 elsif tg_table_name='commercial_candidate_approval_instances' then
  select * into c from commercial_rate_candidates where id=new.candidate_id;select * into p from commercial_candidate_approval_policies where id=new.policy_id;select * into o from commercial_candidate_owners where id=new.owner_event_id;
  if c.id is not null then perform pg_advisory_xact_lock(hashtext('rate-candidate:'||new.organization_id||':'||new.legal_entity_id||':'||c.stream_id::text));perform pg_advisory_xact_lock(hashtext('candidate-owner:'||new.organization_id||':'||new.legal_entity_id||':'||c.id::text));end if;
  perform lock_commercial_candidate_identity(new.organization_id,new.legal_entity_id,new.requester_user_id,new.active_role);if c.id is not null then perform lock_commercial_candidate_worker_witness(c,new.requester_user_id,new.active_role);end if;if o.id is not null then perform lock_commercial_candidate_identity(new.organization_id,new.legal_entity_id,o.owner_user_id,o.owner_role);if c.id is not null then perform lock_commercial_candidate_worker_witness(c,o.owner_user_id,o.owner_role);end if;end if;
  if c.id is null or p.id is null or new.organization_id is distinct from ctx->>'organizationId' or new.legal_entity_id is distinct from ctx->>'legalEntityId' or new.requester_user_id::text is distinct from ctx->>'actorId' or new.active_role is distinct from ctx->>'activeRole' or new.operation_id is distinct from ctx->>'operationId' or not commercial_candidate_manager_valid(new.organization_id,new.legal_entity_id,c,new.requester_user_id,new.active_role) or not commercial_candidate_approval_is_current(new) then raise exception 'The exact current candidate, owner and policy are required.' using errcode='CCA02';end if;
  if not commercial_approval_inbox_identity_valid(new.organization_id,new.legal_entity_id,c,new.requester_user_id,new.active_role) then raise exception 'Requester must retain scoped source and inbox access.' using errcode='CCA01';end if;
  if c.kind='cost' then
   if(select count(*) from users u join user_organization_scopes sc on sc.user_id=u.id where u.employee_record_id=c.binding_id and u.status='Active' and sc.organization_id=new.organization_id and sc.legal_entity_id=new.legal_entity_id and sc.active)<>1 then raise exception 'Affected worker account is unavailable.' using errcode='CCA02';end if;
   select u.id into subject_user from users u join user_organization_scopes sc on sc.user_id=u.id where u.employee_record_id=c.binding_id and u.status='Active' and sc.organization_id=new.organization_id and sc.legal_entity_id=new.legal_entity_id and sc.active;
  end if;
  for stage_def in select value from jsonb_array_elements(p.definition->'stages') loop
   perform lock_commercial_candidate_identity(new.organization_id,new.legal_entity_id,(stage_def->>'userId')::uuid,stage_def->>'role');perform lock_commercial_candidate_worker_witness(c,(stage_def->>'userId')::uuid,stage_def->>'role');
   if (stage_def->>'userId')::uuid=new.requester_user_id or (subject_user is not null and (stage_def->>'userId')::uuid=subject_user) or not commercial_candidate_decider_valid(new.organization_id,new.legal_entity_id,c,(stage_def->>'userId')::uuid,stage_def->>'role') then raise exception 'A distinct current scoped approver is required at every stage.' using errcode='CCA02';end if;
  end loop;
  if exists(select 1 from commercial_candidate_approval_instances x where x.organization_id=new.organization_id and x.legal_entity_id=new.legal_entity_id and x.candidate_id=new.candidate_id and x.owner_event_id=new.owner_event_id and x.policy_id=new.policy_id and not exists(select 1 from commercial_candidate_approval_transitions t where t.instance_id=x.id and(t.decision='Rejected' or t.sequence=jsonb_array_length(p.definition->'stages'))) and not exists(select 1 from commercial_candidate_approval_invalidations z where z.instance_id=x.id)) then raise exception 'Current review is already pending.' using errcode='CCA02';end if;return new;
 elsif tg_table_name='commercial_candidate_approval_reads' then
  if new.user_id::text is distinct from ctx->>'actorId' or not exists(select 1 from commercial_candidate_approval_recipients r join commercial_candidate_approval_events e on e.id=r.event_id join commercial_candidate_approval_instances a on a.id=e.instance_id where r.id=new.recipient_id and r.user_id=new.user_id and r.in_app and a.organization_id=ctx->>'organizationId' and a.legal_entity_id=ctx->>'legalEntityId') then raise exception 'Only the owned recipient may acknowledge.' using errcode='CCA01';end if;return new;
 elsif tg_table_name='commercial_candidate_approval_deliveries' then select a.* into i from commercial_candidate_approval_instances a join commercial_candidate_approval_events e on e.instance_id=a.id join commercial_candidate_approval_recipients r on r.event_id=e.id where r.id=new.recipient_id and r.in_app;
 elsif tg_table_name='commercial_candidate_approval_recipients' then select a.* into i from commercial_candidate_approval_instances a join commercial_candidate_approval_events e on e.instance_id=a.id where e.id=new.event_id;
 else select * into i from commercial_candidate_approval_instances where id=new.instance_id;end if;
 if i.id is null or i.organization_id is distinct from ctx->>'organizationId' or i.legal_entity_id is distinct from ctx->>'legalEntityId' or i.id::text is distinct from ctx->>'instanceId' then raise exception 'Approval scope is unavailable.' using errcode='CCA01';end if;
 if tg_table_name='commercial_candidate_approval_invalidations' then
  select * into c from commercial_rate_candidates where id=i.candidate_id;select * into p from commercial_candidate_approval_policies where id=i.policy_id;
  perform pg_advisory_xact_lock(hashtext('rate-candidate:'||i.organization_id||':'||i.legal_entity_id||':'||c.stream_id::text));perform pg_advisory_xact_lock(hashtext('candidate-owner:'||i.organization_id||':'||i.legal_entity_id||':'||c.id::text));
  perform lock_commercial_candidate_identity(i.organization_id,i.legal_entity_id,new.actor_id,new.active_role);perform lock_commercial_candidate_worker_witness(c,new.actor_id,new.active_role);select * into last from commercial_candidate_approval_transitions where instance_id=i.id order by sequence desc limit 1;
  if new.actor_id::text is distinct from ctx->>'actorId' or new.active_role is distinct from ctx->>'activeRole' or new.operation_id is distinct from ctx->>'operationId' or not commercial_candidate_manager_valid(i.organization_id,i.legal_entity_id,c,new.actor_id,new.active_role) or last.decision='Rejected' or coalesce(last.sequence,0)>=jsonb_array_length(p.definition->'stages') or exists(select 1 from commercial_candidate_approval_invalidations where instance_id=i.id) then raise exception 'Only a scoped pending commercial review may be cancelled.' using errcode='CCA02';end if;return new;
 end if;
 if tg_table_name='commercial_candidate_approval_transitions' then
  select * into c from commercial_rate_candidates where id=i.candidate_id;select * into p from commercial_candidate_approval_policies where id=i.policy_id;select * into o from commercial_candidate_owners where id=i.owner_event_id;
  perform pg_advisory_xact_lock(hashtext('rate-candidate:'||i.organization_id||':'||i.legal_entity_id||':'||c.stream_id::text));perform pg_advisory_xact_lock(hashtext('candidate-owner:'||i.organization_id||':'||i.legal_entity_id||':'||c.id::text));
  perform lock_commercial_candidate_identity(i.organization_id,i.legal_entity_id,new.actor_id,new.active_role);perform lock_commercial_candidate_identity(i.organization_id,i.legal_entity_id,o.owner_user_id,o.owner_role);perform lock_commercial_candidate_identity(i.organization_id,i.legal_entity_id,i.requester_user_id,i.active_role);perform lock_commercial_candidate_worker_witness(c,new.actor_id,new.active_role);perform lock_commercial_candidate_worker_witness(c,o.owner_user_id,o.owner_role);perform lock_commercial_candidate_worker_witness(c,i.requester_user_id,i.active_role);
  select * into last from commercial_candidate_approval_transitions where instance_id=i.id order by sequence desc limit 1;n=coalesce(last.sequence,0);
  if c.kind='cost' then
   select u.id into subject_user from users u join user_organization_scopes s on s.user_id=u.id where u.employee_record_id=c.binding_id and u.status='Active' and s.organization_id=i.organization_id and s.legal_entity_id=i.legal_entity_id and s.active order by u.id limit 1;
   select r.name into subject_role from user_roles ur join roles r on r.id=ur.role_id where ur.user_id=subject_user and (exists(select 1 from role_permissions rp where rp.role_name=r.name and rp.permission_key='employees.view' and rp.enabled) or exists(select 1 from user_permission_grants g where g.user_id=subject_user and g.permission_key='employees.view')) and (exists(select 1 from role_permissions rp where rp.role_name=r.name and rp.permission_key='notifications.view' and rp.enabled) or exists(select 1 from user_permission_grants g where g.user_id=subject_user and g.permission_key='notifications.view')) order by r.name limit 1;
   if subject_user is not null and subject_role is not null then perform lock_commercial_candidate_identity(i.organization_id,i.legal_entity_id,subject_user,subject_role);end if;
  end if;
  if new.decision='Approved' and n+1<jsonb_array_length(p.definition->'stages') then stage_def=p.definition->'stages'->(n+1);perform lock_commercial_candidate_identity(i.organization_id,i.legal_entity_id,(stage_def->>'userId')::uuid,stage_def->>'role');perform lock_commercial_candidate_worker_witness(c,(stage_def->>'userId')::uuid,stage_def->>'role');end if;
  if not commercial_candidate_approval_is_current(i) or last.decision='Rejected' or n>=jsonb_array_length(p.definition->'stages') or new.sequence<>n+1 or new.stage<>n or new.actor_id::text is distinct from ctx->>'actorId' or new.active_role is distinct from ctx->>'activeRole' or new.operation_id is distinct from ctx->>'operationId' or new.actor_id=i.requester_user_id or new.actor_id=subject_user or (new.actor_id::text is distinct from p.definition->'stages'->n->>'userId'
   and lock_commercial_stage_delegate(i,n,null) is distinct from new.actor_id) or new.active_role is distinct from p.definition->'stages'->n->>'role' or not commercial_candidate_decider_valid(i.organization_id,i.legal_entity_id,c,new.actor_id,new.active_role) then raise exception 'A current independent stage decision is required.' using errcode='CCA02';end if;
 end if;return new;
end $$;

create or replace function validate_commercial_candidate_approval_commit() returns trigger language plpgsql as $$
declare i commercial_candidate_approval_instances;p commercial_candidate_approval_policies;c commercial_rate_candidates;o commercial_candidate_owners;ev commercial_candidate_approval_events;rec commercial_candidate_approval_recipients;last commercial_candidate_approval_transitions;seq int;stage_no int;v_event_key text;state text;worker_user uuid;expected_users uuid[];expected_reasons text[];u uuid;tmpl jsonb;expected_operation text;
begin
 if tg_table_name='commercial_candidate_approval_instances' then i=new;seq=0;stage_no=0;v_event_key='approval.action_required';else select * into i from commercial_candidate_approval_instances where id=new.instance_id;seq=new.sequence;end if;
 select * into p from commercial_candidate_approval_policies where id=i.policy_id;select * into c from commercial_rate_candidates where id=i.candidate_id;select * into o from commercial_candidate_owners where id=i.owner_event_id;select * into last from commercial_candidate_approval_transitions where instance_id=i.id order by sequence desc limit 1;
 if p.id is null or c.id is null or o.id is null or not commercial_candidate_approval_is_current(i) then raise exception 'Candidate, owner or policy changed before commit.' using errcode='CCA04';end if;
 state=case when last.id is null then 'Pending' when last.decision='Rejected' then 'Rejected' when last.sequence=jsonb_array_length(p.definition->'stages') then 'Approved' else 'Pending' end;
 if tg_table_name='commercial_candidate_approval_transitions' then if new.decision='Rejected' then v_event_key='approval.rejected_or_correction_required';stage_no=new.stage;elsif new.sequence<jsonb_array_length(p.definition->'stages') then v_event_key='approval.action_required';stage_no=new.sequence;else v_event_key='approval.completed';stage_no=new.stage;end if;end if;
 if not exists(select 1 from approval_records a where a.entity_type='CommercialCandidateApproval' and a.entity_id=i.id::text and a.status=state and a.comments is null and a.due_at is null) then raise exception 'Commercial generic approval and stage must converge.' using errcode='CCA04';end if;
 select * into ev from commercial_candidate_approval_events where instance_id=i.id and transition_sequence=seq and commercial_candidate_approval_events.event_key=v_event_key;
 if v_event_key='approval.completed' and ev.id is null and exists(select 1 from commercial_candidate_approval_notification_failures where instance_id=i.id and transition_sequence=seq) then return null;end if;
 select t into tmpl from jsonb_array_elements(p.definition->'templates') t where t->>'key'=v_event_key;
 expected_operation=case when tg_table_name='commercial_candidate_approval_instances' then i.operation_id else new.operation_id end;
 if ev.id is null or ev.stage<>stage_no or ev.policy_id<>p.id or ev.operation_id is distinct from expected_operation or ev.locale is distinct from p.definition->>'locale' or tmpl is null or ev.title is distinct from replace(replace(tmpl->>'subject','{{sourceRef}}','commercial-candidate/'||i.candidate_id::text),'{{stageNumber}}',(stage_no+1)::text) or ev.body is distinct from replace(replace(tmpl->>'body','{{sourceRef}}','commercial-candidate/'||i.candidate_id::text),'{{stageNumber}}',(stage_no+1)::text) or (select count(*) from commercial_candidate_approval_events where instance_id=i.id and transition_sequence=seq)<>1 then raise exception 'Exactly one sanitized canonical stage event is required.' using errcode='CCA04';end if;
 if v_event_key='approval.action_required' then expected_users=array_remove(array[(p.definition->'stages'->stage_no->>'userId')::uuid,
    commercial_delegated_stage_actor(i.id,stage_no,ev.created_at)],null);
 else
  if c.kind='cost' then
   if(select count(*) from users u join user_organization_scopes s on s.user_id=u.id where u.employee_record_id=c.binding_id and u.status='Active' and s.organization_id=i.organization_id and s.legal_entity_id=i.legal_entity_id and s.active)<>1 then raise exception 'Affected worker account unavailable.' using errcode='CCA04';end if;
   select u.id into worker_user from users u join user_organization_scopes s on s.user_id=u.id where u.employee_record_id=c.binding_id and u.status='Active' and s.organization_id=i.organization_id and s.legal_entity_id=i.legal_entity_id and s.active;
  end if;
  select array_agg(distinct x) into expected_users from unnest(case when v_event_key='approval.rejected_or_correction_required' then array[i.requester_user_id,o.owner_user_id,worker_user] else array[i.requester_user_id,worker_user] end)x where x is not null;
 end if;
 if(select count(*) from commercial_candidate_approval_recipients where event_id=ev.id)<>cardinality(expected_users) then raise exception 'The complete canonical recipient set is required.' using errcode='CCA04';end if;
 foreach u in array expected_users loop
  if not exists(select 1 from users usr join user_organization_scopes sc on sc.user_id=usr.id join user_roles ur on ur.user_id=usr.id join roles role on role.id=ur.role_id where usr.id=u and usr.status='Active' and sc.organization_id=i.organization_id and sc.legal_entity_id=i.legal_entity_id and sc.active and (exists(select 1 from role_permissions rp where rp.role_name=role.name and rp.permission_key='notifications.view' and rp.enabled) or exists(select 1 from user_permission_grants g where g.user_id=usr.id and g.permission_key='notifications.view')) and (exists(select 1 from role_permissions rp where rp.role_name=role.name and rp.permission_key='employees.view' and rp.enabled) or exists(select 1 from user_permission_grants g where g.user_id=usr.id and g.permission_key='employees.view'))) then raise exception 'Required notification recipient is no longer available.' using errcode='CCA04';end if;
  if v_event_key='approval.action_required' and not commercial_candidate_decider_valid(i.organization_id,i.legal_entity_id,c,u,p.definition->'stages'->stage_no->>'role') then raise exception 'Current-stage approver is unavailable.' using errcode='CCA04';end if;
  if v_event_key<>'approval.action_required' and u=i.requester_user_id and not commercial_approval_inbox_identity_valid(i.organization_id,i.legal_entity_id,c,u,i.active_role) then raise exception 'Requester source access is unavailable.' using errcode='CCA04';end if;
  select * into rec from commercial_candidate_approval_recipients where event_id=ev.id and user_id=u;
  select array_agg(reason order by reason) into expected_reasons from (select 'current_stage_approver' reason where v_event_key='approval.action_required' union all select 'requester' where v_event_key<>'approval.action_required' and u=i.requester_user_id union all select 'commercial_change_owner' where v_event_key='approval.rejected_or_correction_required' and u=o.owner_user_id union all select 'affected_worker' where v_event_key<>'approval.action_required' and u=worker_user) q;
  if rec.id is null or (select array_agg(x order by x) from unnest(rec.reasons)x) is distinct from expected_reasons then raise exception 'Mandatory recipient reasons must be exact.' using errcode='CCA04';end if;
  if (v_event_key<>'approval.completed' and (not rec.in_app or rec.channel_decision<>'Required')) or (rec.in_app and not exists(select 1 from commercial_candidate_approval_deliveries d where d.recipient_id=rec.id and d.channel='InApp' and d.status='Delivered')) then raise exception 'Every required in-app recipient must commit.' using errcode='CCA04';end if;
 end loop;return null;
end $$;

create or replace function guard_commercial_stage_notice_attempt() returns trigger language plpgsql as $$
declare stage_clock commercial_stage_notice_clocks; notice commercial_stage_notice_events;
 previous commercial_stage_notice_attempts; candidate commercial_rate_candidates;
begin
 if tg_op<>'INSERT' then raise exception 'Commercial delivery attempts are immutable.'; end if;
 select * into strict notice from commercial_stage_notice_events where id=new.event_id;
 candidate := lock_commercial_stage_notice_source(notice.action_id);
 select * into strict stage_clock from commercial_stage_notice_clocks where action_id=notice.action_id;
 select * into previous from commercial_stage_notice_attempts where event_id=notice.id order by attempt desc limit 1;
 new.attempt := coalesce(previous.attempt,0)+1;
 new.created_at := clock_timestamp();
 new.failure := null;
 if (previous.attempt is not null and (previous.failure is null or new.created_at<previous.created_at
       +interval '1 minute'*power(2,least(previous.attempt-1,6))))
   or (notice.kind='Reminder' and commercial_stage_notice_eligible(stage_clock,notice.kind,new.created_at) is not true)
 then return null; end if;
 if not lock_commercial_stage_notice_reader(candidate,stage_clock.named_id,stage_clock.named_role)
   or commercial_candidate_decider_valid(candidate.organization_id,candidate.legal_entity_id,candidate,
     stage_clock.named_id,stage_clock.named_role) is not true
   or (notice.kind='Overdue' and stage_clock.escalation_id is not null
     and not commercial_stage_escalation_reader(candidate,stage_clock.escalation_id)) then
   new.failure := 'RECIPIENT_UNAVAILABLE';
 end if;
 if new.failure is null then
   perform lock_commercial_stage_delegate((select i from commercial_candidate_approval_instances i
     where i.id=stage_clock.instance_id),stage_clock.stage,new.created_at);
 end if;
 return new;
end $$;

create or replace function deliver_commercial_stage_notice() returns trigger language plpgsql as $$
declare stage_clock commercial_stage_notice_clocks; notice commercial_stage_notice_events;
 template jsonb; message_template_id uuid; message_locale text; message_title text; message_body text;
begin
 if new.failure is not null then return null; end if;
 select * into strict notice from commercial_stage_notice_events where id=new.event_id;
 select * into strict stage_clock from commercial_stage_notice_clocks where action_id=notice.action_id;
 message_template_id := stage_clock.policy_id;
 message_locale := stage_clock.locale;
 message_title := stage_clock.title;
 message_body := stage_clock.body;
 if notice.kind='Overdue' then
   template := stage_clock.definition->'overdueTemplate';
   message_template_id := case when template is not null then stage_clock.policy_id else 'bece8fb4-f424-49a4-97b0-61a2108fc979'::uuid end;
   message_locale := case when template is not null then stage_clock.definition->>'locale' else 'en' end;
   message_title := render_stage_overdue_text(coalesce(template->>'subject','Commercial approval overdue'),
     '','commercial-candidate/'||stage_clock.candidate_id,stage_clock.stage+1);
   message_body := render_stage_overdue_text(coalesce(template->>'body','Stage {{stageNumber}} for {{sourceRef}} exceeded its deadline.'),
     '','commercial-candidate/'||stage_clock.candidate_id,stage_clock.stage+1);
 end if;
 insert into commercial_stage_notice_receipts(event_id,attempt,user_id,reasons,template_id,locale,title,body)
 select new.event_id,new.attempt,actor,array_agg(reason order by reason),message_template_id,message_locale,message_title,message_body
 from (select stage_clock.named_id as actor,'current_stage_approver' as reason
   union all select delegate,'current_stage_approver'
     from commercial_delegated_stage_actor(stage_clock.instance_id,stage_clock.stage,new.created_at) delegate
     where delegate is not null
   union all select stage_clock.escalation_id,'escalation_target' where notice.kind='Overdue' and stage_clock.escalation_id is not null) recipients
 group by actor;
 return null;
end $$;

create or replace function guard_commercial_stage_notice_read() returns trigger language plpgsql as $$
declare ctx jsonb; candidate commercial_rate_candidates;
begin
 if tg_op<>'INSERT' then raise exception 'Commercial acknowledgement evidence is immutable.'; end if;
 ctx := nullif(current_setting('workos.commercial_approval_context',true),'')::jsonb;
 if ctx->>'actorId' is distinct from new.user_id::text then
   raise exception 'Read only your scoped commercial timing receipt.' using errcode='CCA01';
 end if;
 select c.* into candidate from commercial_stage_notice_receipts r join commercial_stage_notice_events e on e.id=r.event_id
   join commercial_candidate_approval_events action on action.id=e.action_id
   join commercial_candidate_approval_instances i on i.id=action.instance_id
   join commercial_rate_candidates c on c.id=i.candidate_id and c.organization_id=i.organization_id and c.legal_entity_id=i.legal_entity_id
   where r.id=new.recipient_id and r.user_id=new.user_id and i.organization_id=ctx->>'organizationId'
     and i.legal_entity_id=ctx->>'legalEntityId';
 if candidate.id is null or not lock_commercial_stage_notice_reader(candidate,new.user_id,ctx->>'activeRole') then
   raise exception 'Read only your scoped commercial timing receipt.' using errcode='CCA01';
 end if;
 if exists(select from commercial_stage_notice_receipts r join commercial_stage_notice_events e on e.id=r.event_id
   join commercial_candidate_approval_events action on action.id=e.action_id
   join commercial_candidate_approval_instances i on i.id=action.instance_id
   where r.id=new.recipient_id and 'current_stage_approver'=any(r.reasons)
     and commercial_delegated_notice_visible(i,action.stage,new.user_id,ctx->>'activeRole') is not true)
 then raise exception 'Read only your scoped commercial timing receipt.' using errcode='CCA01'; end if;
 new.read_at := clock_timestamp();
 return new;
end $$;
