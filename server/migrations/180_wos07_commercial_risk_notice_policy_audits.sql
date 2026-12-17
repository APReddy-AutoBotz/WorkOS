create function commercial_risk_notice_policy_audit_values(
  policy_id uuid, org text, legal text, policy_family text
) returns table(old_value jsonb, new_value jsonb)
language sql stable set search_path=pg_catalog,public,pg_temp as $$
  with revisions as not materialized (
    select p.id, p.engagement_id as source_id, p.version, to_jsonb(p) as policy
    from fixed_fee_risk_notice_policies p
    where policy_family='engagement' and p.organization_id=org and p.legal_entity_id=legal
    union all
    select p.id, p.purchase_order_id, p.version, to_jsonb(p)
    from po_risk_notice_policies p
    where policy_family='purchase_order' and p.organization_id=org and p.legal_entity_id=legal
    union all
    select p.id, p.version_id, p.version, to_jsonb(p)
    from retainer_risk_notice_policies p
    where policy_family='retainer' and p.organization_id=org and p.legal_entity_id=legal
  )
  select case when prior.id is not null then jsonb_build_object(
      'policyId',prior.id,'sourceId',prior.source_id,'version',prior.version,
      'effectiveFrom',prior.policy->'effective_from','locale',prior.policy->'locale'
    ) end,
    jsonb_build_object(
      'policyId',published.id,'sourceId',published.source_id,'version',published.version,
      'effectiveFrom',published.policy->'effective_from','locale',published.policy->'locale',
      'managerChanged', (published.policy->'manager_id', published.policy->'manager_role') is distinct from
        (prior.policy->'manager_id', prior.policy->'manager_role'),
      'financeChanged', (published.policy->'finance_id', published.policy->'finance_role') is distinct from
        (prior.policy->'finance_id', prior.policy->'finance_role'),
      'templateChanged', (published.policy->'locale', published.policy->'title', published.policy->'body') is distinct from
        (prior.policy->'locale', prior.policy->'title', prior.policy->'body')
    )
  from revisions published
  left join revisions prior on prior.source_id=published.source_id and prior.version=published.version-1
  where published.id=policy_id and (published.version=1 or prior.id is not null);
$$;

create function commercial_risk_notice_policy_has_audit(
  published jsonb, policy_family text, action_name text, expected_type text, version text
) returns boolean language sql stable set search_path=pg_catalog,public,pg_temp as $$
  select exists (
    select 1 from audit_logs a
    where a.organization_id=published->>'organization_id' and a.legal_entity_id=published->>'legal_entity_id'
      and a.user_id=published->>'actor_id' and a.active_role=published->>'active_role'
      and a.operation_id=published->>'operation_id' and a.entity_id=published->>'id'
      and a.module='Commercial Notifications' and a.action=action_name
      and case
        when version is null then true
        when version='v1' then a.entity_type=expected_type and a.source='Web'
          and a.correlation_id is not null and length(trim(a.reason)) between 3 and 1000
          and exists (
            select 1 from commercial_risk_notice_policy_audit_values(
              (published->>'id')::uuid,published->>'organization_id',published->>'legal_entity_id',policy_family
            ) expected
            where a.old_value is not distinct from expected.old_value and a.new_value=expected.new_value
          )
        else false
      end
  );
$$;

create function require_engagement_risk_policy_audit() returns trigger language plpgsql
set search_path=pg_catalog,public,pg_temp as $$
declare
  version text := nullif(current_setting('workos.commercial_risk_notice_policy_audit', true),'');
  engagement_model text;
begin
  -- The previous application used its own transactional audit before this trigger existed.
  if version is null then return null; end if;
  select model into engagement_model from commercial_engagements
    where id=new.engagement_id and organization_id=new.organization_id and legal_entity_id=new.legal_entity_id;
  if not commercial_risk_notice_policy_has_audit(to_jsonb(new),'engagement',
    case engagement_model when 'fixed_fee' then 'Configure Fixed Fee Risk Notices'
      when 'managed_service' then 'Configure Managed Margin Notices' end,
    case engagement_model when 'fixed_fee' then 'Fixed Fee Risk Policy'
      when 'managed_service' then 'Managed Margin Risk Policy' end,version)
  then
    raise exception 'Policy audit required.' using errcode='FRN02';
  end if;
  return null;
end $$;

create constraint trigger engagement_notice_policy_audit after insert on fixed_fee_risk_notice_policies
  deferrable initially deferred for each row execute function require_engagement_risk_policy_audit();

create or replace function require_po_risk_policy_audit() returns trigger language plpgsql
set search_path=pg_catalog,public,pg_temp as $$
begin
  if not commercial_risk_notice_policy_has_audit(to_jsonb(new),'purchase_order','Configure Purchase Order Risk Notices',
    'Purchase Order Risk Policy',nullif(current_setting('workos.commercial_risk_notice_policy_audit', true),''))
  then
    raise exception 'Policy audit required.' using errcode='PRN02';
  end if;
  return null;
end $$;

create or replace function require_retainer_risk_policy_audit() returns trigger language plpgsql
set search_path=pg_catalog,public,pg_temp as $$
begin
  if not commercial_risk_notice_policy_has_audit(to_jsonb(new),'retainer','Configure Retainer Risk Notices',
    'Retainer Risk Policy',nullif(current_setting('workos.commercial_risk_notice_policy_audit', true),''))
  then
    raise exception 'Policy audit required.' using errcode='RRN02';
  end if;
  return null;
end $$;
