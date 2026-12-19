-- Opt-in private assistant only. Canonical approval and submission notices keep their own ledgers.
create table personal_teams_subscriptions (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null,
  legal_entity_id text not null,
  account_id uuid not null references users(id),
  employee_id text not null references employees(id),
  binding text not null check (length(binding)=64),
  destination jsonb not null,
  follow_ups boolean not null,
  utilization boolean not null,
  changed_at timestamptz not null,
  last_checked date,
  unique (organization_id,legal_entity_id,account_id),
  foreign key (organization_id,legal_entity_id) references legal_entities(organization_id,id)
);
create index personal_teams_due on personal_teams_subscriptions(last_checked nulls first,id)
  where follow_ups or utilization;

create table personal_teams_receipts (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null,
  legal_entity_id text not null,
  account_id uuid not null references users(id),
  employee_id text not null references employees(id),
  binding text not null check (length(binding)=64),
  fingerprint text not null unique check (length(fingerprint)=64),
  operation_id uuid not null unique,
  intent text not null check (intent in ('actions','plan','actual','help','entry','settings','brief')),
  template_version text not null default 'en/1',
  signals text[] not null default '{}',
  state text not null default 'Reserved' check (state in ('Reserved','Accepted','Unconfirmed','Rejected')),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  foreign key (organization_id,legal_entity_id) references legal_entities(organization_id,id)
);
create index personal_teams_recent on personal_teams_receipts(organization_id,legal_entity_id,created_at desc);
create index personal_teams_rate on personal_teams_receipts(account_id,created_at desc);

-- Short-lived text is separated from retained delivery evidence. No timesheet authority.
create table personal_teams_previews (
  receipt_id uuid primary key references personal_teams_receipts(id) on delete cascade,
  week_ending date not null,
  entry text not null check (length(entry) between 1 and 280),
  expires_at timestamptz not null default now()+interval '15 minutes'
);
create index personal_teams_expiry on personal_teams_previews(expires_at);
