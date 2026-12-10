-- Normalize the required in-app receipts without reconstructing any recipients.
create view commercial_pre_submission_channel_sources as
    select 'CommercialPrompt'::text as source_kind, p.organization_id, p.legal_entity_id,
        p.id as source_id, r.id as recipient_id, r.user_id, p.id::text as event_id,
        p.operation_id, 'CommercialPrompt/' || p.event_key || '/' || p.template_version as template_id, p.locale,
        array_remove(array[case when r.owner_role is not null then 'commercial_change_owner' end,
            case when r.requester_role is not null then 'requester' end], null) as reasons, r.delivered_at as created_at
    from commercial_approval_prompts p join commercial_approval_prompt_recipients r on r.prompt_id = p.id
    where r.delivery_status = 'Delivered' and r.channel_decision = 'Required'
    union all
    select 'Budget', p.organization_id, p.legal_entity_id, d.id, n.id, n.recipient_id, n.event_id,
        n.operation_id, 'Budget/' || n.event_key || '/' || n.template_version, 'en', n.reasons, n.created_at
    from budget_approval_notices n join budget_approval_drafts d on d.id = n.draft_id
    join budget_approval_policies p on p.id = d.policy_id
    where p.entity_type in ('Engagement', 'Project') and n.event_key = 'commercial.approval_required'
        and n.transition_sequence is null and n.channel_decision = 'Required'
    union all
    select 'PurchaseOrder', p.organization_id, p.legal_entity_id, d.id, n.id, n.recipient_id, n.event_id,
        n.operation_id, 'PurchaseOrder/' || n.event_key || '/' || n.template_version, 'en', n.reasons, n.created_at
    from po_release_review_notices n join budget_approval_drafts d on d.id = n.draft_id
    join budget_approval_policies p on p.id = d.policy_id
    where p.entity_type = 'PurchaseOrder' and n.event_key = 'commercial.approval_required'
        and n.transition_sequence is null and n.channel_decision = 'Required'
    union all
    select 'ContractTerms', p.organization_id, p.legal_entity_id, d.id, n.id, n.recipient_id, n.event_id,
        n.operation_id, 'ContractTerms/' || n.event_key || '/' || n.template_version, 'en', n.reasons, n.created_at
    from contract_term_review_notices n join budget_approval_drafts d on d.id = n.draft_id
    join budget_approval_policies p on p.id = d.policy_id
    where p.entity_type = 'ContractTerms' and n.event_key = 'commercial.approval_required'
        and n.transition_sequence is null and n.channel_decision = 'Required'
    union all
    select 'TmValuationPolicy', p.organization_id, p.legal_entity_id, d.id, n.id, n.recipient_id, n.event_id,
        n.operation_id, 'TmValuationPolicy/' || n.event_key || '/' || n.template_version, 'en', n.reasons, n.created_at
    from tm_valuation_policy_review_notices n join budget_approval_drafts d on d.id = n.draft_id
    join budget_approval_policies p on p.id = d.policy_id
    where p.entity_type = 'TmValuationPolicy' and n.event_key = 'commercial.approval_required'
        and n.transition_sequence is null and n.channel_decision = 'Required';

create table commercial_prompt_channel_policies (
    like protected_approval_channel_policies including defaults including constraints,
    event_key text not null check (event_key = 'commercial.approval_required'),
    primary key (id),
    foreign key (organization_id, legal_entity_id) references legal_entities(organization_id, id),
    unique (organization_id, legal_entity_id, event_key, channel, revision),
    unique (id, organization_id, legal_entity_id, channel)
);
create trigger retain_commercial_prompt_channel_policy before update or delete on commercial_prompt_channel_policies
    for each row execute function reject_commercial_draft_rewrite();
create table commercial_prompt_channel_deliveries (
    like protected_approval_channel_deliveries including defaults including constraints,
    primary key (id),
    foreign key (policy_id, organization_id, legal_entity_id, channel)
        references commercial_prompt_channel_policies(id, organization_id, legal_entity_id, channel),
    unique (organization_id, legal_entity_id, event_id, account_id, channel)
);
alter table commercial_prompt_channel_deliveries drop constraint protected_approval_channel_deliveries_source_kind_check,
    add constraint commercial_prompt_channel_source_kind check (source_kind in ('CommercialPrompt', 'Budget', 'PurchaseOrder', 'ContractTerms', 'TmValuationPolicy'));
create index commercial_prompt_channel_deliveries_due on commercial_prompt_channel_deliveries(next_attempt_at, id)
    where status = 'Pending';
create index commercial_prompt_channel_deliveries_scope on commercial_prompt_channel_deliveries(organization_id, legal_entity_id, created_at desc, id);
create trigger retain_commercial_prompt_channel_delivery before update or delete on commercial_prompt_channel_deliveries
    for each row execute function retain_protected_approval_channel_authority();

create function guard_commercial_prompt_channel_source() returns trigger language plpgsql as $$
begin
    if not exists (
        select 1 from commercial_pre_submission_channel_sources r
        join commercial_prompt_channel_policies p on p.id = new.policy_id
        where (r.organization_id, r.legal_entity_id) = (new.organization_id, new.legal_entity_id)
            and r.source_kind = new.source_kind and r.recipient_id = new.in_app_recipient_id
            and r.user_id = new.account_id and r.event_id = new.event_id
            and r.operation_id = new.operation_id and r.template_id = new.canonical_template_id
            and r.locale = new.canonical_locale and r.reasons = new.recipient_reasons
            and p.effective_at <= r.created_at and p.mode <> 'Disabled'
            and (p.mode = 'Required') = (new.channel_decision = 'Required')
    ) then
        raise exception 'A retained scoped commercial pre-submission notice is required.' using errcode='CPN01';
    end if;
    return new;
end $$;
create trigger guard_commercial_prompt_channel_source before insert on commercial_prompt_channel_deliveries
    for each row execute function guard_commercial_prompt_channel_source();

create table commercial_prompt_channel_attempts (
    like protected_approval_channel_attempts including defaults including constraints,
    primary key (id),
    foreign key (delivery_id) references commercial_prompt_channel_deliveries(id),
    unique (delivery_id, attempt)
);
create unique index commercial_prompt_channel_one_accepted_attempt on commercial_prompt_channel_attempts(delivery_id) where outcome = 'Accepted';
create index commercial_prompt_channel_unsettled on commercial_prompt_channel_attempts(started_at, id) where outcome is null;
create index commercial_prompt_channel_graph_failure_times on commercial_prompt_channel_attempts(settled_at, delivery_id)
    where provider = 'graph' and outcome in ('NotDelivered', 'Unconfirmed')
        and code in ('PROVIDER_REJECTED', 'PROVIDER_UNCONFIRMED') and (graph_failure_observed or status_code between 300 and 599);
create trigger retain_commercial_prompt_channel_attempt before update or delete on commercial_prompt_channel_attempts
    for each row execute function retain_protected_approval_channel_attempt();
create view commercial_prompt_graph_failures as
    select d.organization_id, d.legal_entity_id, d.channel, a.settled_at as observed_at
    from commercial_prompt_channel_attempts a join commercial_prompt_channel_deliveries d on d.id = a.delivery_id
    where a.provider = 'graph' and a.outcome in ('NotDelivered', 'Unconfirmed')
        and a.code in ('PROVIDER_REJECTED', 'PROVIDER_UNCONFIRMED') and (a.graph_failure_observed or a.status_code between 300 and 599);
