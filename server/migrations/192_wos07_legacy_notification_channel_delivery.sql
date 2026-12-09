create table legacy_notification_channel_deliveries (
  id uuid primary key default gen_random_uuid(),
  notification_id text not null references notification_events(id) on delete restrict,
  organization_id text not null,
  legal_entity_id text not null,
  employee_id text not null,
  account_id uuid,
  link_generation bigint,
  operation_id text not null,
  channel text not null check (channel in ('Email','Teams')),
  subject text not null,
  body text not null,
  destination_fingerprint bytea check (destination_fingerprint is null or octet_length(destination_fingerprint)=32),
  status text not null default 'Pending' check (status in ('Pending','Sending','Accepted','Failed','Suppressed','Unconfirmed')),
  next_attempt_at timestamptz default clock_timestamp(),
  attempt_count integer not null default 0 check (attempt_count between 0 and 8),
  created_at timestamptz not null default clock_timestamp(),
  foreign key (organization_id,legal_entity_id) references legal_entities(organization_id,id) on delete restrict,
  unique (notification_id,channel),
  check ((status='Pending')=(next_attempt_at is not null))
);

create index legacy_notification_channel_due on legacy_notification_channel_deliveries(next_attempt_at,id)
  where status='Pending';

create table legacy_notification_channel_attempts (
  id uuid primary key default gen_random_uuid(),
  delivery_id uuid not null references legacy_notification_channel_deliveries(id) on delete restrict,
  attempt integer not null check (attempt between 1 and 8),
  provider text not null check (provider in ('mock','graph','unknown')),
  started_at timestamptz not null default clock_timestamp(),
  settled_at timestamptz,
  outcome text check (outcome in ('Accepted','NotDelivered','Suppressed','Unconfirmed')),
  code text,
  status_code integer check (status_code between 100 and 599),
  graph_failure_observed boolean not null default false,
  unique (delivery_id,attempt),
  check ((outcome is null)=(settled_at is null))
);

create index legacy_notification_channel_expiring on legacy_notification_channel_attempts(started_at,id)
  where outcome is null;

create function protect_legacy_notification_channel_attempt() returns trigger language plpgsql as $$
begin
  if tg_op='UPDATE' and old.settled_at is null and new.settled_at is not null
    and (old.id,old.delivery_id,old.attempt,old.provider,old.started_at)
      is not distinct from (new.id,new.delivery_id,new.attempt,new.provider,new.started_at) then
    return new;
  end if;
  raise exception 'Legacy notification channel attempts may only be finalized once' using errcode='55000';
end $$;

create trigger immutable_legacy_notification_channel_attempt
before update or delete on legacy_notification_channel_attempts
for each row execute function protect_legacy_notification_channel_attempt();

-- The compatibility diagnostics and integration history settle in the same
-- transaction as the worker receipt. Existing notifications are never replayed.
create function record_legacy_notification_channel_result() returns trigger language plpgsql as $$
declare
  delivery legacy_notification_channel_deliveries%rowtype;
  notice notification_events%rowtype;
  receipt_status text;
  integration_result text;
  metadata jsonb;
begin
  select * into strict delivery from legacy_notification_channel_deliveries where id=new.delivery_id;
  select * into strict notice from notification_events where id=delivery.notification_id;
  receipt_status := case new.outcome when 'Accepted' then 'Delivered' when 'Unconfirmed' then 'Pending' else 'Failed' end;
  metadata := jsonb_strip_nulls(jsonb_build_object('mode',new.provider,'statusCode',new.status_code,
    'attemptId',new.id,'operationId',delivery.operation_id,'outcome',new.outcome,'code',new.code));
  insert into notification_delivery_attempts(notification_id,channel,provider,status,response_metadata)
    values(notice.id,delivery.channel,new.provider,receipt_status,metadata);
  -- Count observed Graph transport failures in the existing health sampler.
  -- Recipient suppression, invalid configuration and expired claims are local outcomes.
  integration_result := receipt_status;
  if new.provider='graph' and new.outcome in ('NotDelivered','Unconfirmed') and
     (new.graph_failure_observed or new.status_code between 300 and 599) then
    integration_result := 'Failed';
  elsif new.outcome <> 'Accepted' then
    metadata := metadata - 'mode';
  end if;
  insert into integration_event_logs(provider,event_type,entity_type,entity_id,status,response_payload,organization_id,legal_entity_id)
    values(lower(delivery.channel),delivery.channel || 'Notification' || integration_result,notice.entity_type,notice.entity_id,
      case integration_result when 'Delivered' then 'Success' when 'Pending' then 'Pending' else 'Failed' end,
      metadata,delivery.organization_id,delivery.legal_entity_id);
  return null;
end $$;

create trigger legacy_notification_channel_result
after update of settled_at on legacy_notification_channel_attempts
for each row when (old.settled_at is null and new.settled_at is not null)
execute function record_legacy_notification_channel_result();
