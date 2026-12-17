create or replace function require_po_line_commitment_audit() returns trigger language plpgsql as $$
declare
  audit_version text := nullif(current_setting('workos.po_commit_audit_version',true),'');
  source_kind text;
  receipt jsonb;
begin
  select source_type into strict source_kind from invoice_draft_lines where id=new.line_id and batch_id=new.batch_id;
  receipt:=jsonb_build_object('batchId',new.batch_id,'lineId',new.line_id);
  if not exists (
    select from audit_logs a
    where a.organization_id=new.organization_id and a.legal_entity_id=new.legal_entity_id
      and a.user_id=new.actor_id::text and a.active_role=new.active_role and a.operation_id=new.operation_id
      and a.module='Invoice CSV' and a.action='Commit purchase order' and a.entity_id=new.line_id::text
      and a.entity_type='InvoiceCsvOperation'
      and (
        (audit_version='commitment-v1' and new.available_before is not null and new.available_after is not null
          and a.old_value=receipt || jsonb_build_object('purchaseOrderId',null)
          and a.new_value=receipt || jsonb_build_object('purchaseOrderId',new.purchase_order_id,
            'sourceType',source_kind,'batchState','Approved'))
        -- Earlier application versions wrote either the references or the CSV export-shaped receipt.
        or (audit_version is null and ((a.old_value is null and a.new_value=receipt)
          or (a.old_value=jsonb_build_object('artifactId',null) and a.new_value='{}'::jsonb)))
      )
  ) then raise exception 'Atomic purchase order audit is required.' using errcode='ICV03'; end if;
  return null;
end $$;
