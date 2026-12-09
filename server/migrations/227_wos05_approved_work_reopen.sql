-- A legal entity can explicitly enable correction for approved work with a resolved source.
insert into permission_definitions(permission_key,module,label,description,protected)
values ('timesheets.reopen_approved','Approvals','Reopen approved timesheets',
  'Return an exact approved source to editing under the adopted legal entity policy.',true);

create table work_approval_reopen_policies (
  id uuid primary key,
  organization_id text not null,
  legal_entity_id text not null,
  sequence integer not null check(sequence>0),
  enabled boolean not null,
  actor_id uuid not null references users(id),
  active_role text not null,
  reason text not null check(length(btrim(reason)) between 3 and 1000),
  operation_id text not null,
  created_at timestamptz not null default clock_timestamp(),
  foreign key(organization_id,legal_entity_id) references legal_entities(organization_id,id),
  unique(organization_id,legal_entity_id,sequence)
);
create trigger immutable_work_reopen_policy before update or delete on work_approval_reopen_policies
  for each row execute function reject_commercial_draft_rewrite();

create table work_approval_reopens (
  id uuid primary key,
  instance_id uuid not null unique references work_approval_instances(id),
  policy_id uuid not null references work_approval_reopen_policies(id),
  actor_id uuid not null references users(id),
  active_role text not null,
  request_id uuid not null,
  inspection_key text not null check(inspection_key ~ '^[a-f0-9]{64}$'),
  reason text not null check(length(btrim(reason)) between 3 and 1000),
  operation_id text not null,
  created_at timestamptz not null default clock_timestamp(),
  unique(actor_id,request_id)
);
create trigger immutable_work_reopen before update or delete on work_approval_reopens
  for each row execute function reject_commercial_draft_rewrite();

create function work_reopen_actor(org text,legal text,actor uuid,held_role text,required text) returns boolean
language sql stable set search_path=pg_catalog,public,pg_temp as $$
  select held_role='Admin' and not exists(
    select from unnest(array['employees.view','settings.manage','approvals.view','timesheets.approve',
      'commercial.contracts.view',required]) permission
    where invoice_notice_actor_has(org,legal,actor,held_role,permission) is not true)
$$;

create function work_reopen_audit_value(policy work_approval_reopen_policies) returns jsonb
language sql immutable set search_path=pg_catalog,public,pg_temp as $$
  select jsonb_build_object('policyId',policy.id,'sequence',policy.sequence,'enabled',policy.enabled)
$$;

create function guard_work_reopen_policy() returns trigger language plpgsql set search_path=pg_catalog,public,pg_temp as $$
declare
  previous work_approval_reopen_policies;
  ctx jsonb:=nullif(current_setting('workos.work_approval_context',true),'')::jsonb;
begin
  if not pg_try_advisory_xact_lock(hashtextextended('commercial-lifecycle:'||new.organization_id||':'||new.legal_entity_id,0)) then
    raise exception 'Work correction scope is busy.' using errcode='40001';
  end if;
  perform lock_commercial_candidate_identity(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role);
  select * into previous from work_approval_reopen_policies
    where organization_id=new.organization_id and legal_entity_id=new.legal_entity_id order by sequence desc limit 1;
  if new.sequence<>coalesce(previous.sequence,0)+1
    or work_reopen_actor(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role,'permissions.manage') is not true
    or ctx->>'actorId' is distinct from new.actor_id::text or ctx->>'operationId' is distinct from new.operation_id
    or ctx->>'activeRole' is distinct from new.active_role or ctx->>'organizationId' is distinct from new.organization_id
    or ctx->>'legalEntityId' is distinct from new.legal_entity_id then
    raise exception 'Current scoped policy authority and revision are required.' using errcode='WGR01';
  end if;
  return new;
end $$;
create trigger guard_work_reopen_policy before insert on work_approval_reopen_policies
  for each row execute function guard_work_reopen_policy();

create function complete_work_reopen_policy() returns trigger language plpgsql set search_path=pg_catalog,public,pg_temp as $$
begin
  if not exists(select from audit_logs a where a.organization_id=new.organization_id and a.legal_entity_id=new.legal_entity_id
    and a.user_id=new.actor_id::text and a.active_role=new.active_role and a.operation_id=new.operation_id and a.source='Web'
    and a.module='Approvals' and a.action='Adopt Work Reopen Policy' and a.entity_type='WorkReopenPolicy'
    and a.entity_id=new.id::text and a.reason=new.reason and a.new_value=work_reopen_audit_value(new)
    and a.old_value is not distinct from (select work_reopen_audit_value(p) from work_approval_reopen_policies p
      where p.organization_id=new.organization_id and p.legal_entity_id=new.legal_entity_id and p.sequence=new.sequence-1)) then
    raise exception 'Work reopen policy requires its exact audit evidence.' using errcode='WGR03';
  end if;
  return null;
end $$;
create constraint trigger complete_work_reopen_policy after insert on work_approval_reopen_policies
  deferrable initially deferred for each row execute function complete_work_reopen_policy();

-- Retained entry material determines whether all possible consumers are covered by this policy.
create function approved_work_reopen_basis(instance uuid)
returns table(policy_id uuid, eligibility text, inspection_key text)
language sql stable set search_path=pg_catalog,public,pg_temp as $$
  with source as materialized (
    select i.organization_id,i.legal_entity_id,i.source_token,i.timesheet_id,s.id submission_id,s.entries,
      t.week_ending,d.id decision_id,p.id policy_id,p.enabled
    from work_approval_instances i
    join timesheets t on t.id=i.timesheet_id and t.employee_id=i.employee_id
      and t.organization_id=i.organization_id and t.legal_entity_id=i.legal_entity_id and t.status='Approved'
    join work_submission_evidence s on s.id=i.submission_id and s.timesheet_id=t.id
      and s.organization_id=i.organization_id and s.legal_entity_id=i.legal_entity_id
    join work_submission_decisions d on d.submission_id=s.id and d.status='Approved'
    left join lateral(select r.id,r.enabled from work_approval_reopen_policies r
      where r.organization_id=i.organization_id and r.legal_entity_id=i.legal_entity_id order by r.sequence desc limit 1) p on true
    where i.id=instance and not exists(select from work_submission_evidence newer
      where newer.timesheet_id=t.id and newer.sequence>s.sequence)
  ), retained as materialized (
    select member from source cross join lateral jsonb_array_elements(source.entries) member
  ), dates as (
    select week_ending as work_date from source union select (member->>'workDate')::date from retained
  ), periods as materialized (
    select dates.work_date,p.id,p.revision,p.status,p.frequency
    from source cross join dates join reporting_periods p on dates.work_date between p.starts_on and p.ends_on
    where p.organization_id=source.organization_id and p.legal_entity_id=source.legal_entity_id
  ), live as materialized (
    select e.* from source join timesheet_entries e on e.timesheet_id=source.timesheet_id
  ), result as (
    select source.*,case
      when enabled is not true then 'disabled'
      when exists(select from dates d where (select count(*) from periods p where p.work_date=d.work_date and p.frequency='Weekly')<>1)
        or exists(select from periods group by work_date,frequency having count(*)>1 or bool_or(status<>'Open')) then 'period'
      when exists(select from commercial_tm_valuations valuation
        where valuation.organization_id=source.organization_id and valuation.legal_entity_id=source.legal_entity_id
          and (valuation.submission_id=source.submission_id or valuation.entry_id in(select id from live))) then 'downstream'
      when (select count(*) from live)<>(select count(*) from retained) or exists(
        select from retained r left join live e on e.id::text=r.member->>'entryId'
        left join commercial_project_bindings b on b.id=r.member->>'bindingId' and b.project_id=e.project_id
          and b.organization_id=source.organization_id and b.legal_entity_id=source.legal_entity_id
        left join commercial_engagements engagement on engagement.id=b.engagement_id
          and engagement.organization_id=b.organization_id and engagement.legal_entity_id=b.legal_entity_id
        where ((select count(*) from retained other where other.member->>'entryId'=r.member->>'entryId')=1
          and e.id is not null and e.category_reference is not null
          and r.member->>'workType'=e.work_type and (r.member->>'workDate')::date=e.work_date
          and (r.member->>'hours')::numeric=e.hours and r.member->'billable'=to_jsonb(e.billable)
          and r.member->>'projectId' is not distinct from e.project_id
          and r.member->>'clientName' is not distinct from nullif(e.client_name,'')
          and r.member->>'category' is not distinct from nullif(e.category,'')
          and r.member->>'categoryCode' is not distinct from e.category_code
          and r.member->'categoryReference'=e.category_reference
          and r.member->>'remark' is not distinct from nullif(e.remark,'')
          and r.member->>'evidenceUrl' is not distinct from nullif(e.evidence_url,'')
          and r.member->>'workReference' is not distinct from nullif(e.work_reference,'')
          and nullif(r.member->'sourceIdentity','null'::jsonb) is not distinct from e.source_identity
          and ((r.member->>'kind'='category-context' and e.work_type='Non-client Work'
              and e.project_id is null and nullif(e.client_name,'') is null and not e.billable
              and r.member->>'bindingId' is null and r.member->'references'='[]'::jsonb)
            or (r.member->>'kind'='governed' and b.model='time_and_materials' and engagement.model=b.model
              and commercial_tm_terms_match(b,engagement,r.member->'references',e.work_date)))) is not true
      ) then 'unverified'
      else 'eligible' end eligibility
    from source
  )
  select policy_id,eligibility,case when eligibility='eligible' then
    encode(sha256(convert_to(jsonb_build_array(policy_id,source_token,decision_id,
      (select jsonb_agg(to_jsonb(p) order by p.work_date,p.frequency,p.id) from periods p))::text,'UTF8')),'hex')
    end
  from result
$$;

create trigger a00_lock_work_reopen_lifecycle before insert on work_approval_reopens
  for each row execute function lock_work_approval_parent_lifecycle();

create function guard_work_approval_reopen() returns trigger language plpgsql set search_path=pg_catalog,public,pg_temp as $$
declare
  i work_approval_instances;
  observed record;
  ctx jsonb:=nullif(current_setting('workos.work_approval_context',true),'')::jsonb;
  frequency text;
begin
  if current_setting('transaction_isolation')<>'read committed' then
    raise exception 'Work reopen requires a current source snapshot after locking.' using errcode='WGR02';
  end if;
  select * into strict i from work_approval_instances where id=new.instance_id;
  perform lock_commercial_candidate_identity(i.organization_id,i.legal_entity_id,new.actor_id,new.active_role);
  if work_reopen_actor(i.organization_id,i.legal_entity_id,new.actor_id,new.active_role,'timesheets.reopen_approved') is not true
    or invoice_historical_worker_visible(i.organization_id,i.legal_entity_id,i.employee_id,new.actor_id,new.active_role) is not true
    or i.requester_user_id=new.actor_id
    or exists(select from users u where u.id=new.actor_id and i.employee_id in (u.employee_record_id,u.employee_id))
    or ctx->>'instanceId' is distinct from i.id::text or ctx->>'actorId' is distinct from new.actor_id::text
    or ctx->>'operationId' is distinct from new.operation_id or ctx->>'activeRole' is distinct from new.active_role
    or ctx->>'organizationId' is distinct from i.organization_id or ctx->>'legalEntityId' is distinct from i.legal_entity_id then
    raise exception 'Current independent timesheet correction authority is required.' using errcode='WGR01';
  end if;
  foreach frequency in array array['Fiscal','Monthly','Weekly'] loop
    if not pg_try_advisory_xact_lock_shared(hashtext('reporting-period:'||i.organization_id||':'||i.legal_entity_id||':'||frequency)) then
      raise exception 'Reporting periods are being updated.' using errcode='40001';
    end if;
  end loop;
  perform lock_work_approval_write(i.id);
  -- Valuation writers hold a share lock on this header. Observe dependencies after it is acquired.
  perform 1 from timesheets where id=i.timesheet_id for update;
  perform 1 from reporting_periods p join timesheets sheet on sheet.id=i.timesheet_id
    join work_submission_evidence s on s.id=i.submission_id
    where p.organization_id=i.organization_id and p.legal_entity_id=i.legal_entity_id
      and (sheet.week_ending between p.starts_on and p.ends_on or exists(
        select from jsonb_array_elements(s.entries) entry where (entry->>'workDate')::date between p.starts_on and p.ends_on))
    order by p.id for share of p;
  select * into observed from approved_work_reopen_basis(i.id);
  if observed.eligibility is distinct from 'eligible' or observed.policy_id is distinct from new.policy_id
    or observed.inspection_key is distinct from new.inspection_key then
    raise exception 'The reopened source, reporting periods, or downstream evidence changed.' using errcode='WGR02';
  end if;
  return new;
end $$;
create trigger guard_work_approval_reopen before insert on work_approval_reopens
  for each row execute function guard_work_approval_reopen();

create or replace function protect_retained_work_header() returns trigger language plpgsql as $$
declare ctx jsonb;
begin
  if exists(select from work_submission_evidence w where w.timesheet_id=old.id) and old.status in ('Submitted','Approved') then
    if tg_op='UPDATE' and old.status='Submitted' and new.status in ('Approved','Rejected')
      and (to_jsonb(new)-array['status','rejection_reason','approved_at','approved_by','rejected_at','rejected_by','updated_at'])
        =(to_jsonb(old)-array['status','rejection_reason','approved_at','approved_by','rejected_at','rejected_by','updated_at']) then
      return new;
    end if;
    if tg_op='UPDATE' and old.status='Approved' and new.status='Draft'
      and new.approved_at is null and new.approved_by is null and new.submitted_at is null
      and (to_jsonb(new)-array['status','approved_at','approved_by','submitted_at','updated_at'])
        =(to_jsonb(old)-array['status','approved_at','approved_by','submitted_at','updated_at']) then
      ctx:=nullif(current_setting('workos.work_approval_context',true),'')::jsonb;
      if exists(select from work_approval_reopens r join work_approval_instances i on i.id=r.instance_id
        where i.timesheet_id=old.id and i.id::text=ctx->>'instanceId' and r.actor_id::text=ctx->>'actorId'
          and r.active_role=ctx->>'activeRole' and r.operation_id=ctx->>'operationId'
          and i.submission_id=(select s.id from work_submission_evidence s
            where s.timesheet_id=old.id order by s.sequence desc limit 1)
          and r.xmin=pg_current_xact_id()::xid) then
        return new;
      end if;
    end if;
    raise exception 'Retained submitted work cannot be rewritten.' using errcode='WWP01';
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;

create function work_reopen_audit_value(receipt work_approval_reopens, i work_approval_instances) returns jsonb
language sql immutable set search_path=pg_catalog,public,pg_temp as $$
  select jsonb_build_object('reopenId',receipt.id,'policyId',receipt.policy_id,'submissionId',i.submission_id,
    'sourceToken',i.source_token,'timesheetStatus','Draft','outcome','Reopened')
$$;

create function complete_work_approval_reopen() returns trigger language plpgsql set search_path=pg_catalog,public,pg_temp as $$
declare i work_approval_instances;
begin
  select * into strict i from work_approval_instances where id=new.instance_id;
  if not exists(select from timesheets where id=i.timesheet_id and status='Draft'
      and approved_at is null and approved_by is null and submitted_at is null)
    or not exists(select from audit_logs a where a.organization_id=i.organization_id and a.legal_entity_id=i.legal_entity_id
      and a.user_id=new.actor_id::text and a.active_role=new.active_role and a.operation_id=new.operation_id and a.source='Web'
      and a.module='Approvals' and a.action='Reopen Approved Timesheet' and a.entity_type='WorkApprovalInstance'
      and a.entity_id=i.id::text and a.reason=new.reason and a.new_value=work_reopen_audit_value(new,i)
      and a.old_value=jsonb_build_object('submissionId',i.submission_id,'sourceToken',i.source_token,'timesheetStatus','Approved')) then
    raise exception 'Work reopen requires the matching draft transition and audit.' using errcode='WGR03';
  end if;
  return null;
end $$;
create constraint trigger complete_work_approval_reopen after insert on work_approval_reopens
  deferrable initially deferred for each row execute function complete_work_approval_reopen();
