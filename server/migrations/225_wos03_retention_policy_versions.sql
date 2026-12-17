create function retention_rules_valid(rules jsonb)
returns boolean language sql immutable as $$
  select jsonb_typeof(rules)='object'
    and rules ?& array['work','audit','integrations','notifications','exports']
    and rules - array['work','audit','integrations','notifications','exports']='{}'::jsonb
    and not exists (
      select from jsonb_each(case when jsonb_typeof(rules)='object' then rules else '{}'::jsonb end) as rule(category,value)
      where (
        jsonb_typeof(rule.value)='object'
        and rule.value ?& array['days','holdReference']
        and rule.value - array['days','holdReference']='{}'::jsonb
        and case jsonb_typeof(rule.value->'days')
          when 'null' then true
          when 'number' then (rule.value->>'days')::numeric between 1 and 365000
            and trunc((rule.value->>'days')::numeric)=(rule.value->>'days')::numeric
          else false end
        and case jsonb_typeof(rule.value->'holdReference')
          when 'null' then true
          when 'string' then length(btrim(rule.value->>'holdReference')) between 1 and 160
          else false end
      ) is not true)
$$;

create table retention_policy_versions (
  id uuid primary key default gen_random_uuid(),
  organization_id text references organizations(id),
  legal_entity_id text references legal_entities(id),
  revision integer not null check(revision > 0),
  actor_id uuid not null references users(id),
  active_role text not null,
  request_id uuid not null,
  operation_id text not null,
  reason text not null check(length(btrim(reason)) between 3 and 1000),
  rules jsonb not null check(retention_rules_valid(rules) is true),
  created_at timestamptz not null default clock_timestamp(),
  check ((organization_id is null) = (legal_entity_id is null)),
  unique nulls not distinct (organization_id,legal_entity_id,revision),
  unique nulls not distinct (organization_id,legal_entity_id,actor_id,request_id)
);
create trigger immutable_retention_policy_versions before update or delete on retention_policy_versions
  for each row execute function prevent_audit_log_mutation();

insert into permission_definitions(permission_key,module,label,description,protected) values
  ('retention.manage','Admin','Manage legal entity retention','Record policy and holds for an authorized legal entity.',false),
  ('retention.deployment.manage','Admin','Manage deployment retention','Record buyer-wide defaults and holds in the active Admin role.',true);
insert into role_permissions(role_name,permission_key,enabled) values
  ('Admin','retention.manage',true),('Admin','retention.deployment.manage',true);

create function retention_policy_actor_valid(org text,legal text,actor uuid,held_role text)
returns boolean language sql stable set search_path=pg_catalog,public,pg_temp as $$
  select case when org is null and legal is null then held_role='Admin'
    and exists(select from users u join user_roles ur on ur.user_id=u.id join roles r on r.id=ur.role_id
      where u.id=actor and u.status='Active' and r.name=held_role)
    and (exists(select from role_permissions where role_name=held_role and permission_key='retention.deployment.manage' and enabled)
      or exists(select from user_permission_grants where user_id=actor and permission_key='retention.deployment.manage'))
  else exists(select from legal_entities le join organizations o on o.id=le.organization_id
      where le.id=legal and le.organization_id=org and o.status='Active')
    and budget_approval_actor_valid(org,legal,actor,held_role,array['retention.manage'])
  end
$$;

create function lock_retention_policy(org text,legal text)
returns void language sql volatile as $$
  select pg_advisory_xact_lock(hashtextextended('retention-policy:'||jsonb_build_array(org,legal)::text,0))
$$;

create function guard_retention_policy_append() returns trigger language plpgsql as $$
declare
  ctx jsonb := nullif(current_setting('workos.retention_policy_context',true),'')::jsonb;
  prior integer;
begin
  perform lock_retention_policy(new.organization_id,new.legal_entity_id);
  perform lock_commercial_candidate_identity(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role);
  if (ctx->>'organizationId',ctx->>'legalEntityId',ctx->>'actorId',ctx->>'role',ctx->>'operationId') is distinct from
      (new.organization_id,new.legal_entity_id,new.actor_id::text,new.active_role,new.operation_id)
    or retention_policy_actor_valid(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role) is not true then
    raise exception 'A current authorized retention policy operator is required.' using errcode='RTP01';
  end if;
  select revision into prior from retention_policy_versions
    where organization_id is not distinct from new.organization_id and legal_entity_id is not distinct from new.legal_entity_id
    order by revision desc limit 1;
  if new.revision<>coalesce(prior,0)+1 then
    raise exception 'Retention policies must be appended in revision order.' using errcode='RTP02';
  end if;
  return new;
end $$;
create trigger guard_retention_policy_append before insert on retention_policy_versions
  for each row execute function guard_retention_policy_append();

create function verify_retention_policy_audit() returns trigger language plpgsql as $$
declare
  before_state jsonb;
  after_state jsonb := jsonb_build_object('revision',new.revision,'rules',new.rules);
begin
  select jsonb_build_object('revision',p.revision,'rules',p.rules) into before_state from retention_policy_versions p
    where p.organization_id is not distinct from new.organization_id and p.legal_entity_id is not distinct from new.legal_entity_id
      and p.revision=new.revision-1;
  if not exists(select from audit_logs a where a.organization_id is not distinct from new.organization_id
    and a.legal_entity_id is not distinct from new.legal_entity_id and a.user_id=new.actor_id::text and a.active_role=new.active_role
    and a.operation_id=new.operation_id and a.source='Web' and a.module='Retention Policy' and a.action='Publish Retention Policy'
    and a.entity_type='Retention Policy' and a.entity_id=new.id::text and a.reason=new.reason
    and a.old_value is not distinct from before_state and a.new_value=after_state) then
    raise exception 'Matching retention policy audit evidence is required.' using errcode='RTP03';
  end if;
  return null;
end $$;
create constraint trigger verify_retention_policy_audit after insert on retention_policy_versions
  deferrable initially deferred for each row execute function verify_retention_policy_audit();
