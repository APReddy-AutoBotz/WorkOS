-- Normalize the required in-app receipts without reconstructing any recipients.
create view commercial_pre_submission_channel_sources as
    select 'CommercialPrompt'::text as source_kind, p.organization_id, p.legal_entity_id,
        p.id as source_id, r.id as recipient_id, r.user_id, p.id::text as event_id,
        p.operation_id, 'CommercialPrompt/' || p.event_key || '/' || p.template_version as template_id, p.locale,
        array_remove(array[case when r.owner_role is not null then 'commercial_change_owner' end,
            case when r.requester_role is not null then 'requester' end], null) as reasons
    from commercial_approval_prompts p join commercial_approval_prompt_recipients r on r.prompt_id = p.id
    where r.delivery_status = 'Delivered' and r.channel_decision = 'Required'
    union all
    select 'Budget', p.organization_id, p.legal_entity_id, d.id, n.id, n.recipient_id, n.event_id,
        n.operation_id, 'Budget/' || n.event_key || '/' || n.template_version, 'en', n.reasons
    from budget_approval_notices n join budget_approval_drafts d on d.id = n.draft_id
    join budget_approval_policies p on p.id = d.policy_id
    where p.entity_type in ('Engagement', 'Project') and n.event_key = 'commercial.approval_required'
        and n.transition_sequence is null and n.channel_decision = 'Required'
    union all
    select 'PurchaseOrder', p.organization_id, p.legal_entity_id, d.id, n.id, n.recipient_id, n.event_id,
        n.operation_id, 'PurchaseOrder/' || n.event_key || '/' || n.template_version, 'en', n.reasons
    from po_release_review_notices n join budget_approval_drafts d on d.id = n.draft_id
    join budget_approval_policies p on p.id = d.policy_id
    where p.entity_type = 'PurchaseOrder' and n.event_key = 'commercial.approval_required'
        and n.transition_sequence is null and n.channel_decision = 'Required'
    union all
    select 'ContractTerms', p.organization_id, p.legal_entity_id, d.id, n.id, n.recipient_id, n.event_id,
        n.operation_id, 'ContractTerms/' || n.event_key || '/' || n.template_version, 'en', n.reasons
    from contract_term_review_notices n join budget_approval_drafts d on d.id = n.draft_id
    join budget_approval_policies p on p.id = d.policy_id
    where p.entity_type = 'ContractTerms' and n.event_key = 'commercial.approval_required'
        and n.transition_sequence is null and n.channel_decision = 'Required'
    union all
    select 'TmValuationPolicy', p.organization_id, p.legal_entity_id, d.id, n.id, n.recipient_id, n.event_id,
        n.operation_id, 'TmValuationPolicy/' || n.event_key || '/' || n.template_version, 'en', n.reasons
    from tm_valuation_policy_review_notices n join budget_approval_drafts d on d.id = n.draft_id
    join budget_approval_policies p on p.id = d.policy_id
    where p.entity_type = 'TmValuationPolicy' and n.event_key = 'commercial.approval_required'
        and n.transition_sequence is null and n.channel_decision = 'Required';
