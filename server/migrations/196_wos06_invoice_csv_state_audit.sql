create or replace function complete_invoice_csv_commit() returns trigger language plpgsql as $$
declare
  reserved_receipt boolean;
  b invoice_draft_batches;
  i invoice_batch_approval_instances;
  v_action text;
  legacy_audit jsonb;
  after_audit jsonb;
  audit_version text := nullif(current_setting('workos.invoice_csv_audit_version', true), '');
begin
 select * into b from invoice_draft_batches where id=new.batch_id;
 reserved_receipt=invoice_provider_terminal_receipt(b,new.actor_id,new.active_role,tg_table_name,new.id,new.request_id);
 if b.id is null or not invoice_csv_actor_valid(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role,'create') or (not reserved_receipt and exists(select 1 from invoice_draft_lines l where l.batch_id=b.id and not invoice_source_line_visible(b.organization_id,b.legal_entity_id,l.batch_id,l.item_id,new.actor_id,new.active_role))) then raise exception 'Current scoped export authority must persist through commit.' using errcode='ICV03';end if;
 if tg_table_name='invoice_csv_artifacts' then
  select * into i from invoice_batch_approval_instances where id=new.approval_id;
  if invoice_batch_governed_state(b.id)<>'Exported' or i.id is null or (not invoice_batch_approval_pin_current(i) and not reserved_receipt) or new.lineage_hash<>invoice_batch_lineage_hash(b.id) or new.payload is distinct from invoice_csv_bytes(b) or new.sha256<>encode(digest(new.payload,'sha256'),'hex') or new.line_count<>(select count(*) from invoice_draft_lines where batch_id=b.id) or new.total<>(select sum(amount) from invoice_draft_lines where batch_id=b.id) or exists(select 1 from invoice_draft_cancellations where batch_id=b.id) then raise exception 'Artifact, source, occupancy and control totals must commit together.' using errcode='ICV03';end if;
  v_action := 'Accept CSV';
  legacy_audit := jsonb_build_object('batchId', b.id, 'artifactId', new.id, 'sha256', new.sha256);
  after_audit := legacy_audit || jsonb_build_object('batchState', 'Exported',
    'artifactVersion', new.version, 'approvalId', new.approval_id,
    'finalTransitionId', new.final_transition_id, 'schemaVersion', new.schema_version);
 else
  select * into i from invoice_batch_approval_instances where batch_id=b.id order by sequence desc limit 1;
  if invoice_batch_governed_state(b.id)<>'Approved' or i.id is null or (not invoice_batch_approval_pin_current(i) and not reserved_receipt) or i.lineage_hash<>invoice_batch_lineage_hash(b.id) or exists(select 1 from invoice_csv_artifacts where batch_id=b.id) then raise exception 'Failed generation requires a current approved batch and cannot finalize it.' using errcode='ICV03';end if;
  v_action := 'Record CSV Failure';
  legacy_audit := jsonb_build_object('batchId', b.id, 'failureId', new.id, 'code', new.code);
  after_audit := legacy_audit || jsonb_build_object('batchState', 'Approved', 'artifactId', null);
 end if;
  if not exists (
    select from audit_logs a
    where a.organization_id = b.organization_id and a.legal_entity_id = b.legal_entity_id
      and a.user_id = new.actor_id::text and a.active_role = new.active_role
      and a.module = 'Invoice CSV' and a.action = v_action
      and a.entity_id = new.id::text and a.operation_id = new.operation_id
      and (
        (audit_version = 'state-v1' and a.entity_type = 'InvoiceCsvOperation'
          and a.old_value = jsonb_build_object('batchId', b.id, 'batchState', 'Approved', 'artifactId', null)
          and a.new_value = after_audit)
        -- The previous application retains its exact audit receipt on rollback.
        or (audit_version is null and a.old_value is null and a.new_value = legacy_audit)
      )
  ) then
    raise exception 'Artifact operation and redacted audit must commit together.' using errcode='ICV03';
  end if;
  return null;
end $$;
