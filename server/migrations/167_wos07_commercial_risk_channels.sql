-- External delivery uses the retained and complete mandatory in-app receipt set.
create view commercial_risk_channel_sources as
    select 'FixedFeeRisk'::text as source_kind, e.organization_id, e.legal_entity_id,
        r.id as recipient_id, r.user_id, e.id as event_id, e.id::text as operation_id,
        p.id::text as template_id, p.locale, r.reasons, d.delivered_at as created_at
    from fixed_fee_risk_inbox r join fixed_fee_risk_events e on e.id = r.event_id
    join fixed_fee_risk_dispatch d on d.event_id = e.id
    join fixed_fee_risk_notice_policies p on p.id = d.policy_id
    where d.delivered_at is not null
    union all
    select 'ServiceMarginRisk', e.organization_id, e.legal_entity_id, r.id, r.user_id,
        e.id, e.id::text, p.id::text, p.locale, r.reasons, d.delivered_at
    from service_margin_risk_inbox r join service_margin_risk_events e on e.id = r.event_id
    join service_margin_risk_dispatch d on d.event_id = e.id
    join fixed_fee_risk_notice_policies p on p.id = d.policy_id
    where d.delivered_at is not null
    union all
    select 'PurchaseOrderRisk', e.organization_id, e.legal_entity_id, r.id, r.user_id,
        e.id, e.id::text, p.id::text, p.locale, r.reasons, d.delivered_at
    from po_risk_inbox r join po_risk_events e on e.id = r.event_id
    join po_risk_dispatch d on d.event_id = e.id
    join po_risk_notice_policies p on p.id = d.policy_id
    where d.delivered_at is not null
    union all
    select 'RetainerRisk', e.organization_id, e.legal_entity_id, r.id, r.user_id,
        e.id, e.id::text, p.id::text, p.locale, r.reasons, d.delivered_at
    from retainer_risk_inbox r join retainer_risk_events e on e.id = r.event_id
    join retainer_risk_dispatch d on d.event_id = e.id
    join retainer_risk_notice_policies p on p.id = d.policy_id
    where d.delivered_at is not null;

create table commercial_risk_channel_policies (
    like protected_approval_channel_policies including defaults including constraints,
    event_key text not null check (event_key = 'commercial.risk_threshold_breached'),
    primary key (id),
    foreign key (organization_id, legal_entity_id) references legal_entities(organization_id, id),
    unique (organization_id, legal_entity_id, event_key, channel, revision),
    unique (id, organization_id, legal_entity_id, channel)
);
create trigger retain_commercial_risk_channel_policy before update or delete on commercial_risk_channel_policies
    for each row execute function reject_commercial_draft_rewrite();
create table commercial_risk_channel_deliveries (
    like protected_approval_channel_deliveries including defaults including constraints,
    primary key (id),
    foreign key (policy_id, organization_id, legal_entity_id, channel)
        references commercial_risk_channel_policies(id, organization_id, legal_entity_id, channel),
    unique (organization_id, legal_entity_id, event_id, account_id, channel)
);
alter table commercial_risk_channel_deliveries drop constraint protected_approval_channel_deliveries_source_kind_check,
    add constraint commercial_risk_channel_source_kind check (source_kind in ('FixedFeeRisk', 'ServiceMarginRisk', 'PurchaseOrderRisk', 'RetainerRisk'));
create index commercial_risk_channel_deliveries_due on commercial_risk_channel_deliveries(next_attempt_at, id)
    where status = 'Pending';
create index commercial_risk_channel_deliveries_scope on commercial_risk_channel_deliveries(organization_id, legal_entity_id, created_at desc, id);
create trigger retain_commercial_risk_channel_delivery before update or delete on commercial_risk_channel_deliveries
    for each row execute function retain_protected_approval_channel_authority();

create function guard_commercial_risk_channel_source() returns trigger language plpgsql as $$
begin
    if not exists (
        select 1 from commercial_risk_channel_sources r
        join commercial_risk_channel_policies p on p.id = new.policy_id
        where (r.organization_id, r.legal_entity_id) = (new.organization_id, new.legal_entity_id)
            and r.source_kind = new.source_kind and r.recipient_id = new.in_app_recipient_id
            and r.user_id = new.account_id and r.event_id::text = new.event_id
            and r.operation_id = new.operation_id and r.template_id = new.canonical_template_id
            and r.locale = new.canonical_locale and r.reasons = new.recipient_reasons
            and p.effective_at <= r.created_at and p.mode <> 'Disabled'
            and (p.mode = 'Required') = (new.channel_decision = 'Required')
    ) then
        raise exception 'A retained scoped commercial risk notice is required.' using errcode='CRN01';
    end if;
    return new;
end $$;
create trigger guard_commercial_risk_channel_source before insert on commercial_risk_channel_deliveries
    for each row execute function guard_commercial_risk_channel_source();

create table commercial_risk_channel_attempts (
    like protected_approval_channel_attempts including defaults including constraints,
    primary key (id),
    foreign key (delivery_id) references commercial_risk_channel_deliveries(id),
    unique (delivery_id, attempt)
);
create unique index commercial_risk_channel_one_accepted_attempt on commercial_risk_channel_attempts(delivery_id) where outcome = 'Accepted';
create index commercial_risk_channel_unsettled on commercial_risk_channel_attempts(started_at, id) where outcome is null;
create index commercial_risk_channel_graph_failure_times on commercial_risk_channel_attempts(settled_at, delivery_id)
    where provider = 'graph' and outcome in ('NotDelivered', 'Unconfirmed')
        and code in ('PROVIDER_REJECTED', 'PROVIDER_UNCONFIRMED') and (graph_failure_observed or status_code between 300 and 599);
create trigger retain_commercial_risk_channel_attempt before update or delete on commercial_risk_channel_attempts
    for each row execute function retain_protected_approval_channel_attempt();
create view commercial_risk_graph_failures as
    select d.organization_id, d.legal_entity_id, d.channel, a.settled_at as observed_at
    from commercial_risk_channel_attempts a join commercial_risk_channel_deliveries d on d.id = a.delivery_id
    where a.provider = 'graph' and a.outcome in ('NotDelivered', 'Unconfirmed')
        and a.code in ('PROVIDER_REJECTED', 'PROVIDER_UNCONFIRMED') and (a.graph_failure_observed or a.status_code between 300 and 599);
