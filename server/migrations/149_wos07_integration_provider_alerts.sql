-- Prospective scoped policies. Installation creates no policies, routes, or grants.
create table integration_alert_policies (
  id uuid primary key,
  organization_id text not null,
  legal_entity_id text not null,
  provider text not null check (provider in ('graph_email', 'graph_teams', 'finance_https')),
  version integer not null check (version > 0),
  enabled boolean not null,
  failure_limit integer not null check (failure_limit between 1 and 1000),
  window_minutes integer not null check (window_minutes between 1 and 1440),
  integration_user_id uuid not null references users(id),
  integration_role text not null,
  operations_user_id uuid not null references users(id),
  operations_role text not null,
  route_hash text not null check (route_hash ~ '^[a-f0-9]{64}$'),
  locale text not null check (length(locale) between 2 and 35),
  subject text not null check (length(subject) between 1 and 200),
  message text not null check (length(message) between 1 and 2000),
  actor_id uuid not null references users(id),
  active_role text not null,
  request_id uuid not null,
  fingerprint text not null check (fingerprint ~ '^[a-f0-9]{64}$'),
  operation_id text not null,
  reason text not null check (length(reason) between 3 and 1000),
  created_at timestamptz not null default clock_timestamp(),
  foreign key (organization_id, legal_entity_id) references legal_entities(organization_id, id),
  unique (organization_id, legal_entity_id, provider, version),
  unique (organization_id, legal_entity_id, provider, id),
  unique (organization_id, legal_entity_id, actor_id, request_id)
);

create table integration_alert_incidents (
  id uuid primary key,
  policy_id uuid not null references integration_alert_policies(id),
  event_key text not null default 'integration.delivery_failed_or_degraded'
    check (event_key = 'integration.delivery_failed_or_degraded'),
  policy_class text not null default 'OPERATIONAL_CRITICAL' check (policy_class = 'OPERATIONAL_CRITICAL'),
  sampled_at timestamptz not null,
  window_start timestamptz not null check (window_start < sampled_at),
  failures integer not null check (failures > 0),
  title text not null,
  body text not null,
  operation_id text not null unique,
  correlation_id uuid not null unique
);

create table integration_alert_recoveries (
  incident_id uuid primary key references integration_alert_incidents(id),
  policy_id uuid not null references integration_alert_policies(id),
  sampled_at timestamptz not null,
  failures integer not null check (failures >= 0)
);

create table integration_alert_checks (
  organization_id text not null,
  legal_entity_id text not null,
  provider text not null,
  policy_id uuid not null,
  sampled_at timestamptz not null,
  failures integer not null check (failures >= 0),
  open_incident_id uuid references integration_alert_incidents(id),
  unavailable text check (unavailable in ('SOURCE_UNAVAILABLE', 'RECIPIENT_UNAVAILABLE')),
  primary key (organization_id, legal_entity_id, provider),
  foreign key (organization_id, legal_entity_id, provider, policy_id)
    references integration_alert_policies(organization_id, legal_entity_id, provider, id)
);

create table integration_alert_recipients (
  id uuid primary key,
  incident_id uuid not null references integration_alert_incidents(id),
  user_id uuid not null references users(id),
  integration_role text,
  operations_role text,
  channel_decision text not null default 'Required' check (channel_decision = 'Required'),
  delivered_at timestamptz not null default clock_timestamp(),
  check (integration_role is not null or operations_role is not null),
  unique (incident_id, user_id),
  unique (id, user_id)
);
create index integration_alert_recipient_inbox on integration_alert_recipients(user_id, id);

create table integration_alert_reads (
  recipient_id uuid primary key,
  user_id uuid not null,
  read_at timestamptz not null default clock_timestamp(),
  foreign key (recipient_id, user_id) references integration_alert_recipients(id, user_id)
);

create table integration_alert_dispatch (
  incident_id uuid primary key references integration_alert_incidents(id),
  next_attempt_at timestamptz not null default clock_timestamp(),
  attempt_count integer not null default 0 check (attempt_count >= 0),
  accepted_at timestamptz
);
create index integration_alert_due on integration_alert_dispatch(next_attempt_at, incident_id) where accepted_at is null;

create table integration_alert_attempts (
  incident_id uuid not null references integration_alert_dispatch(incident_id),
  attempt integer not null check (attempt > 0),
  result text not null check (result in ('accepted', 'unconfirmed', 'route_unavailable')),
  created_at timestamptz not null default clock_timestamp(),
  primary key (incident_id, attempt)
);
create unique index integration_alert_accepted_once on integration_alert_attempts(incident_id) where result = 'accepted';

create index integration_alert_graph_failures on integration_event_logs
  (organization_id, legal_entity_id, event_type, created_at)
  where status = 'Failed' and response_payload->>'mode' = 'graph';
create index integration_alert_finance_failures on invoice_provider_attempts(export_id, attempted_at)
  where result in ('unconfirmed', 'permanently_rejected');

create function integration_alert_identity_current(org text, legal text, who uuid, assigned_role text, permission text)
returns boolean language sql stable as $$
  select exists (
    select 1 from users u
    join user_roles ur on ur.user_id = u.id
    join roles r on r.id = ur.role_id
    join user_organization_scopes s on s.user_id = u.id
    join legal_entities l on (l.organization_id, l.id) = (s.organization_id, s.legal_entity_id)
    join organizations o on o.id = l.organization_id
    where u.id = who and u.status = 'Active' and r.name = assigned_role and s.active
      and (s.organization_id, s.legal_entity_id) = (org, legal)
      and o.status = 'Active' and l.status = 'Active'
      and (statement_timestamp() at time zone 'UTC')::date between o.effective_from and coalesce(o.effective_to, 'infinity'::date)
      and (statement_timestamp() at time zone 'UTC')::date between l.effective_from and coalesce(l.effective_to, 'infinity'::date)
      and (exists (select from role_permissions p where p.role_name = assigned_role and p.permission_key = permission and p.enabled)
        or exists (select from user_permission_grants g where g.user_id = who and g.permission_key = permission))
  )
$$;

create function integration_alert_expected_recipients(alert_policy uuid)
returns table(user_id uuid, integration_role text, operations_role text) language sql stable as $$
  select recipient, max(integrator), max(operator)
  from integration_alert_policies p
  cross join lateral (values (p.integration_user_id, p.integration_role, null::text),
    (p.operations_user_id, null::text, p.operations_role)) as roles(recipient, integrator, operator)
  where p.id = alert_policy group by recipient
$$;

create function check_integration_alert_recipients() returns trigger language plpgsql as $$
declare
  incident uuid;
  policy uuid;
begin
  if tg_table_name = 'integration_alert_incidents' then incident := new.id;
  else incident := new.incident_id;
  end if;
  select policy_id into strict policy from integration_alert_incidents where id = incident;
  if not exists (select from integration_alert_dispatch where incident_id = incident)
    or exists ((select * from integration_alert_expected_recipients(policy)) except
      (select user_id, integration_role, operations_role from integration_alert_recipients where incident_id = incident))
    or exists ((select user_id, integration_role, operations_role from integration_alert_recipients where incident_id = incident) except
      (select * from integration_alert_expected_recipients(policy))) then
    raise exception 'Integration incident requires the complete mandatory recipient set and the alert dispatch.';
  end if;
  return null;
end $$;

create constraint trigger integration_alert_complete_incident after insert on integration_alert_incidents
  deferrable initially deferred for each row execute function check_integration_alert_recipients();
create constraint trigger integration_alert_complete_recipients after insert on integration_alert_recipients
  deferrable initially deferred for each row execute function check_integration_alert_recipients();

create function guard_integration_alert_read() returns trigger language plpgsql as $$
declare
  ctx jsonb;
  org text;
  legal text;
  integrator text;
  operator text;
  active_role text;
begin
  ctx := nullif(current_setting('workos.work_approval_context', true), '')::jsonb;
  active_role := ctx->>'activeRole';
  select p.organization_id, p.legal_entity_id, r.integration_role, r.operations_role
    into org, legal, integrator, operator
  from integration_alert_recipients r join integration_alert_incidents i on i.id=r.incident_id
  join integration_alert_policies p on p.id=i.policy_id where r.id=new.recipient_id and r.user_id=new.user_id;
  if org is null or ctx->>'actorId' is distinct from new.user_id::text
    or ctx->>'organizationId' is distinct from org or ctx->>'legalEntityId' is distinct from legal then
    raise exception 'Only the named recipient may acknowledge an alert in scope.';
  end if;
  perform lock_commercial_candidate_identity(org,legal,new.user_id,active_role);
  if not integration_alert_identity_current(org,legal,new.user_id,active_role,'notifications.view')
    or not (active_role is not distinct from operator or (active_role is not distinct from integrator
      and integration_alert_identity_current(org,legal,new.user_id,active_role,'integrations.identity'))) then
    raise exception 'Current in-scope alert recipient authority is required.';
  end if;
  return new;
end $$;

create trigger integration_alert_owned_read before insert on integration_alert_reads
  for each row execute function guard_integration_alert_read();

do $$ declare t text;
begin
  foreach t in array array['integration_alert_policies','integration_alert_incidents','integration_alert_recoveries',
    'integration_alert_recipients','integration_alert_reads','integration_alert_attempts'] loop
    execute format('create trigger %I before update or delete on %I for each row execute function reject_commercial_draft_rewrite()', 'immutable_' || t, t);
  end loop;
end $$;
