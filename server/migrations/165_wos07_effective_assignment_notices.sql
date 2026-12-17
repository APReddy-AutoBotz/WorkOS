create table assignment_notice_schedule (
    version_id uuid primary key references assignment_notice_sources(version_id),
    effective_at timestamptz not null,
    opens_assignment boolean not null,
    approved_material boolean not null,
    next_check_at timestamptz not null,
    outcome text not null default 'Pending' check (outcome in ('Pending', 'Delivered', 'Superseded')),
    last_issue text check (last_issue in ('RECIPIENT_UNAVAILABLE', 'PROCESSING_UNAVAILABLE')),
    check (opens_assignment or approved_material),
    check (next_check_at >= effective_at)
);
create index assignment_notice_schedule_due on assignment_notice_schedule(next_check_at, version_id)
    where outcome = 'Pending';

create function schedule_effective_assignment_notice() returns trigger language plpgsql as $$
declare
    v assignment_versions;
    prior assignment_versions;
    business_zone text;
    start_at timestamptz;
    end_at timestamptz;
    due_at timestamptz;
    opening boolean;
    material boolean;
begin
    select * into strict v from assignment_versions where id = new.version_id;
    if v.change_kind not in ('Created', 'Updated') then return new; end if;

    -- The profile effective at the scheduled business date determines midnight.
    select p.default_time_zone into business_zone from organization_profile_versions p
    where p.organization_id = v.organization_id
        and greatest((v.snapshot->>'startsOn')::date, (v.recorded_at at time zone 'UTC')::date)
            <@ daterange(p.effective_from, p.effective_to, '[]');
    business_zone := coalesce(business_zone, 'UTC');
    start_at := (v.snapshot->>'startsOn')::date::timestamp at time zone business_zone;
    end_at := ((v.snapshot->>'endsOn')::date + 1)::timestamp at time zone business_zone;
    select * into prior from assignment_versions
        where assignment_id = v.assignment_id and sequence = v.sequence - 1;

    opening := v.snapshot->>'status' = 'Active' and v.recorded_at < end_at and (
        v.change_kind = 'Created' or prior.snapshot->>'status' is distinct from 'Active'
        or prior.snapshot->>'employeeId' is distinct from v.snapshot->>'employeeId'
        or prior.snapshot->>'projectId' is distinct from v.snapshot->>'projectId'
        or exists (select 1 from assignment_notice_schedule s where s.version_id = prior.id
            and s.opens_assignment and s.effective_at > v.recorded_at)
    );
    material := v.change_kind = 'Updated' and new.approval_transition_id is not null;
    if opening or material then
        due_at := case when v.snapshot->>'status' = 'Active' then greatest(start_at, v.recorded_at)
            else v.recorded_at end;
        insert into assignment_notice_schedule(version_id, effective_at, opens_assignment, approved_material, next_check_at)
        values (v.id, due_at, opening, material, due_at);
    end if;
    return new;
end $$;
create trigger schedule_effective_assignment_notice after insert on assignment_notice_sources
    for each row execute function schedule_effective_assignment_notice();

create table assignment_effective_notice_events (
    version_id uuid primary key references assignment_notice_schedule(version_id),
    event_key text not null default 'assignment.created_or_materially_changed'
        check (event_key = 'assignment.created_or_materially_changed'),
    policy_class text not null default 'ACTION_REQUIRED' check (policy_class = 'ACTION_REQUIRED'),
    template_version integer not null check (template_version = 1),
    locale text not null check (locale = 'en-US'),
    title text not null,
    body text not null,
    created_at timestamptz not null default clock_timestamp()
);
create table assignment_effective_notice_recipients (
    id uuid primary key default gen_random_uuid(),
    version_id uuid not null references assignment_effective_notice_events(version_id),
    user_id uuid not null references users(id),
    reasons text[] not null check (reasons in (array['affected_worker'], array['assignment_manager'],
        array['affected_worker', 'assignment_manager'])),
    accepted_at timestamptz not null default clock_timestamp(),
    unique (version_id, user_id),
    unique (id, user_id)
);
create index assignment_effective_notice_recipients_inbox on assignment_effective_notice_recipients(user_id, id);
create table assignment_effective_notice_reads (
    recipient_id uuid primary key,
    user_id uuid not null,
    read_at timestamptz not null default clock_timestamp(),
    foreign key (recipient_id, user_id) references assignment_effective_notice_recipients(id, user_id)
);
create trigger retain_effective_assignment_event before update or delete on assignment_effective_notice_events
    for each row execute function reject_commercial_draft_rewrite();
create trigger retain_effective_assignment_recipient before update or delete on assignment_effective_notice_recipients
    for each row execute function reject_commercial_draft_rewrite();
create trigger retain_effective_assignment_read before update or delete on assignment_effective_notice_reads
    for each row execute function reject_commercial_draft_rewrite();

create function preserve_assignment_notice_schedule() returns trigger language plpgsql as $$
begin
    if tg_op = 'DELETE' or old.outcome <> 'Pending'
        or (old.version_id, old.effective_at, old.opens_assignment, old.approved_material)
            is distinct from (new.version_id, new.effective_at, new.opens_assignment, new.approved_material) then
        raise exception 'Assignment notice scheduling evidence is immutable.' using errcode='ASN02';
    end if;
    return new;
end $$;
create trigger retain_assignment_notice_schedule before update or delete on assignment_notice_schedule
    for each row execute function preserve_assignment_notice_schedule();

create function guard_effective_assignment_event() returns trigger language plpgsql as $$
begin
    if not exists (select 1 from assignment_notice_schedule q where q.version_id = new.version_id
        and q.outcome = 'Pending' and q.effective_at <= statement_timestamp()) then
        raise exception 'An assignment notice requires a due source version.' using errcode='ASN03';
    end if;
    return new;
end $$;
create trigger guard_effective_assignment_event before insert on assignment_effective_notice_events
    for each row execute function guard_effective_assignment_event();

create function guard_effective_assignment_recipient() returns trigger language plpgsql as $$
begin
    if not exists (
        select 1 from assignment_versions v
        join project_allocations a on (a.organization_id, a.legal_entity_id, a.id) = (v.organization_id, v.legal_entity_id, v.assignment_id)
            and a.employee_id = v.snapshot->>'employeeId' and a.project_id = v.snapshot->>'projectId'
        join projects p on (p.organization_id, p.legal_entity_id, p.id) = (v.organization_id, v.legal_entity_id, a.project_id)
        join users u on u.id = new.user_id and u.status = 'Active'
        join employees receiver on (receiver.organization_id, receiver.legal_entity_id, receiver.id) = (v.organization_id, v.legal_entity_id, u.employee_record_id)
        join user_organization_scopes s on (s.user_id, s.organization_id, s.legal_entity_id) = (u.id, v.organization_id, v.legal_entity_id)
            and s.active
        where v.id = new.version_id
            and ('affected_worker' = any(new.reasons)) = (receiver.id = a.employee_id)
            and ('assignment_manager' = any(new.reasons)) = coalesce(p.manager_id in (receiver.id, receiver.employee_id), false)
    ) then
        raise exception 'An assignment notice recipient requires the exact scoped relationship.' using errcode='ASN04';
    end if;
    return new;
end $$;
create trigger guard_effective_assignment_recipient before insert on assignment_effective_notice_recipients
    for each row execute function guard_effective_assignment_recipient();

create table assignment_notice_channel_policies (
    like protected_approval_channel_policies including defaults including constraints,
    event_key text not null check (event_key = 'assignment.created_or_materially_changed'),
    primary key (id),
    foreign key (organization_id, legal_entity_id) references legal_entities(organization_id, id),
    unique (organization_id, legal_entity_id, event_key, channel, revision),
    unique (id, organization_id, legal_entity_id, channel)
);
create trigger retain_assignment_notice_channel_policy before update or delete on assignment_notice_channel_policies
    for each row execute function reject_commercial_draft_rewrite();
create table assignment_notice_channel_deliveries (
    like protected_approval_channel_deliveries including defaults including constraints,
    primary key (id),
    foreign key (policy_id, organization_id, legal_entity_id, channel)
        references assignment_notice_channel_policies(id, organization_id, legal_entity_id, channel),
    foreign key (in_app_recipient_id, account_id) references assignment_effective_notice_recipients(id, user_id),
    unique (organization_id, legal_entity_id, event_id, account_id, channel)
);
alter table assignment_notice_channel_deliveries drop constraint protected_approval_channel_deliveries_source_kind_check,
    add constraint assignment_notice_channel_source_kind check (source_kind = 'AssignmentEffective');
create index assignment_notice_channel_deliveries_due on assignment_notice_channel_deliveries(next_attempt_at, id)
    where status = 'Pending';
create index assignment_notice_channel_deliveries_scope on assignment_notice_channel_deliveries(organization_id, legal_entity_id, created_at desc, id);
create trigger retain_assignment_notice_channel_delivery before update or delete on assignment_notice_channel_deliveries
    for each row execute function retain_protected_approval_channel_authority();

create function guard_assignment_notice_channel_source() returns trigger language plpgsql as $$
begin
    if not exists (
        select 1 from assignment_effective_notice_recipients r
        join assignment_effective_notice_events e on e.version_id = r.version_id
        join assignment_notice_sources s on s.version_id = e.version_id
        join assignment_versions v on v.id = s.version_id
        join assignment_notice_channel_policies p on p.id = new.policy_id and p.event_key = e.event_key
        where r.id = new.in_app_recipient_id and r.user_id = new.account_id and e.version_id::text = new.event_id
            and (v.organization_id, v.legal_entity_id) = (new.organization_id, new.legal_entity_id)
            and s.operation_id = new.operation_id and e.locale = new.canonical_locale
            and e.event_key || '/' || e.template_version = new.canonical_template_id
            and r.reasons = new.recipient_reasons and p.effective_at <= e.created_at and p.mode <> 'Disabled'
            and (p.mode = 'Required') = (new.channel_decision = 'Required')
    ) then
        raise exception 'A retained scoped assignment notice is required.' using errcode='ASN01';
    end if;
    return new;
end $$;
create trigger guard_assignment_notice_channel_source before insert on assignment_notice_channel_deliveries
    for each row execute function guard_assignment_notice_channel_source();

create table assignment_notice_channel_attempts (
    like protected_approval_channel_attempts including defaults including constraints,
    primary key (id),
    foreign key (delivery_id) references assignment_notice_channel_deliveries(id),
    unique (delivery_id, attempt)
);
create unique index assignment_notice_channel_one_accepted_attempt on assignment_notice_channel_attempts(delivery_id) where outcome = 'Accepted';
create index assignment_notice_channel_unsettled on assignment_notice_channel_attempts(started_at, id) where outcome is null;
create index assignment_notice_channel_graph_failure_times on assignment_notice_channel_attempts(settled_at, delivery_id)
    where provider = 'graph' and outcome in ('NotDelivered', 'Unconfirmed')
        and code in ('PROVIDER_REJECTED', 'PROVIDER_UNCONFIRMED') and (graph_failure_observed or status_code between 300 and 599);
create trigger retain_assignment_notice_channel_attempt before update or delete on assignment_notice_channel_attempts
    for each row execute function retain_protected_approval_channel_attempt();
create view assignment_notice_graph_failures as
    select d.organization_id, d.legal_entity_id, d.channel, a.settled_at as observed_at
    from assignment_notice_channel_attempts a join assignment_notice_channel_deliveries d on d.id = a.delivery_id
    where a.provider = 'graph' and a.outcome in ('NotDelivered', 'Unconfirmed')
        and a.code in ('PROVIDER_REJECTED', 'PROVIDER_UNCONFIRMED') and (a.graph_failure_observed or a.status_code between 300 and 599);
