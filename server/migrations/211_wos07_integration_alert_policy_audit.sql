create function integration_alert_audit_state(saved integration_alert_policies, sanitized boolean)
returns jsonb language sql stable set search_path=pg_catalog,public,pg_temp as $$
  select jsonb_build_object(
    'id',saved.id,'provider',saved.provider,'version',saved.version,'enabled',saved.enabled,
    'failureLimit',saved.failure_limit,'windowMinutes',saved.window_minutes,'locale',saved.locale,
    'createdAt',to_char(saved.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  ) || case when sanitized then '{}'::jsonb else jsonb_build_object(
    'subject',saved.subject,'message',saved.message,
    'integrationAdministrator',jsonb_build_object('userId',saved.integration_user_id,'role',saved.integration_role),
    'operationsOwner',jsonb_build_object('userId',saved.operations_user_id,'role',saved.operations_role)
  ) end
$$;

create function integration_alert_policy_audit(saved integration_alert_policies, sanitized boolean)
returns table (before_state jsonb, after_state jsonb)
language plpgsql stable set search_path=pg_catalog,public,pg_temp as $$
declare prior integration_alert_policies;
begin
  select * into prior from integration_alert_policies
  where (organization_id,legal_entity_id,provider,version)=
    (saved.organization_id,saved.legal_entity_id,saved.provider,saved.version-1);

  if prior.id is not null then before_state:=integration_alert_audit_state(prior,sanitized); end if;
  after_state:=integration_alert_audit_state(saved,sanitized);
  if sanitized then
    after_state:=after_state || jsonb_build_object(
      'integrationAdministratorChanged',prior.id is not null and
        (prior.integration_user_id,prior.integration_role) is distinct from (saved.integration_user_id,saved.integration_role),
      'operationsOwnerChanged',prior.id is not null and
        (prior.operations_user_id,prior.operations_role) is distinct from (saved.operations_user_id,saved.operations_role),
      'subjectChanged',prior.id is not null and prior.subject is distinct from saved.subject,
      'messageChanged',prior.id is not null and prior.message is distinct from saved.message,
      'deliveryRouteChanged',prior.id is not null and prior.route_hash is distinct from saved.route_hash
    );
  end if;
  return next;
end $$;

create function require_integration_alert_policy_audit() returns trigger
language plpgsql set search_path=pg_catalog,public,pg_temp as $$
declare
  correlation_key text:=nullif(current_setting('workos.integration_alert_policy_correlation',true),'');
begin
  -- Previous binary versions use the original policy summary and omit the context key.
  if not exists (
    select from integration_alert_policy_audit(new,correlation_key is not null) expected
    join audit_logs a on a.entity_id=new.id::text
    where (a.organization_id,a.legal_entity_id,a.user_id,a.active_role,a.source)=
      (new.organization_id,new.legal_entity_id,new.actor_id::text,new.active_role,'Web')
      and (a.module,a.action,a.entity_type,a.operation_id)=
        ('Integrations','Configure Provider Degradation Alert','IntegrationAlertPolicy',new.operation_id)
      and a.reason=new.reason and length(a.correlation_id)>0
      and (correlation_key is null or a.correlation_id=correlation_key)
      and a.old_value is not distinct from expected.before_state
      and a.new_value=expected.after_state
  ) then
    raise exception 'Provider alert policy and its scoped audit must commit together.' using errcode='IAL06';
  end if;
  return null;
end $$;

create constraint trigger complete_integration_alert_policy_audit after insert on integration_alert_policies
deferrable initially deferred for each row execute function require_integration_alert_policy_audit();
