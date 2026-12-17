create function invoice_notice_recovery_audit_state(
  batch_id uuid, event_id uuid, producer_failure_id uuid
) returns jsonb language plpgsql stable as $$
declare
  ev invoice_export_notice_events;
  recipient_count integer;
  projection_pending boolean;
  delivery_incomplete boolean;
begin
  select e.* into ev from invoice_export_notice_events e
  where e.batch_id = $1 and (e.id = $2 or exists (
    select from invoice_export_notice_producer_failures f
    where f.id = $3 and f.batch_id = $1
      and (e.artifact_id = f.artifact_id or e.failure_id = f.failure_id or e.confirmation_id = f.confirmation_id)
  ));
  if ev.id is null then
    return jsonb_build_object('retainedEventId', null, 'state', 'EventUnavailable',
      'recipientCount', 0, 'optionalProjectionPending', false);
  end if;
  select count(*)::int into recipient_count from invoice_export_notice_recipients r where r.event_id = ev.id;
  projection_pending := invoice_success_projection_pending(ev.id);
  delivery_incomplete := projection_pending or (
    exists(select from invoice_export_notice_failures f where f.event_id = ev.id) and (
      recipient_count < (select count(distinct x.recipient) from invoice_export_expected_recipients(ev) x)
      or exists (
        select from invoice_export_notice_policies p join invoice_draft_batches b on b.id = ev.batch_id
        where p.id = ev.policy_id and ev.event_key = 'invoice_batch.export_failed'
          and not invoice_alert_route_current(p.route_id, b.organization_id, b.legal_entity_id)
      )
    )
  );
  return jsonb_build_object('retainedEventId', ev.id,
    'state', case when delivery_incomplete then 'DeliveryIncomplete' else 'Recorded' end,
    'recipientCount', recipient_count, 'optionalProjectionPending', projection_pending);
end $$;

create function capture_invoice_notice_recovery_audit() returns trigger language plpgsql as $$
declare
  ctx jsonb := nullif(current_setting('workos.invoice_notice_recovery_context', true), '')::jsonb;
begin
  if ctx->>'auditVersion' = 'state-v1' then
    perform set_config('workos.invoice_notice_recovery_audit_before',
      jsonb_build_object('recoveryId', new.id, 'snapshot',
        invoice_notice_recovery_audit_state(new.batch_id, new.event_id, new.producer_failure_id))::text, true);
  end if;
  return new;
end $$;

create trigger invoice_notice_recovery_audit_before
  before insert on invoice_export_notice_recoveries
  for each row execute function capture_invoice_notice_recovery_audit();

create or replace function complete_invoice_export_notice_recovery() returns trigger language plpgsql as $$
declare
  ev invoice_export_notice_events;
  f invoice_export_notice_producer_failures;
  expected integer;
  actual integer;
  ctx jsonb := nullif(current_setting('workos.invoice_notice_recovery_context', true), '')::jsonb;
  before_audit jsonb := nullif(current_setting('workos.invoice_notice_recovery_audit_before', true), '')::jsonb;
  legacy_audit jsonb := jsonb_build_object('recoveryId', new.id, 'batchId', new.batch_id,
    'eventId', new.event_id, 'producerFailureId', new.producer_failure_id);
  outcome jsonb;
begin
  if not invoice_csv_actor_valid(new.organization_id, new.legal_entity_id, new.actor_id, new.active_role, 'view')
    or not invoice_notice_actor_has(new.organization_id, new.legal_entity_id, new.actor_id, new.active_role, 'commercial.invoice_export.recover_notices')
    or exists (
      select from invoice_draft_lines l where l.batch_id = new.batch_id
        and not invoice_source_historical_visible(new.organization_id, new.legal_entity_id, l, new.actor_id, new.active_role)
    ) then
    raise exception 'Recovery authority must persist through commit.' using errcode='INC03';
  end if;

  if ctx->>'auditVersion' = 'state-v1' then
    outcome := invoice_notice_recovery_audit_state(new.batch_id, new.event_id, new.producer_failure_id);
  end if;
  if not exists (
    select from audit_logs a
    where a.organization_id = new.organization_id and a.legal_entity_id = new.legal_entity_id
      and a.user_id = new.actor_id::text and a.active_role = new.active_role
      and a.module = 'Invoice Export Notifications' and a.action = 'Attempt Notice Recovery'
      and a.entity_id = new.id::text and a.operation_id = new.operation_id
      and (
        (ctx->>'auditVersion' = 'state-v1' and before_audit->>'recoveryId' = new.id::text
          and a.entity_type = 'InvoiceExportNoticeRecovery' and a.old_value = before_audit->'snapshot'
          and a.new_value = legacy_audit || jsonb_build_object('policyId', new.policy_id, 'outcome', outcome))
        or (ctx->>'auditVersion' is null and a.old_value is null and a.new_value = legacy_audit)
      )
  ) then
    raise exception 'Recovery and sanitized audit must persist through commit.' using errcode='INC03';
  end if;

  if new.event_id is not null then
    select * into ev from invoice_export_notice_events where id = new.event_id;
  else
    select * into f from invoice_export_notice_producer_failures where id = new.producer_failure_id;
    select * into ev from invoice_export_notice_events
    where artifact_id = f.artifact_id or failure_id = f.failure_id or confirmation_id = f.confirmation_id;
  end if;
  if ev.id is not null then
    select count(distinct recipient)::int into expected from invoice_export_expected_recipients(ev);
    select count(*)::int into actual from invoice_export_notice_recipients where event_id = ev.id;
    if actual not in (0, expected) or exists (
      select from invoice_export_notice_recipients r where r.event_id = ev.id and r.in_app and not exists (
        select from invoice_export_notice_deliveries d where d.recipient_id = r.id and d.status = 'Delivered'
      )
    ) then
      raise exception 'Recovery cannot commit a partial recipient set.' using errcode='INC03';
    end if;
  end if;
  return null;
end $$;
