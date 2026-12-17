-- Capture before and after the same way for each revision, using the saved scoped rows.
create function workforce_policy_audit_state(saved jsonb, family text) returns jsonb
language sql stable set search_path=pg_catalog,public,pg_temp as $$
  select jsonb_build_object('id',saved->'id','sequence',saved->'sequence') ||
    case family
    when 'work_capture_policy_versions' then jsonb_build_object(
      'policyVersion',saved->'policy_version','effectiveFrom',saved->'effective_from',
      'minimumIncrement',trim_scale((saved->>'minimum_increment')::numeric)::text,
      'dailyMaximum',trim_scale((saved->>'daily_maximum')::numeric)::text,
      'weeklyMaximum',trim_scale((saved->>'weekly_maximum')::numeric)::text,
      'commentRequired',saved->'comment_required','evidenceRequired',saved->'evidence_required',
      'overtime',case when saved->'overtime_rule'->>'action'<>'off' then jsonb_build_object(
        'action',saved->'overtime_rule'->'action',
        'dailyThreshold',trim_scale((saved->'overtime_rule'->>'dailyThreshold')::numeric)::text,
        'weeklyThreshold',trim_scale((saved->'overtime_rule'->>'weeklyThreshold')::numeric)::text
      ) end,
      'submissionDeadline',case when saved->'submission_deadline'<>'{"enabled":false}'::jsonb then saved->'submission_deadline' end
    )
    when 'work_capture_mode_versions' then jsonb_build_object(
      'policyVersion',saved->'policy_version','enabledModes',saved->'enabled_modes',
      'createdAt',to_char((saved->>'created_at')::timestamptz at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    )
    else jsonb_build_object(
      'effectiveFrom',saved->'effective_from','definition',saved->'definition',
      'createdAt',to_char((saved->>'created_at')::timestamptz at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'activeRole',saved->'active_role','source',saved->'source','reason',saved->'reason'
    )
    end
$$;

create function require_workforce_policy_audit() returns trigger
language plpgsql set search_path=pg_catalog,public,pg_temp as $$
declare
  saved jsonb:=to_jsonb(new);
  prior jsonb;
  before_state jsonb;
  after_state jsonb;
  legacy_prior jsonb;
  ctx jsonb;
  module_name text;
  action_name text;
  entity_name text;
  operation_key text:=saved->>'operation_id';
  correlation_key text:=saved->>'correlation_id';
begin
  -- Database-only historical imports use their own provenance contract.
  if new.source<>'Web' then return null; end if;

  execute format('select to_jsonb(p) from %I.%I p where (organization_id,legal_entity_id,sequence)=($1,$2,$3)',
    tg_table_schema,tg_table_name)
    into prior using new.organization_id,new.legal_entity_id,new.sequence-1;
  after_state:=workforce_policy_audit_state(saved,tg_table_name);
  if prior is not null then before_state:=workforce_policy_audit_state(prior,tg_table_name); end if;

  case tg_table_name
  when 'work_capture_policy_versions' then
    module_name:='Work Capture';
    action_name:='Append Capture Policy';
    entity_name:='Work Capture Policy';
    if prior is not null and current_setting('workos.capture_policy_audit_context',true) is distinct from 'canonical' then
      -- Previous API records a partial row containing only the policy and carried-forward rule columns.
      before_state:=jsonb_build_object('id',prior->'id','sequence',prior->'sequence',
        'effective_from',prior->'effective_from','evidence_required',prior->'evidence_required',
        'overtime_rule',prior->'overtime_rule','submission_deadline',prior->'submission_deadline');
    end if;
  when 'work_capture_mode_versions' then
    module_name:='Work Capture';
    action_name:='Append Capture Modes';
    entity_name:='Work Capture Modes';
  when 'assignment_overlap_policy_versions' then
    module_name:='Allocations';
    action_name:='Adopt Assignment Overlap Policy';
    entity_name:='AssignmentOverlapPolicy';
    ctx:=nullif(current_setting('workos.assignment_overlap_policy_context',true),'')::jsonb;
  when 'work_category_catalog_versions' then
    module_name:='Timesheets';
    action_name:='Adopt Work Category Catalog';
    entity_name:='WorkCategoryCatalog';
    ctx:=nullif(current_setting('workos.category_catalog_context',true),'')::jsonb;
  end case;

  if ctx is not null then
    operation_key:=ctx->>'operationId';
    correlation_key:=ctx->>'correlationId';
    -- Previous API returns the raw predecessor, with driver-specific date and timestamp strings.
    if prior is not null and not (ctx ? 'operationId') then
      legacy_prior:=prior-array['effective_from','created_at'];
    end if;
  end if;

  if not exists (
    select from audit_logs a
    where (a.organization_id,a.legal_entity_id,a.user_id,a.active_role,a.source)=
      (new.organization_id,new.legal_entity_id,new.actor_id::text,new.active_role,'Web')
      and (a.module,a.action,a.entity_type,a.entity_id)=(module_name,action_name,entity_name,new.id::text)
      and a.reason is not distinct from saved->>'reason'
      and length(a.operation_id)>0 and length(a.correlation_id)>0
      and (operation_key is null or a.operation_id=operation_key)
      and (correlation_key is null or a.correlation_id=correlation_key)
      and a.new_value=after_state
      and case when legacy_prior is null then a.old_value is not distinct from before_state else
        a.old_value-array['effective_from','created_at']=legacy_prior
        and left(a.old_value->>'effective_from',10)=prior->>'effective_from'
        and (a.old_value->>'created_at')::timestamptz=(before_state->>'createdAt')::timestamptz
      end
  ) then
    raise exception 'Workforce policy and its scoped revision audit must commit together.' using errcode='WPR01';
  end if;
  return null;
end $$;

create constraint trigger complete_work_capture_policy_audit after insert on work_capture_policy_versions
deferrable initially deferred for each row execute function require_workforce_policy_audit();
create constraint trigger complete_work_capture_modes_audit after insert on work_capture_mode_versions
deferrable initially deferred for each row execute function require_workforce_policy_audit();
create constraint trigger complete_assignment_overlap_policy_audit after insert on assignment_overlap_policy_versions
deferrable initially deferred for each row execute function require_workforce_policy_audit();
create constraint trigger complete_work_category_catalog_audit after insert on work_category_catalog_versions
deferrable initially deferred for each row execute function require_workforce_policy_audit();
