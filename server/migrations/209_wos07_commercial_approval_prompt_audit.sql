create function commercial_approval_prompt_audit(saved commercial_approval_prompts, include_lineage boolean)
returns jsonb language sql stable set search_path=pg_catalog,public,pg_temp as $$
  select jsonb_build_object('eventId',saved.id,'eventKey',saved.event_key,'policyClass',saved.policy_class)
    || case when include_lineage then jsonb_build_object(
      'candidateId',saved.candidate_id,'ownerEventId',saved.owner_event_id,'policyId',saved.policy_id,
      'templateVersion',saved.template_version,'locale',saved.locale,
      'inAppDeliveryCount',(select count(*) from commercial_approval_prompt_recipients r where r.prompt_id=saved.id)
    ) || (select jsonb_build_object(
      'emailIntentCount',count(*) filter (where d.channel='Email'),
      'teamsIntentCount',count(*) filter (where d.channel='Teams'),
      'suppressedIntentCount',count(*) filter (where d.channel_decision='SuppressedPreference')
      )
      from commercial_prompt_channel_deliveries d
      where (d.organization_id,d.legal_entity_id,d.source_kind,d.event_id,d.operation_id)=
        (saved.organization_id,saved.legal_entity_id,'CommercialPrompt',saved.id::text,saved.operation_id)
    ) else '{}'::jsonb end
$$;

create function require_commercial_approval_prompt_audit() returns trigger
language plpgsql set search_path=pg_catalog,public,pg_temp as $$
declare
  ctx jsonb:=nullif(current_setting('workos.commercial_approval_context',true),'')::jsonb;
  expected_recipients integer;
begin
  select case when c.actor_id=o.owner_user_id then 1 else 2 end into expected_recipients
  from commercial_rate_candidates c
  join commercial_candidate_owners o on o.candidate_id=c.id
  where c.id=new.candidate_id and o.id=new.owner_event_id;

  if expected_recipients is distinct from (
    select count(*)::int from commercial_approval_prompt_recipients r where r.prompt_id=new.id
  ) then
    raise exception 'The exact mandatory in-app delivery must commit with the prompt.' using errcode='CCA04';
  end if;

  -- Previous API releases retain the original receipt and omit correlation from the write context.
  if not exists (
    select from audit_logs a
    where (a.organization_id,a.legal_entity_id,a.user_id,a.active_role,a.source)=
      (new.organization_id,new.legal_entity_id,new.actor_id::text,new.active_role,'Web')
      and (a.module,a.action,a.entity_type,a.entity_id,a.operation_id)=
        ('Commercial Approval','Send Commercial Approval Prompt','CommercialApprovalPrompt',new.id::text,new.operation_id)
      and length(a.correlation_id)>0
      and (not (ctx ? 'correlationId') or a.correlation_id=ctx->>'correlationId')
      and a.old_value is null
      and a.new_value=commercial_approval_prompt_audit(new,ctx ? 'correlationId')
  ) then
    raise exception 'Commercial approval prompt and sanitized audit must commit together.' using errcode='CCA04';
  end if;
  return null;
end $$;

create constraint trigger complete_commercial_approval_prompt_audit after insert on commercial_approval_prompts
deferrable initially deferred for each row execute function require_commercial_approval_prompt_audit();
