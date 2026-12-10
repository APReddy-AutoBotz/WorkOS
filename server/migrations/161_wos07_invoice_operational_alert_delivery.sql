-- Legacy internal targets retain their original route kind. An HTTPS route
-- pins the configured receiver at the exact authorized route version.
alter table invoice_alert_route_versions
    drop constraint invoice_alert_route_versions_route_kind_check,
    add column destination_hash text,
    add constraint invoice_alert_route_destination_valid check (
        (route_kind = 'INTERNAL_OUTBOX' and destination_hash is null)
        or (route_kind = 'OPS_HTTPS' and destination_hash is not null and destination_hash ~ '^[a-f0-9]{64}$')
    );

create function guard_invoice_operational_route_destination() returns trigger
language plpgsql as $$
declare
    context jsonb;
begin
    context := nullif(current_setting('workos.invoice_notice_context', true), '')::jsonb;
    if new.destination_hash is distinct from context->>'destinationHash' then
        raise exception 'Use the configured invoice alert receiver.' using errcode = 'INC01';
    end if;
    return new;
end $$;
create trigger guard_invoice_operational_route_destination
    before insert on invoice_alert_route_versions
    for each row execute function guard_invoice_operational_route_destination();

-- The existing immutable outbox pins organization and legal entity through
-- its event, batch and exact alert route. Attempts reference that outbox ID.
create table invoice_export_operational_alert_attempts (
    id uuid primary key default gen_random_uuid(),
    outbox_id uuid not null references invoice_export_alert_outbox(id),
    attempt integer not null check (attempt > 0),
    result text not null check (result in ('accepted', 'unconfirmed', 'route_unavailable')),
    attempted_at timestamptz not null default clock_timestamp(),
    next_attempt_at timestamptz,
    unique (outbox_id, attempt),
    check ((result = 'accepted') = (next_attempt_at is null)),
    check (next_attempt_at is null or next_attempt_at > attempted_at)
);
create unique index invoice_export_operational_alert_acceptance_once
    on invoice_export_operational_alert_attempts(outbox_id) where result = 'accepted';
create function guard_invoice_operational_alert_attempt() returns trigger
language plpgsql as $$
declare
    prior invoice_export_operational_alert_attempts;
begin
    perform q.id from invoice_export_alert_outbox q
        join invoice_alert_route_versions r on r.id = q.route_id
        where q.id = new.outbox_id and r.route_kind = 'OPS_HTTPS'
        for update of q;
    if not found then
        raise exception 'An HTTPS invoice alert outbox entry is required.' using errcode = 'INC01';
    end if;
    select * into prior from invoice_export_operational_alert_attempts a
        where a.outbox_id = new.outbox_id order by a.attempt desc limit 1;
    if prior.result = 'accepted' or new.attempt <> coalesce(prior.attempt, 0) + 1
       or new.attempted_at < prior.next_attempt_at then
        raise exception 'Invoice alert attempt is stale.' using errcode = 'INC02';
    end if;
    return new;
end $$;
create trigger guard_invoice_operational_alert_attempt
    before insert on invoice_export_operational_alert_attempts
    for each row execute function guard_invoice_operational_alert_attempt();
create trigger retain_invoice_operational_alert_attempt
    before update or delete on invoice_export_operational_alert_attempts
    for each row execute function reject_commercial_draft_rewrite();
