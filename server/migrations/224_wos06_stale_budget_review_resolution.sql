-- Preserve final decisions when a later source revision permanently prevents application.
create table budget_review_resolutions (
  draft_id uuid primary key references budget_approval_drafts(id),
  id uuid not null unique,
  actor_id uuid not null references users(id),
  active_role text not null,
  request_id uuid not null,
  approval_sequence integer not null check(approval_sequence between 1 and 10),
  observed_pins jsonb not null,
  reason text not null check(length(btrim(reason)) between 3 and 1000),
  operation_id text not null,
  created_at timestamptz not null default clock_timestamp(),
  unique(actor_id,request_id)
);
create trigger immutable_budget_review_resolutions before update or delete on budget_review_resolutions
  for each row execute function reject_commercial_draft_rewrite();

create function budget_review_resolution_pins(p budget_approval_policies,d budget_approval_drafts)
returns jsonb language sql stable set search_path=pg_catalog,public,pg_temp as $$
  select jsonb_build_object('amendmentSequence',coalesce(a.sequence,0),
    'lifecycleSequence',l.sequence,'contractVersion',c.latest_version)
  from commercial_contracts c
  join lateral (
    select e.contract_id from commercial_engagements e
    where p.entity_type='Engagement' and (e.organization_id,e.legal_entity_id,e.id)=(p.organization_id,p.legal_entity_id,p.entity_id)
      and e.origin is distinct from 'legacy-neutral'
    union all
    select b.contract_id from commercial_project_bindings b
    where p.entity_type='Project' and (b.organization_id,b.legal_entity_id,b.project_id)=(p.organization_id,p.legal_entity_id,p.entity_id)
      and b.origin is distinct from 'legacy-neutral'
  ) source on source.contract_id=c.id
  join lateral (
    select sequence from commercial_lifecycle_events
    where (organization_id,legal_entity_id,entity_type,entity_id)=(p.organization_id,p.legal_entity_id,p.entity_type,p.entity_id)
    order by sequence desc limit 1
  ) l on true
  left join lateral (
    select sequence from commercial_amendments
    where (organization_id,legal_entity_id,entity_type,entity_id)=(p.organization_id,p.legal_entity_id,p.entity_type,p.entity_id)
    order by sequence desc limit 1
  ) a on true
  where (c.organization_id,c.legal_entity_id)=(p.organization_id,p.legal_entity_id)
    and jsonb_typeof(d.command->'expectedSequence')='number'
    and jsonb_typeof(d.command->'expectedLifecycleSequence')='number'
    and jsonb_typeof(d.command->'expectedContractVersion')='number'
    and (to_jsonb(coalesce(a.sequence,0))>d.command->'expectedSequence'
      or to_jsonb(l.sequence)>d.command->'expectedLifecycleSequence'
      or to_jsonb(c.latest_version)>d.command->'expectedContractVersion')
$$;

create function budget_review_resolution_actor_valid(p budget_approval_policies,d budget_approval_drafts,actor uuid,held_role text)
returns boolean language sql stable set search_path=pg_catalog,public,pg_temp as $$
  select p.entity_type in ('Engagement','Project') and actor not in (d.proposer_id,d.owner_id)
    and budget_approval_actor_valid(p.organization_id,p.legal_entity_id,actor,held_role,
      array['commercial.contracts.view','notifications.view','approvals.view','commercial.budget_approvals.decide'])
    and exists(select from users u left join users proposer on proposer.id=d.proposer_id
      where u.id=actor and (u.employee_record_id is null or
        (u.employee_record_id is distinct from proposer.employee_record_id
          and u.employee_record_id is distinct from d.owner_employee_id
          and u.employee_record_id is distinct from budget_approval_owner(p.organization_id,p.legal_entity_id,p.entity_type,p.entity_id))))
    and exists(select from budget_approval_policies eligible
      where eligible.id in (p.id,budget_approval_current_policy(p.organization_id,p.legal_entity_id,p.entity_type,p.entity_id))
        and eligible.stages @> jsonb_build_array(jsonb_build_object('userId',actor,'role',held_role)))
$$;

create function guard_budget_review_resolution() returns trigger language plpgsql as $$
declare
  d budget_approval_drafts;
  p budget_approval_policies;
  latest budget_approval_transitions;
  pins jsonb;
  ctx jsonb := nullif(current_setting('workos.budget_review_resolution_context',true),'')::jsonb;
begin
  select * into strict d from budget_approval_drafts where id=new.draft_id;
  select * into strict p from budget_approval_policies where id=d.policy_id;
  if not pg_try_advisory_xact_lock(hashtextextended('commercial-lifecycle:'||p.organization_id||':'||p.legal_entity_id,0)) then
    raise exception 'Commercial lifecycle evidence is being checked.' using errcode='40001';
  end if;
  perform lock_commercial_review_write(d.id);
  perform lock_commercial_candidate_identity(p.organization_id,p.legal_entity_id,new.actor_id,new.active_role);
  if (ctx->>'draftId',ctx->>'operationId',ctx->>'actorId',ctx->>'role') is distinct from
       (d.id::text,new.operation_id,new.actor_id::text,new.active_role)
    or budget_review_resolution_actor_valid(p,d,new.actor_id,new.active_role) is not true then
    raise exception 'A current independent named reviewer is required.' using errcode='BAP01';
  end if;
  select * into latest from budget_approval_transitions where draft_id=d.id order by sequence desc limit 1;
  pins:=budget_review_resolution_pins(p,d);
  if latest.outcome is distinct from 'Approved'
    or latest.sequence is distinct from jsonb_array_length(p.stages)
    or latest.sequence is distinct from new.approval_sequence
    or pins is null or pins is distinct from new.observed_pins
    or exists(select from commercial_amendments where budget_approval_id=d.id)
    or exists(select from commercial_review_withdrawals where draft_id=d.id) then
    raise exception 'Resolve only the inspected unapplied approval with superseded pins.' using errcode='BAP04';
  end if;
  return new;
end $$;
create trigger guard_budget_review_resolution before insert on budget_review_resolutions
  for each row execute function guard_budget_review_resolution();

create function validate_budget_review_resolution_audit() returns trigger language plpgsql as $$
declare
  d budget_approval_drafts;
  p budget_approval_policies;
  evidence jsonb;
begin
  select * into strict d from budget_approval_drafts where id=new.draft_id;
  select * into strict p from budget_approval_policies where id=d.policy_id;
  evidence:=jsonb_build_object('sourceType',p.entity_type,'sourceId',p.entity_id,'policyId',p.id,
    'termsWitness',d.witness,'approvalSequence',new.approval_sequence);
  if not exists(select from audit_logs a where (a.organization_id,a.legal_entity_id)=(p.organization_id,p.legal_entity_id)
    and a.user_id=new.actor_id::text and a.active_role=new.active_role and a.source='Web'
    and a.entity_id=d.id::text and a.entity_type='Commercial Review' and a.module='Commercial Approvals'
    and a.action='Resolve Stale Budget Approval' and a.operation_id=new.operation_id
    and a.reason='See the protected review record.'
    and a.old_value=evidence||jsonb_build_object('status','Approved')
    and a.new_value=evidence||jsonb_build_object('status','Superseded','resolutionId',new.id,
      'requestId',new.request_id,'observedPins',new.observed_pins)) then
    raise exception 'Budget review resolution requires matching audit evidence.' using errcode='BAP03';
  end if;
  return null;
end $$;
create constraint trigger validate_budget_review_resolution_audit after insert on budget_review_resolutions
  deferrable initially deferred for each row execute function validate_budget_review_resolution_audit();

create function refuse_resolved_budget_review_application() returns trigger language plpgsql as $$
begin
  if exists(select from budget_review_resolutions where draft_id=new.budget_approval_id) then
    raise exception 'A resolved budget review cannot be applied.' using errcode='BAP04';
  end if;
  return new;
end $$;
create trigger refuse_resolved_budget_review_application before insert on commercial_amendments
  for each row when(new.budget_approval_id is not null) execute function refuse_resolved_budget_review_application();
