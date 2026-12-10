-- WOS-COM-011: milestone earned-management acceptance is governed independently.
insert into permission_definitions(permission_key,module,label,description,protected) values
  ('commercial.milestone_earned.view','Commercial','View milestone earned value','Inspect scoped milestone earned-management policies, acceptance evidence and valuations.',false),
  ('commercial.milestone_earned.decide','Commercial','Decide milestone earned value','Independently review milestone acceptance and retain the governed management valuation.',false);

create function milestone_earned_actor(org text,legal text,who uuid,held_role text,kind text) returns boolean
language sql stable set search_path=pg_catalog,public,pg_temp as $$
  select kind in ('read','prepare','decide') and not exists (
    select from unnest(array['commercial.contracts.view','commercial.milestone_earned.view'] ||
      case kind when 'prepare' then array['commercial.contracts.manage']
        when 'decide' then array['commercial.milestone_earned.decide'] else array[]::text[] end) p(key)
    where invoice_notice_actor_has(org,legal,who,held_role,p.key) is not true
  );
$$;

create function milestone_earned_worker(org text,legal text,who uuid) returns text
language sql stable set search_path=pg_catalog,public,pg_temp as $$
  select w.id from users u join employees w on w.id=u.employee_record_id
  where u.id=who and u.status='Active' and w.status='Active' and (w.organization_id,w.legal_entity_id)=(org,legal);
$$;

create function milestone_earned_source(org text,legal text,eng text,mile text,on_day date) returns jsonb
language sql stable set search_path=pg_catalog,public,pg_temp as $$
  select jsonb_build_object('milestoneId',m.id,'name',m.name,'dueOn',m.due_on,'currency',m.currency,'amount',trim_scale(m.amount)::text,
    'contractVersionId',cv.id,'engagementLifecycleId',el.id,'contractLifecycleId',cl.id)
  from commercial_milestones m
  join commercial_engagements e on (e.organization_id,e.legal_entity_id,e.id)=(m.organization_id,m.legal_entity_id,m.engagement_id)
  join lateral (select l.* from commercial_lifecycle_events l where
    (l.organization_id,l.legal_entity_id,l.entity_type,l.entity_id)=(org,legal,'Engagement',eng)
    and l.effective_on<=on_day order by l.sequence desc limit 1) el on el.state='Active'
  join lateral (select l.* from commercial_lifecycle_events l where
    (l.organization_id,l.legal_entity_id,l.entity_type,l.entity_id)=(org,legal,'Contract',e.contract_id)
    and l.effective_on<=on_day order by l.sequence desc limit 1) cl on cl.state='Active'
  join commercial_contract_versions cv on (cv.organization_id,cv.legal_entity_id,cv.contract_id,cv.id)=
    (org,legal,e.contract_id,el.contract_version_id) and cv.id=cl.contract_version_id
  where (m.organization_id,m.legal_entity_id,m.engagement_id,m.id)=(org,legal,eng,mile)
    and e.origin='manual' and e.model='milestone' and cv.model='milestone'
    and m.currency=e.currency and m.currency=cv.currency and m.due_on between cv.starts_on and cv.ends_on
    and m.due_on between e.starts_on and e.ends_on;
$$;

create table commercial_milestone_earned_policies (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null, legal_entity_id text not null, engagement_id text not null,
  sequence int not null check(sequence>0), previous_id uuid references commercial_milestone_earned_policies(id),
  effective_on date not null check(isfinite(effective_on)),
  mode text not null check(mode in ('disabled','native','base')),
  evidence_kind text check(evidence_kind in ('internal','client_attested')),
  precision smallint check(precision between 0 and 4),
  rounding text check(rounding in ('HALF_UP','HALF_EVEN','DOWN')),
  reviewer_id uuid references users(id), reviewer_role text,
  check ((mode='disabled' and evidence_kind is null and precision is null and rounding is null and reviewer_id is null and reviewer_role is null)
    or (mode<>'disabled' and evidence_kind is not null and precision is not null and rounding is not null and reviewer_id is not null and reviewer_role is not null)),
  actor_id uuid not null references users(id), active_role text not null, reason text not null check(length(btrim(reason)) between 3 and 1000),
  request_id uuid not null, fingerprint text not null check(fingerprint~'^[a-f0-9]{64}$'),operation_id text not null,
  created_at timestamptz not null default clock_timestamp(),
  foreign key(organization_id,legal_entity_id,engagement_id) references commercial_engagements(organization_id,legal_entity_id,id),
  unique(organization_id,legal_entity_id,engagement_id,sequence),unique(organization_id,legal_entity_id,actor_id,request_id)
);

create table commercial_milestone_earned_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null,legal_entity_id text not null,engagement_id text not null,
  milestone_id text not null references commercial_milestones(id),policy_id uuid not null references commercial_milestone_earned_policies(id),
  evidence_kind text not null check(evidence_kind in ('internal','client_attested')),
  evidence_reference text not null check(length(btrim(evidence_reference)) between 3 and 250),
  source jsonb not null,requester_worker_id text not null,requester_generation bigint not null,
  reviewer_worker_id text not null,reviewer_generation bigint not null,
  actor_id uuid not null references users(id),active_role text not null,reason text not null check(length(btrim(reason)) between 3 and 1000),
  request_id uuid not null,fingerprint text not null check(fingerprint~'^[a-f0-9]{64}$'),operation_id text not null,
  created_at timestamptz not null default clock_timestamp(),
  foreign key(organization_id,legal_entity_id,engagement_id) references commercial_engagements(organization_id,legal_entity_id,id),
  unique(organization_id,legal_entity_id,actor_id,request_id)
);

create table commercial_milestone_earned_decisions (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null,legal_entity_id text not null,engagement_id text not null,
  milestone_id text not null references commercial_milestones(id),
  source_id uuid not null unique references commercial_milestone_earned_requests(id),
  decision text not null check(decision in ('Approved','Rejected')),
  reviewer_worker_id text not null,accepted_on date,rate_id uuid references commercial_exchange_rate_versions(id),result jsonb,
  check ((decision='Approved' and result is not null and accepted_on is not null)
    or (decision='Rejected' and result is null and accepted_on is null and rate_id is null)),
  actor_id uuid not null references users(id),active_role text not null,reason text not null check(length(btrim(reason)) between 3 and 1000),
  request_id uuid not null,fingerprint text not null check(fingerprint~'^[a-f0-9]{64}$'),operation_id text not null,
  created_at timestamptz not null default clock_timestamp(),
  foreign key(organization_id,legal_entity_id,engagement_id) references commercial_engagements(organization_id,legal_entity_id,id),
  unique(organization_id,legal_entity_id,actor_id,request_id)
);
create unique index one_milestone_earned_approval on commercial_milestone_earned_decisions(organization_id,legal_entity_id,milestone_id)
  where decision='Approved';
create index milestone_earned_request_history on commercial_milestone_earned_requests(organization_id,legal_entity_id,engagement_id,milestone_id,created_at desc,id);

create function milestone_earned_effective(org text,legal text,eng text,on_day date) returns uuid
language sql stable set search_path=pg_catalog,public,pg_temp as $$
  select id from commercial_milestone_earned_policies where
    (organization_id,legal_entity_id,engagement_id)=(org,legal,eng) and effective_on<=on_day order by sequence desc limit 1;
$$;

create function guard_milestone_earned() returns trigger language plpgsql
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
    outcome:=milestone_earned_source(new.organization_id,new.legal_entity_id,new.engagement_id,new.milestone_id,on_day);
    if policy.id is null or policy.mode='disabled' or policy.evidence_kind<>new.evidence_kind or outcome is null
      or policy.id is distinct from milestone_earned_effective(new.organization_id,new.legal_entity_id,new.engagement_id,on_day)
      or exists(select from commercial_milestone_earned_decisions d where
        (d.organization_id,d.legal_entity_id,d.milestone_id)=(new.organization_id,new.legal_entity_id,new.milestone_id) and d.decision='Approved')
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
  new.reviewer_worker_id:=worker;
  new.accepted_on:=null;
  new.rate_id:=null;
  new.result:=null;
  if new.decision='Rejected' then return new;end if;

  perform lock_commercial_candidate_identity(new.organization_id,new.legal_entity_id,acceptance.actor_id,acceptance.active_role);
  outcome:=milestone_earned_source(new.organization_id,new.legal_entity_id,new.engagement_id,new.milestone_id,on_day);
  if policy.mode='disabled' or policy.id is distinct from milestone_earned_effective(new.organization_id,new.legal_entity_id,new.engagement_id,on_day)
    or outcome is distinct from acceptance.source
    or milestone_earned_actor(new.organization_id,new.legal_entity_id,acceptance.actor_id,acceptance.active_role,'prepare') is not true
    or milestone_earned_worker(new.organization_id,new.legal_entity_id,acceptance.actor_id) is distinct from acceptance.requester_worker_id
    or invoice_reviewer_generation(acceptance.actor_id) is distinct from acceptance.requester_generation
    or worker is distinct from acceptance.reviewer_worker_id
    or invoice_reviewer_generation(new.actor_id) is distinct from acceptance.reviewer_generation
  then raise exception 'The current policy, evidence or preparer changed.' using errcode='MEV02';end if;

  perform assert_tm_financial_period(new.organization_id,new.legal_entity_id,on_day);
  target:=outcome->>'currency';
  amount:=(outcome->>'amount')::numeric;
  if policy.mode='base' then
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

create function require_milestone_earned_audit() returns trigger language plpgsql
set search_path=pg_catalog,public,pg_temp as $$
declare action_name text; previous uuid; expected jsonb;
begin
  expected:=jsonb_build_object('id',new.id,'engagementId',new.engagement_id);
  case tg_table_name
    when 'commercial_milestone_earned_policies' then
      action_name:='Publish Milestone Earned Policy'; previous:=new.previous_id;
      expected:=expected||jsonb_build_object('sequence',new.sequence,'effectiveOn',new.effective_on,'mode',new.mode);
    when 'commercial_milestone_earned_requests' then action_name:='Submit Milestone Acceptance'; expected:=expected||jsonb_build_object('policyId',new.policy_id,'milestoneId',new.milestone_id);
    else action_name:='Decide Milestone Acceptance'; previous:=new.source_id;
      expected:=expected||jsonb_build_object('milestoneId',new.milestone_id,'decision',new.decision,'acceptedOn',new.accepted_on,'rateId',new.rate_id);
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

do $$
declare t text;
begin
  foreach t in array array['commercial_milestone_earned_policies','commercial_milestone_earned_requests','commercial_milestone_earned_decisions']
  loop
    execute format('create trigger guard_milestone_earned before insert on %I for each row execute function guard_milestone_earned()',t);
    execute format('create trigger immutable_milestone_earned before update or delete on %I for each row execute function reject_commercial_draft_rewrite()',t);
    execute format('create constraint trigger require_milestone_earned_audit after insert on %I deferrable initially deferred for each row execute function require_milestone_earned_audit()',t);
  end loop;
end $$;
