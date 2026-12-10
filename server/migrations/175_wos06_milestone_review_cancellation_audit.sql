create or replace function validate_milestone_billing_invalidation_audit() returns trigger language plpgsql as $$
declare
  i milestone_billing_instances;
  review_audit_version text;
begin
  select * into i from milestone_billing_instances where id = new.instance_id;
  review_audit_version := nullif(current_setting('workos.milestone_billing_context', true), '')::jsonb->>'reviewAuditVersion';

  if i.id is null
    or not milestone_billing_actor_valid(i.organization_id, i.legal_entity_id, new.actor_id, new.active_role, 'manager')
    or not exists (
      select 1 from approval_records a
      where a.entity_type = 'MilestoneBillingEligibilityApproval' and a.entity_id = i.id::text and a.status = 'Cancelled'
    )
    or exists (select 1 from billing_eligibility_events where milestone_instance_id = i.id)
    or not exists (
      select 1 from audit_logs a
      where a.organization_id = i.organization_id and a.legal_entity_id = i.legal_entity_id
        and a.user_id = new.actor_id::text and a.active_role = new.active_role
        and a.module = 'Milestone Billing Eligibility' and a.action = 'Cancel Review'
        and a.entity_type = 'MilestoneBillingEligibilityApproval'
        and a.entity_id = new.id::text and a.operation_id = new.operation_id
        and case
          when review_audit_version is null then
            a.old_value is null and a.new_value = jsonb_build_object('instanceId', i.id, 'milestoneId', i.milestone_id)
          when review_audit_version = 'status-v1' then
            a.source = 'Web' and a.correlation_id is not null
            and a.old_value = jsonb_build_object('instanceId', i.id, 'milestoneId', i.milestone_id, 'status', 'Pending')
            and a.new_value = jsonb_build_object(
              'instanceId', i.id, 'milestoneId', i.milestone_id, 'cancellationId', new.id, 'status', 'Cancelled'
            )
          else false
        end
    )
  then
    raise exception 'Cancellation, compatibility and audit must commit together.' using errcode = 'MBE04';
  end if;
  return null;
end $$;
