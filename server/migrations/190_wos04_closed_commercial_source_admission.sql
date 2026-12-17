create trigger a01_guard_closed_contract_terms before insert on commercial_contract_versions
for each row execute function guard_closed_commercial_admission();
create trigger a01_guard_closed_purchase_order before insert on commercial_purchase_orders
for each row execute function guard_closed_commercial_admission();

create function guard_closed_milestone_admission() returns trigger language plpgsql as $$
begin
  if not pg_try_advisory_xact_lock(hashtextextended('commercial-lifecycle:'||new.organization_id||':'||new.legal_entity_id,0)) then
    raise exception 'Commercial lifecycle evidence is being checked. Retry the operation.' using errcode='40001';
  end if;
  perform assert_commercial_lifecycle_admission_open(new.organization_id,new.legal_entity_id,'Engagement',new.engagement_id);
  return new;
end $$;
create trigger a01_guard_closed_milestone before insert on commercial_milestones
for each row execute function guard_closed_milestone_admission();

create function guard_closed_staged_commercial_source() returns trigger language plpgsql as $$
declare policy budget_approval_policies;
        source_id text;
        source_type text;
begin
  if tg_table_name='budget_approval_transitions' then
    select p.* into policy from budget_approval_drafts draft join budget_approval_policies p on p.id=draft.policy_id
      where draft.id=new.draft_id;
  else
    select * into policy from budget_approval_policies where id=new.policy_id;
  end if;
  if not found then return new; end if;
  if not pg_try_advisory_xact_lock(hashtextextended('commercial-lifecycle:'||policy.organization_id||':'||policy.legal_entity_id,0)) then
    raise exception 'Commercial lifecycle evidence is being checked. Retry the operation.' using errcode='40001';
  end if;
  source_id:=policy.entity_id;
  source_type:=case policy.entity_type when 'ContractTerms' then 'Contract' when 'PurchaseOrder' then 'Contract'
    when 'TmValuationPolicy' then 'Engagement' else policy.entity_type end;
  if policy.entity_type='PurchaseOrder' then
    select contract_id into source_id from commercial_purchase_orders purchase_order
      where (purchase_order.organization_id,purchase_order.legal_entity_id,purchase_order.id)
        =(policy.organization_id,policy.legal_entity_id,policy.entity_id);
  end if;
  perform assert_commercial_lifecycle_admission_open(policy.organization_id,policy.legal_entity_id,source_type,source_id);
  return new;
end $$;
create trigger a01_guard_closed_staged_commercial_source before insert on budget_approval_drafts
for each row execute function guard_closed_staged_commercial_source();
create trigger a01_guard_closed_staged_commercial_submission before insert on budget_approval_transitions
for each row when (new.sequence=0) execute function guard_closed_staged_commercial_source();

-- Migration 188 takes the lifecycle lock before each of these scoped writes.
create function guard_closed_billing_rate_source() returns trigger language plpgsql as $$
declare candidate commercial_rate_candidates;
begin
  if tg_table_name='commercial_rate_candidates' then
    candidate:=new;
  else
    select * into candidate from commercial_rate_candidates
      where (organization_id,legal_entity_id,id)=(new.organization_id,new.legal_entity_id,new.candidate_id);
  end if;
  if candidate.kind='billing' and candidate.binding_type in ('contract','engagement') then
    perform assert_commercial_lifecycle_admission_open(candidate.organization_id,candidate.legal_entity_id,
      initcap(candidate.binding_type),candidate.binding_id);
  end if;
  return new;
end $$;
create trigger a01_guard_closed_billing_rate_candidate before insert on commercial_rate_candidates
for each row execute function guard_closed_billing_rate_source();
create trigger a01_guard_closed_billing_rate_review before insert on commercial_candidate_approval_instances
for each row execute function guard_closed_billing_rate_source();
create trigger a01_guard_closed_billing_rate_adoption before insert on commercial_rate_adoptions
for each row execute function guard_closed_billing_rate_source();
