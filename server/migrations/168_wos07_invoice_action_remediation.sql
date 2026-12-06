alter table invoice_action_events
  drop constraint invoice_action_events_trigger_kind_check,
  drop constraint invoice_action_events_line_count_check,
  add constraint invoice_action_assessment_shape check (
    (trigger_kind='EMPTY_DRAFT_ASSESSMENT' and line_count=0) or
    (trigger_kind in ('EVIDENCE_REQUIRED','RECONCILIATION_REQUIRED','VALIDATION_REQUIRED',
      'EXPORT_PREPARATION_REQUIRED') and line_count>0)
  );
create unique index invoice_action_one_batch_operation on invoice_action_events(batch_id,operation_id);

create or replace function invoice_action_engagement_supported(org text, legal text, eng text)
returns boolean language sql stable as $$
  select exists(select from commercial_engagements e
    where (e.organization_id,e.legal_entity_id,e.id)=(org,legal,eng)
      and e.origin='manual' and e.billable
      and e.model in ('time_and_materials','milestone','retainer','managed_service','fixed_fee'))
$$;

-- Scoped receipt access is independent of the evidence's current readiness.
create function invoice_action_batch_visible(b invoice_draft_batches, who uuid, held_role text)
returns boolean language sql stable as $$
  select coalesce(
    invoice_action_engagement_supported(b.organization_id,b.legal_entity_id,b.engagement_id)
    and invoice_draft_actor_valid(b.organization_id,b.legal_entity_id,who,held_role,'view')
    and case b.source_type
      when 'TM_SNAPSHOT' then not exists(select from invoice_draft_lines l where l.batch_id=b.id
        and tm_billing_worker_visible(b.organization_id,b.legal_entity_id,l.snapshot_id,who,held_role) is not true)
      when 'FULL_LINE_REVERSAL' then invoice_reserved_batch_visible(b,who,held_role)
      else invoice_notice_source_authorized(b,who,held_role) and not exists(
        select from invoice_draft_lines l join billing_eligibility_events ev on ev.id=l.event_id
        where l.batch_id=b.id and (
          (l.organization_id,l.legal_entity_id,l.source_type) is distinct from (b.organization_id,b.legal_entity_id,b.source_type)
          or (ev.organization_id,ev.legal_entity_id,ev.engagement_id,ev.client_id,ev.contract_id,ev.source_type)
            is distinct from (b.organization_id,b.legal_entity_id,b.engagement_id,b.client_id,b.contract_id,b.source_type)
        )
      )
    end,false)
$$;

create function invoice_action_owner_current(b invoice_draft_batches)
returns boolean language sql stable as $$
  select invoice_action_batch_visible(b,b.owner_user_id,b.owner_role)
    and invoice_draft_actor_valid(b.organization_id,b.legal_entity_id,b.owner_user_id,b.owner_role,'own')
    and not exists(select from invoice_draft_owner_losses loss where loss.batch_id=b.id)
$$;

create function invoice_action_assessment(b invoice_draft_batches)
returns table(trigger_kind text,line_count integer,lineage_hash text)
language plpgsql stable as $$
declare total numeric;
begin
  if invoice_batch_governed_state(b.id) is distinct from 'Draft' or not invoice_action_owner_current(b)
  then return; end if;

  select count(*)::integer,sum(l.amount) into line_count,total
    from invoice_draft_lines l where l.batch_id=b.id;
  lineage_hash=invoice_batch_lineage_hash(b.id);
  if lineage_hash is null or exists(
    select from (
      select i.id,i.lineage_hash from invoice_batch_approval_instances i
      where i.batch_id=b.id order by i.sequence desc limit 1
    ) last_review join invoice_batch_approval_transitions t on t.instance_id=last_review.id
    where t.decision='Rejected' and last_review.lineage_hash=invoice_action_assessment.lineage_hash
  ) then return; end if;

  if line_count=0 then
    if b.source_type='TM_SNAPSHOT' and invoice_empty_action_current(b) then
      trigger_kind='EMPTY_DRAFT_ASSESSMENT';
    end if;
  elsif (case when b.source_type='FULL_LINE_REVERSAL' then total>=0 else total<=0 end)
    or exists(
      select from invoice_draft_lines l
      join billing_eligibility_events ev on ev.id=l.event_id
      where l.batch_id=b.id and (
        (l.currency,l.amount) is distinct from (ev.currency,ev.amount)
        or l.currency<>b.currency
      )
    )
  then trigger_kind='RECONCILIATION_REQUIRED';
  elsif exists(
    select from invoice_draft_lines l where l.batch_id=b.id and not exists(
      select from invoice_draft_occupancies o
      where (o.line_id,o.batch_id,o.item_id,o.item_version)=(l.id,b.id,l.item_id,l.item_version)
    )
  ) then trigger_kind='VALIDATION_REQUIRED';
  elsif invoice_batch_source_current(b) is not true then
    trigger_kind='EVIDENCE_REQUIRED';
  elsif coalesce(octet_length(invoice_csv_bytes(b)),0)=0 then
    trigger_kind='EXPORT_PREPARATION_REQUIRED';
  end if;
  if trigger_kind is not null then return next; end if;
end $$;

-- External attempts retain only the authority of the committed in-app notice.
create table invoice_action_channel_policies (
  like protected_approval_channel_policies including defaults including constraints,
  event_key text not null check(event_key='invoice_batch.action_required'),
  primary key(id),
  foreign key(organization_id,legal_entity_id) references legal_entities(organization_id,id),
  unique(organization_id,legal_entity_id,event_key,channel,revision),
  unique(id,organization_id,legal_entity_id,channel)
);
create trigger retain_invoice_action_channel_policy before update or delete on invoice_action_channel_policies
  for each row execute function reject_commercial_draft_rewrite();

create table invoice_action_channel_deliveries (
  like protected_approval_channel_deliveries including defaults including constraints,
  primary key(id),
  foreign key(policy_id,organization_id,legal_entity_id,channel)
    references invoice_action_channel_policies(id,organization_id,legal_entity_id,channel),
  unique(organization_id,legal_entity_id,event_id,account_id,channel)
);
alter table invoice_action_channel_deliveries drop constraint protected_approval_channel_deliveries_source_kind_check,
  add constraint invoice_action_channel_source_kind check(source_kind='InvoiceAction');
create index invoice_action_channel_deliveries_due on invoice_action_channel_deliveries(next_attempt_at,id)
  where status='Pending';
create index invoice_action_channel_deliveries_scope on invoice_action_channel_deliveries(organization_id,legal_entity_id,created_at desc,id);
create trigger retain_invoice_action_channel_delivery before update or delete on invoice_action_channel_deliveries
  for each row execute function retain_protected_approval_channel_authority();

create view invoice_action_channel_sources as
  select e.organization_id,e.legal_entity_id,e.id as event_id,e.operation_id,e.template_id::text as template_id,
    e.locale,r.id as recipient_id,r.user_id,r.reasons,d.accepted_at
  from invoice_action_events e join invoice_action_recipients r on r.event_id=e.id
  join invoice_action_deliveries d on d.recipient_id=r.id
  where r.in_app and r.channel_decision='Required' and d.status='Delivered' and d.channel='InApp' and d.attempt=1;

create function guard_invoice_action_channel_source() returns trigger language plpgsql as $$
begin
  if not exists(
    select from invoice_action_channel_sources r
    join invoice_action_channel_policies p on (p.id,p.organization_id,p.legal_entity_id,p.channel)=
      (new.policy_id,new.organization_id,new.legal_entity_id,new.channel)
    where (r.organization_id,r.legal_entity_id)=(new.organization_id,new.legal_entity_id)
      and (r.recipient_id,r.user_id,r.event_id::text)=(new.in_app_recipient_id,new.account_id,new.event_id)
      and (r.operation_id,r.template_id,r.locale,r.reasons)=
        (new.operation_id,new.canonical_template_id,new.canonical_locale,new.recipient_reasons)
      and p.id=(select q.id from invoice_action_channel_policies q
        where (q.organization_id,q.legal_entity_id,q.channel)=(p.organization_id,p.legal_entity_id,p.channel)
          and q.effective_at<=r.accepted_at order by q.revision desc limit 1)
      and p.mode<>'Disabled' and (p.mode='Required')=(new.channel_decision='Required')
  ) then raise exception 'Exact scoped invoice remediation receipt and channel policy required.' using errcode='IAN04'; end if;
  return new;
end $$;
create trigger guard_invoice_action_channel_source before insert on invoice_action_channel_deliveries
  for each row execute function guard_invoice_action_channel_source();

create table invoice_action_channel_attempts (
  like protected_approval_channel_attempts including defaults including constraints,
  primary key(id),
  foreign key(delivery_id) references invoice_action_channel_deliveries(id),
  unique(delivery_id,attempt)
);
create unique index invoice_action_channel_one_accepted_attempt on invoice_action_channel_attempts(delivery_id)
  where outcome='Accepted';
create index invoice_action_channel_unsettled on invoice_action_channel_attempts(started_at,id) where outcome is null;
create index invoice_action_channel_graph_failure_times on invoice_action_channel_attempts(settled_at,delivery_id)
  where provider='graph' and outcome in ('NotDelivered','Unconfirmed')
    and code in ('PROVIDER_REJECTED','PROVIDER_UNCONFIRMED') and (graph_failure_observed or status_code between 300 and 599);
create trigger retain_invoice_action_channel_attempt before update or delete on invoice_action_channel_attempts
  for each row execute function retain_protected_approval_channel_attempt();
create view invoice_action_graph_failures as
  select d.organization_id,d.legal_entity_id,d.channel,a.settled_at as observed_at
  from invoice_action_channel_attempts a join invoice_action_channel_deliveries d on d.id=a.delivery_id
  where a.provider='graph' and a.outcome in ('NotDelivered','Unconfirmed')
    and a.code in ('PROVIDER_REJECTED','PROVIDER_UNCONFIRMED') and (a.graph_failure_observed or a.status_code between 300 and 599);

create function invoice_action_assessment_matches(b invoice_draft_batches, ev invoice_action_events)
returns boolean language sql stable as $$
  select exists(select from invoice_action_assessment(b) a
    where (a.trigger_kind,a.line_count,a.lineage_hash)=(ev.trigger_kind,ev.line_count,ev.lineage_hash))
    and not exists(select from invoice_batch_approval_instances i where i.batch_id=b.id and (
      i.operation_id=ev.operation_id or exists(select from invoice_batch_approval_transitions t
        where t.instance_id=i.id and t.operation_id=ev.operation_id)
    ))
$$;

create function invoice_action_audit_name(kind text) returns text language sql immutable as $$
  select case when kind='EMPTY_DRAFT_ASSESSMENT' then 'Assess Empty Draft' else 'Assess Draft Remediation' end
$$;

create function invoice_action_template_current(b invoice_draft_batches)
returns uuid language sql stable as $$
  select p.id from invoice_action_templates p
  where (p.organization_id,p.legal_entity_id,p.engagement_id)=(b.organization_id,b.legal_entity_id,b.engagement_id)
    and p.effective_from<=(statement_timestamp() at time zone 'UTC')::date
  order by p.effective_from desc,p.sequence desc limit 1
$$;

create function invoice_action_event_actor_current(b invoice_draft_batches, ev invoice_action_events)
returns boolean language sql stable as $$
  select invoice_draft_actor_valid(b.organization_id,b.legal_entity_id,ev.actor_id,ev.active_role,'prepare')
    and invoice_action_batch_visible(b,ev.actor_id,ev.active_role)
$$;

create or replace function guard_invoice_action_write() returns trigger language plpgsql as $$
declare
  ctx jsonb;
  b invoice_draft_batches;
  p invoice_action_templates;
  ev invoice_action_events;
  rec invoice_action_recipients;
  rel record;
  line invoice_draft_lines;
  expected text[];
  latest uuid;
begin
  ctx=nullif(current_setting('workos.invoice_action_context',true),'')::jsonb;
  if ctx is null then
    raise exception 'Exact scoped invoice action command required.' using errcode='IAN01';
  end if;

  if tg_table_name='invoice_action_templates' then
    new.created_at=clock_timestamp();
    perform pg_advisory_xact_lock(hashtext('invoice-action-template:'||new.organization_id||':'||new.legal_entity_id||':'||new.engagement_id));
    perform lock_commercial_candidate_identity(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role);
    select id into latest from invoice_action_templates
      where (organization_id,legal_entity_id,engagement_id)=(new.organization_id,new.legal_entity_id,new.engagement_id)
      order by sequence desc limit 1;
    if not invoice_action_engagement_supported(new.organization_id,new.legal_entity_id,new.engagement_id)
      or new.id::text is distinct from ctx->>'templateId'
      or new.organization_id is distinct from ctx->>'organizationId'
      or new.legal_entity_id is distinct from ctx->>'legalEntityId'
      or new.actor_id::text is distinct from ctx->>'actorId'
      or new.active_role is distinct from ctx->>'activeRole'
      or new.operation_id is distinct from ctx->>'operationId'
      or new.previous_id is distinct from latest
      or new.sequence<>coalesce((select sequence from invoice_action_templates where id=latest),0)+1
      or new.definition->>'engagementId'<>new.engagement_id
      or new.effective_from<(new.created_at at time zone 'UTC')::date
      or not invoice_batch_approval_actor_valid(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role,'manager')
    then raise exception 'Current scoped manager and exact prospective template are required.' using errcode='IAN01'; end if;
    return new;
  end if;

  if tg_table_name='invoice_action_events' then
    new.created_at=clock_timestamp();
    select * into b from invoice_draft_batches where id=new.batch_id for update;
    select * into p from invoice_action_templates where id=new.template_id;
    if b.id is null or p.id is null then
      raise exception 'Exact batch and template required.' using errcode='IAN02';
    end if;
    perform pg_advisory_xact_lock(hashtext('invoice-action-template:'||b.organization_id||':'||b.legal_entity_id||':'||b.engagement_id));
    perform lock_commercial_candidate_identity(b.organization_id,b.legal_entity_id,new.actor_id,new.active_role);
    for rel in select * from invoice_action_expected_recipients(b) order by recipient,held_role loop
      perform lock_commercial_candidate_identity(b.organization_id,b.legal_entity_id,rel.recipient,rel.held_role);
    end loop;
    for line in select * from invoice_draft_lines where batch_id=b.id order by sequence loop
      perform invoice_lock_source_witness(b.organization_id,b.legal_entity_id,line,new.actor_id,new.active_role);
    end loop;
    if new.id::text is distinct from ctx->>'eventId'
      or new.batch_id::text is distinct from ctx->>'batchId'
      or new.template_id::text is distinct from ctx->>'templateId'
      or new.organization_id is distinct from ctx->>'organizationId'
      or new.legal_entity_id is distinct from ctx->>'legalEntityId'
      or new.actor_id::text is distinct from ctx->>'actorId'
      or new.active_role is distinct from ctx->>'activeRole'
      or new.operation_id is distinct from ctx->>'operationId'
      or (new.organization_id,new.legal_entity_id)<>(b.organization_id,b.legal_entity_id)
      or p.id is distinct from invoice_action_template_current(b)
      or not invoice_action_event_actor_current(b,new)
      or not invoice_action_assessment_matches(b,new)
      or new.locale<>p.definition->>'locale'
      or new.title<>replace(p.definition->>'subject','{{sourceRef}}','invoice-batch/'||b.id::text)
      or new.body<>replace(p.definition->>'body','{{sourceRef}}','invoice-batch/'||b.id::text)
    then raise exception 'Current scoped Draft deficiency, actor and pinned template required.' using errcode='IAN02'; end if;
    return new;
  end if;

  if tg_table_name='invoice_action_deliveries' then
    select * into rec from invoice_action_recipients where id=new.recipient_id;
    select * into ev from invoice_action_events where id=rec.event_id;
  else
    select * into ev from invoice_action_events where id=new.event_id;
  end if;
  select * into b from invoice_draft_batches where id=ev.batch_id;
  if ev.id is null or b.id is null or ev.id::text is distinct from ctx->>'eventId'
    or ev.batch_id::text is distinct from ctx->>'batchId' or ev.operation_id is distinct from ctx->>'operationId'
  then raise exception 'Exact retained action event required.' using errcode='IAN02'; end if;
  if tg_table_name='invoice_action_deliveries' then
    if rec.id is null or not rec.in_app then
      raise exception 'Required in-app recipient required.' using errcode='IAN02';
    end if;
    return new;
  end if;

  select array_agg(x.recipient_reason order by x.recipient_reason) into expected
    from invoice_action_expected_recipients(b) x where x.recipient=new.user_id;
  for rel in select * from invoice_action_expected_recipients(b) x where x.recipient=new.user_id loop
    if not invoice_action_batch_visible(b,rel.recipient,rel.held_role) then
      raise exception 'Every required recipient must retain scoped access.' using errcode='IAN01';
    end if;
  end loop;
  if expected is null or (select array_agg(x order by x) from unnest(new.reasons)x) is distinct from expected
    or not new.in_app or new.channel_decision<>'Required'
  then raise exception 'Exact mandatory recipient relationships required.' using errcode='IAN02'; end if;
  return new;
end $$;

create or replace function complete_invoice_action_write() returns trigger language plpgsql as $$
declare b invoice_draft_batches;expected uuid[];
begin
  if tg_table_name='invoice_action_templates' then
    if not invoice_action_engagement_supported(new.organization_id,new.legal_entity_id,new.engagement_id)
      or not invoice_batch_approval_actor_valid(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role,'manager')
      or not exists(select from audit_logs a
        where (a.organization_id,a.legal_entity_id,a.user_id,a.active_role)=(new.organization_id,new.legal_entity_id,new.actor_id::text,new.active_role)
          and (a.module,a.action,a.entity_id,a.operation_id)=('Invoice Action Notice','Configure Template',new.id::text,new.operation_id)
          and a.new_value=jsonb_build_object('templateId',new.id,'engagementId',new.engagement_id))
    then raise exception 'Template authority and sanitized audit must commit together.' using errcode='IAN03'; end if;
    return null;
  end if;

  select * into b from invoice_draft_batches where id=new.batch_id;
  if b.id is null or new.template_id is distinct from invoice_action_template_current(b)
    or not invoice_action_assessment_matches(b,new) or not invoice_action_event_actor_current(b,new)
  then raise exception 'Current source deficiency and scoped actor must remain valid through commit.' using errcode='IAN03'; end if;
  if not exists(select from audit_logs a
    where (a.organization_id,a.legal_entity_id,a.user_id,a.active_role)=(b.organization_id,b.legal_entity_id,new.actor_id::text,new.active_role)
      and (a.module,a.action,a.entity_id,a.operation_id)=('Invoice Action Notice',invoice_action_audit_name(new.trigger_kind),new.id::text,new.operation_id)
      and a.new_value=jsonb_build_object('eventId',new.id,'batchId',b.id,'templateId',new.template_id,'lineageHash',new.lineage_hash)
  ) then raise exception 'Event and sanitized audit must commit together.' using errcode='IAN03'; end if;

  select array_agg(distinct x.recipient order by x.recipient) into expected
    from invoice_action_expected_recipients(b) x;
  if cardinality(expected) not between 1 and 2
    or (select count(*) from invoice_action_recipients where event_id=new.id)<>cardinality(expected)
    or exists(
      select from invoice_action_expected_recipients(b) x
      where not invoice_action_batch_visible(b,x.recipient,x.held_role)
    )
    or exists(
      select from invoice_action_expected_recipients(b) x
      group by x.recipient having not exists(
        select from invoice_action_recipients r join invoice_action_deliveries d on d.recipient_id=r.id
        where r.event_id=new.id and r.user_id=x.recipient and r.in_app and r.channel_decision='Required'
          and r.reasons=(select array_agg(y.recipient_reason order by y.recipient_reason)
            from invoice_action_expected_recipients(b) y where y.recipient=x.recipient)
          and (d.channel,d.status,d.attempt)=('InApp','Delivered',1)
      )
    )
  then raise exception 'Complete exact scoped mandatory in-app delivery required.' using errcode='IAN03'; end if;
  return null;
end $$;

create or replace function guard_invoice_action_read() returns trigger language plpgsql as $$
declare ctx jsonb;
begin
  ctx=nullif(current_setting('workos.invoice_action_read_context',true),'')::jsonb;
  if ctx is null or new.user_id::text is distinct from ctx->>'actorId' or not exists(
    select from invoice_action_recipients r join invoice_action_events e on e.id=r.event_id
    join invoice_draft_batches b on b.id=e.batch_id
    where r.id=new.recipient_id and r.user_id=new.user_id
      and (b.organization_id,b.legal_entity_id)=(ctx->>'organizationId',ctx->>'legalEntityId')
      and invoice_action_batch_visible(b,new.user_id,ctx->>'activeRole')
  ) then raise exception 'Only the currently scoped recipient may acknowledge this event.' using errcode='IAN01'; end if;
  return new;
end $$;

create function invoice_action_channel_current(event_id uuid,org text,legal text,account_id uuid)
returns boolean language plpgsql as $$
declare ev invoice_action_events;b invoice_draft_batches;rel record;line invoice_draft_lines;
begin
  select * into ev from invoice_action_events e
    where e.id=event_id and (e.organization_id,e.legal_entity_id)=(org,legal);
  select * into b from invoice_draft_batches
    where id=ev.batch_id and (organization_id,legal_entity_id)=(org,legal) for update;
  if b.id is null then return false; end if;
  perform pg_advisory_xact_lock(hashtext('invoice-action-template:'||org||':'||legal||':'||b.engagement_id));
  for rel in select * from invoice_action_expected_recipients(b) order by recipient,held_role loop
    perform lock_commercial_candidate_identity(org,legal,rel.recipient,rel.held_role);
  end loop;
  if b.owner_user_id<>account_id and b.preparer_user_id<>account_id then return false; end if;
  for line in select * from invoice_draft_lines where batch_id=b.id order by sequence loop
    perform invoice_lock_source_witness(org,legal,line,b.owner_user_id,b.owner_role);
  end loop;
  return ev.template_id is not distinct from invoice_action_template_current(b)
    and invoice_action_assessment_matches(b,ev)
    and not exists(select from invoice_action_expected_recipients(b) x
      where not invoice_action_batch_visible(b,x.recipient,x.held_role));
end $$;
