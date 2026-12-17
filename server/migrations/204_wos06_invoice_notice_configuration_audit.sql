create function invoice_notice_configuration_audit_values(
  saved_id uuid, org text, legal text, kind text
) returns table(old_value jsonb, new_value jsonb)
language plpgsql stable set search_path=pg_catalog,public,pg_temp as $$
begin
  if kind='route' then
    return query select
      case when prior.id is not null then jsonb_build_object(
        'routeId',prior.id,'routeKey',prior.route_key,'sequence',prior.sequence,
        'routeKind',prior.route_kind,'active',prior.active,'receiverPinned',prior.destination_hash is not null
      ) end,
      jsonb_build_object(
        'routeId',saved.id,'routeKey',saved.route_key,'sequence',saved.sequence,
        'routeKind',saved.route_kind,'active',saved.active,'receiverPinned',saved.destination_hash is not null,
        'labelChanged',saved.label is distinct from prior.label,
        'receiverChanged',saved.destination_hash is distinct from prior.destination_hash
      )
    from invoice_alert_route_versions saved
    left join invoice_alert_route_versions prior on
      (prior.organization_id,prior.legal_entity_id,prior.route_key,prior.id)=
      (saved.organization_id,saved.legal_entity_id,saved.route_key,saved.previous_id)
    where (saved.organization_id,saved.legal_entity_id,saved.id)=(org,legal,saved_id)
      and (saved.previous_id is null or prior.id is not null);
  elsif kind='policy' then
    return query select
      case when prior.id is not null then jsonb_build_object(
        'policyId',prior.id,'engagementId',prior.engagement_id,'routeId',prior.route_id,'sequence',prior.sequence,
        'effectiveFrom',prior.effective_from,'locale',prior.definition->'locale',
        'completionInApp',prior.definition->'completionInApp'
      ) end,
      jsonb_build_object(
        'policyId',saved.id,'engagementId',saved.engagement_id,'routeId',saved.route_id,'sequence',saved.sequence,
        'effectiveFrom',saved.effective_from,'locale',saved.definition->'locale',
        'completionInApp',saved.definition->'completionInApp',
        'financeOwnerChanged',(saved.finance_owner_id,saved.finance_owner_role) is distinct from
          (prior.finance_owner_id,prior.finance_owner_role),
        'integrationAdminChanged',(saved.integration_admin_id,saved.integration_admin_role) is distinct from
          (prior.integration_admin_id,prior.integration_admin_role),
        'templatesChanged',prior.id is null or not (
          (saved.definition->'templates') @> (prior.definition->'templates')
          and (prior.definition->'templates') @> (saved.definition->'templates'))
      )
    from invoice_export_notice_policies saved
    left join invoice_export_notice_policies prior on
      (prior.organization_id,prior.legal_entity_id,prior.engagement_id,prior.id)=
      (saved.organization_id,saved.legal_entity_id,saved.engagement_id,saved.previous_id)
    where (saved.organization_id,saved.legal_entity_id,saved.id)=(org,legal,saved_id)
      and (saved.previous_id is null or prior.id is not null);
  end if;
end $$;

create or replace function complete_invoice_notice_configuration() returns trigger
language plpgsql set search_path=pg_catalog,public,pg_temp as $$
declare
  ctx jsonb := nullif(current_setting('workos.invoice_notice_context',true),'')::jsonb;
  action_name text;
  expected_type text;
  record_kind text;
  legacy_value jsonb;
begin
  if tg_table_name='invoice_alert_route_versions' then
    if not invoice_notice_actor_has(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role,'integrations.invoice_alert_routes.manage') then
      raise exception 'Alert-route authority changed.' using errcode='INC03';
    end if;
    action_name:='Configure Alert Route';
    expected_type:='InvoiceAlertRoute';
    record_kind:='route';
    legacy_value:=jsonb_build_object('routeId',new.id,'routeKey',new.route_key);
  else
    if not invoice_csv_actor_valid(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role,'view')
      or not invoice_notice_actor_has(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role,'commercial.invoice_export.configure')
      or not invoice_notice_named_recipient(new.organization_id,new.legal_entity_id,new.finance_owner_id,new.finance_owner_role)
      or not invoice_draft_actor_valid(new.organization_id,new.legal_entity_id,new.finance_owner_id,new.finance_owner_role,'view')
      or not invoice_notice_named_recipient(new.organization_id,new.legal_entity_id,new.integration_admin_id,new.integration_admin_role)
      or not invoice_alert_route_current(new.route_id,new.organization_id,new.legal_entity_id) then
      raise exception 'Policy authority, route or recipients changed.' using errcode='INC03';
    end if;
    if exists(select from commercial_engagements e
        where (e.organization_id,e.legal_entity_id,e.id)=(new.organization_id,new.legal_entity_id,new.engagement_id)
          and e.model='milestone')
      and (not milestone_billing_actor_valid(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role,'viewer')
        or not milestone_billing_actor_valid(new.organization_id,new.legal_entity_id,new.finance_owner_id,new.finance_owner_role,'viewer')) then
      raise exception 'Milestone actor and finance owner must remain authorized.' using errcode='INC03';
    end if;
    action_name:='Configure Invoice Notification';
    expected_type:='InvoiceExportNoticePolicy';
    record_kind:='policy';
    legacy_value:=jsonb_build_object('policyId',new.id,'engagementId',new.engagement_id,'routeId',new.route_id);
  end if;

  if not exists (
    select from audit_logs a
    where (a.organization_id,a.legal_entity_id,a.user_id,a.active_role)=
      (new.organization_id,new.legal_entity_id,new.actor_id::text,new.active_role)
      and a.module='Invoice Export Notifications' and a.action=action_name
      and a.entity_id=new.id::text and a.operation_id=new.operation_id
      and case
        when ctx->>'auditVersion' is null then a.new_value=legacy_value
        when ctx->>'auditVersion'='v1' then a.entity_type=expected_type
          and a.source='Web' and a.correlation_id=ctx->>'correlationId'
          and exists (
            select from invoice_notice_configuration_audit_values(new.id,new.organization_id,new.legal_entity_id,record_kind) expected
            where a.old_value is not distinct from expected.old_value and a.new_value=expected.new_value
          )
        else false
      end
  ) then
    raise exception 'Configuration and sanitized audit must commit together.' using errcode='INC03';
  end if;
  return null;
end $$;
