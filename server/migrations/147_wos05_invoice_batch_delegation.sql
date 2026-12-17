-- Invoice grants name complete retained batches and bind prospectively, separately from worker-scoped grants.
create function invoice_delegation_role_can_review(b invoice_draft_batches, actor uuid, held_role text)
returns boolean language sql stable as $$
 select invoice_batch_approval_actor_valid(b.organization_id,b.legal_entity_id,actor,held_role,'decider')
   and invoice_timing_reader(b,actor,held_role)
   and exists(select from invoice_draft_lines l where l.batch_id=b.id)
   and not exists(select from invoice_draft_lines l where l.batch_id=b.id
     and invoice_source_line_visible(b.organization_id,b.legal_entity_id,b.id,l.item_id,actor,held_role) is not true);
$$;

create function invoice_reviewer_generation(account uuid) returns bigint language sql stable as $$
 select coalesce(max(generation),0) from invoice_reviewer_link_changes where account_id=account;
$$;

create function invoice_delegate_independent(i invoice_batch_approval_instances, actor uuid)
returns boolean language sql stable as $$
 select exists(select from users u join employees worker on worker.id=u.employee_record_id
   where u.id=actor and u.status='Active' and worker.status='Active'
     and worker.organization_id=i.organization_id and worker.legal_entity_id=i.legal_entity_id
     and not exists(select from invoice_review_participants(i) p join users party on party.id=p.account_id
       where party.id=u.id or party.employee_record_id=worker.id)
     and not exists(select from invoice_draft_lines l join commercial_tm_valuations v on v.id=l.snapshot_id
       join work_submission_evidence submission on submission.id=v.submission_id
       join timesheets h on h.id=submission.timesheet_id
       where l.batch_id=i.batch_id and h.employee_id=worker.id));
$$;

create function worker_canonical_delegation_valid(d canonical_delegations)returns boolean language plpgsql stable as $$declare x jsonb;worker text;kind text;begin
 x=d.definition;
 if exists (select from unnest(array['delegateUserId','role','clockBasis','cohort','startsAt','endsAt']) field
            where jsonb_typeof(x->field) is distinct from 'string')
 then return false; end if;
 if jsonb_typeof(x)is distinct from'object'or(select count(*)from jsonb_object_keys(x))<>8 or not(x?&array['delegateUserId','role','workerIds','sourceKinds','clockBasis','cohort','startsAt','endsAt'])or x->>'clockBasis'<>'UTC'or x->>'cohort'<>'NewInstances'or x->>'delegateUserId'=d.delegator_user_id::text or(x->>'delegateUserId')!~'^[a-f0-9-]{36}$'or length(x->>'role')not between 1 and 100 or jsonb_typeof(x->'workerIds')is distinct from'array'or jsonb_array_length(x->'workerIds')not between 1 and 200 or jsonb_typeof(x->'sourceKinds')is distinct from'array'or jsonb_array_length(x->'sourceKinds')not between 1 and 4 or(x->>'startsAt')!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$'or(x->>'endsAt')!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$'or(x->>'startsAt')::timestamptz>=(x->>'endsAt')::timestamptz then return false;end if;
 if(select count(distinct v)from jsonb_array_elements_text(x->'workerIds')v)<>jsonb_array_length(x->'workerIds')or(select count(distinct v)from jsonb_array_elements_text(x->'sourceKinds')v)<>jsonb_array_length(x->'sourceKinds')then return false;end if;
 for kind in select jsonb_array_elements_text(x->'sourceKinds')loop if kind not in('Creation','Leave','Material','Work')then return false;end if;
 for worker in select jsonb_array_elements_text(x->'workerIds') loop
  if canonical_delegation_account(d.delegator_user_id,x->>'role',d.organization_id,d.legal_entity_id,worker,kind) is not true
    or canonical_delegation_account((x->>'delegateUserId')::uuid,x->>'role',d.organization_id,d.legal_entity_id,worker,kind) is not true
  then return false; end if;
 end loop; end loop;
 return true;
 exception when others then return false;
end $$;

create or replace function canonical_delegation_valid(d canonical_delegations) returns boolean language plpgsql stable as $$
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

create function lock_invoice_grant_change() returns trigger language plpgsql as $$
declare prior canonical_delegations;
begin
 if tg_table_name='canonical_delegations' then
   if new.definition->'sourceKinds' is distinct from '["Invoice"]'::jsonb then return new; end if;
   perform pg_advisory_xact_lock(hashtextextended('invoice-delegation:'||new.organization_id||':'||new.legal_entity_id||
     ':'||new.delegator_user_id||':'||(new.definition->>'role'),0));
   if exists(select from canonical_delegations d where d.organization_id=new.organization_id
     and d.legal_entity_id=new.legal_entity_id and d.delegator_user_id=new.delegator_user_id
     and d.definition->>'role'=new.definition->>'role' and d.definition->'sourceKinds'='["Invoice"]'::jsonb
     and not exists(select from canonical_delegation_revocations r where r.delegation_id=d.id)
     and d.definition->'invoiceBatchIds' ?| array(select jsonb_array_elements_text(new.definition->'invoiceBatchIds'))
     and tstzrange((d.definition->>'startsAt')::timestamptz,(d.definition->>'endsAt')::timestamptz,'[)')
       && tstzrange((new.definition->>'startsAt')::timestamptz,(new.definition->>'endsAt')::timestamptz,'[)')) then
     raise exception 'Overlapping invoice delegation has ambiguous authority.' using errcode='CDG02';
   end if;
 else
   select * into prior from canonical_delegations where id=new.delegation_id;
   if prior.definition->'sourceKinds'='["Invoice"]'::jsonb then
     perform d.id from canonical_delegations d where d.id=prior.id for update;
   end if;
 end if;
 return new;
end $$;
create trigger invoice_grant_overlap before insert on canonical_delegations
 for each row execute function lock_invoice_grant_change();
create trigger invoice_grant_revocation_lock before insert on canonical_delegation_revocations
 for each row execute function lock_invoice_grant_change();

create table invoice_delegation_bindings (
 id uuid primary key default gen_random_uuid(), instance_id uuid not null references invoice_batch_approval_instances(id),
 stage integer not null check(stage between 0 and 9), delegation_id uuid not null references canonical_delegations(id),
 delegate_generation bigint not null check(delegate_generation>=0), unique(instance_id,stage)
);
create table invoice_delegated_decisions (
 transition_id uuid primary key references invoice_batch_approval_transitions(id),
 binding_id uuid not null references invoice_delegation_bindings(id)
);

-- Only these internal trigger paths may write a pin or a receipt.
create function guard_invoice_delegation_evidence() returns trigger language plpgsql as $$
begin
 if tg_op<>'INSERT' or pg_trigger_depth()<>2 then
   raise exception 'Invoice delegation evidence is immutable and derives from the source transition.' using errcode='IBA02';
 end if;
 return new;
end $$;
create trigger immutable_invoice_delegation_binding before insert or update or delete on invoice_delegation_bindings
 for each row execute function guard_invoice_delegation_evidence();
create trigger immutable_invoice_delegated_decision before insert or update or delete on invoice_delegated_decisions
 for each row execute function guard_invoice_delegation_evidence();

create function bind_invoice_delegations() returns trigger language plpgsql as $$
declare grant_row canonical_delegations; b invoice_draft_batches; stage_row record; target uuid; held_role text;
begin
 select * into strict b from invoice_draft_batches where id=new.batch_id;
 for stage_row in select def,ordinality::integer-1 as stage
   from invoice_batch_approval_policies p cross join lateral jsonb_array_elements(p.definition->'stages')
     with ordinality as s(def,ordinality) where p.id=new.policy_id loop
   held_role := stage_row.def->>'role';
   for grant_row in select d.* from canonical_delegations d where d.organization_id=new.organization_id
     and d.legal_entity_id=new.legal_entity_id and d.delegator_user_id=(stage_row.def->>'userId')::uuid
     and d.definition->>'role'=held_role and d.definition->'sourceKinds'='["Invoice"]'::jsonb
     and d.definition->'invoiceBatchIds'?b.id::text and d.created_at<=new.created_at
     and new.created_at>=(d.definition->>'startsAt')::timestamptz and new.created_at<(d.definition->>'endsAt')::timestamptz
     order by d.id for share loop
     target := (grant_row.definition->>'delegateUserId')::uuid;
     perform lock_commercial_candidate_identity(new.organization_id,new.legal_entity_id,target,held_role);
     if not exists(select from canonical_delegation_revocations r where r.delegation_id=grant_row.id)
       and invoice_delegate_independent(new,target)
       and invoice_delegation_role_can_review(b,target,held_role)
       and invoice_delegation_role_can_review(b,grant_row.delegator_user_id,held_role) then
       insert into invoice_delegation_bindings(instance_id,stage,delegation_id,delegate_generation)
       values(new.id,stage_row.stage,grant_row.id,invoice_reviewer_generation(target));
     end if;
   end loop;
 end loop;
 return null;
end $$;
create trigger retain_invoice_delegations after insert on invoice_batch_approval_instances
 for each row execute function bind_invoice_delegations();

create function invoice_delegation_eligible(binding invoice_delegation_bindings, observed_at timestamptz)
returns boolean language sql stable as $$
 select coalesce((select d.definition->'sourceKinds'='["Invoice"]'::jsonb and d.definition->'invoiceBatchIds'?b.id::text
   and d.organization_id=i.organization_id and d.legal_entity_id=i.legal_entity_id
   and p.definition->'stages'->binding.stage->>'userId'=d.delegator_user_id::text
   and p.definition->'stages'->binding.stage->>'role'=d.definition->>'role'
   and observed_at>=(d.definition->>'startsAt')::timestamptz and observed_at<(d.definition->>'endsAt')::timestamptz
   and not exists(select from canonical_delegation_revocations r where r.delegation_id=d.id)
   and binding.delegate_generation=invoice_reviewer_generation((d.definition->>'delegateUserId')::uuid)
   and invoice_delegate_independent(i,(d.definition->>'delegateUserId')::uuid)
   and invoice_delegation_role_can_review(b,(d.definition->>'delegateUserId')::uuid,d.definition->>'role')
   and invoice_delegation_role_can_review(b,d.delegator_user_id,d.definition->>'role')
 from canonical_delegations d,invoice_batch_approval_instances i
 join invoice_batch_approval_policies p on p.id=i.policy_id
 join invoice_draft_batches b on b.id=i.batch_id
 where d.id=binding.delegation_id and i.id=binding.instance_id),false);
$$;

create function lock_invoice_delegated_actor(i invoice_batch_approval_instances, stage_no integer, actor uuid, held_role text)
returns boolean language plpgsql as $$
declare retained invoice_delegation_bindings; g canonical_delegations; line invoice_draft_lines;
begin
 select * into retained from invoice_delegation_bindings where instance_id=i.id and stage=stage_no;
 if not found then return false; end if;
 select * into strict g from canonical_delegations where id=retained.delegation_id for share;
 if g.definition->>'delegateUserId' is distinct from actor::text or g.definition->>'role' is distinct from held_role
   or not invoice_delegation_eligible(retained,clock_timestamp()) then return false; end if;
 perform lock_commercial_candidate_identity(i.organization_id,i.legal_entity_id,g.delegator_user_id,held_role);
 perform lock_commercial_candidate_identity(i.organization_id,i.legal_entity_id,actor,held_role);
 perform w.id from employees w join users u on u.employee_record_id=w.id where u.id=actor for share of w;
 for line in select * from invoice_draft_lines where batch_id=i.batch_id order by sequence loop
   perform invoice_lock_source_witness(i.organization_id,i.legal_entity_id,line,g.delegator_user_id,held_role);
   perform invoice_lock_source_witness(i.organization_id,i.legal_entity_id,line,actor,held_role);
 end loop;
 return invoice_delegation_eligible(retained,clock_timestamp());
end $$;

create function retain_invoice_delegated_decision() returns trigger language plpgsql as $$
declare named uuid; binding uuid;
begin
 select (p.definition->'stages'->new.stage->>'userId')::uuid into strict named
 from invoice_batch_approval_instances i join invoice_batch_approval_policies p on p.id=i.policy_id where i.id=new.instance_id;
 if new.actor_id<>named then
   select id into strict binding from invoice_delegation_bindings where instance_id=new.instance_id and stage=new.stage;
   insert into invoice_delegated_decisions(transition_id,binding_id) values(new.id,binding);
 end if;
 return null;
end $$;
create trigger retain_invoice_delegated_decision after insert on invoice_batch_approval_transitions
 for each row execute function retain_invoice_delegated_decision();

create or replace function invoice_review_identities_current(i invoice_batch_approval_instances) returns boolean language sql stable as $$
 select exists(select from invoice_review_identity_receipts r where r.instance_id=i.id
   and r.organization_id=i.organization_id and r.legal_entity_id=i.legal_entity_id
   and r.generations=invoice_review_link_generations(i)) and not exists(
   select from invoice_batch_approval_transitions t join invoice_delegated_decisions d on d.transition_id=t.id
   join invoice_delegation_bindings b on b.id=d.binding_id where t.instance_id=i.id
     and b.delegate_generation<>invoice_reviewer_generation(t.actor_id));
$$;

create function invoice_named_batch_expected_recipients(i invoice_batch_approval_instances,event_key text,stage_no int)
returns table(recipient uuid,reason text) language plpgsql stable as $$
declare worker text;accounts uuid[];
begin
 return query select x.recipient,x.reason from before_retainer_invoice_batch_expected_recipients(i,event_key,stage_no) x;
 if event_key<>'approval.completed' then return;end if;
 for worker in select distinct entry->>'workerId' from invoice_draft_lines l
   join billing_eligibility_events ev on ev.id=l.event_id and ev.source_type='RETAINER_PERIOD'
   join commercial_retainer_reviews r on r.id=ev.retainer_review_id
   join commercial_retainer_statements s on s.id=r.statement_id
   cross join lateral jsonb_array_elements(s.evidence->'periods') p
   cross join lateral jsonb_array_elements(p->'entries') entry
   where l.batch_id=i.batch_id and l.source_type='RETAINER_PERIOD' order by 1 loop
   select array_agg(u.id order by u.id) into accounts from users u join user_organization_scopes sc on sc.user_id=u.id
   where u.employee_record_id=worker and u.status='Active' and sc.organization_id=i.organization_id and sc.legal_entity_id=i.legal_entity_id and sc.active;
   if coalesce(cardinality(accounts),0)<>1 then raise exception 'Affected worker account unavailable' using errcode='IBA03';end if;
   recipient:=accounts[1];reason:='affected_worker';return next;
 end loop;
end $$;

create or replace function invoice_batch_expected_recipients(i invoice_batch_approval_instances,event_key text,stage_no int)
returns table(recipient uuid,reason text) language sql stable as $$
 select * from invoice_named_batch_expected_recipients(i,event_key,stage_no)
 union all
 select (d.definition->>'delegateUserId')::uuid,'current_stage_approver' from invoice_delegation_bindings b
 join canonical_delegations d on d.id=b.delegation_id where event_key='approval.action_required' and b.instance_id=i.id
   and b.stage=stage_no and invoice_delegation_eligible(b,statement_timestamp());
$$;

create or replace function guard_invoice_batch_review_decision() returns trigger language plpgsql as $$
declare ctx jsonb;i invoice_batch_approval_instances;b invoice_draft_batches;p invoice_batch_approval_policies;line invoice_draft_lines;stage jsonb;next_stage jsonb;n int;recipient uuid;recipient_role text;begin
 begin ctx=nullif(current_setting('workos.invoice_batch_approval_context',true),'')::jsonb;exception when others then ctx=null;end;
 select * into i from invoice_batch_approval_instances where id=new.instance_id;select * into b from invoice_draft_batches where id=i.batch_id for update;select * into p from invoice_batch_approval_policies where id=i.policy_id;
 select count(*)::int into n from invoice_batch_approval_transitions where instance_id=i.id;
 stage=p.definition->'stages'->n;
 perform lock_commercial_candidate_identity(i.organization_id,i.legal_entity_id,new.actor_id,new.active_role);
 perform lock_commercial_candidate_identity(i.organization_id,i.legal_entity_id,i.requester_user_id,i.active_role);perform lock_commercial_candidate_identity(i.organization_id,i.legal_entity_id,i.owner_user_id,i.owner_role);perform lock_commercial_candidate_identity(i.organization_id,i.legal_entity_id,i.preparer_user_id,i.preparer_role);
 if ctx is null or b.id is null or new.id::text is distinct from ctx->>'transitionId' or new.instance_id::text is distinct from ctx->>'instanceId' or i.batch_id::text is distinct from ctx->>'batchId' or i.organization_id is distinct from ctx->>'organizationId' or i.legal_entity_id is distinct from ctx->>'legalEntityId' or new.actor_id::text is distinct from ctx->>'actorId' or new.active_role is distinct from ctx->>'activeRole' or new.operation_id is distinct from ctx->>'operationId' or new.sequence<>n+1 or new.stage<>n or stage is null or (stage->>'userId' is distinct from new.actor_id::text and not lock_invoice_delegated_actor(i,n,new.actor_id,new.active_role)) or stage->>'role' is distinct from new.active_role or new.actor_id=i.requester_user_id or not invoice_batch_approval_actor_valid(i.organization_id,i.legal_entity_id,new.actor_id,new.active_role,'decider') or not invoice_batch_approval_review_current(i) then raise exception 'Current named stage, source and actor are required.' using errcode='IBA02';end if;
 for line in select * from invoice_draft_lines where batch_id=b.id order by sequence loop
  perform 1 from commercial_tm_valuations v join work_submission_evidence e on e.id=v.submission_id join timesheets h on h.id=e.timesheet_id join timesheet_entries te on te.id=v.entry_id and te.timesheet_id=h.id where v.id=line.snapshot_id for share of h,te;
  perform invoice_lock_source_witness(i.organization_id,i.legal_entity_id,line,new.actor_id,new.active_role);perform invoice_lock_source_witness(i.organization_id,i.legal_entity_id,line,i.requester_user_id,i.active_role);perform invoice_lock_source_witness(i.organization_id,i.legal_entity_id,line,i.owner_user_id,i.owner_role);perform invoice_lock_source_witness(i.organization_id,i.legal_entity_id,line,i.preparer_user_id,i.preparer_role);
  if not invoice_source_line_visible(i.organization_id,i.legal_entity_id,line.batch_id,line.item_id,new.actor_id,new.active_role) then raise exception 'Current reviewer scope is required for every retained line.' using errcode='IBA01';end if;
 end loop;
 if new.decision='Approved' and n+1<jsonb_array_length(p.definition->'stages') then
  next_stage=p.definition->'stages'->(n+1);recipient=(next_stage->>'userId')::uuid;recipient_role=next_stage->>'role';perform lock_commercial_candidate_identity(i.organization_id,i.legal_entity_id,recipient,recipient_role);
  if recipient=i.requester_user_id or not invoice_batch_approval_actor_valid(i.organization_id,i.legal_entity_id,recipient,recipient_role,'decider') then raise exception 'The next named stage must be currently eligible.' using errcode='IBA01';end if;
  for line in select * from invoice_draft_lines where batch_id=b.id order by sequence loop perform invoice_lock_source_witness(i.organization_id,i.legal_entity_id,line,recipient,recipient_role);if not invoice_source_line_visible(i.organization_id,i.legal_entity_id,line.batch_id,line.item_id,recipient,recipient_role) then raise exception 'Next-stage scoped access is required for every retained line.' using errcode='IBA01';end if;end loop;
 end if;
 if not invoice_batch_approval_review_current(i) then raise exception 'Review pins or scope changed before decision.' using errcode='IBA02';end if;
 return new;
end $$;

create function invoice_stage_notice_delegate(instance uuid,stage_no integer) returns uuid language sql stable as $$
 select (d.definition->>'delegateUserId')::uuid from invoice_delegation_bindings b
 join canonical_delegations d on d.id=b.delegation_id where b.instance_id=instance and b.stage=stage_no
   and invoice_delegation_eligible(b,clock_timestamp());
$$;

create function invoice_delegated_notice_visible(b invoice_draft_batches, instance uuid, stage_no integer, actor uuid, held text)
returns boolean language sql stable as $$
 select not exists(select from invoice_delegation_bindings pin join canonical_delegations g on g.id=pin.delegation_id
   where pin.instance_id=instance and pin.stage=stage_no and g.definition->>'delegateUserId'=actor::text
     and (g.definition->>'role' is distinct from held or invoice_timing_reader(b,actor,held) is not true));
$$;

create function guard_delegated_invoice_notice_read() returns trigger language plpgsql as $$
declare ctx jsonb; target record;
begin
 select i.id as instance_id,n.stage,b as batch into target
 from invoice_batch_approval_recipients rec join invoice_batch_approval_notices n on n.id=rec.event_id
 join invoice_batch_approval_instances i on i.id=n.instance_id join invoice_draft_batches b on b.id=i.batch_id
 join invoice_delegation_bindings pin on pin.instance_id=i.id and pin.stage=n.stage
 join canonical_delegations g on g.id=pin.delegation_id
 where rec.id=new.recipient_id and n.event_key='approval.action_required' and g.definition->>'delegateUserId'=new.user_id::text;
 if not found then return new; end if;
 ctx := nullif(current_setting('workos.invoice_batch_approval_context',true),'')::jsonb;
 perform lock_commercial_candidate_identity(ctx->>'organizationId',ctx->>'legalEntityId',new.user_id,ctx->>'activeRole');
 if not invoice_delegated_notice_visible(target.batch,target.instance_id,target.stage,new.user_id,ctx->>'activeRole') then
   raise exception 'Current delegated invoice source access is required.' using errcode='IBA01';
 end if;
 return new;
end $$;
create trigger guard_delegated_invoice_notice_read before insert on invoice_batch_approval_reads
 for each row execute function guard_delegated_invoice_notice_read();

create or replace function guard_invoice_stage_notice_attempt() returns trigger language plpgsql as $$
declare stage_clock invoice_stage_notice_clocks; notice invoice_stage_notice_events;
  previous invoice_stage_notice_attempts; b invoice_draft_batches; escalation_role text; delegate uuid;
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
  if new.failure is null then
    select invoice_stage_notice_delegate(stage_clock.instance_id,stage_clock.stage) into delegate;
    if delegate is not null then
      perform lock_invoice_delegated_actor((select i from invoice_batch_approval_instances i where i.id=stage_clock.instance_id),
        stage_clock.stage,delegate,stage_clock.named_role);
    end if;
  end if;
  return new;
end $$;

create or replace function deliver_invoice_stage_notice() returns trigger language plpgsql as $$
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
      union all select delegate,'current_stage_approver'
        from invoice_stage_notice_delegate(stage_clock.instance_id,stage_clock.stage) delegate where delegate is not null
      union all select stage_clock.escalation_id,'escalation_target' where notice.kind='Overdue' and stage_clock.escalation_id is not null) r
    group by actor;
  return null;
end $$;
