create function commercial_billing_issuance_audit_value(
  issued billing_eligibility_events, item approved_unbilled_items
) returns jsonb language sql immutable set search_path=pg_catalog,public,pg_temp as $$
  select jsonb_build_object(
    'eventId', issued.id, 'eventVersion', issued.version,
    'itemId', item.id, 'itemVersion', item.version,
    'sourceType', issued.source_type, 'eligibleOn', issued.eligible_on,
    'contractId', issued.contract_id, 'engagementId', issued.engagement_id,
    'contractVersionId', issued.billing_evidence->'contractVersionId'
  ) || case issued.source_type
    when 'FIXED_FEE_INSTALLMENT' then jsonb_build_object(
      'installment', issued.billing_evidence->'installment', 'dueOn', issued.billing_evidence->'dueOn'
    )
    when 'RETAINER_PERIOD' then jsonb_build_object(
      'statementId', issued.billing_evidence->'statementId', 'statementVersion', issued.billing_evidence->'statementVersion',
      'reviewId', issued.retainer_review_id,
      'startsOn', issued.billing_evidence->'startsOn', 'endsOn', issued.billing_evidence->'endsOn'
    )
    when 'MANAGED_SERVICE_UNIT' then jsonb_build_object(
      'evidenceId', issued.billing_evidence->'evidenceId', 'reviewId', issued.service_review_id,
      'serviceDate', issued.billing_evidence->'serviceDate',
      'priceEffectiveFrom', issued.billing_evidence->'priceEffectiveFrom'
    )
    when 'MANAGED_SERVICE_PERIOD' then jsonb_build_object(
      'reviewId', issued.service_period_review_id,
      'startsOn', issued.billing_evidence->'startsOn', 'endsOn', issued.billing_evidence->'endsOn'
    )
  end;
$$;

create function commercial_billing_issuance_has_receipt(
  issued billing_eligibility_events, action_name text
) returns boolean language sql stable set search_path=pg_catalog,public,pg_temp as $$
  select exists (
    select 1 from approved_unbilled_items i
    join audit_logs a on a.entity_id=issued.id::text
    where i.event_id=issued.id and i.organization_id=issued.organization_id and i.legal_entity_id=issued.legal_entity_id
      and a.operation_id=issued.operation_id and a.user_id=issued.actor_id::text and a.active_role=issued.active_role
      and a.organization_id=issued.organization_id and a.legal_entity_id=issued.legal_entity_id
      and a.module='Commercial Drafting' and a.action=action_name
      and a.entity_type='Billing Eligibility Event' and a.source='Web'
      and length(trim(a.reason)) between 3 and 1000
      and case coalesce(current_setting('workos.commercial_billing_issuance_audit', true), '')
        when '' then a.new_value=jsonb_build_object('itemId',i.id,'eventId',issued.id)
        when 'v1' then a.correlation_id is not null and a.old_value is null
          and a.new_value=commercial_billing_issuance_audit_value(issued, i)
        else false
      end
  );
$$;

create or replace function require_fixed_fee_register_receipt() returns trigger language plpgsql
set search_path=pg_catalog,public,pg_temp as $$
begin
  if not commercial_billing_issuance_has_receipt(new, 'Approve Installment') then
    raise exception 'Audited fixed-fee approval and register membership required' using errcode='FFE03';
  end if;
  return null;
end $$;

create or replace function require_retainer_register_receipt() returns trigger language plpgsql
set search_path=pg_catalog,public,pg_temp as $$
begin
  if not commercial_billing_issuance_has_receipt(new, 'Issue Retainer Charge') then
    raise exception 'Audited retainer registration and register membership required' using errcode='RBE03';
  end if;
  return null;
end $$;

create or replace function require_service_unit_register_receipt() returns trigger language plpgsql
set search_path=pg_catalog,public,pg_temp as $$
begin
  if not commercial_billing_issuance_has_receipt(new, 'Issue Service Unit Charge') then
    raise exception 'Audited service unit registration and register membership required' using errcode='SBE03';
  end if;
  return null;
end $$;

create or replace function require_service_period_register_receipt() returns trigger language plpgsql
set search_path=pg_catalog,public,pg_temp as $$
begin
  if not commercial_billing_issuance_has_receipt(new, 'Issue Service Period Charge') then
    raise exception 'Audited service period registration and register membership required' using errcode='SBE03';
  end if;
  return null;
end $$;
