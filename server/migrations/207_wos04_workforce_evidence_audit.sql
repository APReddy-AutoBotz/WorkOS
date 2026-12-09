create function require_workforce_evidence_audit() returns trigger
language plpgsql set search_path=pg_catalog,public,pg_temp as $$
declare
  ctx jsonb;
  action_name text;
  expected_type text;
  failure_code text;
  expected jsonb;
begin
  expected:=jsonb_build_object(
    'id',new.id,'employeeId',new.employee_id,'startsOn',new.starts_on,'endsOn',new.ends_on,
    'sourceToken',new.source_token,'status',new.result->'status',
    'artifactSha256',new.artifact_sha256,'artifactBytes',new.artifact_bytes
  );

  if tg_table_name='actual_work_evidence' then
    ctx:=nullif(current_setting('workos.actual_work_context',true),'')::jsonb;
    action_name:='Retain Actual Work Evidence';
    expected_type:='ActualWorkEvidence';
    failure_code:='WAC03';
    expected:=expected || jsonb_build_object(
      'includedHoursExact',new.result->'includedHoursExact',
      'eligibleAvailableHoursExact',new.result->'eligibleAvailableHoursExact'
    );
  else
    ctx:=nullif(current_setting('workos.native_forecast_context',true),'')::jsonb;
    action_name:='Retain Native Forecast Evidence';
    expected_type:='NativeForecastEvidence';
    failure_code:='WNF03';
    expected:=expected || jsonb_build_object('months',new.months,'quantityUnit',new.result->'quantityUnit');
  end if;

  -- Previous API releases emit the original receipt without request metadata in the write context.
  if ctx ? 'operationId' then
    expected:=expected || jsonb_build_object('sequence',new.sequence,'calculationVersion',new.calculation_version);
  end if;

  if not exists (
    select from audit_logs a
    where (a.organization_id,a.legal_entity_id,a.user_id,a.active_role,a.source)=
      (new.organization_id,new.legal_entity_id,new.actor_id,new.active_role,new.source)
      and (a.module,a.action,a.entity_type,a.entity_id)=('Reports',action_name,expected_type,new.id::text)
      and a.reason=new.reason and a.old_value is null and a.new_value=expected
      and length(a.operation_id)>0 and length(a.correlation_id)>0
      and (not (ctx ? 'operationId') or a.operation_id=ctx->>'operationId')
      and (not (ctx ? 'correlationId') or a.correlation_id=ctx->>'correlationId')
  ) then
    raise exception 'Retained workforce evidence and audit must commit together.' using errcode=failure_code;
  end if;
  return null;
end $$;

create constraint trigger complete_actual_work_evidence_audit after insert on actual_work_evidence
deferrable initially deferred for each row execute function require_workforce_evidence_audit();

create constraint trigger complete_native_forecast_evidence_audit after insert on native_forecast_evidence
deferrable initially deferred for each row execute function require_workforce_evidence_audit();
