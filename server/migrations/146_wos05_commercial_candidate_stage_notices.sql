create or replace function valid_commercial_approval_definition(d jsonb) returns boolean
language plpgsql immutable set search_path=pg_catalog,public,pg_temp as $$
begin
 if not valid_approval_stage_duration(d) or not valid_approval_stage_reminder(d)
   or not valid_approval_escalation_target(d) or not valid_stage_overdue_message(d) then return false; end if;
 if coalesce(d->'overdueTemplate'->>'subject','') ~ '[{][{](workerCode|decisionReason)[}][}]'
   or coalesce(d->'overdueTemplate'->>'body','') ~ '[{][{](workerCode|decisionReason)[}][}]' then return false; end if;
 d := d - array['stageDueMinutes','reminderLeadMinutes','escalationUserId','overdueTemplate'];
 if jsonb_typeof(d) is distinct from 'object'
   or not(d?&array['entityType','kind','candidateId','stages','locale','templates','completionInApp'])
   or (select count(*) from jsonb_object_keys(d))<>7 or d->>'entityType' is distinct from 'CommercialCandidate'
   or jsonb_typeof(d->'kind') is distinct from 'string' or d->>'kind' not in ('billing','cost')
   or jsonb_typeof(d->'candidateId') is distinct from 'string'
   or d->>'candidateId' !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' then return false; end if;
 if not valid_work_approval_definition((d-'kind'-'candidateId')||jsonb_build_object('entityType','Timesheet','workerIds','[]'::jsonb)) then
   return false;
 end if;
 return not exists(select from jsonb_array_elements(d->'templates') t
   where regexp_replace(t->>'subject','[{][{](sourceRef|stageNumber)[}][}]','','g') ~ '[{}]'
      or regexp_replace(t->>'body','[{][{](sourceRef|stageNumber)[}][}]','','g') ~ '[{}]');
exception when others then return false; end $$;

create function commercial_stage_notice_settings(d jsonb) returns jsonb language sql immutable as $$
 select jsonb_build_object('reminderLeadMinutes',d->'reminderLeadMinutes','escalationUserId',d->'escalationUserId',
   'overdueTemplateConfigured',d?'overdueTemplate');
$$;

create function commercial_stage_notice_reader(c commercial_rate_candidates, who uuid, held_role text)
returns boolean language sql stable as $$
 select commercial_approval_inbox_identity_valid(c.organization_id,c.legal_entity_id,c,who,held_role)
  and case c.binding_type when 'worker' then true
   when 'contract' then exists(select from commercial_contracts b where b.id=c.binding_id
     and b.organization_id=c.organization_id and b.legal_entity_id=c.legal_entity_id)
   when 'engagement' then exists(select from commercial_engagements b where b.id=c.binding_id
     and b.organization_id=c.organization_id and b.legal_entity_id=c.legal_entity_id and b.contract_id is not null)
   else false end;
$$;

create function lock_commercial_stage_notice_reader(c commercial_rate_candidates, who uuid, held_role text)
returns boolean language plpgsql as $$
begin
 perform lock_commercial_candidate_identity(c.organization_id,c.legal_entity_id,who,held_role);
 if commercial_stage_notice_reader(c,who,held_role) is not true then return false; end if;
 if c.binding_type='worker' then
   perform lock_commercial_candidate_worker_witness(c,who,held_role);
 elsif c.binding_type='contract' then
   perform b.id from commercial_contracts b where b.id=c.binding_id and b.organization_id=c.organization_id
     and b.legal_entity_id=c.legal_entity_id for share;
 elsif c.binding_type='engagement' then
   perform b.id from commercial_engagements b where b.id=c.binding_id and b.organization_id=c.organization_id
     and b.legal_entity_id=c.legal_entity_id for share;
 end if;
 return commercial_stage_notice_reader(c,who,held_role) is true;
exception when sqlstate 'CCA02' then return false;
end $$;

create function commercial_stage_escalation_reader(c commercial_rate_candidates, who uuid)
returns boolean language plpgsql as $$
declare held_role text;
begin
 for held_role in select r.name from user_roles ur join roles r on r.id=ur.role_id where ur.user_id=who
   order by r.name loop
   if lock_commercial_stage_notice_reader(c,who,held_role) then return true; end if;
 end loop;
 return false;
end $$;

create function verify_commercial_stage_notice_settings() returns trigger language plpgsql as $$
declare prior jsonb; candidate commercial_rate_candidates; target uuid;
begin
 select definition into prior from commercial_candidate_approval_policies where id=new.previous_id
   and organization_id=new.organization_id and legal_entity_id=new.legal_entity_id and candidate_id=new.candidate_id;
 if not (new.definition ?| array['reminderLeadMinutes','escalationUserId','overdueTemplate']
   or coalesce(prior ?| array['reminderLeadMinutes','escalationUserId','overdueTemplate'],false)) then return null; end if;
 if not exists(select from audit_logs a where a.module='Commercial Approval' and a.action='Configure Stage Notifications'
   and a.entity_type='CommercialCandidateApproval' and a.entity_id=new.id::text and a.operation_id=new.operation_id
   and a.organization_id=new.organization_id and a.legal_entity_id=new.legal_entity_id and a.active_role=new.active_role
   and a.user_id=new.actor_id::text
   and a.old_value is not distinct from case when prior is not null then commercial_stage_notice_settings(prior) end
   and a.new_value=commercial_stage_notice_settings(new.definition)) then
   raise exception 'Commercial stage notifications require a scoped audit.' using errcode='CCA04';
 end if;
 target := (new.definition->>'escalationUserId')::uuid;
 if target is null then return null; end if;
 select * into strict candidate from commercial_rate_candidates where id=new.candidate_id
   and organization_id=new.organization_id and legal_entity_id=new.legal_entity_id;
 if not commercial_stage_escalation_reader(candidate,target) then
   raise exception 'The escalation account requires scoped candidate access.' using errcode='CCA01';
 end if;
 return null;
end $$;
create constraint trigger verify_commercial_stage_notice_settings after insert on commercial_candidate_approval_policies
 deferrable initially deferred for each row execute function verify_commercial_stage_notice_settings();

create view commercial_stage_notice_clocks as
select i.id as instance_id,i.candidate_id,i.organization_id,i.legal_entity_id,p.id as policy_id,p.definition,
 e.id as action_id,e.stage,e.locale,e.title,e.body,
 (p.definition->'stages'->e.stage->>'userId')::uuid as named_id,p.definition->'stages'->e.stage->>'role' as named_role,
 (p.definition->>'escalationUserId')::uuid as escalation_id,
 e.created_at+make_interval(mins=>(p.definition->>'stageDueMinutes')::numeric::integer) as due_at,
 t.created_at as decided_at,t.id is null and commercial_candidate_approval_is_current(i) as is_open
from commercial_candidate_approval_policies p
join commercial_candidate_approval_instances i on i.policy_id=p.id and i.candidate_id=p.candidate_id
  and i.organization_id=p.organization_id and i.legal_entity_id=p.legal_entity_id
join commercial_candidate_approval_events e on e.instance_id=i.id and e.policy_id=p.id and e.event_key='approval.action_required'
left join commercial_candidate_approval_transitions t on t.instance_id=i.id and t.sequence=e.transition_sequence+1
where p.definition?'stageDueMinutes';

create function commercial_stage_notice_eligible(c commercial_stage_notice_clocks, notice_kind text, observed_at timestamptz)
returns boolean language sql stable as $$
 select case notice_kind when 'Reminder' then c.is_open and c.definition?'reminderLeadMinutes'
    and observed_at>=c.due_at-make_interval(mins=>(c.definition->>'reminderLeadMinutes')::numeric::integer)
    and observed_at<c.due_at
  when 'Overdue' then observed_at>=c.due_at and (c.is_open or c.decided_at>=c.due_at)
  else false end;
$$;

create table commercial_stage_notice_events (
 id uuid primary key default gen_random_uuid(),
 action_id text not null references commercial_candidate_approval_events(id),
 kind text not null check(kind in ('Reminder','Overdue')),
 created_at timestamptz not null default clock_timestamp(),unique(action_id,kind)
);
create table commercial_stage_notice_attempts (
 event_id uuid not null references commercial_stage_notice_events(id),
 attempt integer not null check(attempt>0),failure text check(failure='RECIPIENT_UNAVAILABLE'),
 created_at timestamptz not null default clock_timestamp(),primary key(event_id,attempt)
);
create unique index commercial_stage_notice_accepted on commercial_stage_notice_attempts(event_id) where failure is null;
create table commercial_stage_notice_receipts (
 id uuid primary key default gen_random_uuid(),event_id uuid not null,attempt integer not null,
 user_id uuid not null references users(id),reasons text[] not null,template_id uuid not null,locale text not null,
 title text not null check(work_period_notice_units(title) between 1 and 1200),
 body text not null check(work_period_notice_units(body) between 1 and 12000),
 unique(event_id,user_id),foreign key(event_id,attempt) references commercial_stage_notice_attempts(event_id,attempt)
);
create index commercial_stage_notice_receipt_recipient on commercial_stage_notice_receipts(user_id,id);
create table commercial_stage_notice_reads (
 recipient_id uuid primary key references commercial_stage_notice_receipts(id),user_id uuid not null references users(id),
 read_at timestamptz not null default clock_timestamp()
);

create function lock_commercial_stage_notice_source(action text) returns commercial_rate_candidates language plpgsql as $$
declare candidate commercial_rate_candidates;
begin
 select c.* into strict candidate from commercial_candidate_approval_events n
   join commercial_candidate_approval_instances i on i.id=n.instance_id
   join commercial_rate_candidates c on c.id=i.candidate_id and c.organization_id=i.organization_id
     and c.legal_entity_id=i.legal_entity_id where n.id=action;
 perform pg_advisory_xact_lock(hashtext('rate-candidate:'||candidate.organization_id||':'||candidate.legal_entity_id||':'||candidate.stream_id));
 perform pg_advisory_xact_lock(hashtext('candidate-owner:'||candidate.organization_id||':'||candidate.legal_entity_id||':'||candidate.id));
 return candidate;
end $$;

create function guard_commercial_stage_notice_event() returns trigger language plpgsql as $$
declare stage_clock commercial_stage_notice_clocks;
begin
 if tg_op<>'INSERT' then raise exception 'Commercial timing evidence is immutable.'; end if;
 perform lock_commercial_stage_notice_source(new.action_id);
 select * into stage_clock from commercial_stage_notice_clocks where action_id=new.action_id;
 new.created_at := clock_timestamp();
 if not found or commercial_stage_notice_eligible(stage_clock,new.kind,new.created_at) is not true then return null; end if;
 return new;
end $$;
create trigger guard_commercial_stage_notice_event before insert or update or delete on commercial_stage_notice_events
 for each row execute function guard_commercial_stage_notice_event();

create function guard_commercial_stage_notice_attempt() returns trigger language plpgsql as $$
declare stage_clock commercial_stage_notice_clocks; notice commercial_stage_notice_events;
 previous commercial_stage_notice_attempts; candidate commercial_rate_candidates;
begin
 if tg_op<>'INSERT' then raise exception 'Commercial delivery attempts are immutable.'; end if;
 select * into strict notice from commercial_stage_notice_events where id=new.event_id;
 candidate := lock_commercial_stage_notice_source(notice.action_id);
 select * into strict stage_clock from commercial_stage_notice_clocks where action_id=notice.action_id;
 select * into previous from commercial_stage_notice_attempts where event_id=notice.id order by attempt desc limit 1;
 new.attempt := coalesce(previous.attempt,0)+1;
 new.created_at := clock_timestamp();
 new.failure := null;
 if (previous.attempt is not null and (previous.failure is null or new.created_at<previous.created_at
       +interval '1 minute'*power(2,least(previous.attempt-1,6))))
   or (notice.kind='Reminder' and commercial_stage_notice_eligible(stage_clock,notice.kind,new.created_at) is not true)
 then return null; end if;
 if not lock_commercial_stage_notice_reader(candidate,stage_clock.named_id,stage_clock.named_role)
   or commercial_candidate_decider_valid(candidate.organization_id,candidate.legal_entity_id,candidate,
     stage_clock.named_id,stage_clock.named_role) is not true
   or (notice.kind='Overdue' and stage_clock.escalation_id is not null
     and not commercial_stage_escalation_reader(candidate,stage_clock.escalation_id)) then
   new.failure := 'RECIPIENT_UNAVAILABLE';
 end if;
 return new;
end $$;
create trigger guard_commercial_stage_notice_attempt before insert or update or delete on commercial_stage_notice_attempts
 for each row execute function guard_commercial_stage_notice_attempt();

create function deliver_commercial_stage_notice() returns trigger language plpgsql as $$
declare stage_clock commercial_stage_notice_clocks; notice commercial_stage_notice_events;
 template jsonb; message_template_id uuid; message_locale text; message_title text; message_body text;
begin
 if new.failure is not null then return null; end if;
 select * into strict notice from commercial_stage_notice_events where id=new.event_id;
 select * into strict stage_clock from commercial_stage_notice_clocks where action_id=notice.action_id;
 message_template_id := stage_clock.policy_id;
 message_locale := stage_clock.locale;
 message_title := stage_clock.title;
 message_body := stage_clock.body;
 if notice.kind='Overdue' then
   template := stage_clock.definition->'overdueTemplate';
   message_template_id := case when template is not null then stage_clock.policy_id else 'bece8fb4-f424-49a4-97b0-61a2108fc979'::uuid end;
   message_locale := case when template is not null then stage_clock.definition->>'locale' else 'en' end;
   message_title := render_stage_overdue_text(coalesce(template->>'subject','Commercial approval overdue'),
     '','commercial-candidate/'||stage_clock.candidate_id,stage_clock.stage+1);
   message_body := render_stage_overdue_text(coalesce(template->>'body','Stage {{stageNumber}} for {{sourceRef}} exceeded its deadline.'),
     '','commercial-candidate/'||stage_clock.candidate_id,stage_clock.stage+1);
 end if;
 insert into commercial_stage_notice_receipts(event_id,attempt,user_id,reasons,template_id,locale,title,body)
 select new.event_id,new.attempt,actor,array_agg(reason order by reason),message_template_id,message_locale,message_title,message_body
 from (select stage_clock.named_id as actor,'current_stage_approver' as reason
   union all select stage_clock.escalation_id,'escalation_target' where notice.kind='Overdue' and stage_clock.escalation_id is not null) recipients
 group by actor;
 return null;
end $$;
create trigger deliver_commercial_stage_notice after insert on commercial_stage_notice_attempts
 for each row execute function deliver_commercial_stage_notice();

create function guard_commercial_stage_notice_receipt() returns trigger language plpgsql as $$
begin
 if tg_op<>'INSERT' or pg_trigger_depth()<>2 then raise exception 'Commercial timing receipts require an accepted attempt.'; end if;
 return new;
end $$;
create trigger guard_commercial_stage_notice_receipt before insert or update or delete on commercial_stage_notice_receipts
 for each row execute function guard_commercial_stage_notice_receipt();

create function guard_commercial_stage_notice_read() returns trigger language plpgsql as $$
declare ctx jsonb; candidate commercial_rate_candidates;
begin
 if tg_op<>'INSERT' then raise exception 'Commercial acknowledgement evidence is immutable.'; end if;
 ctx := nullif(current_setting('workos.commercial_approval_context',true),'')::jsonb;
 if ctx->>'actorId' is distinct from new.user_id::text then
   raise exception 'Read only your scoped commercial timing receipt.' using errcode='CCA01';
 end if;
 select c.* into candidate from commercial_stage_notice_receipts r join commercial_stage_notice_events e on e.id=r.event_id
   join commercial_candidate_approval_events action on action.id=e.action_id
   join commercial_candidate_approval_instances i on i.id=action.instance_id
   join commercial_rate_candidates c on c.id=i.candidate_id and c.organization_id=i.organization_id and c.legal_entity_id=i.legal_entity_id
   where r.id=new.recipient_id and r.user_id=new.user_id and i.organization_id=ctx->>'organizationId'
     and i.legal_entity_id=ctx->>'legalEntityId';
 if candidate.id is null or not lock_commercial_stage_notice_reader(candidate,new.user_id,ctx->>'activeRole') then
   raise exception 'Read only your scoped commercial timing receipt.' using errcode='CCA01';
 end if;
 new.read_at := clock_timestamp();
 return new;
end $$;
create trigger guard_commercial_stage_notice_read before insert or update or delete on commercial_stage_notice_reads
 for each row execute function guard_commercial_stage_notice_read();
