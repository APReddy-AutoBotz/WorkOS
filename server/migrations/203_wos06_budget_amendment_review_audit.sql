create or replace function require_staged_source_review_audit() returns trigger language plpgsql as $$
declare
  ctx jsonb := nullif(current_setting('workos.staged_source_review_audit',true),'')::jsonb;
  draft_id uuid;
  draft budget_approval_drafts;
  policy budget_approval_policies;
  audit_actor uuid;
  audit_role text;
  audit_operation text;
  transition_outcome text;
  action_prefix text;
  audit_action text;
  audit_module text;
  application_correlation text;
  budget_review boolean;
  entity_label text;
  application_id text;
  refs jsonb;
  before_value jsonb;
  after_value jsonb;
  post_status text;
begin
  -- Earlier releases keep their own receipts while running on the new schema.
  if ctx is null then return null; end if;
  audit_operation:=ctx->>'operationId';
  audit_role:=ctx->>'role';

  case tg_table_name
    when 'budget_approval_drafts' then
      draft_id:=new.id;
      audit_actor:=new.proposer_id;
      audit_role:=new.proposer_role;
      action_prefix:='Save';
    when 'budget_approval_transitions' then
      draft_id:=new.draft_id;
      audit_actor:=new.actor_id;
      audit_role:=new.active_role;
      audit_operation:=new.operation_id;
      transition_outcome:=new.outcome;
      action_prefix:=case when new.sequence=0 then 'Submit' else 'Decide' end;
    when 'commercial_amendments' then
      draft_id:=new.budget_approval_id;
      audit_actor:=new.actor_id;
      audit_role:=new.active_role;
      audit_operation:=new.operation_id;
      application_correlation:=new.correlation_id;
      application_id:=new.id;
      action_prefix:='Apply';
    when 'commercial_contract_versions' then
      draft_id:=new.term_review_id;
      audit_actor:=new.created_by;
      application_id:=new.id::text;
      action_prefix:='Apply';
    when 'commercial_purchase_order_releases' then
      draft_id:=new.release_review_id;
      audit_actor:=new.actor_id;
      audit_role:=new.active_role;
      audit_operation:=new.operation_id;
      application_id:=new.purchase_order_id;
      action_prefix:='Apply';
    when 'commercial_tm_policy_versions' then
      draft_id:=new.policy_review_id;
      audit_actor:=new.actor_id;
      audit_role:=new.active_role;
      audit_operation:=new.operation_id;
      application_id:=new.id::text;
      action_prefix:='Apply';
  end case;

  select * into strict draft from budget_approval_drafts where id=draft_id;
  select * into strict policy from budget_approval_policies where id=draft.policy_id;
  budget_review:=policy.entity_type in ('Engagement','Project');
  audit_module:=case when budget_review then 'Budget Approvals' else 'Commercial Approvals' end;
  entity_label:=case policy.entity_type
    when 'Engagement' then 'BudgetApproval'
    when 'Project' then 'BudgetApproval'
    when 'ContractTerms' then 'Contract Term Review'
    when 'PurchaseOrder' then 'Purchase Order Review'
    when 'TmValuationPolicy' then 'T&M Valuation Policy Review'
  end;
  refs:=jsonb_build_object('sourceId',policy.entity_id,'policyId',policy.id,'termsWitness',draft.witness);

  if budget_review then
    refs:=refs || jsonb_build_object('sourceType',policy.entity_type);
    audit_action:=case action_prefix
      when 'Save' then 'Save Budget Approval Draft'
      when 'Submit' then 'Submit Budget Approval'
      when 'Decide' then case when transition_outcome='Approved' then 'Approve Budget Stage' else 'Reject Budget Proposal' end
      when 'Apply' then 'Adopt Budget Approval'
    end;
  else
    audit_action:=action_prefix || ' ' || entity_label;
  end if;

  case action_prefix
    when 'Save' then
      after_value:=refs || jsonb_build_object('status','Draft','stage',null);
    when 'Submit' then
      before_value:=refs || jsonb_build_object('status','Draft','stage',null);
      after_value:=refs || jsonb_build_object('status','Pending','stage',0,'sequence',0,'outcome','Submitted');
    when 'Decide' then
      post_status:=case when transition_outcome='Rejected' then 'Rejected'
        when new.sequence=jsonb_array_length(policy.stages) then 'Approved' else 'Pending' end;
      before_value:=refs || jsonb_build_object('status','Pending','stage',new.sequence-1);
      after_value:=refs || jsonb_build_object('status',post_status,
        'stage',case when post_status='Pending' then new.sequence end,'sequence',new.sequence,'outcome',new.outcome);
      if new.delegation_binding_id is not null then
        after_value:=after_value || jsonb_build_object('delegationBindingId',new.delegation_binding_id);
      end if;
    when 'Apply' then
      before_value:=refs || jsonb_build_object('status','Approved','stage',null);
      after_value:=refs || jsonb_build_object('status','Applied','stage',null,'appliedId',application_id);
  end case;

  if budget_review then after_value:=after_value || jsonb_build_object('budgetApprovalRecord',draft_id); end if;

  if not exists (
    select from audit_logs a where a.module=audit_module and a.entity_type=entity_label
      and a.action=audit_action and a.entity_id=draft_id::text
      and a.operation_id=audit_operation and a.user_id=audit_actor::text and a.active_role=audit_role
      and a.organization_id=policy.organization_id and a.legal_entity_id=policy.legal_entity_id
      and a.source='Web' and a.correlation_id is not null
      and (application_correlation is null or a.correlation_id=application_correlation)
      and a.old_value is not distinct from before_value and a.new_value=after_value
  ) then
    if budget_review then
      raise exception 'Budget approval and audit must commit together.' using errcode='BAP03';
    end if;
    raise exception 'Staged commercial review and audit must commit together.' using errcode='BAP02';
  end if;
  return null;
end $$;

create constraint trigger staged_budget_amendment_application_audit after insert on commercial_amendments
deferrable initially deferred for each row when(new.budget_approval_id is not null)
execute function require_staged_source_review_audit();
