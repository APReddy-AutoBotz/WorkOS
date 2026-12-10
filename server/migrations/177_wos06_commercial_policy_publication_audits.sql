create function commercial_policy_publication_audit_summary(policy jsonb) returns jsonb
language sql immutable set search_path=pg_catalog,public,pg_temp as $$
 select jsonb_build_object(
   'id', policy->'id', 'sequence', policy->'sequence', 'previousPolicyId', policy->'previous_id',
   'effectiveFrom', policy->'effective_from',
   'stageRoles', (
     select jsonb_agg(entry->'role' order by position)
     from jsonb_array_elements(policy->'definition'->'stages') with ordinality as stages(entry, position)
   ),
   'locale', policy->'definition'->'locale', 'completionInApp', policy->'definition'->'completionInApp'
 ) || jsonb_strip_nulls(jsonb_build_object(
   'evidenceKinds', policy->'definition'->'evidenceKinds',
   'stageDueMinutes', policy->'definition'->'stageDueMinutes',
   'reminderLeadMinutes', policy->'definition'->'reminderLeadMinutes',
   'escalationConfigured', case when policy->'definition' ? 'escalationUserId' then true end,
   'overdueTemplateConfigured', case when policy->'definition' ? 'overdueTemplate' then true end,
   'fullLineReversals', policy->'definition'->'fullLineReversals',
   'namedChargeAdjustments', policy->'definition'->'namedChargeAdjustments'
 ));
$$;

create function commercial_policy_publication_audit_values(
  previous_policy jsonb, published_policy jsonb, legacy_before jsonb, legacy_after jsonb
) returns jsonb language sql immutable set search_path=pg_catalog,public,pg_temp as $$
 select jsonb_build_object(
   'oldValue', case when previous_policy->>'id' is not null then
     coalesce(legacy_before, '{}'::jsonb)
       || jsonb_build_object('policy', commercial_policy_publication_audit_summary(previous_policy))
   end,
   'newValue', legacy_after || jsonb_build_object(
     'policy', commercial_policy_publication_audit_summary(published_policy),
     'changedRules', coalesce((
       select jsonb_agg(rule order by position)
       from unnest(array[
         'stages', 'locale', 'templates', 'completionInApp', 'evidenceKinds', 'stageDueMinutes',
         'reminderLeadMinutes', 'escalationUserId', 'overdueTemplate', 'fullLineReversals', 'namedChargeAdjustments'
       ]) with ordinality as permitted(rule, position)
       where previous_policy->>'id' is not null
         and previous_policy->'definition'->rule is distinct from published_policy->'definition'->rule
     ), '[]'::jsonb)
   )
 );
$$;

create function commercial_policy_publication_audit_matches(
  entry audit_logs, expected_type text, previous_policy jsonb, published_policy jsonb,
  legacy_before jsonb, legacy_after jsonb, legacy_checks_before boolean
) returns boolean language plpgsql stable set search_path=pg_catalog,public,pg_temp as $$
declare
  version text := nullif(current_setting('workos.commercial_policy_publication_audit', true), '');
  expected jsonb;
begin
  if version is null then
    return entry.new_value = legacy_after
      and (not legacy_checks_before or entry.old_value is not distinct from legacy_before);
  end if;
  if version <> 'v1' or entry.entity_type is distinct from expected_type
    or entry.source is distinct from 'Web' or entry.correlation_id is null then
    return false;
  end if;
  expected := commercial_policy_publication_audit_values(
    previous_policy, published_policy, legacy_before, legacy_after
  );
  return entry.old_value is not distinct from nullif(expected->'oldValue', 'null'::jsonb)
    and entry.new_value is not distinct from expected->'newValue';
end $$;

create or replace function verify_commercial_candidate_deadline_audit() returns trigger
language plpgsql set search_path=pg_catalog,public,pg_temp as $$
declare
 prior commercial_candidate_approval_policies;
 previous_duration jsonb;
 expected_after jsonb := jsonb_build_object('approvalEventId',new.id,'instanceId',new.id);
 timed boolean;
 expected_before jsonb;
begin
 select * into prior from commercial_candidate_approval_policies
 where id=new.previous_id and organization_id=new.organization_id and legal_entity_id=new.legal_entity_id
   and candidate_id=new.candidate_id;
 previous_duration := prior.definition->'stageDueMinutes';
 timed := previous_duration is not null or new.definition ? 'stageDueMinutes';
 if not timed and nullif(current_setting('workos.commercial_policy_publication_audit', true), '') is null then
   return null;
 end if;
 if timed then
   expected_after := expected_after || jsonb_build_object('stageDueMinutes',new.definition->'stageDueMinutes');
   if new.previous_id is not null then
     expected_before := jsonb_build_object('approvalEventId',new.previous_id,'stageDueMinutes',previous_duration);
   end if;
 end if;
 if not exists(select 1 from audit_logs a
   where a.organization_id=new.organization_id and a.legal_entity_id=new.legal_entity_id
     and a.user_id=new.actor_id::text and a.active_role=new.active_role and a.module='Commercial Approval'
     and a.action='Configure Candidate Approval' and a.entity_type='CommercialCandidateApproval'
     and a.entity_id=new.id::text and a.operation_id=new.operation_id
     and commercial_policy_publication_audit_matches(
       a, 'CommercialCandidateApproval', to_jsonb(prior), to_jsonb(new), expected_before, expected_after, true
     )) then
   raise exception 'Commercial policy and scoped audit must commit together.' using errcode='CCA04';
 end if;
 return null;
end $$;

create or replace function complete_tm_billing_policy() returns trigger language plpgsql
set search_path=pg_catalog,public,pg_temp as $$
declare
  prior tm_billing_eligibility_policies;
begin
  select * into prior from tm_billing_eligibility_policies
  where id=new.previous_id and organization_id=new.organization_id
    and legal_entity_id=new.legal_entity_id and engagement_id=new.engagement_id;

  if not exists (
    select 1 from audit_logs a
    where a.organization_id=new.organization_id and a.legal_entity_id=new.legal_entity_id
      and a.user_id=new.actor_id::text and a.active_role=new.active_role and a.module='T&M Billing Eligibility'
      and a.action='Configure Policy' and a.entity_id=new.id::text and a.operation_id=new.operation_id
      and commercial_policy_publication_audit_matches(
        a, 'TmBillingPolicy', to_jsonb(prior), to_jsonb(new), null,
        jsonb_build_object('policyId',new.id,'engagementId',new.engagement_id), false
      )
  ) then
    raise exception 'Policy and redacted audit must commit together.' using errcode='TBE04';
  end if;
  return null;
end $$;

create or replace function validate_milestone_billing_policy_audit() returns trigger language plpgsql
set search_path=pg_catalog,public,pg_temp as $$
declare
  prior milestone_billing_policies;
begin
  select * into prior from milestone_billing_policies
  where id=new.previous_id and organization_id=new.organization_id
    and legal_entity_id=new.legal_entity_id and engagement_id=new.engagement_id;

  if not milestone_billing_actor_valid(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role,'manager')
    or not exists (
    select 1 from audit_logs a
    where a.organization_id=new.organization_id and a.legal_entity_id=new.legal_entity_id
      and a.user_id=new.actor_id::text and a.active_role=new.active_role and a.module='Milestone Billing Eligibility'
      and a.action='Configure Policy' and a.entity_id=new.id::text and a.operation_id=new.operation_id
      and commercial_policy_publication_audit_matches(
        a, 'MilestoneBillingPolicy', to_jsonb(prior), to_jsonb(new), null,
        jsonb_build_object('policyId',new.id,'engagementId',new.engagement_id), false
      )
  ) then
    raise exception 'Policy and redacted audit must commit together.' using errcode='MBE04';
  end if;
  return null;
end $$;

create or replace function complete_invoice_batch_policy() returns trigger language plpgsql as $$
declare
 stage jsonb;
 prior invoice_batch_approval_policies;
 previous_duration jsonb;
 expected_before jsonb;
 expected_after jsonb := jsonb_build_object('policyId',new.id,'engagementId',new.engagement_id);
 timed boolean;
begin
 select * into prior from invoice_batch_approval_policies
 where id=new.previous_id and organization_id=new.organization_id
   and legal_entity_id=new.legal_entity_id and engagement_id=new.engagement_id;
 previous_duration := prior.definition->'stageDueMinutes';
 timed := previous_duration is not null or new.definition ? 'stageDueMinutes';
 if timed then
   expected_after := expected_after || jsonb_build_object('stageDueMinutes',new.definition->'stageDueMinutes');
   if new.previous_id is not null then
     expected_before := jsonb_build_object('policyId',new.previous_id,'stageDueMinutes',previous_duration);
   end if;
 end if;
 if not invoice_batch_approval_actor_valid(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role,'manager')
   or not exists(select 1 from audit_logs a
     where a.organization_id=new.organization_id and a.legal_entity_id=new.legal_entity_id
       and a.user_id=new.actor_id::text and a.active_role=new.active_role and a.module='Invoice Batch Approval'
       and a.action='Configure Policy' and a.entity_id=new.id::text and a.operation_id=new.operation_id
       and commercial_policy_publication_audit_matches(
         a, 'InvoiceBatchPolicy', to_jsonb(prior), to_jsonb(new), expected_before, expected_after, timed
       ))
 then raise exception 'Policy authority and redacted audit must commit together.' using errcode='IBA03';end if;
 if exists(select from commercial_engagements e where e.id=new.engagement_id and e.organization_id=new.organization_id and e.legal_entity_id=new.legal_entity_id and e.model='retainer')
 and (not invoice_notice_actor_has(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role,'commercial.retainer_eligibility.issue')
 or exists(select from jsonb_array_elements(new.definition->'stages') s where not invoice_notice_actor_has(new.organization_id,new.legal_entity_id,(s->>'userId')::uuid,s->>'role','commercial.retainer_eligibility.issue')))
 then raise exception 'Retainer authority must persist through commit' using errcode='IBA03';end if;
 if exists(select from commercial_engagements e where e.id=new.engagement_id and e.organization_id=new.organization_id and e.legal_entity_id=new.legal_entity_id and e.model='fixed_fee')
 and (not invoice_notice_actor_has(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role,'commercial.fixed_fee_eligibility.issue')
 or exists(select from jsonb_array_elements(new.definition->'stages') s where not invoice_notice_actor_has(new.organization_id,new.legal_entity_id,(s->>'userId')::uuid,s->>'role','commercial.fixed_fee_eligibility.issue')))
 then raise exception 'Fixed-fee authority must persist through commit' using errcode='IBA03';end if;
 if exists(select from commercial_engagements e where e.id=new.engagement_id and e.organization_id=new.organization_id and e.legal_entity_id=new.legal_entity_id and e.model='managed_service')
 and not exists (
  select from (values ('commercial.service_units.issue'),('commercial.service_periods.issue')) g(permission)
  where invoice_notice_actor_has(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role,g.permission)
  and not exists(select from jsonb_array_elements(new.definition->'stages') s where not invoice_notice_actor_has(new.organization_id,new.legal_entity_id,(s->>'userId')::uuid,s->>'role',g.permission)))
 then raise exception 'Common managed-service source authority must persist through commit' using errcode='IBA03';end if;
 for stage in select v from jsonb_array_elements(new.definition->'stages') v loop if not invoice_batch_approval_actor_valid(new.organization_id,new.legal_entity_id,(stage->>'userId')::uuid,stage->>'role','decider') or (exists(select 1 from commercial_engagements e where e.id=new.engagement_id and e.organization_id=new.organization_id and e.legal_entity_id=new.legal_entity_id and e.model='milestone') and not milestone_billing_actor_valid(new.organization_id,new.legal_entity_id,(stage->>'userId')::uuid,stage->>'role','viewer')) then raise exception 'Every named stage must retain authority through commit.' using errcode='IBA03';end if;end loop;
 if exists(select 1 from commercial_engagements e where e.id=new.engagement_id and e.organization_id=new.organization_id and e.legal_entity_id=new.legal_entity_id and e.model='milestone') and not milestone_billing_actor_valid(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role,'viewer') then raise exception 'Milestone authority must persist through commit.' using errcode='IBA03';end if;return null;
end $$;
