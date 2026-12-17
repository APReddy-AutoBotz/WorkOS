create function commercial_review_cancellation_audit_matches(
  before_state jsonb, after_state jsonb, instance_id uuid, cancellation_id uuid, audit_version text
) returns boolean language sql immutable as $$
  select (
    before_state = jsonb_build_object('instanceId', instance_id, 'status', 'Pending')
    and after_state = jsonb_build_object('cancellationId', cancellation_id, 'instanceId', instance_id, 'status', 'Cancelled')
  ) or (
    audit_version is null and before_state is null
    and after_state = jsonb_build_object('cancellationId', cancellation_id, 'instanceId', instance_id)
  );
$$;

create or replace function complete_commercial_candidate_invalidation() returns trigger language plpgsql as $$
declare
  i commercial_candidate_approval_instances;
  review_audit_version text;
begin
  select * into i from commercial_candidate_approval_instances where id = new.instance_id;
  review_audit_version := nullif(current_setting('workos.commercial_approval_context', true), '')::jsonb->>'reviewAuditVersion';
  if not exists (
    select 1 from approval_records
    where entity_type = 'CommercialCandidateApproval' and entity_id = i.id::text and status = 'Cancelled'
  ) or not exists (
    select 1 from audit_logs a
    where a.organization_id = i.organization_id and a.legal_entity_id = i.legal_entity_id
      and a.user_id = new.actor_id::text and a.active_role = new.active_role and a.operation_id = new.operation_id
      and a.module = 'Commercial Approval' and a.action = 'Cancel Request' and a.entity_id = new.id::text
      and commercial_review_cancellation_audit_matches(a.old_value, a.new_value, i.id, new.id, review_audit_version)
  ) then
    raise exception 'Commercial cancellation and redacted audit must commit together.' using errcode='CCA04';
  end if;
  return null;
end $$;

create or replace function complete_tm_billing_invalidation() returns trigger language plpgsql as $$
declare
  i tm_billing_eligibility_instances;
  review_audit_version text;
begin
  select * into i from tm_billing_eligibility_instances where id = new.instance_id;
  review_audit_version := nullif(current_setting('workos.tm_billing_context', true), '')::jsonb->>'reviewAuditVersion';
  if not exists (
    select 1 from approval_records
    where entity_type = 'TmBillingEligibilityApproval' and entity_id = i.id::text and status = 'Cancelled'
  ) or not exists (
    select 1 from audit_logs a
    where a.organization_id = i.organization_id and a.legal_entity_id = i.legal_entity_id
      and a.user_id = new.actor_id::text and a.active_role = new.active_role and a.operation_id = new.operation_id
      and a.module = 'T&M Billing Eligibility' and a.action = 'Cancel Review' and a.entity_id = new.id::text
      and commercial_review_cancellation_audit_matches(a.old_value, a.new_value, i.id, new.id, review_audit_version)
  ) then
    raise exception 'Review invalidation and redacted audit must commit together.' using errcode='TBE04';
  end if;
  return null;
end $$;
