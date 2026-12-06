create or replace function require_invoice_line_reversal_audit() returns trigger language plpgsql as $$
begin
  if not exists (
    select 1 from audit_logs a
    join invoice_csv_artifacts artifact on artifact.id=new.artifact_id
    join invoice_draft_lines line on line.id=new.line_id
    cross join lateral (
      select jsonb_build_object('requestId',new.id,'lineId',new.line_id,'artifactId',new.artifact_id,
        'confirmationId',new.confirmation_id,'batchId',artifact.batch_id,'sha256',artifact.sha256)
        || case when new.adjustment_kind is null then '{}'::jsonb else jsonb_build_object(
          'kind',new.adjustment_kind,'amount',trim_scale(new.requested_amount)::text,'currency',line.currency) end as receipt
    ) evidence
    where a.operation_id=new.operation_id and a.entity_id=new.id::text
      and a.organization_id=new.organization_id and a.legal_entity_id=new.legal_entity_id
      and a.user_id=new.actor_id::text and a.active_role=new.active_role
      and a.module='Invoice Corrections' and a.action=case when new.adjustment_kind is null then 'Request Full Line Reversal' else 'Request Charge Adjustment' end
      and a.entity_type='Invoice Line Reversal Request' and a.reason=new.reason
      and (
        (a.old_value=jsonb_build_object('requestId',null)
          and a.new_value=evidence.receipt || jsonb_build_object('inspectedState',
            case when new.confirmation_id is null then 'Exported' else 'Billed/Confirmed' end))
        -- Earlier application releases can continue writing their exact receipts during rollback.
        or (nullif(current_setting('workos.reversal_lifecycle_audit_version',true),'') is null
          and a.old_value is null and a.new_value=evidence.receipt)
      )
  ) then raise exception 'Reversal request requires matching audit evidence' using errcode='23514'; end if;
  return null;
end $$;

create or replace function require_invoice_reversal_review_audit() returns trigger language plpgsql as $$
begin
  if not exists (
    select 1 from audit_logs a
    join invoice_line_reversal_requests req on req.id=new.request_id
    join invoice_csv_artifacts artifact on artifact.id=req.artifact_id
    cross join lateral (
      select jsonb_build_object('requestId',new.request_id,'policyId',new.policy_id,'reviewerId',new.reviewer_id,
        'reviewerRole',new.reviewer_role,'confirmationId',new.confirmation_id,'deliveryId',new.delivery_id) as receipt
    ) evidence
    where a.organization_id=new.organization_id and a.legal_entity_id=new.legal_entity_id
      and a.entity_id=new.id::text and a.user_id=new.actor_id::text and a.active_role=new.active_role
      and a.operation_id=new.operation_id and a.module='Invoice Corrections' and a.entity_type='Invoice Reversal Review'
      and a.action=case when req.adjustment_kind is null then 'Submit Full Line Reversal' else 'Submit Charge Adjustment' end
      and (
        (a.reason=req.reason and a.old_value=jsonb_build_object('requestId',req.id,'reviewId',null)
          and a.new_value=evidence.receipt || jsonb_build_object('reviewId',new.id,'lineId',req.line_id,
            'batchId',artifact.batch_id,'state','Pending'))
        or (nullif(current_setting('workos.reversal_lifecycle_audit_version',true),'') is null
          and a.old_value is null and a.new_value=evidence.receipt)
      )
  ) then raise exception 'Submission requires matching reversal review audit evidence' using errcode='23514'; end if;
  return null;
end $$;

create or replace function require_full_line_reversal_receipt() returns trigger language plpgsql as $$
begin
  if not exists (
    select 1 from approved_unbilled_items item join audit_logs a on a.entity_id=new.id::text
    cross join lateral (
      select jsonb_build_object('itemId',item.id,'decisionId',new.reversal_decision_id,'originalEventId',new.reverses_event_id,
        'currency',new.currency,'amount',trim_scale(new.amount)::text,'eligibleOn',new.eligible_on) as receipt
    ) evidence
    where item.event_id=new.id and item.organization_id=new.organization_id and item.legal_entity_id=new.legal_entity_id
      and a.module='Invoice Corrections' and a.entity_type='Billing Eligibility Event'
      and a.action=case when new.source_type='CHARGE_ADJUSTMENT' then 'Issue Charge Adjustment' else 'Issue Full Line Reversal' end
      and a.organization_id=new.organization_id and a.legal_entity_id=new.legal_entity_id and a.user_id=new.actor_id::text
      and a.active_role=new.active_role and a.operation_id=new.operation_id and length(btrim(a.reason)) between 3 and 1000
      and (
        (a.old_value=jsonb_build_object('decisionId',new.reversal_decision_id,'eventId',null)
          and a.new_value=evidence.receipt || jsonb_build_object('eventId',new.id,
            'reviewId',new.billing_evidence->'reviewId','requestId',new.billing_evidence->'requestId',
            'confirmationId',new.billing_evidence->'confirmationId'))
        or (nullif(current_setting('workos.reversal_lifecycle_audit_version',true),'') is null
          and a.old_value is null and a.new_value=evidence.receipt)
      )
  ) then raise exception 'Matching reversal eligibility receipt required' using errcode='23514'; end if;
  return null;
end $$;
