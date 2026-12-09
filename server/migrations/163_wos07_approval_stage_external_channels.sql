-- Separate policies preserve the correction and period channel contracts
-- when the application rolls back to an earlier compatible release.
create table approval_stage_channel_policies (
    like protected_approval_channel_policies including defaults including constraints,
    event_key text not null check (event_key in ('approval.action_required', 'approval.overdue_or_escalated')),
    primary key (id),
    foreign key (organization_id, legal_entity_id) references legal_entities(organization_id, id),
    unique (organization_id, legal_entity_id, event_key, channel, revision),
    unique (id, organization_id, legal_entity_id, channel)
);
create trigger retain_approval_stage_channel_policy
    before update or delete on approval_stage_channel_policies
    for each row execute function reject_commercial_draft_rewrite();

create table approval_stage_channel_deliveries (
    like protected_approval_channel_deliveries including defaults including constraints,
    primary key (id),
    foreign key (policy_id, organization_id, legal_entity_id, channel)
        references approval_stage_channel_policies(id, organization_id, legal_entity_id, channel),
    unique (organization_id, legal_entity_id, event_id, account_id, channel)
);
create index approval_stage_channel_deliveries_due
    on approval_stage_channel_deliveries(next_attempt_at, id) where status = 'Pending';
create index approval_stage_channel_deliveries_scope
    on approval_stage_channel_deliveries(organization_id, legal_entity_id, created_at desc, id);
create trigger retain_approval_stage_channel_authority
    before update or delete on approval_stage_channel_deliveries
    for each row execute function retain_protected_approval_channel_authority();

create table approval_stage_channel_attempts (
    like protected_approval_channel_attempts including defaults including constraints,
    primary key (id),
    foreign key (delivery_id) references approval_stage_channel_deliveries(id),
    unique (delivery_id, attempt)
);
create unique index approval_stage_channel_one_accepted_attempt
    on approval_stage_channel_attempts(delivery_id) where outcome = 'Accepted';
create index approval_stage_channel_unsettled_attempts
    on approval_stage_channel_attempts(started_at, id) where outcome is null;
create index approval_stage_channel_observed_graph_failures
    on approval_stage_channel_attempts(settled_at, delivery_id)
    where provider = 'graph' and outcome in ('NotDelivered', 'Unconfirmed')
      and code in ('PROVIDER_REJECTED', 'PROVIDER_UNCONFIRMED')
      and (graph_failure_observed or status_code between 300 and 599);
create trigger retain_approval_stage_channel_attempt
    before update or delete on approval_stage_channel_attempts
    for each row execute function retain_protected_approval_channel_attempt();

create view approval_stage_graph_failures as
    select d.organization_id, d.legal_entity_id, d.channel, a.settled_at as observed_at
    from approval_stage_channel_attempts a join approval_stage_channel_deliveries d on d.id = a.delivery_id
    where a.provider = 'graph' and a.outcome in ('NotDelivered', 'Unconfirmed')
      and a.code in ('PROVIDER_REJECTED', 'PROVIDER_UNCONFIRMED')
      and (a.graph_failure_observed or a.status_code between 300 and 599);

-- Normalize the immutable overdue receipts that the existing inbox presents.
-- Each producer supplies the identity of the successful delivery group.
create view approval_stage_overdue_channel_sources as
    select 'Work'::text as source_group, r.instance_id as group_id, r.stage as group_stage,
        'Work'::text as source_kind, r.organization_id, r.legal_entity_id, r.id as recipient_id, r.user_id,
        'work-approval/'||r.instance_id||'/'||r.stage||'/approval.overdue_or_escalated/deadline' as event_id,
        'deadline'::text as operation_id, r.template_id::text as template_id, r.locale, r.reasons
    from work_approval_overdue_inbox r
    union all
    select 'AssignmentLeave', r.breach_id, v.stage, case when v.kind = 'leave-approval' then 'Leave' else 'Assignment' end,
        v.organization_id, v.legal_entity_id, r.id, r.user_id, v.event_id, v.operation_id, v.template_id::text,
        v.locale, v.reasons
    from assignment_leave_overdue_receipts r join assignment_leave_overdue_inbox v on v.id = r.id
    union all
    select 'InvoiceBatch', n.id, c.stage, 'InvoiceBatch', c.organization_id, c.legal_entity_id, r.id, r.user_id,
        'invoice-batch-approval/'||c.instance_id||'/'||c.stage||'/approval.overdue_or_escalated/deadline',
        'deadline', r.template_id::text, r.locale, r.reasons
    from invoice_stage_notice_receipts r join invoice_stage_notice_events n on n.id = r.event_id
    join invoice_stage_notice_clocks c on c.action_id = n.action_id
    join invoice_stage_notice_attempts a on (a.event_id, a.attempt) = (r.event_id, r.attempt) and a.failure is null
    where n.kind = 'Overdue'
    union all
    select 'CommercialCandidate', n.id, e.stage, 'CommercialCandidate', i.organization_id, i.legal_entity_id,
        r.id, r.user_id,
        'commercial-candidate-approval/'||i.id||'/'||e.transition_sequence||'/approval.overdue_or_escalated/deadline',
        'deadline', r.template_id::text, r.locale, r.reasons
    from commercial_stage_notice_receipts r join commercial_stage_notice_events n on n.id = r.event_id
    join commercial_candidate_approval_events e on e.id = n.action_id
    join commercial_candidate_approval_instances i on i.id = e.instance_id
    join commercial_stage_notice_attempts a on (a.event_id, a.attempt) = (r.event_id, r.attempt) and a.failure is null
    where n.kind = 'Overdue'
    union all
    select 'CommercialReview', n.id, n.stage, s.kind, c.organization_id, c.legal_entity_id, r.id, r.user_id,
        s.prefix||'/'||n.draft_id||'/'||n.stage||'/approval.overdue_or_escalated/'||n.id,
        n.id::text, s.kind||'/approval.overdue_or_escalated/1', r.locale, r.reasons
    from commercial_review_stage_notice_receipts r join commercial_review_stage_notice_events n on n.id = r.event_id
    join commercial_review_stage_notice_clocks c on (c.draft_id, c.stage) = (n.draft_id, n.stage)
    join commercial_review_stage_notice_attempts a on (a.event_id, a.attempt) = (r.event_id, r.attempt) and a.failure is null
    join (values ('Engagement','Budget','budget-approval'), ('Project','Budget','budget-approval'),
        ('PurchaseOrder','PurchaseOrder','purchase-order-review'), ('ContractTerms','ContractTerms','contract-term-review'),
        ('TmValuationPolicy','TmValuationPolicy','tm-valuation-policy-review')) s(entity_type,kind,prefix)
      on s.entity_type = c.entity_type
    where n.kind = 'Overdue';

create function guard_approval_stage_channel_source() returns trigger
language plpgsql as $$
declare policy approval_stage_channel_policies;
begin
    select * into policy from approval_stage_channel_policies where id = new.policy_id;
    if policy.id is null or policy.mode='Disabled'
        or (policy.mode='Required') is distinct from (new.channel_decision='Required') then
        raise exception 'An active approval stage channel decision is required.' using errcode='WGA05';
    end if;
    if policy.event_key='approval.overdue_or_escalated' and not exists (
        select from approval_stage_overdue_channel_sources r
        where (r.organization_id,r.legal_entity_id)=(new.organization_id,new.legal_entity_id)
          and r.source_kind=new.source_kind and r.recipient_id=new.in_app_recipient_id and r.user_id=new.account_id
          and r.event_id=new.event_id and r.operation_id=new.operation_id and r.template_id=new.canonical_template_id
          and r.locale=new.canonical_locale and r.reasons=new.recipient_reasons
    ) then
        raise exception 'A retained scoped overdue recipient is required.' using errcode='WGA05';
    end if;
    return new;
end $$;
create trigger guard_approval_stage_channel_source
    before insert on approval_stage_channel_deliveries
    for each row execute function guard_approval_stage_channel_source();
