-- The separate period ledger lets a compatible application rollback keep
-- dispatching approval corrections while retaining all period delivery evidence.
create table work_period_channel_policies (
    like protected_approval_channel_policies including defaults including constraints,
    event_key text not null check (event_key in ('work_period.submission_due', 'work_period.submission_overdue')),
    primary key (id),
    foreign key (organization_id, legal_entity_id) references legal_entities(organization_id, id),
    unique (organization_id, legal_entity_id, event_key, channel, revision),
    unique (id, organization_id, legal_entity_id, channel)
);
create trigger retain_work_period_channel_policy
    before update or delete on work_period_channel_policies
    for each row execute function reject_commercial_draft_rewrite();

create table work_period_channel_deliveries (
    like protected_approval_channel_deliveries including defaults including constraints,
    primary key (id),
    foreign key (policy_id, organization_id, legal_entity_id, channel)
        references work_period_channel_policies(id, organization_id, legal_entity_id, channel),
    foreign key (event_id) references work_period_notice_events(id),
    foreign key (in_app_recipient_id) references work_period_notice_recipients(id),
    unique (organization_id, legal_entity_id, event_id, account_id, channel)
);
alter table work_period_channel_deliveries
    drop constraint protected_approval_channel_deliveries_source_kind_check,
    add constraint work_period_channel_delivery_kind check (source_kind = 'WorkPeriod');
create index work_period_channel_deliveries_due
    on work_period_channel_deliveries(next_attempt_at, id) where status = 'Pending';
create index work_period_channel_deliveries_scope
    on work_period_channel_deliveries(organization_id, legal_entity_id, created_at desc, id);
create trigger retain_work_period_channel_authority
    before update or delete on work_period_channel_deliveries
    for each row execute function retain_protected_approval_channel_authority();

create function guard_work_period_channel_source() returns trigger
language plpgsql as $$
begin
    if not exists (
        select from work_period_notice_events e
        join work_period_notice_recipients r on r.event_id = e.id
        join work_period_notice_deliveries d on d.recipient_id = r.id
        join work_period_channel_policies p on p.id = new.policy_id and p.event_key = e.event_key
        where e.id = new.event_id and r.id = new.in_app_recipient_id and r.user_id = new.account_id
          and (e.organization_id, e.legal_entity_id) = (new.organization_id, new.legal_entity_id)
          and e.operation_id = new.operation_id and e.template_id::text = new.canonical_template_id
          and e.locale = new.canonical_locale and r.reasons = new.recipient_reasons
          and r.in_app and r.channel_decision = 'Required' and d.status = 'Delivered'
          and p.effective_at <= e.created_at and p.mode <> 'Disabled'
          and (p.mode = 'Required') = (new.channel_decision = 'Required')
    ) then
        raise exception 'A retained scoped work-period notice is required.' using errcode = 'WDN03';
    end if;
    return new;
end $$;
create trigger guard_work_period_channel_source
    before insert on work_period_channel_deliveries
    for each row execute function guard_work_period_channel_source();

create table work_period_channel_attempts (
    like protected_approval_channel_attempts including defaults including constraints,
    primary key (id),
    foreign key (delivery_id) references work_period_channel_deliveries(id),
    unique (delivery_id, attempt)
);
create unique index work_period_channel_one_accepted_attempt
    on work_period_channel_attempts(delivery_id) where outcome = 'Accepted';
create index work_period_channel_unsettled_attempts
    on work_period_channel_attempts(started_at, id) where outcome is null;
create index work_period_channel_observed_graph_failures
    on work_period_channel_attempts(settled_at, delivery_id)
    where provider = 'graph' and outcome in ('NotDelivered', 'Unconfirmed')
      and code in ('PROVIDER_REJECTED', 'PROVIDER_UNCONFIRMED')
      and (graph_failure_observed or status_code between 300 and 599);
create trigger retain_work_period_channel_attempt
    before update or delete on work_period_channel_attempts
    for each row execute function retain_protected_approval_channel_attempt();

create or replace view protected_approval_graph_failures as
    select d.organization_id, d.legal_entity_id, d.channel, a.settled_at as observed_at
    from protected_approval_channel_attempts a join protected_approval_channel_deliveries d on d.id = a.delivery_id
    where a.provider = 'graph' and a.outcome in ('NotDelivered', 'Unconfirmed')
      and a.code in ('PROVIDER_REJECTED', 'PROVIDER_UNCONFIRMED')
      and (a.graph_failure_observed or a.status_code between 300 and 599)
    union all
    select d.organization_id, d.legal_entity_id, d.channel, a.settled_at as observed_at
    from work_period_channel_attempts a join work_period_channel_deliveries d on d.id = a.delivery_id
    where a.provider = 'graph' and a.outcome in ('NotDelivered', 'Unconfirmed')
      and a.code in ('PROVIDER_REJECTED', 'PROVIDER_UNCONFIRMED')
      and (a.graph_failure_observed or a.status_code between 300 and 599);
