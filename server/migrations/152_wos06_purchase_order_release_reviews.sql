insert into permission_definitions(permission_key,module,label,description,protected) values
  ('commercial.purchase_order_reviews.configure','Commercial','Configure purchase order reviews','Set the scoped owner and independent review stages for a purchase order release.',false);

alter table budget_approval_policies drop constraint budget_approval_policies_entity_type_check;
alter table budget_approval_policies add column owner_user_id uuid references users(id),
  add constraint staged_commercial_policy_source check (
    (entity_type in ('Engagement','Project') and owner_user_id is null) or
    (entity_type='PurchaseOrder' and owner_user_id is not null));

alter table commercial_purchase_order_releases add column release_review_id uuid unique references budget_approval_drafts(id);

create table po_release_review_notices (
  like budget_approval_notices including defaults including constraints including indexes,
  foreign key (draft_id) references budget_approval_drafts(id),
  foreign key (draft_id,transition_sequence) references budget_approval_transitions(draft_id,sequence),
  foreign key (recipient_id) references users(id)
);
create table po_release_review_notice_reads (
  recipient_id uuid primary key references po_release_review_notices(id), user_id uuid not null references users(id),
  read_at timestamptz not null default clock_timestamp()
);

create function guard_po_release_review_read() returns trigger language plpgsql as $$
declare ctx jsonb:=nullif(current_setting('workos.work_approval_context',true),'')::jsonb;
begin
  if ctx->>'actorId' is distinct from new.user_id::text or not exists(
    select 1 from po_release_review_notices n join budget_approval_drafts d on d.id=n.draft_id
    join budget_approval_policies p on p.id=d.policy_id
    where p.entity_type='PurchaseOrder' and n.id=new.recipient_id and n.recipient_id=new.user_id
    and n.channel_decision<>'SuppressedPreference' and ctx->>'activeRole'=any(n.roles)
    and (p.organization_id,p.legal_entity_id)=(ctx->>'organizationId',ctx->>'legalEntityId')
    and budget_approval_actor_valid(p.organization_id,p.legal_entity_id,new.user_id,ctx->>'activeRole',array['commercial.contracts.view','notifications.view'])) then
    raise exception 'Current purchase order review recipient required' using errcode='BAP01';
  end if;
  return new;
end $$;
create trigger po_release_review_owned_read before insert on po_release_review_notice_reads
  for each row execute function guard_po_release_review_read();
create trigger immutable_po_release_review_notice before update or delete on po_release_review_notices
  for each row execute function reject_commercial_draft_rewrite();
create trigger immutable_po_release_review_notice_read before update or delete on po_release_review_notice_reads
  for each row execute function reject_commercial_draft_rewrite();

create function po_release_review_terms(org text,legal text,order_id text) returns jsonb language sql stable as $$
  select jsonb_build_object('orderId',p.id,'contractId',p.contract_id,'contractVersionId',p.contract_version_id,
    'currency',p.currency,'value',p.value::text,'startsOn',p.starts_on,'endsOn',p.ends_on,
    'warningThresholdPercent',p.warning_threshold_percent::text,'lifecycleId',l.id,'amendmentId',a.id)
  from commercial_purchase_orders p
  cross join lateral (select (clock_timestamp() at time zone 'UTC')::date today) day
  cross join lateral (
    select id,state,contract_version_id from commercial_lifecycle_events
    where (organization_id,legal_entity_id,entity_type,entity_id)=(org,legal,'Contract',p.contract_id)
      and effective_on<=day.today order by sequence desc limit 1
  ) l
  left join lateral (
    select id,contract_version_id from commercial_amendments
    where (organization_id,legal_entity_id,entity_type,entity_id)=(org,legal,'Contract',p.contract_id)
      and effective_on<=day.today order by sequence desc limit 1
  ) a on true
  where (p.organization_id,p.legal_entity_id,p.id)=(org,legal,order_id) and l.state='Active'
    and p.value>0 and day.today between p.starts_on and p.ends_on
    and coalesce(a.contract_version_id,l.contract_version_id)=p.contract_version_id
$$;

create function po_release_review_owner_valid(org text,legal text,who uuid,held_role text,employee text)
returns boolean language sql stable as $$
  select budget_approval_actor_valid(org,legal,who,held_role,array['commercial.contracts.view','notifications.view'])
    and exists(select 1 from users u join employees e on e.id=u.employee_record_id where u.id=who and e.id=employee
      and e.status='Active' and (e.organization_id,e.legal_entity_id)=(org,legal))
$$;

create or replace function guard_budget_approval_transition() returns trigger language plpgsql as $$
declare d budget_approval_drafts; p budget_approval_policies; prev budget_approval_transitions; expected jsonb; is_po boolean;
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
  elsif d.owner_employee_id is distinct from budget_approval_owner(p.organization_id,p.legal_entity_id,p.entity_type,p.entity_id) then
    raise exception 'Budget approval source has changed' using errcode='BAP02';
  end if;
  if new.sequence=0 then
    if (new.actor_id,new.active_role) is distinct from (d.proposer_id,d.proposer_role)
      or not budget_approval_actor_valid(p.organization_id,p.legal_entity_id,new.actor_id,new.active_role,
        case when is_po then array['commercial.contracts.view','commercial.contracts.manage','notifications.view']
        else array['commercial.contracts.view','commercial.amendments.manage','commercial.lifecycle.manage','notifications.view'] end) then
      raise exception 'Current proposal author required' using errcode='BAP01';
    end if;
  else
    expected:=p.stages->(new.sequence-1);
    if (new.actor_id::text,new.active_role) is distinct from (expected->>'userId',expected->>'role')
      or new.actor_id in (d.proposer_id,d.owner_id)
      or (is_po and exists(select 1 from users reviewer join users participant on participant.employee_record_id=reviewer.employee_record_id
        where reviewer.id=new.actor_id and participant.id in (d.proposer_id,d.owner_id)))
      or not budget_approval_actor_valid(p.organization_id,p.legal_entity_id,new.actor_id,new.active_role,
        case when is_po then array['commercial.contracts.view','commercial.purchase_orders.release','approvals.view','notifications.view']
        else array['commercial.contracts.view','commercial.budget_approvals.decide','approvals.view','notifications.view'] end) then
      raise exception 'Current independent reviewer required' using errcode='BAP01';
    end if;
  end if;
  return new;
end $$;

create function guard_po_release_review() returns trigger language plpgsql as $$
declare policy uuid; d budget_approval_drafts; p budget_approval_policies;
begin
  perform pg_advisory_xact_lock(hashtextextended('commercial-lifecycle:'||new.organization_id||':'||new.legal_entity_id,0));
  policy:=budget_approval_current_policy(new.organization_id,new.legal_entity_id,'PurchaseOrder',new.purchase_order_id);
  if policy is null and new.release_review_id is null then return new; end if;
  select * into d from budget_approval_drafts where id=new.release_review_id;
  select * into p from budget_approval_policies where id=d.policy_id;
  perform lock_commercial_candidate_identity(new.organization_id,new.legal_entity_id,d.owner_id,p.owner_role) where d.id is not null;
  if d.id is null or policy is distinct from p.id or new.approval_reference is distinct from d.id::text
    or d.owner_id is distinct from p.owner_user_id
    or not po_release_review_owner_valid(new.organization_id,new.legal_entity_id,d.owner_id,p.owner_role,d.owner_employee_id)
    or po_release_review_terms(new.organization_id,new.legal_entity_id,new.purchase_order_id) is distinct from d.after_terms
    or not exists(select 1 from budget_approval_transitions where draft_id=d.id and sequence=0)
    or (select count(*) from budget_approval_transitions where draft_id=d.id and outcome='Approved')<>jsonb_array_length(p.stages)
    or exists(select 1 from budget_approval_transitions where draft_id=d.id and outcome='Rejected') then
    raise exception 'A current approved purchase order review is required' using errcode='POR04';
  end if;
  return new;
end $$;

create trigger require_po_release_review before insert on commercial_purchase_order_releases
  for each row execute function guard_po_release_review();
