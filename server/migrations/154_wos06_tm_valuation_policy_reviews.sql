insert into permission_definitions(permission_key,module,label,description,protected) values
  ('commercial.tm_policy_reviews.configure','Commercial','Configure T&M valuation policy reviews','Set the scoped engagement owner and independent stages for valuation policy publication.',false),
  ('commercial.tm_policy_reviews.decide','Commercial','Decide T&M valuation policy reviews','Review an exact valuation policy proposal at an assigned scoped stage.',false);

alter table budget_approval_policies drop constraint staged_commercial_policy_source;
alter table budget_approval_policies add constraint staged_commercial_policy_source check (
  (entity_type in ('Engagement','Project') and owner_user_id is null) or
  (entity_type in ('PurchaseOrder','ContractTerms','TmValuationPolicy') and owner_user_id is not null));
alter table commercial_tm_policy_versions add column policy_review_id uuid unique references budget_approval_drafts(id);

create table tm_valuation_policy_review_notices (
  like budget_approval_notices including defaults including constraints including indexes,
  foreign key (draft_id) references budget_approval_drafts(id),
  foreign key (draft_id,transition_sequence) references budget_approval_transitions(draft_id,sequence),
  foreign key (recipient_id) references users(id)
);
create table tm_valuation_policy_review_notice_reads (
  recipient_id uuid primary key references tm_valuation_policy_review_notices(id), user_id uuid not null references users(id),
  read_at timestamptz not null default clock_timestamp()
);

create function guard_tm_valuation_policy_review_read() returns trigger language plpgsql as $$
declare ctx jsonb:=nullif(current_setting('workos.work_approval_context',true),'')::jsonb;
begin
  if ctx->>'actorId' is distinct from new.user_id::text or not exists(
    select 1 from tm_valuation_policy_review_notices n join budget_approval_drafts d on d.id=n.draft_id
    join budget_approval_policies p on p.id=d.policy_id
    where p.entity_type='TmValuationPolicy' and n.id=new.recipient_id and n.recipient_id=new.user_id
    and n.channel_decision<>'SuppressedPreference' and ctx->>'activeRole'=any(n.roles)
    and (p.organization_id,p.legal_entity_id)=(ctx->>'organizationId',ctx->>'legalEntityId')
    and budget_approval_actor_valid(p.organization_id,p.legal_entity_id,new.user_id,ctx->>'activeRole',array['commercial.contracts.view','notifications.view'])) then
    raise exception 'Current valuation policy review recipient required' using errcode='BAP01';
  end if;
  return new;
end $$;
create trigger tm_valuation_policy_review_owned_read before insert on tm_valuation_policy_review_notice_reads
  for each row execute function guard_tm_valuation_policy_review_read();
create trigger immutable_tm_valuation_policy_review_notice before update or delete on tm_valuation_policy_review_notices
  for each row execute function reject_commercial_draft_rewrite();
create trigger immutable_tm_valuation_policy_review_notice_read before update or delete on tm_valuation_policy_review_notice_reads
  for each row execute function reject_commercial_draft_rewrite();

create function tm_valuation_policy_review_current(p budget_approval_policies,d budget_approval_drafts) returns boolean language sql stable as $$
  select d.owner_id=p.owner_user_id
    and po_release_review_owner_valid(p.organization_id,p.legal_entity_id,d.owner_id,p.owner_role,d.owner_employee_id)
    and exists(
      select from commercial_engagements e
      left join lateral (
        select v.id,v.sequence,v.effective_from,v.definition from commercial_tm_policy_versions v
        where (v.organization_id,v.legal_entity_id,v.engagement_id)=(e.organization_id,e.legal_entity_id,e.id)
        order by v.sequence desc limit 1
      ) prior on true
      where (e.organization_id,e.legal_entity_id,e.id)=(p.organization_id,p.legal_entity_id,p.entity_id)
        and e.model='time_and_materials' and e.origin='manual' and e.contract_id is not null
        and e.owner_id=d.owner_employee_id
        and prior.id::text is not distinct from d.command->>'expectedLatestId'
        and coalesce(case when prior.id is not null then
          jsonb_build_object('id',prior.id,'sequence',prior.sequence,'effectiveFrom',prior.effective_from,'definition',prior.definition)
          end,'{}'::jsonb)=d.before_terms
        and (d.after_terms->>'effectiveFrom')::date >= (clock_timestamp() at time zone 'UTC')::date
        and (prior.effective_from is null or (d.after_terms->>'effectiveFrom')::date > prior.effective_from)
        and d.after_terms->'definition'->>'currency'=e.currency
        and valid_governed_tm_policy(d.after_terms->'definition'))
$$;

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
    if (new.actor_id::text,new.active_role) is distinct from (expected->>'userId',expected->>'role')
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
  end if;
  return new;
end $$;

create function require_tm_valuation_policy_review() returns trigger language plpgsql as $$
declare configured uuid; d budget_approval_drafts; p budget_approval_policies;
  ctx jsonb:=nullif(current_setting('workos.commercial_tm_context',true),'')::jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended('commercial-lifecycle:'||new.organization_id||':'||new.legal_entity_id,0));
  configured:=budget_approval_current_policy(new.organization_id,new.legal_entity_id,'TmValuationPolicy',new.engagement_id);
  if configured is null and new.policy_review_id is null then return new; end if;
  select * into d from budget_approval_drafts where id=new.policy_review_id;
  select * into p from budget_approval_policies where id=d.policy_id;
  perform lock_commercial_candidate_identity(new.organization_id,new.legal_entity_id,d.owner_id,p.owner_role) where d.id is not null;
  perform lock_commercial_candidate_identity(new.organization_id,new.legal_entity_id,d.proposer_id,d.proposer_role) where d.id is not null;
  if d.id is null or configured is distinct from p.id
    or (p.organization_id,p.legal_entity_id,p.entity_type,p.entity_id) is distinct from
       (new.organization_id,new.legal_entity_id,'TmValuationPolicy',new.engagement_id)
    or ctx->>'reviewId' is distinct from d.id::text or ctx->>'eventId' is distinct from new.id::text
    or ctx->>'operationId' is distinct from new.operation_id
    or (new.actor_id,new.active_role) is distinct from (d.proposer_id,d.proposer_role)
    or not commercial_tm_actor_valid(p.organization_id,p.legal_entity_id,d.proposer_id,d.proposer_role,true)
    or not budget_approval_actor_valid(p.organization_id,p.legal_entity_id,d.proposer_id,d.proposer_role,array['notifications.view'])
    or not tm_valuation_policy_review_current(p,d)
    or (new.request_id::text,new.reason,new.previous_id::text) is distinct from (d.command->>'requestId',d.command->>'reason',d.command->>'expectedLatestId')
    or jsonb_build_object('effectiveFrom',new.effective_from,'definition',new.definition) is distinct from d.after_terms
    or not exists(select 1 from budget_approval_transitions where draft_id=d.id and sequence=0)
    or (select count(*) from budget_approval_transitions where draft_id=d.id and outcome='Approved')<>jsonb_array_length(p.stages)
    or exists(select 1 from budget_approval_transitions where draft_id=d.id and outcome='Rejected') then
    raise exception 'A current approved valuation policy review is required' using errcode='TMP04';
  end if;
  return new;
end $$;
-- Take the shared write lock before the existing valuation policy trigger runs.
create trigger approval_guard_tm_valuation_policy before insert on commercial_tm_policy_versions
  for each row execute function require_tm_valuation_policy_review();
