create function commercial_rate_adoption_audit_value(
  adoption commercial_rate_adoptions, source commercial_rate_candidates
) returns jsonb language sql immutable set search_path=pg_catalog,public,pg_temp as $$
  select jsonb_build_object(
    'adoptionId', adoption.id, 'candidateId', adoption.candidate_id, 'approvalId', adoption.approval_id,
    'candidateKind', source.kind, 'candidateVersion', source.sequence,
    'effectiveFrom', source.effective_from, 'effectiveTo', source.effective_to,
    'ownerEventId', adoption.owner_event_id, 'policyId', adoption.policy_id,
    'finalTransitionId', adoption.final_transition_id
  );
$$;

create function commercial_tm_valuation_audit_value(
  valuation commercial_tm_valuations, policy commercial_tm_policy_versions
) returns jsonb language sql immutable set search_path=pg_catalog,public,pg_temp as $$
  select jsonb_build_object(
    'valuationId', valuation.id, 'submissionId', valuation.submission_id, 'entryId', valuation.entry_id,
    'decisionId', valuation.decision_id, 'engagementId', valuation.engagement_id,
    'policyId', policy.id, 'policyVersion', policy.sequence, 'policyEffectiveFrom', policy.effective_from,
    'workDate', valuation.source_evidence->'workDate',
    'billingAdoptionId', valuation.billing_adoption_id, 'hasCostSource', valuation.cost_adoption_id is not null
  );
$$;

create function commercial_source_lineage_audit_matches(
  entry audit_logs, version text, expected_type text, expected jsonb
) returns boolean language sql immutable set search_path=pg_catalog,public,pg_temp as $$
  select case
    when version is null then entry.new_value = expected
    when version = 'v1' then entry.entity_type = expected_type and entry.source = 'Web'
      and entry.correlation_id is not null and entry.old_value is null and entry.new_value = expected
    else false
  end;
$$;

create or replace function complete_commercial_rate_adoption() returns trigger language plpgsql
set search_path=pg_catalog,public,pg_temp as $$
declare
  version text := nullif(current_setting('workos.commercial_source_lineage_audit', true), '');
  expected jsonb;
begin
  if version is null then
    expected := jsonb_build_object('adoptionId',new.id,'candidateId',new.candidate_id,'approvalId',new.approval_id);
  else
    select commercial_rate_adoption_audit_value(new, source) into expected
    from commercial_rate_candidates source
    where source.id=new.candidate_id and source.organization_id=new.organization_id and source.legal_entity_id=new.legal_entity_id;
  end if;

  if not exists (
    select 1 from audit_logs a
    where a.organization_id=new.organization_id and a.legal_entity_id=new.legal_entity_id
      and a.user_id=new.actor_id::text and a.active_role=new.active_role
      and a.module='Commercial Rate Adoption' and a.action='Adopt Approved Source'
      and a.entity_id=new.id::text and a.operation_id=new.operation_id
      and commercial_source_lineage_audit_matches(a,version,'CommercialRateAdoption',expected)
  ) then
    raise exception 'Adoption and redacted audit must commit together.' using errcode='CRA02';
  end if;
  return null;
end $$;

create or replace function complete_commercial_tm_append() returns trigger language plpgsql
set search_path=pg_catalog,public,pg_temp as $$
declare
  expected jsonb;
  action_name text;
  version text;
begin
  if tg_table_name='commercial_tm_policy_versions' then
    expected := jsonb_build_object('policyId',new.id,'engagementId',new.engagement_id);
    action_name := 'Configure Policy';
  else
    action_name := 'Calculate Work';
    version := nullif(current_setting('workos.commercial_source_lineage_audit', true), '');
    if version is null then
      expected := jsonb_build_object('valuationId',new.id,'submissionId',new.submission_id,'entryId',new.entry_id);
    else
      select commercial_tm_valuation_audit_value(new, p) into expected
      from commercial_tm_policy_versions p
      where p.id=new.policy_id and p.organization_id=new.organization_id and p.legal_entity_id=new.legal_entity_id;
    end if;
  end if;

  if not exists (
    select 1 from audit_logs a
    where a.organization_id=new.organization_id and a.legal_entity_id=new.legal_entity_id
      and a.user_id=new.actor_id::text and a.active_role=new.active_role
      and a.module='T&M Valuation' and a.action=action_name
      and a.entity_id=new.id::text and a.operation_id=new.operation_id
      and commercial_source_lineage_audit_matches(a,version,'TMValuation',expected)
  ) then
    raise exception 'Protected valuation and redacted audit must commit together.' using errcode='CTM03';
  end if;
  return null;
end $$;
