-- Delegate prospective stages on exact commercial policy versions within the existing held role.
create function is_commercial_review_delegation(definition jsonb) returns boolean
language sql immutable set search_path=pg_catalog,public,pg_temp as $$
  select coalesce(definition->'sourceKinds'='["CommercialReview"]'::jsonb,false)
$$;

create function commercial_review_policy_actor(p budget_approval_policies, who uuid, held_role text)
returns boolean language sql stable set search_path=pg_catalog,public,pg_temp as $$
  select commercial_review_notice_reader(p.organization_id,p.legal_entity_id,p.entity_type,p.entity_id,who,held_role,true)
    and not exists(select from users u join employees w on w.id=u.employee_record_id
      where u.id=who and w.status='Exited')
$$;

create function commercial_review_policy_participants(p budget_approval_policies) returns setof uuid
language sql stable set search_path=pg_catalog,public,pg_temp as $$
  select p.actor_id
  union select p.owner_user_id
  union select (stage->>'userId')::uuid from jsonb_array_elements(p.stages) stage
  union select e.created_by from commercial_engagements e where p.entity_type in ('Engagement','TmValuationPolicy')
    and (e.organization_id,e.legal_entity_id,e.id)=(p.organization_id,p.legal_entity_id,p.entity_id)
  union select b.created_by from commercial_project_bindings b where p.entity_type='Project'
    and (b.organization_id,b.legal_entity_id,b.project_id)=(p.organization_id,p.legal_entity_id,p.entity_id)
  union select o.created_by from commercial_purchase_orders o where p.entity_type='PurchaseOrder'
    and (o.organization_id,o.legal_entity_id,o.id)=(p.organization_id,p.legal_entity_id,p.entity_id)
  union select c.created_by from commercial_contracts c where p.entity_type='ContractTerms'
    and (c.organization_id,c.legal_entity_id,c.id)=(p.organization_id,p.legal_entity_id,p.entity_id)
$$;

create function commercial_review_delegate_independent(p budget_approval_policies, drafter uuid, owner_id uuid, target uuid)
returns boolean language sql stable set search_path=pg_catalog,public,pg_temp as $$
  select exists(select from users u join employees w on w.id=u.employee_record_id
    where u.id=target and u.status='Active' and w.status='Active'
      and (w.organization_id,w.legal_entity_id)=(p.organization_id,p.legal_entity_id)
      and (p.entity_type not in ('Engagement','Project') or
        w.id is distinct from budget_approval_owner(p.organization_id,p.legal_entity_id,p.entity_type,p.entity_id))
      and not exists(select from users party where (party.id=u.id or party.employee_record_id=w.id)
        and (party.id in (drafter,owner_id)
          or party.id in (select commercial_review_policy_participants(p)))))
$$;

alter function canonical_delegation_valid(canonical_delegations) rename to canonical_delegation_valid_before_review_policies;

create function canonical_delegation_valid(d canonical_delegations) returns boolean
language plpgsql stable set search_path=pg_catalog,public,pg_temp as $$
declare x jsonb:=d.definition; target uuid; held text; pin text; p budget_approval_policies;
begin
  if not is_commercial_review_delegation(x) then return canonical_delegation_valid_before_review_policies(d); end if;
  if jsonb_typeof(x) is distinct from 'object'
    or x-array['delegateUserId','role','commercialReviewPolicyIds','sourceKinds','clockBasis','cohort','startsAt','endsAt']<>'{}'::jsonb
    or exists(select from unnest(array['delegateUserId','role','clockBasis','cohort','startsAt','endsAt']) k
      where jsonb_typeof(x->k) is distinct from 'string')
    or x->>'clockBasis'<>'UTC' or x->>'cohort'<>'NewInstances'
    or x->>'delegateUserId' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or length(x->>'role') not between 1 and 100 or btrim(x->>'role')<>x->>'role'
    or jsonb_typeof(x->'commercialReviewPolicyIds') is distinct from 'array'
    or x->>'startsAt' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
    or x->>'endsAt' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
    or (x->>'startsAt')::timestamptz >= (x->>'endsAt')::timestamptz
    then return false; end if;
  if jsonb_array_length(x->'commercialReviewPolicyIds') not between 1 and 200
    or x->'commercialReviewPolicyIds' is distinct from (select jsonb_agg(id order by id collate "C")
      from (select distinct value id from jsonb_array_elements_text(x->'commercialReviewPolicyIds')) ids)
    then return false; end if;
  target:=(x->>'delegateUserId')::uuid;
  held:=x->>'role';
  for pin in select value from jsonb_array_elements_text(x->'commercialReviewPolicyIds') loop
    if pin is null or pin !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return false; end if;
    select * into p from budget_approval_policies where id=pin::uuid
      and (organization_id,legal_entity_id)=(d.organization_id,d.legal_entity_id);
    if not found or not p.enabled
      or not (p.stages @> jsonb_build_array(jsonb_build_object('userId',d.delegator_user_id,'role',held)))
      or commercial_review_policy_actor(p,d.delegator_user_id,held) is not true
      or commercial_review_policy_actor(p,target,held) is not true
      or not commercial_review_delegate_independent(p,null,p.owner_user_id,target)
    then return false; end if;
  end loop;
  return true;
exception when data_exception then return false;
end $$;

create function lock_commercial_review_grant() returns trigger
language plpgsql set search_path=pg_catalog,public,pg_temp as $$
declare account uuid; target uuid; held text;
begin
  if tg_table_name='canonical_delegation_revocations' then
    perform id from canonical_delegations where id=new.delegation_id
      and is_commercial_review_delegation(definition) for update;
    return new;
  end if;
  if not is_commercial_review_delegation(new.definition) then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('commercial-lifecycle:'||new.organization_id||':'||new.legal_entity_id,0));
  target:=(new.definition->>'delegateUserId')::uuid;
  held:=new.definition->>'role';
  for account in select id from users where id in (new.delegator_user_id,target) order by id loop
    perform lock_commercial_candidate_identity(new.organization_id,new.legal_entity_id,account,held);
  end loop;
  perform w.id from employees w join users u on u.employee_record_id=w.id
    where u.id in(new.delegator_user_id,target) order by w.id for share of w;
  if canonical_delegation_valid(new) is not true then
    raise exception 'Commercial review delegation authority changed.' using errcode='CDG01';
  end if;
  if exists(select from canonical_delegations d where (d.organization_id,d.legal_entity_id,d.delegator_user_id)
    =(new.organization_id,new.legal_entity_id,new.delegator_user_id)
    and d.definition->>'role'=held and is_commercial_review_delegation(d.definition)
    and d.definition->'commercialReviewPolicyIds' ?| array(select jsonb_array_elements_text(new.definition->'commercialReviewPolicyIds'))
    and not exists(select from canonical_delegation_revocations r where r.delegation_id=d.id)
    and tstzrange((d.definition->>'startsAt')::timestamptz,(d.definition->>'endsAt')::timestamptz,'[)')
      && tstzrange((new.definition->>'startsAt')::timestamptz,(new.definition->>'endsAt')::timestamptz,'[)'))
  then raise exception 'Overlapping commercial review delegation has ambiguous authority.' using errcode='CDG02'; end if;
  return new;
end $$;

create trigger retain_commercial_review_grant before insert on canonical_delegations
  for each row execute function lock_commercial_review_grant();
create trigger retain_commercial_review_revocation before insert on canonical_delegation_revocations
  for each row execute function lock_commercial_review_grant();

create table commercial_review_delegation_bindings (
  id uuid primary key default gen_random_uuid(),
  draft_id uuid not null references budget_approval_drafts(id),
  stage integer not null check(stage between 0 and 9),
  delegation_id uuid not null references canonical_delegations(id),
  delegate_generation bigint not null check(delegate_generation>=0),
  delegator_generation bigint not null check(delegator_generation>=0),
  unique(draft_id,stage),
  unique(draft_id,id)
);
create trigger guard_commercial_review_delegation_binding before insert or update or delete on commercial_review_delegation_bindings
  for each row execute function guard_commercial_delegation_evidence();

alter table budget_approval_transitions add column delegation_binding_id uuid;
alter table budget_approval_transitions add constraint budget_approval_transition_delegation_scope
  foreign key(draft_id,delegation_binding_id) references commercial_review_delegation_bindings(draft_id,id);

create function commercial_review_delegation_eligible(b commercial_review_delegation_bindings, observed_at timestamptz)
returns boolean language sql stable set search_path=pg_catalog,public,pg_temp as $$
  select exists(select from budget_approval_drafts review join budget_approval_policies p on p.id=review.policy_id
    join canonical_delegations d on d.id=b.delegation_id
    where review.id=b.draft_id and (p.organization_id,p.legal_entity_id)=(d.organization_id,d.legal_entity_id)
      and is_commercial_review_delegation(d.definition) and d.definition->'commercialReviewPolicyIds'?p.id::text
      and p.stages->b.stage->>'userId'=d.delegator_user_id::text
      and p.stages->b.stage->>'role'=d.definition->>'role'
      and d.created_at<=review.created_at and review.created_at>=(d.definition->>'startsAt')::timestamptz
      and review.created_at<(d.definition->>'endsAt')::timestamptz
      and observed_at>=(d.definition->>'startsAt')::timestamptz and observed_at<(d.definition->>'endsAt')::timestamptz
      and not exists(select from canonical_delegation_revocations r where r.delegation_id=d.id)
      and b.delegator_generation=invoice_reviewer_generation(d.delegator_user_id)
      and b.delegate_generation=invoice_reviewer_generation((d.definition->>'delegateUserId')::uuid)
      and commercial_review_policy_actor(p,d.delegator_user_id,d.definition->>'role')
      and commercial_review_policy_actor(p,(d.definition->>'delegateUserId')::uuid,d.definition->>'role')
      and commercial_review_delegate_independent(p,review.proposer_id,review.owner_id,(d.definition->>'delegateUserId')::uuid))
$$;

create function bind_commercial_review_delegation() returns trigger
language plpgsql set search_path=pg_catalog,public,pg_temp as $$
declare d canonical_delegations; p budget_approval_policies; configured record;
  b commercial_review_delegation_bindings; target uuid; account uuid; held text;
begin
  -- An existing or explicitly backdated draft is outside the prospective cohort.
  if new.created_at<statement_timestamp() or new.created_at>clock_timestamp() then return null; end if;
  select * into strict p from budget_approval_policies where id=new.policy_id;
  perform pg_advisory_xact_lock(hashtextextended('commercial-lifecycle:'||p.organization_id||':'||p.legal_entity_id,0));
  if p.id is distinct from budget_approval_current_policy(p.organization_id,p.legal_entity_id,p.entity_type,p.entity_id)
    then return null; end if;
  for configured in select stage,ordinality::integer-1 as position from jsonb_array_elements(p.stages) with ordinality s(stage,ordinality) loop
    held:=configured.stage->>'role';
    for d in select g.* from canonical_delegations g
      where (g.organization_id,g.legal_entity_id)=(p.organization_id,p.legal_entity_id)
        and g.delegator_user_id=(configured.stage->>'userId')::uuid and g.definition->>'role'=held
        and is_commercial_review_delegation(g.definition) and g.definition->'commercialReviewPolicyIds'?p.id::text
        and g.created_at<=new.created_at and new.created_at>=(g.definition->>'startsAt')::timestamptz
        and new.created_at<(g.definition->>'endsAt')::timestamptz
        and not exists(select from canonical_delegation_revocations r where r.delegation_id=g.id)
      order by g.id for share loop
      target:=(d.definition->>'delegateUserId')::uuid;
      for account in select id from users where id in(d.delegator_user_id,target) order by id loop
        perform lock_commercial_candidate_identity(p.organization_id,p.legal_entity_id,account,held);
      end loop;
      perform w.id from employees w join users u on u.employee_record_id=w.id
        where u.id in(d.delegator_user_id,target) order by w.id for share of w;
      b.draft_id:=new.id;
      b.stage:=configured.position;
      b.delegation_id:=d.id;
      b.delegate_generation:=invoice_reviewer_generation(target);
      b.delegator_generation:=invoice_reviewer_generation(d.delegator_user_id);
      if commercial_review_delegation_eligible(b,clock_timestamp()) then
        insert into commercial_review_delegation_bindings(draft_id,stage,delegation_id,delegate_generation,delegator_generation)
          values(b.draft_id,b.stage,b.delegation_id,b.delegate_generation,b.delegator_generation);
      end if;
    end loop;
  end loop;
  return null;
end $$;
create trigger bind_commercial_review_delegation_on_draft after insert on budget_approval_drafts
  for each row execute function bind_commercial_review_delegation();

create function commercial_review_stage_delegate(draft uuid, stage_number integer, observed_at timestamptz)
returns uuid language sql stable set search_path=pg_catalog,public,pg_temp as $$
  select (g.definition->>'delegateUserId')::uuid
  from commercial_review_delegation_bindings b join canonical_delegations g on g.id=b.delegation_id
  where b.draft_id=draft and b.stage=stage_number and commercial_review_delegation_eligible(b,observed_at)
$$;

create function lock_commercial_review_stage_delegate(draft uuid, stage_number integer, observed_at timestamptz default null)
returns uuid language plpgsql set search_path=pg_catalog,public,pg_temp as $$
declare b commercial_review_delegation_bindings; d canonical_delegations; p budget_approval_policies;
  target uuid; account uuid; held text;
begin
  select * into b from commercial_review_delegation_bindings where draft_id=draft and stage=stage_number;
  if not found then return null; end if;
  select * into strict d from canonical_delegations where id=b.delegation_id for share;
  select p0.* into strict p from budget_approval_policies p0 join budget_approval_drafts i on i.policy_id=p0.id where i.id=draft;
  target:=(d.definition->>'delegateUserId')::uuid;
  held:=d.definition->>'role';
  for account in select id from users where id in (d.delegator_user_id,target) order by id loop
    perform lock_commercial_candidate_identity(p.organization_id,p.legal_entity_id,account,held);
  end loop;
  perform u.id from users u where u.id in(select commercial_review_policy_participants(p))
    or u.id in(select proposer_id from budget_approval_drafts where id=draft union select owner_id from budget_approval_drafts where id=draft)
    order by u.id for share;
  perform w.id from employees w join users u on u.employee_record_id=w.id
    where u.id in(d.delegator_user_id,target) order by w.id for share of w;
  if commercial_review_delegation_eligible(b,coalesce(observed_at,clock_timestamp())) then return target; end if;
  return null;
end $$;

create or replace function guard_budget_approval_transition() returns trigger language plpgsql as $$
declare d budget_approval_drafts; p budget_approval_policies; prev budget_approval_transitions; expected jsonb; is_po boolean; is_contract boolean; is_tm_policy boolean;
  ctx jsonb:=nullif(current_setting('workos.budget_approval_transition_context',true),'')::jsonb;
begin
  select * into d from budget_approval_drafts where id=new.draft_id;
  select * into p from budget_approval_policies where id=d.policy_id;
  if p.id is null or ctx->>'draftId' is distinct from d.id::text or ctx->>'operationId' is distinct from new.operation_id
    or ctx->>'actorId' is distinct from new.actor_id::text or ctx->>'role' is distinct from new.active_role then
    raise exception 'Approval command context required' using errcode='BAP01';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('commercial-lifecycle:'||p.organization_id||':'||p.legal_entity_id,0));
  is_po:=p.entity_type='PurchaseOrder';
  is_contract:=p.entity_type='ContractTerms';
  is_tm_policy:=p.entity_type='TmValuationPolicy';
  select * into prev from budget_approval_transitions where draft_id=d.id order by sequence desc limit 1;
  if new.sequence<>coalesce(prev.sequence,-1)+1 or prev.outcome='Rejected' or new.sequence>jsonb_array_length(p.stages)
    or p.id is distinct from budget_approval_current_policy(p.organization_id,p.legal_entity_id,p.entity_type,p.entity_id) then
    raise exception 'Approval stage or source has changed' using errcode='BAP02';
  end if;
  if is_po then
    if d.owner_id is distinct from p.owner_user_id
      or not po_release_review_owner_valid(p.organization_id,p.legal_entity_id,d.owner_id,p.owner_role,d.owner_employee_id)
      or not exists(select 1 from commercial_purchase_orders po where (po.organization_id,po.legal_entity_id,po.id)=(p.organization_id,p.legal_entity_id,p.entity_id) and po.created_by=d.proposer_id)
      or exists(select 1 from commercial_purchase_order_releases where purchase_order_id=p.entity_id)
      or po_release_review_terms(p.organization_id,p.legal_entity_id,p.entity_id) is distinct from d.after_terms then
      raise exception 'Purchase order or change owner has changed' using errcode='BAP02';
    end if;
  elsif is_contract then
    if not contract_term_review_current(p,d) then
      raise exception 'Contract terms or change owner have changed' using errcode='BAP02';
    end if;
  elsif is_tm_policy then
    if not tm_valuation_policy_review_current(p,d) then
      raise exception 'Valuation policy or engagement owner has changed' using errcode='BAP02';
    end if;
  elsif d.owner_employee_id is distinct from budget_approval_owner(p.organization_id,p.legal_entity_id,p.entity_type,p.entity_id) then
    raise exception 'Budget approval source has changed' using errcode='BAP02';
  end if;
  new.delegation_binding_id:=null;
  if new.sequence=0 then
    if (new.actor_id,new.active_role) is distinct from (d.proposer_id,d.proposer_role)
      or not budget_approval_actor_valid(p.organization_id,p.legal_entity_id,new.actor_id,new.active_role,
        case when is_tm_policy then array['commercial.contracts.view','commercial.contracts.manage','notifications.view','commercial.tm_valuation.create','commercial.tm_valuation.view','commercial.rate_candidates.view','commercial.cost_candidates.view','employees.view']
        when is_po or is_contract then array['commercial.contracts.view','commercial.contracts.manage','notifications.view']
        else array['commercial.contracts.view','commercial.amendments.manage','commercial.lifecycle.manage','notifications.view'] end) then
      raise exception 'Current proposal author required' using errcode='BAP01';
    end if;
  else
    expected:=p.stages->(new.sequence-1);
    if new.active_role is distinct from expected->>'role'
      or (new.actor_id::text is distinct from expected->>'userId'
        and new.actor_id is distinct from lock_commercial_review_stage_delegate(d.id,new.sequence-1))
      or new.actor_id in (d.proposer_id,d.owner_id)
      or ((is_po or is_contract or is_tm_policy) and exists(select 1 from users reviewer join users participant on participant.employee_record_id=reviewer.employee_record_id
        where reviewer.id=new.actor_id and participant.id in (d.proposer_id,d.owner_id)))
      or not budget_approval_actor_valid(p.organization_id,p.legal_entity_id,new.actor_id,new.active_role,
        case when is_po then array['commercial.contracts.view','commercial.purchase_orders.release','approvals.view','notifications.view']
        when is_contract then array['commercial.contracts.view','commercial.contract_term_reviews.decide','approvals.view','notifications.view']
        when is_tm_policy then array['commercial.contracts.view','commercial.tm_policy_reviews.decide','approvals.view','notifications.view','commercial.tm_valuation.view','commercial.rate_candidates.view','commercial.cost_candidates.view','employees.view']
        else array['commercial.contracts.view','commercial.budget_approvals.decide','approvals.view','notifications.view'] end) then
      raise exception 'Current independent reviewer required' using errcode='BAP01';
    end if;
    if new.actor_id::text is distinct from expected->>'userId' then
      select id into strict new.delegation_binding_id from commercial_review_delegation_bindings
        where draft_id=d.id and stage=new.sequence-1;
    end if;
  end if;
  return new;
end $$;

create function commercial_review_delegated_pending_access(draft uuid, who uuid, held_role text)
returns boolean language sql stable set search_path=pg_catalog,public,pg_temp as $$
  select exists(select from budget_approval_drafts d join budget_approval_policies p on p.id=d.policy_id
    join lateral (select sequence,outcome from budget_approval_transitions where draft_id=d.id
      order by sequence desc limit 1) recent on true
    where d.id=draft and p.id=budget_approval_current_policy(p.organization_id,p.legal_entity_id,p.entity_type,p.entity_id)
      and recent.outcome in ('Submitted','Approved') and recent.sequence<jsonb_array_length(p.stages)
      and p.stages->recent.sequence->>'role'=held_role
      and who=commercial_review_stage_delegate(d.id,recent.sequence,statement_timestamp()))
$$;

create function commercial_review_action_visible(draft uuid, stage_number integer, recipient uuid, held_role text)
returns boolean language sql stable set search_path=pg_catalog,public,pg_temp as $$
  select exists(select from budget_approval_drafts d join budget_approval_policies p on p.id=d.policy_id
    where d.id=draft and p.stages->stage_number->>'role'=held_role
      and (p.stages->stage_number->>'userId'=recipient::text
        or recipient=commercial_review_stage_delegate(d.id,stage_number,statement_timestamp())))
$$;

create function guard_commercial_review_delegated_action_read() returns trigger
language plpgsql set search_path=pg_catalog,public,pg_temp as $$
declare notice record; p budget_approval_policies;
  held text:=nullif(current_setting('workos.work_approval_context',true),'')::jsonb->>'activeRole';
begin
  execute format('select draft_id,transition_sequence from %I where id=$1 and event_key=$2',tg_argv[0])
    into notice using new.recipient_id,'approval.action_required';
  if notice.draft_id is null then return new; end if;
  select p0.* into strict p from budget_approval_drafts d join budget_approval_policies p0 on p0.id=d.policy_id
    where d.id=notice.draft_id;
  if p.stages->notice.transition_sequence->>'userId'=new.user_id::text then return new; end if;
  if p.stages->notice.transition_sequence->>'role' is distinct from held
    or lock_commercial_review_stage_delegate(notice.draft_id,notice.transition_sequence) is distinct from new.user_id then
    raise exception 'Current scoped commercial review delegation is required.' using errcode='BAP01';
  end if;
  return new;
end $$;

create trigger verify_delegated_budget_review_read before insert on budget_approval_notice_reads
  for each row execute function guard_commercial_review_delegated_action_read('budget_approval_notices');
create trigger verify_delegated_po_review_read before insert on po_release_review_notice_reads
  for each row execute function guard_commercial_review_delegated_action_read('po_release_review_notices');
create trigger verify_delegated_contract_review_read before insert on contract_term_review_notice_reads
  for each row execute function guard_commercial_review_delegated_action_read('contract_term_review_notices');
create trigger verify_delegated_tm_review_read before insert on tm_valuation_policy_review_notice_reads
  for each row execute function guard_commercial_review_delegated_action_read('tm_valuation_policy_review_notices');

create or replace function guard_commercial_review_stage_notice_attempt() returns trigger
language plpgsql set search_path=pg_catalog,public,pg_temp as $$
declare c commercial_review_stage_notice_clocks; event commercial_review_stage_notice_events;
  last commercial_review_stage_notice_attempts; msg record; delegate uuid;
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
  delegate:=lock_commercial_review_stage_delegate(c.draft_id,c.stage,new.created_at);
  if not commercial_review_stage_notice_recipient_valid(c,c.approver_id,c.approver_role,true)
    or (delegate is not null and not commercial_review_stage_notice_recipient_valid(c,delegate,c.approver_role,true))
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

create or replace function deliver_commercial_review_stage_notice() returns trigger
language plpgsql set search_path=pg_catalog,public,pg_temp as $$
declare c commercial_review_stage_notice_clocks; event commercial_review_stage_notice_events; msg record; delegate uuid;
begin
  if new.failure is not null then return null; end if;
  select * into strict event from commercial_review_stage_notice_events where id=new.event_id;
  select * into strict c from commercial_review_stage_notice_clocks where draft_id=event.draft_id and stage=event.stage;
  select * into strict msg from commercial_review_stage_notice_message(c,event.kind);
  delegate:=commercial_review_stage_delegate(c.draft_id,c.stage,new.created_at);
  insert into commercial_review_stage_notice_receipts(event_id,attempt,user_id,roles,reasons,locale,title,body)
  select new.event_id,new.attempt,recipient,array_agg(distinct held_role order by held_role),array_agg(distinct reason order by reason),
    msg.locale,msg.title,msg.body
  from (select c.approver_id as recipient,c.approver_role as held_role,'current_stage_approver' as reason
    union all select delegate,c.approver_role,'current_stage_approver' where delegate is not null
    union all select c.escalation_id,c.escalation_role,'escalation_target'
      where event.kind='Overdue' and c.escalation_id is not null) recipients
  group by recipient;
  return null;
end $$;

create or replace function guard_commercial_review_stage_notice_read() returns trigger
language plpgsql set search_path=pg_catalog,public,pg_temp as $$
declare ctx jsonb:=nullif(current_setting('workos.work_approval_context',true),'')::jsonb;
  c commercial_review_stage_notice_clocks; event commercial_review_stage_notice_events; reasons text[];
begin
  if tg_op<>'INSERT' then raise exception 'Commercial review timing acknowledgements are immutable.'; end if;
  select e.* into event
    from commercial_review_stage_notice_receipts r join commercial_review_stage_notice_events e on e.id=r.event_id
    where r.id=new.recipient_id and r.user_id=new.user_id and ctx->>'activeRole'=any(r.roles);
  c := lock_commercial_review_stage_notice(event.draft_id,event.stage);
  select r.reasons into reasons from commercial_review_stage_notice_receipts r where r.id=new.recipient_id;
  if ctx->>'actorId' is distinct from new.user_id::text or c.draft_id is null
    or c.organization_id is distinct from ctx->>'organizationId' or c.legal_entity_id is distinct from ctx->>'legalEntityId'
    or not commercial_review_stage_notice_recipient_valid(c,new.user_id,ctx->>'activeRole',false)
    or (
      ('escalation_target'=any(reasons) and (new.user_id,ctx->>'activeRole')=(c.escalation_id,c.escalation_role))
      or ('current_stage_approver'=any(reasons) and ctx->>'activeRole'=c.approver_role
        and (new.user_id=c.approver_id
          or new.user_id=lock_commercial_review_stage_delegate(c.draft_id,c.stage)))
    ) is not true then
    raise exception 'Read only your scoped commercial review timing receipt.' using errcode='BAP01';
  end if;
  new.read_at := clock_timestamp();
  return new;
end $$;
