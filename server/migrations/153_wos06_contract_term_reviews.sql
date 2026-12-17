insert into permission_definitions(permission_key,module,label,description,protected) values
  ('commercial.contract_term_reviews.configure','Commercial','Configure contract term reviews','Set the scoped owner and independent review stages for contract term publication.',false),
  ('commercial.contract_term_reviews.decide','Commercial','Decide contract term reviews','Review an exact contract term proposal at an assigned scoped stage.',false);

alter table budget_approval_policies drop constraint staged_commercial_policy_source;
alter table budget_approval_policies add constraint staged_commercial_policy_source check (
  (entity_type in ('Engagement','Project') and owner_user_id is null) or
  (entity_type in ('PurchaseOrder','ContractTerms') and owner_user_id is not null));
alter table commercial_contract_versions add column term_review_id uuid unique references budget_approval_drafts(id);

create table contract_term_review_notices (
  like budget_approval_notices including defaults including constraints including indexes,
  foreign key (draft_id) references budget_approval_drafts(id),
  foreign key (draft_id,transition_sequence) references budget_approval_transitions(draft_id,sequence),
  foreign key (recipient_id) references users(id)
);
create table contract_term_review_notice_reads (
  recipient_id uuid primary key references contract_term_review_notices(id), user_id uuid not null references users(id),
  read_at timestamptz not null default clock_timestamp()
);

create function guard_contract_term_review_read() returns trigger language plpgsql as $$
declare ctx jsonb:=nullif(current_setting('workos.work_approval_context',true),'')::jsonb;
begin
  if ctx->>'actorId' is distinct from new.user_id::text or not exists(
    select 1 from contract_term_review_notices n join budget_approval_drafts d on d.id=n.draft_id
    join budget_approval_policies p on p.id=d.policy_id
    where p.entity_type='ContractTerms' and n.id=new.recipient_id and n.recipient_id=new.user_id
    and n.channel_decision<>'SuppressedPreference' and ctx->>'activeRole'=any(n.roles)
    and (p.organization_id,p.legal_entity_id)=(ctx->>'organizationId',ctx->>'legalEntityId')
    and budget_approval_actor_valid(p.organization_id,p.legal_entity_id,new.user_id,ctx->>'activeRole',array['commercial.contracts.view','notifications.view'])) then
    raise exception 'Current contract term review recipient required' using errcode='BAP01';
  end if;
  return new;
end $$;
create trigger contract_term_review_owned_read before insert on contract_term_review_notice_reads
  for each row execute function guard_contract_term_review_read();
create trigger immutable_contract_term_review_notice before update or delete on contract_term_review_notices
  for each row execute function reject_commercial_draft_rewrite();
create trigger immutable_contract_term_review_notice_read before update or delete on contract_term_review_notice_reads
  for each row execute function reject_commercial_draft_rewrite();

create function valid_contract_term_review_payload(terms jsonb) returns boolean language sql immutable as $$
  select valid_contract_installments(terms->'installments',terms->>'model',(terms->>'startsOn')::date,(terms->>'endsOn')::date,(terms->>'value')::numeric)
    and valid_retainer_periods(terms->'retainerPeriods',terms->>'model',(terms->>'startsOn')::date,(terms->>'endsOn')::date)
    and valid_service_period_charges(terms->'servicePeriodCharges',terms->>'model',(terms->>'startsOn')::date,(terms->>'endsOn')::date)
    and valid_billable_service_dimensions(terms->'serviceDimensions',terms->>'model')
    and (terms->>'retainerCapacityPolicy' is null or (terms->>'model'='retainer' and jsonb_array_length(terms->'retainerPeriods')>0))
    and (terms->>'retainerOveragePolicy' is null or (terms->>'model'='retainer' and terms->>'retainerCapacityPolicy' is not null))
    and (terms->>'retainerRounding' is null or (terms->>'model'='retainer' and terms->>'retainerOveragePolicy' is not null))
$$;

create function contract_term_review_current(p budget_approval_policies,d budget_approval_drafts) returns boolean language sql stable as $$
  select d.owner_id=p.owner_user_id and po_release_review_owner_valid(p.organization_id,p.legal_entity_id,d.owner_id,p.owner_role,d.owner_employee_id)
    and exists(select 1 from commercial_contracts c join commercial_contract_versions v
      on (v.organization_id,v.legal_entity_id,v.contract_id,v.version)=(c.organization_id,c.legal_entity_id,c.id,c.latest_version)
      where (c.organization_id,c.legal_entity_id,c.id)=(p.organization_id,p.legal_entity_id,p.entity_id)
        and v.id=d.before_terms->>'id' and v.version=(d.command->>'expectedVersion')::integer
        and (d.after_terms->>'effectiveFrom')::date>greatest(v.effective_from,(clock_timestamp() at time zone 'UTC')::date)
        and v.model=d.after_terms->>'model' and v.currency=d.after_terms->>'currency')
$$;

create function contract_term_review_material(v commercial_contract_versions) returns jsonb language sql immutable as $$
  select jsonb_build_object('name',v.name,'model',v.model,'effectiveFrom',v.effective_from,'startsOn',v.starts_on,
    'endsOn',v.ends_on,'currency',v.currency,'value',v.value::text,'billingTerms',v.billing_terms,'documents',v.documents,
    'installments',v.installments,'retainerPeriods',v.retainer_periods,'retainerRounding',v.retainer_rounding,
    'retainerCapacityPolicy',v.retainer_capacity_policy,'retainerOveragePolicy',v.retainer_overage_policy,
    'servicePeriodCharges',v.service_period_charges,'serviceDimensions',v.service_dimensions)
$$;

create or replace function guard_budget_approval_transition() returns trigger language plpgsql as $$
declare d budget_approval_drafts; p budget_approval_policies; prev budget_approval_transitions; expected jsonb; is_po boolean; is_contract boolean;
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
  elsif d.owner_employee_id is distinct from budget_approval_owner(p.organization_id,p.legal_entity_id,p.entity_type,p.entity_id) then
    raise exception 'Budget approval source has changed' using errcode='BAP02';
  end if;
  if new.sequence=0 then
    if (new.actor_id,new.active_role) is distinct from (d.proposer_id,d.proposer_role)
      or not budget_approval_actor_valid(p.organization_id,p.legal_entity_id,new.actor_id,new.active_role,
        case when is_po or is_contract then array['commercial.contracts.view','commercial.contracts.manage','notifications.view']
        else array['commercial.contracts.view','commercial.amendments.manage','commercial.lifecycle.manage','notifications.view'] end) then
      raise exception 'Current proposal author required' using errcode='BAP01';
    end if;
  else
    expected:=p.stages->(new.sequence-1);
    if (new.actor_id::text,new.active_role) is distinct from (expected->>'userId',expected->>'role')
      or new.actor_id in (d.proposer_id,d.owner_id)
      or ((is_po or is_contract) and exists(select 1 from users reviewer join users participant on participant.employee_record_id=reviewer.employee_record_id
        where reviewer.id=new.actor_id and participant.id in (d.proposer_id,d.owner_id)))
      or not budget_approval_actor_valid(p.organization_id,p.legal_entity_id,new.actor_id,new.active_role,
        case when is_po then array['commercial.contracts.view','commercial.purchase_orders.release','approvals.view','notifications.view']
        when is_contract then array['commercial.contracts.view','commercial.contract_term_reviews.decide','approvals.view','notifications.view']
        else array['commercial.contracts.view','commercial.budget_approvals.decide','approvals.view','notifications.view'] end) then
      raise exception 'Current independent reviewer required' using errcode='BAP01';
    end if;
  end if;
  return new;
end $$;

create function guard_contract_term_publication() returns trigger language plpgsql as $$
declare configured uuid; d budget_approval_drafts; p budget_approval_policies;
  ctx jsonb:=nullif(current_setting('workos.contract_term_review_context',true),'')::jsonb;
begin
  if new.version=1 and new.term_review_id is null then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('commercial-lifecycle:'||new.organization_id||':'||new.legal_entity_id,0));
  configured:=budget_approval_current_policy(new.organization_id,new.legal_entity_id,'ContractTerms',new.contract_id);
  if configured is null and new.term_review_id is null then return new; end if;
  select * into d from budget_approval_drafts where id=new.term_review_id;
  select * into p from budget_approval_policies where id=d.policy_id;
  perform lock_commercial_candidate_identity(new.organization_id,new.legal_entity_id,d.owner_id,p.owner_role) where d.id is not null;
  perform lock_commercial_candidate_identity(new.organization_id,new.legal_entity_id,d.proposer_id,d.proposer_role) where d.id is not null;
  if d.id is null or configured is distinct from p.id
    or (p.organization_id,p.legal_entity_id,p.entity_type,p.entity_id) is distinct from
       (new.organization_id,new.legal_entity_id,'ContractTerms',new.contract_id)
    or ctx->>'reviewId' is distinct from d.id::text or nullif(ctx->>'operationId','') is null
    or ctx->>'actorId' is distinct from d.proposer_id::text or ctx->>'role' is distinct from d.proposer_role
    or new.created_by is distinct from d.proposer_id
    or not budget_approval_actor_valid(p.organization_id,p.legal_entity_id,d.proposer_id,d.proposer_role,
      array['commercial.contracts.view','commercial.contracts.manage','notifications.view'])
    or not contract_term_review_current(p,d) or new.version is distinct from (d.command->>'expectedVersion')::integer+1
    or new.reason is distinct from d.command->>'reason' or contract_term_review_material(new) is distinct from d.after_terms
    or not exists(select 1 from budget_approval_transitions where draft_id=d.id and sequence=0)
    or (select count(*) from budget_approval_transitions where draft_id=d.id and outcome='Approved')<>jsonb_array_length(p.stages)
    or exists(select 1 from budget_approval_transitions where draft_id=d.id and outcome='Rejected') then
    raise exception 'A current approved contract term review is required' using errcode='CTR04';
  end if;
  return new;
end $$;
create trigger require_contract_term_review before insert on commercial_contract_versions
  for each row execute function guard_contract_term_publication();
