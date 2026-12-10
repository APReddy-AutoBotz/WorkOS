-- Add forward corrections to the milestone earned-management ledger without rewriting prior receipts.
alter table commercial_milestone_earned_requests
  add column correction_kind text,
  add column corrects_id uuid references commercial_milestone_earned_decisions(id),
  add constraint milestone_earned_request_correction check (
    (correction_kind is null and corrects_id is null)
    or (correction_kind is not null and correction_kind in ('reverse','replace') and corrects_id is not null));

alter table commercial_milestone_earned_decisions
  add column correction_kind text,
  add column corrects_id uuid references commercial_milestone_earned_decisions(id),
  add constraint milestone_earned_decision_correction check (
    (correction_kind is null and corrects_id is null)
    or (correction_kind is not null and correction_kind in ('reverse','replace') and corrects_id is not null));

drop index one_milestone_earned_approval;
create unique index one_milestone_earned_approval on commercial_milestone_earned_decisions(organization_id,legal_entity_id,milestone_id)
  where decision='Approved' and corrects_id is null;
create unique index one_milestone_earned_successor on commercial_milestone_earned_decisions(corrects_id)
  where decision='Approved' and corrects_id is not null;
create index milestone_earned_approved_by_engagement on commercial_milestone_earned_decisions(organization_id,legal_entity_id,engagement_id,milestone_id)
  where decision='Approved';

create view commercial_milestone_earned_heads as
  select d.* from commercial_milestone_earned_decisions d
  where d.decision='Approved' and not exists (
    select from commercial_milestone_earned_decisions successor
    where successor.corrects_id=d.id and successor.decision='Approved');

-- A replacement revalidates current terms. A reversal uses the source already
-- retained by its target, even if the original engagement has since closed.
create function milestone_earned_review_source(org text,legal text,eng text,mile text,on_day date,kind text,prior_id uuid)
returns jsonb language plpgsql stable set search_path=pg_catalog,public,pg_temp as $$
declare
  head commercial_milestone_earned_decisions;
begin
  select * into head from commercial_milestone_earned_heads h
  where (h.organization_id,h.legal_entity_id,h.engagement_id,h.milestone_id)=(org,legal,eng,mile);
  if head.id is distinct from prior_id or (kind='reverse' and head.correction_kind='reverse') then
    return null;
  end if;
  if kind='reverse' then
    return (select source from commercial_milestone_earned_requests where id=head.source_id);
  end if;
  return milestone_earned_source(org,legal,eng,mile,on_day);
end $$;

create or replace function guard_milestone_earned() returns trigger language plpgsql
set search_path=pg_catalog,public,pg_temp as $$
declare
  policy commercial_milestone_earned_policies;
  prior commercial_milestone_earned_policies;
  acceptance commercial_milestone_earned_requests;
  worker text;
  reviewer_worker text;
  on_day date := (clock_timestamp() at time zone 'UTC')::date;
  outcome jsonb;
  rate_offer jsonb;
  fx jsonb;
  target text;
  factor numeric := 1;
  amount numeric;
begin
  perform pg_advisory_xact_lock(hashtextextended('milestone-earned:'||new.engagement_id,0));
  if tg_table_name='commercial_milestone_earned_decisions' then
    perform pg_advisory_xact_lock_shared(hashtext('organization-profile:'||new.organization_id));
  end if;
  perform lock_commercial_candidate_identity(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role);
  if milestone_earned_actor(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role,
    case when tg_table_name='commercial_milestone_earned_decisions' then 'decide' else 'prepare' end) is not true
  then raise exception 'Current milestone earned-management authority is required.' using errcode='MEV01';end if;

  if tg_table_name='commercial_milestone_earned_policies' then
    select * into prior from commercial_milestone_earned_policies where
      (organization_id,legal_entity_id,engagement_id)=(new.organization_id,new.legal_entity_id,new.engagement_id)
      order by sequence desc limit 1;
    if new.effective_on<on_day or new.effective_on<prior.effective_on or new.previous_id is distinct from prior.id
      or not exists(select from commercial_engagements e where (e.organization_id,e.legal_entity_id,e.id)=(new.organization_id,new.legal_entity_id,new.engagement_id)
        and e.model='milestone' and e.origin='manual')
    then raise exception 'A prospective scoped policy and current revision are required.' using errcode='MEV02';end if;
    if new.mode<>'disabled' then
      perform lock_commercial_candidate_identity(new.organization_id,new.legal_entity_id,new.reviewer_id,new.reviewer_role);
      if milestone_earned_actor(new.organization_id,new.legal_entity_id,new.reviewer_id,new.reviewer_role,'decide') is not true
        or milestone_earned_worker(new.organization_id,new.legal_entity_id,new.reviewer_id) is null
      then raise exception 'The named reviewer needs active scoped decision authority.' using errcode='MEV01';end if;
    end if;
    new.sequence:=coalesce(prior.sequence,0)+1;
    return new;
  end if;

  worker:=milestone_earned_worker(new.organization_id,new.legal_entity_id,new.actor_id);
  if worker is null then raise exception 'An active scoped worker is required.' using errcode='MEV01';end if;
  perform id from employees where id=worker for share;

  if tg_table_name='commercial_milestone_earned_requests' then
    select * into policy from commercial_milestone_earned_policies where
      (organization_id,legal_entity_id,engagement_id,id)=(new.organization_id,new.legal_entity_id,new.engagement_id,new.policy_id);
    outcome:=milestone_earned_review_source(new.organization_id,new.legal_entity_id,new.engagement_id,new.milestone_id,
      on_day,new.correction_kind,new.corrects_id);
    if policy.id is null or policy.mode='disabled' or policy.evidence_kind<>new.evidence_kind or outcome is null
      or policy.id is distinct from milestone_earned_effective(new.organization_id,new.legal_entity_id,new.engagement_id,on_day)

      or exists(select from commercial_milestone_earned_requests q where
        (q.organization_id,q.legal_entity_id,q.milestone_id,q.policy_id)=(new.organization_id,new.legal_entity_id,new.milestone_id,policy.id)
        and not exists(select from commercial_milestone_earned_decisions d where d.source_id=q.id))
    then raise exception 'The milestone, policy or pending acceptance is unavailable.' using errcode='MEV02';end if;
    perform lock_commercial_candidate_identity(new.organization_id,new.legal_entity_id,policy.reviewer_id,policy.reviewer_role);
    reviewer_worker:=milestone_earned_worker(new.organization_id,new.legal_entity_id,policy.reviewer_id);
    if new.actor_id=policy.reviewer_id or reviewer_worker is null or worker=reviewer_worker
      or milestone_earned_actor(new.organization_id,new.legal_entity_id,policy.reviewer_id,policy.reviewer_role,'decide') is not true
    then raise exception 'An independent current reviewer is required.' using errcode='MEV01';end if;
    new.source:=outcome;
    perform id from employees where id=reviewer_worker for share;
    new.requester_worker_id:=worker;
    new.requester_generation:=invoice_reviewer_generation(new.actor_id);
    new.reviewer_worker_id:=reviewer_worker;
    new.reviewer_generation:=invoice_reviewer_generation(policy.reviewer_id);
    return new;
  end if;

  select * into acceptance from commercial_milestone_earned_requests where
    (organization_id,legal_entity_id,engagement_id,id)=(new.organization_id,new.legal_entity_id,new.engagement_id,new.source_id);
  select * into policy from commercial_milestone_earned_policies where id=acceptance.policy_id;
  if acceptance.id is null then raise exception 'The scoped acceptance is unavailable.' using errcode='MEV02';end if;
  if policy.reviewer_id is distinct from new.actor_id or policy.reviewer_role is distinct from new.active_role
    or acceptance.actor_id=new.actor_id or acceptance.requester_worker_id=worker
  then raise exception 'The assigned independent reviewer is required.' using errcode='MEV01';end if;
  new.milestone_id:=acceptance.milestone_id;
  new.correction_kind:=acceptance.correction_kind;
  new.corrects_id:=acceptance.corrects_id;
  new.reviewer_worker_id:=worker;
  new.accepted_on:=null;
  new.rate_id:=null;
  new.result:=null;
  if new.decision='Rejected' then return new;end if;

  perform lock_commercial_candidate_identity(new.organization_id,new.legal_entity_id,acceptance.actor_id,acceptance.active_role);
  outcome:=milestone_earned_review_source(new.organization_id,new.legal_entity_id,new.engagement_id,new.milestone_id,
    on_day,new.correction_kind,new.corrects_id);
  if policy.mode='disabled' or policy.id is distinct from milestone_earned_effective(new.organization_id,new.legal_entity_id,new.engagement_id,on_day)
    or outcome is distinct from acceptance.source
    or milestone_earned_actor(new.organization_id,new.legal_entity_id,acceptance.actor_id,acceptance.active_role,'prepare') is not true
    or milestone_earned_worker(new.organization_id,new.legal_entity_id,acceptance.actor_id) is distinct from acceptance.requester_worker_id
    or invoice_reviewer_generation(acceptance.actor_id) is distinct from acceptance.requester_generation
    or worker is distinct from acceptance.reviewer_worker_id
    or invoice_reviewer_generation(new.actor_id) is distinct from acceptance.reviewer_generation
  then raise exception 'The current policy, evidence or preparer changed.' using errcode='MEV02';end if;

  perform assert_tm_financial_period(new.organization_id,new.legal_entity_id,on_day);
  if new.correction_kind='reverse' then
    select result->>'currency' into target from commercial_milestone_earned_decisions where id=new.corrects_id;
    amount:=0;
  else
    target:=outcome->>'currency';
    amount:=(outcome->>'amount')::numeric;
  end if;
  if new.correction_kind is distinct from 'reverse' and policy.mode='base' then
    rate_offer:=commercial_base_rate_offer(new.organization_id,new.legal_entity_id,target,on_day);
    if rate_offer is null or (target is distinct from rate_offer->>'baseCurrency' and rate_offer->'rate'='null'::jsonb)
    then raise exception 'The acceptance date requires an exact configured rate.' using errcode='MEV02';end if;
    target:=rate_offer->>'baseCurrency';
    if rate_offer->'rate'<>'null'::jsonb then
      fx:=rate_offer->'rate';
      new.rate_id:=(fx->>'id')::uuid;
      factor:=(fx->>'rate')::numeric;
    end if;
  end if;
  new.accepted_on:=on_day;
  new.result:=jsonb_build_object('version','milestone-earned/1','currency',target,'amount',commercial_tm_fixed(amount*factor,policy.precision,policy.rounding),
    'policyId',policy.id,'precision',policy.precision,'rounding',policy.rounding,'fx',fx);
  return new;
end $$;

create or replace function require_milestone_earned_audit() returns trigger language plpgsql
set search_path=pg_catalog,public,pg_temp as $$
declare action_name text; previous uuid; expected jsonb;
begin
  expected:=jsonb_build_object('id',new.id,'engagementId',new.engagement_id);
  case tg_table_name
    when 'commercial_milestone_earned_policies' then
      action_name:='Publish Milestone Earned Policy'; previous:=new.previous_id;
      expected:=expected||jsonb_build_object('sequence',new.sequence,'effectiveOn',new.effective_on,'mode',new.mode);
    when 'commercial_milestone_earned_requests' then
      action_name:='Submit Milestone Acceptance'; previous:=new.corrects_id;
      expected:=expected||jsonb_build_object('policyId',new.policy_id,'milestoneId',new.milestone_id);
      if new.corrects_id is not null then
        expected:=expected||jsonb_build_object('correctionKind',new.correction_kind,'correctsId',new.corrects_id);
      end if;
    else
      action_name:='Decide Milestone Acceptance'; previous:=new.source_id;
      expected:=expected||jsonb_build_object('milestoneId',new.milestone_id,'decision',new.decision,'acceptedOn',new.accepted_on,'rateId',new.rate_id);
      if new.corrects_id is not null then
        expected:=expected||jsonb_build_object('correctionKind',new.correction_kind,'correctsId',new.corrects_id);
      end if;
  end case;
  if not exists(select from audit_logs a where
    (a.organization_id,a.legal_entity_id,a.user_id,a.active_role,a.operation_id,a.entity_id,a.source)
    =(new.organization_id,new.legal_entity_id,new.actor_id::text,new.active_role,new.operation_id,new.id::text,'Web')
    and (a.module,a.entity_type,a.action)=('Commercial Drafting','Milestone Earned Management',action_name)
    and a.old_value is not distinct from case when previous is not null then jsonb_build_object('id',previous) end
    and a.new_value=expected)
  then raise exception 'Milestone earned-management requires exact audit evidence.' using errcode='MEV03';end if;
  return null;
end $$;
