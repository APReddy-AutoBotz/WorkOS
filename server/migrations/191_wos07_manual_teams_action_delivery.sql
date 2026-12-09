create table teams_action_send_requests (
  id uuid primary key,
  organization_id text not null,
  legal_entity_id text not null,
  action_token_id text not null references teams_action_tokens(id) on delete restrict,
  recipient_employee_id text not null,
  notification_id text not null unique references notification_events(id) on delete restrict,
  actor_id uuid not null,
  active_role text not null,
  request_fingerprint text not null check (request_fingerprint ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default clock_timestamp(),
  foreign key (organization_id,legal_entity_id,recipient_employee_id) references employees(organization_id,legal_entity_id,id) on delete restrict,
  unique (organization_id,legal_entity_id,action_token_id,recipient_employee_id)
);
create trigger immutable_teams_action_send_request before update or delete on teams_action_send_requests
for each row execute function reject_commercial_draft_rewrite();

create table teams_action_send_attempts (
  id uuid primary key,
  request_id uuid not null references teams_action_send_requests(id) on delete restrict,
  sequence integer not null check (sequence>0),
  operation_id text not null,
  correlation_id text not null,
  started_at timestamptz not null default clock_timestamp(),
  finished_at timestamptz,
  delivery_status text check (delivery_status in ('Delivered','Simulated','Failed','Unconfirmed')),
  retry_at timestamptz check (retry_at is null or delivery_status is not distinct from 'Failed'),
  check ((finished_at is null)=(delivery_status is null)),
  unique (request_id,sequence)
);

create function protect_teams_action_send_attempt() returns trigger language plpgsql as $$
begin
  if tg_op='UPDATE' and old.finished_at is null and new.finished_at is not null
    and (new.id,new.request_id,new.sequence,new.operation_id,new.correlation_id,new.started_at)
      is not distinct from (old.id,old.request_id,old.sequence,old.operation_id,old.correlation_id,old.started_at) then
    return new;
  end if;
  raise exception 'Teams action delivery evidence may only be finalized once' using errcode='55000';
end $$;
create trigger immutable_teams_action_send_attempt before update or delete on teams_action_send_attempts
for each row execute function protect_teams_action_send_attempt();

create index teams_action_send_legacy_audit_idx on audit_logs
  (organization_id,legal_entity_id,(new_value->>'actionReference'),(new_value->>'recipientEmployeeId'))
where module='Integrations' and source='Teams' and action='Send Teams Action Notification';
