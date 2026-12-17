create or replace function complete_invoice_batch_confirmation() returns trigger language plpgsql as $$
declare
  b invoice_draft_batches;
  a invoice_csv_artifacts;
  audit_version text := nullif(current_setting('workos.invoice_confirmation_audit_version', true), '');
  artifact_audit jsonb;
  legacy_audit jsonb;
begin
 select * into b from invoice_draft_batches where id=new.batch_id;select * into a from invoice_csv_artifacts where id=new.artifact_id;
 if b.id is null or a.id is null or invoice_batch_governed_state(b.id)<>'Billed/Confirmed' or a.batch_id<>b.id or new.artifact_version<>a.version or new.artifact_sha256<>a.sha256 or new.artifact_sha256<>encode(digest(a.payload,'sha256'),'hex') or new.currency<>a.currency or new.total<>a.total or exists(select 1 from invoice_draft_cancellations where batch_id=b.id) or exists(select 1 from invoice_draft_lines l where l.batch_id=b.id and not exists(select 1 from invoice_draft_occupancies o where o.batch_id=b.id and o.line_id=l.id and o.item_id=l.item_id and o.item_version=l.item_version)) or not invoice_csv_actor_valid(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role,'view') or not invoice_notice_actor_has(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role,'commercial.invoice_batch.confirm') or exists(select 1 from invoice_draft_lines l where l.batch_id=b.id and not invoice_source_historical_visible(b.organization_id,b.legal_entity_id,l,new.actor_id,new.active_role)) then raise exception 'Confirmation, immutable artifact, occupancy and current scope must commit together.' using errcode='IBC02';end if;
 if new.source_type is distinct from b.source_type or a.schema_version is distinct from (case b.source_type when 'TM_SNAPSHOT' then 'workos.invoice-tm-csv/1' when 'MILESTONE_ACCEPTANCE' then 'workos.invoice-milestone-csv/1' when 'RETAINER_PERIOD' then 'workos.invoice-retainer-csv/1' when 'MANAGED_SERVICE_UNIT' then 'workos.invoice-service-unit-csv/1' when 'MANAGED_SERVICE_PERIOD' then 'workos.invoice-service-period-csv/1' when 'FIXED_FEE_INSTALLMENT' then 'workos.invoice-fixed-fee-csv/2' when 'FULL_LINE_REVERSAL' then 'workos.invoice-credit-csv/1' else null end) then raise exception 'Retained artifact source and batch type must persist.' using errcode='IBC02';end if;
  artifact_audit := jsonb_build_object('batchId', b.id, 'artifactId', a.id,
    'artifactVersion', a.version, 'sha256', a.sha256);
  legacy_audit := jsonb_build_object('batchId', b.id, 'artifactId', a.id,
    'confirmationId', new.id, 'sha256', a.sha256);
  if not exists (
    select 1 from audit_logs x
    where x.organization_id = b.organization_id and x.legal_entity_id = b.legal_entity_id
      and x.user_id = new.actor_id::text and x.active_role = new.active_role
      and x.module = 'Invoice Billing Confirmation' and x.action = 'Record Manual Attestation'
      and x.entity_id = new.id::text and x.operation_id = new.operation_id
      and (
        (x.entity_type = 'InvoiceBatchConfirmation'
          and x.old_value = artifact_audit || jsonb_build_object('batchState', 'Exported', 'confirmationId', null)
          and x.new_value = artifact_audit || jsonb_build_object('batchState', 'Billed/Confirmed', 'confirmationId', new.id))
        -- The previous writer retains its exact receipt during application rollback.
        or (audit_version is null and x.old_value is null and x.new_value = legacy_audit)
      )
  ) then
    raise exception 'Confirmation and sanitized audit must commit together.' using errcode = 'IBC02';
  end if;
 if not exists(select 1 from invoice_export_notice_events x where x.confirmation_id=new.id and x.batch_id=b.id and x.operation_id=new.operation_id and x.event_key='invoice_batch.exported_or_billed_confirmed') and not exists(select 1 from invoice_export_notice_producer_failures x where x.confirmation_id=new.id and x.batch_id=b.id and x.operation_id=new.operation_id) then raise exception 'Confirmation requires the canonical event or visible recovery evidence.' using errcode='IBC02';end if;return null;
end $$;
