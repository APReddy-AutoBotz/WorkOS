-- The protected inbox remains the source of recipient and relationship evidence.
-- Only prospective legal-entity policies can create external deliveries.
create table protected_approval_channel_policies (
    id uuid primary key default gen_random_uuid(),
    organization_id text not null,
    legal_entity_id text not null,
    revision integer not null check (revision > 0),
    channel text not null check (channel in ('Email', 'Teams')),
    mode text not null check (mode in ('Disabled', 'Optional', 'Required')),
    locale text not null check (locale ~ '^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$'),
    subject text not null check (length(btrim(subject)) between 1 and 160),
    body text not null check (length(btrim(body)) between 1 and 2000),
    actor_id uuid not null,
    active_role text not null check (length(btrim(active_role)) between 1 and 120),
    reason text not null check (length(btrim(reason)) between 1 and 1000),
    effective_at timestamptz not null default clock_timestamp(),
    foreign key (organization_id, legal_entity_id) references legal_entities(organization_id, id),
    unique (organization_id, legal_entity_id, channel, revision),
    unique (id, organization_id, legal_entity_id, channel)
);
create trigger retain_protected_approval_channel_policy
    before update or delete on protected_approval_channel_policies
    for each row execute function reject_commercial_draft_rewrite();

create table protected_approval_channel_deliveries (
    id uuid primary key default gen_random_uuid(),
    organization_id text not null,
    legal_entity_id text not null,
    policy_id uuid not null,
    channel text not null,
    source_kind text not null check (source_kind in (
        'Work', 'Assignment', 'Leave', 'CommercialCandidate', 'TmBilling', 'Milestone',
        'InvoiceBatch', 'Budget', 'PurchaseOrder', 'ContractTerms', 'TmValuationPolicy'
    )),
    event_id text not null check (length(event_id) between 1 and 512),
    in_app_recipient_id uuid not null,
    account_id uuid not null,
    employee_id text,
    link_generation bigint not null check (link_generation >= 0),
    operation_id text not null check (length(operation_id) between 1 and 512),
    canonical_template_id text not null check (length(canonical_template_id) between 1 and 512),
    canonical_locale text not null check (length(canonical_locale) between 1 and 100),
    recipient_reasons text[] not null check (cardinality(recipient_reasons) between 1 and 8),
    destination_fingerprint bytea check (octet_length(destination_fingerprint) = 32),
    channel_decision text not null check (channel_decision in ('Enabled', 'Required', 'SuppressedPreference')),
    status text not null check (status in ('Pending', 'Sending', 'Accepted', 'Unconfirmed', 'Suppressed', 'Failed')),
    next_attempt_at timestamptz,
    attempt_count integer not null default 0 check (attempt_count between 0 and 8),
    created_at timestamptz not null default clock_timestamp(),
    foreign key (policy_id, organization_id, legal_entity_id, channel)
        references protected_approval_channel_policies(id, organization_id, legal_entity_id, channel),
    unique (organization_id, legal_entity_id, event_id, account_id, channel),
    check ((status = 'Pending') = (next_attempt_at is not null)),
    check (status <> 'Pending' or attempt_count < 8),
    check (channel_decision <> 'SuppressedPreference' or (status = 'Suppressed' and attempt_count = 0))
);
create index protected_approval_channel_deliveries_due
    on protected_approval_channel_deliveries(next_attempt_at, id) where status = 'Pending';
create index protected_approval_channel_deliveries_scope
    on protected_approval_channel_deliveries(organization_id, legal_entity_id, created_at desc, id);

create function retain_protected_approval_channel_authority() returns trigger
language plpgsql as $$
begin
    if tg_op = 'DELETE' or
        (to_jsonb(new) - array['status', 'next_attempt_at', 'attempt_count']) <>
        (to_jsonb(old) - array['status', 'next_attempt_at', 'attempt_count']) then
        raise exception 'Protected approval channel authority is immutable' using errcode = '23514';
    end if;
    if not (
        old.status = 'Pending' and new.status = 'Sending' and new.attempt_count = old.attempt_count + 1
        or old.status = 'Sending' and new.status in ('Pending', 'Accepted', 'Unconfirmed', 'Suppressed', 'Failed')
            and new.attempt_count = old.attempt_count
    ) then
        raise exception 'Invalid protected approval channel transition' using errcode = '23514';
    end if;
    return new;
end $$;
create trigger retain_protected_approval_channel_authority
    before update or delete on protected_approval_channel_deliveries
    for each row execute function retain_protected_approval_channel_authority();

create table protected_approval_channel_attempts (
    id uuid primary key default gen_random_uuid(),
    delivery_id uuid not null references protected_approval_channel_deliveries(id),
    attempt integer not null check (attempt between 1 and 8),
    provider text not null check (provider in ('mock', 'graph', 'unknown')),
    started_at timestamptz not null default clock_timestamp(),
    outcome text check (outcome in ('Accepted', 'NotDelivered', 'Unconfirmed', 'Suppressed')),
    code text check (code in ('PROVIDER_REJECTED', 'PROVIDER_UNCONFIRMED', 'RECIPIENT_NOT_AUTHORIZED',
        'DESTINATION_CHANGED', 'CHANNEL_DISABLED', 'PREFERENCE_WITHDRAWN', 'ATTEMPT_EXPIRED')),
    status_code integer check (status_code between 200 and 599),
    settled_at timestamptz,
    unique (delivery_id, attempt),
    check ((outcome is null) = (settled_at is null)),
    check (coalesce(outcome in ('NotDelivered', 'Unconfirmed', 'Suppressed'), false) = (code is not null)),
    check (status_code is null or (outcome is not null and ((status_code < 300) = (outcome = 'Accepted'))))
);
create unique index protected_approval_channel_one_accepted_attempt
    on protected_approval_channel_attempts(delivery_id) where outcome = 'Accepted';
create index protected_approval_channel_unsettled_attempts
    on protected_approval_channel_attempts(started_at, id) where outcome is null;

create function retain_protected_approval_channel_attempt() returns trigger
language plpgsql as $$
begin
    if tg_op = 'DELETE' or old.outcome is not null or new.outcome is null
       or (to_jsonb(new) - array['outcome', 'code', 'status_code', 'settled_at']) <>
          (to_jsonb(old) - array['outcome', 'code', 'status_code', 'settled_at']) then
        raise exception 'Protected approval channel attempt evidence is immutable' using errcode = '23514';
    end if;
    return new;
end $$;
create trigger retain_protected_approval_channel_attempt
    before update or delete on protected_approval_channel_attempts
    for each row execute function retain_protected_approval_channel_attempt();
