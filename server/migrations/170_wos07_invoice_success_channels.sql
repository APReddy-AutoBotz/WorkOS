-- An artifact is an accepted provider result only when the protected attempt
-- points to the exact artifact and reservation. Both results may later be billed.
create view invoice_success_channel_sources as
  select 'InvoiceExportSuccess'::text as source_kind,
    b.organization_id,b.legal_entity_id,r.id as recipient_id,r.user_id,
    e.id::text as event_id,e.operation_id,e.policy_id::text as template_id,e.locale,r.reasons,
    coalesce(cf.confirmed_at,a.generated_at) as created_at,e.id as source_id,
    b.id as batch_id,coalesce(cf.id,a.id) as result_id,
    case when cf.id is not null then 'BillingConfirmation'
      when attempt.id is not null then 'FinanceAcceptance' else 'CsvArtifact' end as result_kind
  from invoice_export_notice_recipients r
  join invoice_export_notice_events e on e.id=r.event_id
  join invoice_draft_batches b on b.id=e.batch_id
  join invoice_export_notice_policies p on p.id=e.policy_id
    and (p.organization_id,p.legal_entity_id,p.engagement_id)=(b.organization_id,b.legal_entity_id,b.engagement_id)
  left join invoice_batch_confirmations cf on cf.id=e.confirmation_id
    and (cf.batch_id,cf.organization_id,cf.legal_entity_id,cf.operation_id)=(b.id,b.organization_id,b.legal_entity_id,e.operation_id)
  join invoice_csv_artifacts a on a.id=coalesce(e.artifact_id,cf.artifact_id)
    and (a.batch_id,a.organization_id,a.legal_entity_id)=(b.id,b.organization_id,b.legal_entity_id)
  left join invoice_provider_exports reservation on reservation.batch_id=b.id
  left join invoice_provider_attempts attempt on attempt.export_id=reservation.id
    and attempt.artifact_id=a.id and attempt.result='accepted'
  where e.event_key='invoice_batch.exported_or_billed_confirmed' and e.policy_class='INFORMATIONAL'
    and e.failure_id is null
    and ((e.artifact_id=a.id and a.operation_id=e.operation_id)
      or (cf.id is not null and (cf.artifact_version,cf.artifact_sha256)=(a.version,a.sha256)))
    and (reservation.id is null or (attempt.id is not null
      and (reservation.organization_id,reservation.legal_entity_id,reservation.sha256,reservation.approval_id,
        reservation.final_transition_id,reservation.lineage_hash)=(b.organization_id,b.legal_entity_id,
        a.sha256,a.approval_id,a.final_transition_id,a.lineage_hash)));

create table invoice_success_channel_policies (
  like protected_approval_channel_policies including defaults including constraints,
  event_key text not null check(event_key='invoice_batch.exported_or_billed_confirmed'),
  check(mode in ('Disabled','Optional')),
  primary key(id),
  foreign key(organization_id,legal_entity_id) references legal_entities(organization_id,id),
  unique(organization_id,legal_entity_id,event_key,channel,revision),
  unique(id,organization_id,legal_entity_id,channel)
);
create trigger retain_invoice_success_channel_policy before update or delete on invoice_success_channel_policies
  for each row execute function reject_commercial_draft_rewrite();

create table invoice_success_channel_deliveries (
  like protected_approval_channel_deliveries including defaults including constraints,
  check(channel_decision in ('Enabled','SuppressedPreference')),
  primary key(id),
  foreign key(policy_id,organization_id,legal_entity_id,channel)
    references invoice_success_channel_policies(id,organization_id,legal_entity_id,channel),
  unique(organization_id,legal_entity_id,event_id,account_id,channel)
);
alter table invoice_success_channel_deliveries drop constraint protected_approval_channel_deliveries_source_kind_check,
  add constraint invoice_success_channel_source_kind check(source_kind='InvoiceExportSuccess');
create index invoice_success_channel_deliveries_due on invoice_success_channel_deliveries(next_attempt_at,id)
  where status='Pending';
create index invoice_success_channel_deliveries_scope on invoice_success_channel_deliveries(organization_id,legal_entity_id,created_at desc,id);
create trigger retain_invoice_success_channel_delivery before update or delete on invoice_success_channel_deliveries
  for each row execute function retain_protected_approval_channel_authority();

create function guard_invoice_success_channel_source() returns trigger language plpgsql as $$
begin
  if not exists(
    select from invoice_success_channel_sources r
    join invoice_success_channel_policies p on (p.id,p.organization_id,p.legal_entity_id,p.channel)=
      (new.policy_id,new.organization_id,new.legal_entity_id,new.channel)
    join users u on u.id=r.user_id
    left join employees e on e.id=u.employee_record_id and (e.organization_id,e.legal_entity_id)=(r.organization_id,r.legal_entity_id)
    left join notification_preferences pref on pref.employee_id=e.id and pref.event_type=p.event_key
    where (r.organization_id,r.legal_entity_id,r.source_kind,r.recipient_id,r.user_id)=
      (new.organization_id,new.legal_entity_id,new.source_kind,new.in_app_recipient_id,new.account_id)
      and (r.event_id,r.operation_id,r.template_id,r.locale,r.reasons)=
        (new.event_id,new.operation_id,new.canonical_template_id,new.canonical_locale,new.recipient_reasons)
      and p.mode='Optional'
      and p.id=(select q.id from invoice_success_channel_policies q
        where (q.organization_id,q.legal_entity_id,q.channel)=(p.organization_id,p.legal_entity_id,p.channel)
          and q.effective_at<=r.created_at order by q.revision desc limit 1)
      and (new.channel_decision='Enabled')=coalesce(case new.channel when 'Email' then pref.email else pref.teams end,false)
  ) then raise exception 'An accepted scoped invoice result and the recipient channel choice are required.' using errcode='INS01'; end if;
  return new;
end $$;
create trigger guard_invoice_success_channel_source before insert on invoice_success_channel_deliveries
  for each row execute function guard_invoice_success_channel_source();

create table invoice_success_channel_attempts (
  like protected_approval_channel_attempts including defaults including constraints,
  primary key(id),
  foreign key(delivery_id) references invoice_success_channel_deliveries(id),
  unique(delivery_id,attempt)
);
create unique index invoice_success_channel_one_accepted_attempt on invoice_success_channel_attempts(delivery_id)
  where outcome='Accepted';
create index invoice_success_channel_unsettled on invoice_success_channel_attempts(started_at,id) where outcome is null;
create index invoice_success_channel_graph_failure_times on invoice_success_channel_attempts(settled_at,delivery_id)
  where provider='graph' and outcome in ('NotDelivered','Unconfirmed')
    and code in ('PROVIDER_REJECTED','PROVIDER_UNCONFIRMED') and (graph_failure_observed or status_code between 300 and 599);
create trigger retain_invoice_success_channel_attempt before update or delete on invoice_success_channel_attempts
  for each row execute function retain_protected_approval_channel_attempt();
create view invoice_success_graph_failures as
  select d.organization_id,d.legal_entity_id,d.channel,a.settled_at as observed_at
  from invoice_success_channel_attempts a join invoice_success_channel_deliveries d on d.id=a.delivery_id
  where a.provider='graph' and a.outcome in ('NotDelivered','Unconfirmed')
    and a.code in ('PROVIDER_REJECTED','PROVIDER_UNCONFIRMED') and (a.graph_failure_observed or a.status_code between 300 and 599);

create table invoice_success_channel_enqueue_failures (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null,
  legal_entity_id text not null,
  source_kind text not null check(source_kind='InvoiceExportSuccess'),
  operation_id text not null,
  code text not null check(code='COMPLETION_CHANNEL_ENQUEUE_UNAVAILABLE'),
  created_at timestamptz not null default clock_timestamp(),
  foreign key(organization_id,legal_entity_id) references legal_entities(organization_id,id),
  unique(organization_id,legal_entity_id,source_kind,operation_id)
);
create trigger retain_invoice_success_enqueue_failure before update or delete on invoice_success_channel_enqueue_failures
  for each row execute function reject_commercial_draft_rewrite();

create function invoice_success_projection_pending(event_id uuid) returns boolean language sql stable as $$
  select exists(
    select from invoice_success_channel_sources s
    join invoice_success_channel_enqueue_failures f
      on (f.organization_id,f.legal_entity_id,f.source_kind,f.operation_id)=
        (s.organization_id,s.legal_entity_id,s.source_kind,s.operation_id)
    cross join lateral (
      select distinct on (p.channel) p.channel,p.mode from invoice_success_channel_policies p
      where (p.organization_id,p.legal_entity_id)=(s.organization_id,s.legal_entity_id)
        and p.effective_at<=s.created_at order by p.channel,p.revision desc
    ) selected
    where s.source_id=$1 and selected.mode='Optional'
      and not exists(select from invoice_success_channel_deliveries d
        where (d.organization_id,d.legal_entity_id,d.event_id,d.in_app_recipient_id,d.channel)=
          (s.organization_id,s.legal_entity_id,s.event_id,s.recipient_id,selected.channel))
  )
$$;

create or replace function guard_invoice_export_notice_recovery() returns trigger language plpgsql as $$
declare ctx jsonb;b invoice_draft_batches;ev invoice_export_notice_events;f invoice_export_notice_producer_failures;
begin
  begin ctx=nullif(current_setting('workos.invoice_notice_recovery_context',true),'')::jsonb;
  exception when others then ctx=null; end;
  select * into b from invoice_draft_batches where id=new.batch_id for update;
  perform lock_commercial_candidate_identity(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role);
  if ctx is null or b.id is null
    or new.id::text is distinct from ctx->>'recoveryId'
    or new.actor_id::text is distinct from ctx->>'actorId'
    or new.active_role is distinct from ctx->>'activeRole'
    or new.operation_id is distinct from ctx->>'operationId'
    or new.organization_id is distinct from ctx->>'organizationId'
    or new.legal_entity_id is distinct from ctx->>'legalEntityId'
    or (b.organization_id,b.legal_entity_id)<>(new.organization_id,new.legal_entity_id)
    or not invoice_csv_actor_valid(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role,'view')
    or not invoice_notice_actor_has(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role,'commercial.invoice_export.recover_notices')
    or exists(select from invoice_draft_lines l where l.batch_id=b.id
      and not invoice_source_historical_visible(b.organization_id,b.legal_entity_id,l,new.actor_id,new.active_role))
  then raise exception 'Current scoped notice recovery authority is required.' using errcode='INC01'; end if;
  if new.event_id is not null then
    select * into ev from invoice_export_notice_events where id=new.event_id;
    if ev.id is null or (ev.batch_id,ev.policy_id)<>(b.id,new.policy_id)
      or not (invoice_success_projection_pending(ev.id)
        or exists(select from invoice_export_notice_failures where event_id=ev.id))
    then raise exception 'An incomplete retained event is required.' using errcode='INC02'; end if;
  else
    select * into f from invoice_export_notice_producer_failures where id=new.producer_failure_id;
    if f.id is null or (f.batch_id,f.policy_id)<>(b.id,new.policy_id)
      or exists(select from invoice_export_notice_events e
        where (f.artifact_id is not null and e.artifact_id=f.artifact_id)
          or (f.failure_id is not null and e.failure_id=f.failure_id)
          or (f.confirmation_id is not null and e.confirmation_id=f.confirmation_id))
    then raise exception 'An incomplete retained event operation is required.' using errcode='INC02'; end if;
  end if;
  return new;
end $$;

-- This reader is used only for authenticated worker dispatch. An opted-out
-- in-app receipt stays hidden from the interactive inbox and read endpoints.
create function invoice_success_recipient_visible(ev invoice_export_notice_events, b invoice_draft_batches, who uuid, held text)
returns boolean language sql stable as $$
  select invoice_notice_source_authorized(b,who,held)
    and invoice_reserved_batch_visible(b,who,held)
    and invoice_notice_named_recipient(b.organization_id,b.legal_entity_id,who,held)
    and exists(select from invoice_export_expected_recipients(ev) relationship
      where relationship.recipient=who and relationship.held_role=held
        and (relationship.recipient_reason='invoice_batch_owner'
          or (relationship.recipient_reason='finance_billing_owner'
            and invoice_draft_actor_valid(b.organization_id,b.legal_entity_id,who,held,'view'))))
$$;
