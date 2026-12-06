alter table notification_preferences
  add column email_frequency text not null default 'Immediate' check(email_frequency in ('Immediate','Daily')),
  add column teams_frequency text not null default 'Immediate' check(teams_frequency in ('Immediate','Daily')),
  add constraint notification_informational_frequency check (
    event_type in ('approval.completed','invoice_batch.exported_or_billed_confirmed')
    or (email_frequency,teams_frequency)=('Immediate','Immediate')
  );

create table informational_preference_versions (
  revision bigint generated always as identity primary key,
  preference_id text not null,
  employee_id text not null,
  event_key text not null check(event_key in ('approval.completed','invoice_batch.exported_or_billed_confirmed')),
  email_frequency text not null check(email_frequency in ('Immediate','Daily')),
  teams_frequency text not null check(teams_frequency in ('Immediate','Daily')),
  effective_at timestamptz not null default clock_timestamp()
);
create index informational_preference_versions_effective
  on informational_preference_versions(preference_id,employee_id,event_key,effective_at desc,revision desc);
create trigger retain_informational_preference_versions before update or delete on informational_preference_versions
  for each row execute function reject_commercial_draft_rewrite();

create function record_informational_preference_version() returns trigger language plpgsql as $$
begin
  if new.event_type in ('approval.completed','invoice_batch.exported_or_billed_confirmed')
    and ((tg_op='INSERT' and 'Daily' in (new.email_frequency,new.teams_frequency))
      or (tg_op='UPDATE' and (old.email_frequency,old.teams_frequency)<>(new.email_frequency,new.teams_frequency))) then
    insert into informational_preference_versions(preference_id,employee_id,event_key,email_frequency,teams_frequency)
      values(new.id,new.employee_id,new.event_type,new.email_frequency,new.teams_frequency);
  end if;
  return new;
end $$;
create trigger record_informational_preference_version after insert or update of email_frequency,teams_frequency
  on notification_preferences for each row execute function record_informational_preference_version();

alter table approval_completion_channel_deliveries add column digest_due_at timestamptz;
alter table invoice_success_channel_deliveries add column digest_due_at timestamptz;
create index approval_completion_digest_due on approval_completion_channel_deliveries(digest_due_at,id)
  where digest_due_at is not null;
create index invoice_success_digest_due on invoice_success_channel_deliveries(digest_due_at,id)
  where digest_due_at is not null;

create function schedule_informational_digest_item() returns trigger language plpgsql as $$
declare
  occurred_at timestamptz;
  frequency text;
begin
  new.digest_due_at := null;
  if new.channel_decision <> 'Enabled' then return new; end if;
  execute format('select created_at from %I where (organization_id,legal_entity_id,source_kind,recipient_id,user_id)=($1,$2,$3,$4,$5)',tg_argv[0])
    into occurred_at using new.organization_id,new.legal_entity_id,new.source_kind,new.in_app_recipient_id,new.account_id;

  select case new.channel when 'Email' then v.email_frequency else v.teams_frequency end into frequency
  from notification_preferences p join informational_preference_versions v
    on (v.preference_id,v.employee_id,v.event_key)=(p.id,p.employee_id,p.event_type)
  where (p.employee_id,p.event_type)=(new.employee_id,tg_argv[1]) and v.effective_at<=occurred_at
  order by v.effective_at desc,v.revision desc limit 1;

  if frequency = 'Daily' then
    new.digest_due_at := ((date_trunc('day', greatest(occurred_at, clock_timestamp()) at time zone 'UTC')
      + interval '1 day') at time zone 'UTC');
    -- A pre-upgrade application may still be running. Its immediate queue
    -- cannot claim a row owned by the digest scheduler.
    new.next_attempt_at := 'infinity';
  end if;
  return new;
end $$;
create trigger schedule_informational_digest_item before insert on approval_completion_channel_deliveries
  for each row execute function schedule_informational_digest_item('approval_completion_channel_sources','approval.completed');
create trigger schedule_informational_digest_item before insert on invoice_success_channel_deliveries
  for each row execute function schedule_informational_digest_item('invoice_success_channel_sources','invoice_batch.exported_or_billed_confirmed');

create view informational_digest_items as
  select 'ApprovalCompletion'::text as ledger, d.*, p.event_key, p.locale as delivery_locale, p.subject as item_title
  from approval_completion_channel_deliveries d join approval_completion_channel_policies p on p.id=d.policy_id
  where d.digest_due_at is not null and d.status='Pending' and d.next_attempt_at='infinity'
  union all
  select 'InvoiceSuccess'::text as ledger, d.*, p.event_key, p.locale as delivery_locale, p.subject as item_title
  from invoice_success_channel_deliveries d join invoice_success_channel_policies p on p.id=d.policy_id
  where d.digest_due_at is not null and d.status='Pending' and d.next_attempt_at='infinity';

create table informational_digest_deliveries (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null,
  legal_entity_id text not null,
  account_id uuid not null references users(id),
  employee_id text not null references employees(id),
  channel text not null check(channel in ('Email','Teams')),
  locale text not null,
  delivery_locale text not null,
  window_ends_at timestamptz not null,
  template_version int not null default 1 check(template_version=1),
  status text not null default 'Pending' check(status in ('Pending','Sending','Accepted','Unconfirmed','Suppressed','Failed')),
  next_attempt_at timestamptz default clock_timestamp(),
  attempt_count integer not null default 0 check(attempt_count between 0 and 8),
  created_at timestamptz not null default clock_timestamp(),
  check((status='Pending')=(next_attempt_at is not null)),
  check(status<>'Pending' or attempt_count<8)
);
create index informational_digest_deliveries_due on informational_digest_deliveries(next_attempt_at,id) where status='Pending';
create trigger retain_informational_digest_delivery before update or delete on informational_digest_deliveries
  for each row execute function retain_protected_approval_channel_authority();

create table informational_digest_members (
  id uuid primary key default gen_random_uuid(),
  bundle_id uuid not null references informational_digest_deliveries(id),
  position integer not null check(position between 1 and 12),
  approval_delivery_id uuid unique references approval_completion_channel_deliveries(id),
  invoice_delivery_id uuid unique references invoice_success_channel_deliveries(id),
  check(num_nonnulls(approval_delivery_id,invoice_delivery_id)=1),
  unique(bundle_id,position),
  unique(bundle_id,id)
);
create function guard_informational_digest_member() returns trigger language plpgsql as $$
begin
  if not exists (
    select from informational_digest_deliveries b join informational_digest_items d
      on (b.organization_id,b.legal_entity_id,b.account_id,b.employee_id,b.channel,b.locale,b.delivery_locale,b.window_ends_at)
        =(d.organization_id,d.legal_entity_id,d.account_id,d.employee_id,d.channel,d.canonical_locale,d.delivery_locale,d.digest_due_at)
    where b.id=new.bundle_id and b.status='Pending' and b.attempt_count=0
      and b.window_ends_at<=clock_timestamp()
      and ((d.ledger='ApprovalCompletion' and d.id=new.approval_delivery_id)
        or (d.ledger='InvoiceSuccess' and d.id=new.invoice_delivery_id))
  ) then raise exception 'A due digest item in the same recipient and scope is required.' using errcode='23514'; end if;
  return new;
end $$;
create trigger guard_informational_digest_member before insert on informational_digest_members
  for each row execute function guard_informational_digest_member();
create trigger retain_informational_digest_member before update or delete on informational_digest_members
  for each row execute function reject_commercial_draft_rewrite();

create table informational_digest_attempts (
  like protected_approval_channel_attempts including defaults including constraints,
  primary key(id),
  foreign key(delivery_id) references informational_digest_deliveries(id),
  unique(delivery_id,attempt),
  unique(delivery_id,id)
);
create unique index informational_digest_one_acceptance on informational_digest_attempts(delivery_id) where outcome='Accepted';
create index informational_digest_unsettled on informational_digest_attempts(started_at,id) where outcome is null;
create trigger retain_informational_digest_attempt before update or delete on informational_digest_attempts
  for each row execute function retain_protected_approval_channel_attempt();

create table informational_digest_attempt_items (
  bundle_id uuid not null,
  attempt_id uuid not null,
  member_id uuid not null,
  refusal_code text check(refusal_code in (
    'RECIPIENT_NOT_AUTHORIZED','DESTINATION_CHANGED','CHANNEL_DISABLED','PREFERENCE_WITHDRAWN'
  )),
  primary key(attempt_id,member_id),
  foreign key(bundle_id,attempt_id) references informational_digest_attempts(delivery_id,id),
  foreign key(bundle_id,member_id) references informational_digest_members(bundle_id,id)
);
create trigger retain_informational_digest_attempt_items before update or delete on informational_digest_attempt_items
  for each row execute function reject_commercial_draft_rewrite();

create table informational_digest_attempt_payloads (
  attempt_id uuid primary key references informational_digest_attempts(id),
  item_count integer not null check(item_count between 1 and 12),
  payload_sha256 bytea not null check(octet_length(payload_sha256)=32)
);
create trigger retain_informational_digest_attempt_payload before update or delete on informational_digest_attempt_payloads
  for each row execute function reject_commercial_draft_rewrite();

create view informational_digest_attempt_evidence as
  select i.ledger,i.id as delivery_id,i.organization_id,i.legal_entity_id,i.employee_id,i.event_key,
    b.id as bundle_id,b.channel,a.id as attempt_id,a.provider,a.attempt,a.started_at,
    case when choice.refusal_code is null then b.next_attempt_at end as next_attempt_at,
    case when choice.refusal_code is not null then 'Suppressed' else b.status end as status,
    case when choice.refusal_code is not null then 'Suppressed' else a.outcome end as outcome,
    coalesce(choice.refusal_code,a.code) as code,
    case when choice.refusal_code is null then a.status_code end as status_code
  from informational_digest_members m
  join informational_digest_items i on
    (i.ledger='ApprovalCompletion' and i.id=m.approval_delivery_id)
    or (i.ledger='InvoiceSuccess' and i.id=m.invoice_delivery_id)
  join informational_digest_deliveries b on b.id=m.bundle_id
  join informational_digest_attempts a on a.delivery_id=b.id
  left join informational_digest_attempt_items choice on choice.attempt_id=a.id and choice.member_id=m.id;

create view informational_digest_graph_failures as
  select d.organization_id,d.legal_entity_id,d.channel,a.settled_at as observed_at
  from informational_digest_attempts a join informational_digest_deliveries d on d.id=a.delivery_id
  where a.provider='graph' and a.outcome in ('NotDelivered','Unconfirmed')
    and a.code in ('PROVIDER_REJECTED','PROVIDER_UNCONFIRMED') and (a.graph_failure_observed or a.status_code between 300 and 599);
