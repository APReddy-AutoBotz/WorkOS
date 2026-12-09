create function commercial_risk_assignment_audit_values(
  assignment_id uuid, org text, legal text, assignment_family text
) returns table(old_value jsonb, new_value jsonb)
language sql stable set search_path=pg_catalog,public,pg_temp as $$
  with revisions as not materialized (
    select a.id, a.purchase_order_id as source_id, a.version, a.engagement_ids
    from po_risk_engagement_assignments a
    where assignment_family='purchase_order' and a.organization_id=org and a.legal_entity_id=legal
    union all
    select a.id, a.contract_version_id, a.version, a.engagement_ids
    from retainer_risk_assignments a
    where assignment_family='retainer' and a.organization_id=org and a.legal_entity_id=legal
  )
  select case when prior.id is not null then jsonb_build_object(
      'versionId',prior.id,'sourceId',prior.source_id,'version',prior.version,'engagementIds',prior.engagement_ids
    ) end,
    jsonb_build_object('versionId',saved.id,'sourceId',saved.source_id,'version',saved.version,'engagementIds',saved.engagement_ids)
  from revisions saved
  left join revisions prior on prior.source_id=saved.source_id and prior.version=saved.version-1
  where saved.id=assignment_id and (saved.version=1 or prior.id is not null);
$$;

create function commercial_risk_assignment_has_audit(
  saved jsonb, assignment_family text, action_name text, expected_type text, audit_version text
) returns boolean language sql stable set search_path=pg_catalog,public,pg_temp as $$
  select exists (
    select 1 from audit_logs a
    where a.organization_id=saved->>'organization_id' and a.legal_entity_id=saved->>'legal_entity_id'
      and a.user_id=saved->>'actor_id' and a.active_role=saved->>'active_role'
      and a.operation_id=saved->>'operation_id' and a.entity_id=saved->>'id'
      and a.module='Commercial Notifications' and a.action=action_name
      and case
        when audit_version is null then true
        when audit_version='v1' then a.entity_type=expected_type and a.source='Web'
          and a.correlation_id is not null and length(trim(a.reason)) between 3 and 1000
          and exists (
            select 1 from commercial_risk_assignment_audit_values(
              (saved->>'id')::uuid,saved->>'organization_id',saved->>'legal_entity_id',assignment_family
            ) expected
            where a.old_value is not distinct from expected.old_value and a.new_value=expected.new_value
          )
        else false
      end
  );
$$;

create or replace function require_po_assignment_audit() returns trigger language plpgsql
set search_path=pg_catalog,public,pg_temp as $$
begin
  if not commercial_risk_assignment_has_audit(to_jsonb(new),'purchase_order','Assign PO Risk Engagements',
    'Purchase Order Risk Assignment',nullif(current_setting('workos.commercial_risk_assignment_audit',true),''))
  then
    raise exception 'Assignment audit required.' using errcode='PRA02';
  end if;
  return null;
end $$;

create or replace function require_retainer_assignment_audit() returns trigger language plpgsql
set search_path=pg_catalog,public,pg_temp as $$
begin
  if not commercial_risk_assignment_has_audit(to_jsonb(new),'retainer','Assign Retainer Risk Engagements',
    'Retainer Risk Assignment',nullif(current_setting('workos.commercial_risk_assignment_audit',true),''))
  then
    raise exception 'Assignment audit required.' using errcode='RRA02';
  end if;
  return null;
end $$;
