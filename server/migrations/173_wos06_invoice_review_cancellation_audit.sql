create or replace function complete_invoice_batch_invalidation() returns trigger language plpgsql as $$
declare
  i invoice_batch_approval_instances;
  review_audit_version text;
  reference_receipt jsonb;
begin
  select * into i from invoice_batch_approval_instances where id = new.instance_id;
  review_audit_version := nullif(current_setting('workos.invoice_batch_approval_context', true), '')::jsonb->>'reviewAuditVersion';
  reference_receipt := jsonb_build_object('invalidationId', new.id, 'instanceId', i.id, 'batchId', i.batch_id);
  if i.id is null
    or not (
      invoice_draft_actor_valid(i.organization_id, i.legal_entity_id, new.actor_id, new.active_role, 'cancel')
      or (
        new.actor_id = i.requester_user_id and new.active_role = i.active_role
        and invoice_batch_approval_actor_valid(i.organization_id, i.legal_entity_id, new.actor_id, new.active_role, 'submitter')
      )
    )
    or exists (
      select 1 from invoice_draft_lines l
      join commercial_tm_valuations v on v.id = l.snapshot_id
      join work_submission_evidence e on e.id = v.submission_id
      join timesheets h on h.id = e.timesheet_id
      where l.batch_id = i.batch_id
        and not invoice_historical_worker_visible(i.organization_id, i.legal_entity_id, h.employee_id, new.actor_id, new.active_role)
    )
    or exists (
      select 1 from invoice_draft_lines l
      where l.batch_id = i.batch_id and l.source_type = 'MILESTONE_ACCEPTANCE'
        and not invoice_source_historical_visible(i.organization_id, i.legal_entity_id, l, new.actor_id, new.active_role)
    )
    or not exists (
      select 1 from approval_records a
      where a.entity_type = 'InvoiceBatchApproval' and a.entity_id = i.id::text and a.status = 'Cancelled'
    )
    or not exists (
      select 1 from audit_logs a
      where a.organization_id = i.organization_id and a.legal_entity_id = i.legal_entity_id
        and a.user_id = new.actor_id::text and a.active_role = new.active_role
        and a.module = 'Invoice Batch Approval' and a.action = 'Cancel Review'
        and a.entity_id = new.id::text and a.operation_id = new.operation_id
        and (
          (
            a.old_value = jsonb_build_object('instanceId', i.id, 'batchId', i.batch_id, 'status', 'Pending')
            and a.new_value = reference_receipt || jsonb_build_object('status', 'Cancelled')
          )
          -- During a staged deploy or application rollback, the prior writer emits the reference receipt.
          or (review_audit_version is null and a.old_value is null and a.new_value = reference_receipt)
        )
    )
  then
    raise exception 'Review invalidation, authority and audit must commit together.' using errcode = 'IBA03';
  end if;
  return null;
end $$;
