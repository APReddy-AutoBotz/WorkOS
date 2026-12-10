-- Timed commercial policies are opt-in. Existing immutable policies remain untimed.
create or replace function valid_commercial_approval_definition(d jsonb) returns boolean
language plpgsql immutable set search_path=pg_catalog,public,pg_temp as $$
begin
 if not valid_approval_stage_duration(d) then return false; end if;
 d := d - 'stageDueMinutes';
 if jsonb_typeof(d) is distinct from 'object'
   or not(d?&array['entityType','kind','candidateId','stages','locale','templates','completionInApp'])
   or (select count(*) from jsonb_object_keys(d))<>7 or d->>'entityType' is distinct from 'CommercialCandidate'
   or jsonb_typeof(d->'kind') is distinct from 'string' or d->>'kind' not in ('billing','cost')
   or jsonb_typeof(d->'candidateId') is distinct from 'string'
   or d->>'candidateId' !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' then return false; end if;
 if not valid_work_approval_definition((d-'kind'-'candidateId')||jsonb_build_object('entityType','Timesheet','workerIds','[]'::jsonb)) then
   return false;
 end if;
 return not exists(select 1 from jsonb_array_elements(d->'templates') t
   where regexp_replace(t->>'subject','\{\{(sourceRef|stageNumber)\}\}','','g') ~ '[{}]'
      or regexp_replace(t->>'body','\{\{(sourceRef|stageNumber)\}\}','','g') ~ '[{}]');
exception when others then return false; end $$;

-- This is a read of committed stage history, with the same current-source check as adoption and decisions.
create function commercial_candidate_stage_due_at(i commercial_candidate_approval_instances) returns timestamptz
language sql stable set search_path=pg_catalog,public,pg_temp as $$
 select e.created_at + make_interval(mins=>(p.definition->>'stageDueMinutes')::numeric::integer)
 from commercial_candidate_approval_policies p
 join commercial_candidate_approval_events e on e.instance_id=i.id and e.policy_id=p.id
 where p.id=i.policy_id and p.organization_id=i.organization_id and p.legal_entity_id=i.legal_entity_id
   and p.candidate_id=i.candidate_id and p.definition?'stageDueMinutes'
   and e.event_key='approval.action_required'
   and not exists(select 1 from commercial_candidate_approval_transitions t
     where t.instance_id=i.id and t.sequence>e.transition_sequence)
   and commercial_candidate_approval_is_current(i)
 order by e.transition_sequence desc limit 1;
$$;

create function verify_commercial_candidate_deadline_audit() returns trigger
language plpgsql set search_path=pg_catalog,public,pg_temp as $$
declare
 previous_duration jsonb;
 expected_before jsonb;
begin
 select definition->'stageDueMinutes' into previous_duration from commercial_candidate_approval_policies
 where id=new.previous_id and organization_id=new.organization_id and legal_entity_id=new.legal_entity_id
   and candidate_id=new.candidate_id;
 if previous_duration is null and not (new.definition?'stageDueMinutes') then return null; end if;
 if new.previous_id is not null then
   expected_before := jsonb_build_object('approvalEventId',new.previous_id,'stageDueMinutes',previous_duration);
 end if;
 if not exists(select 1 from audit_logs a
   where a.organization_id=new.organization_id and a.legal_entity_id=new.legal_entity_id
     and a.user_id=new.actor_id::text and a.active_role=new.active_role and a.module='Commercial Approval'
     and a.action='Configure Candidate Approval' and a.entity_type='CommercialCandidateApproval'
     and a.entity_id=new.id::text and a.operation_id=new.operation_id
     and a.old_value is not distinct from expected_before
     and a.new_value=jsonb_build_object('approvalEventId',new.id,'instanceId',new.id,
       'stageDueMinutes',new.definition->'stageDueMinutes')) then
   raise exception 'Commercial stage duration and scoped audit must commit together.' using errcode='CCA04';
 end if;
 return null;
end $$;

create constraint trigger verify_commercial_candidate_deadline_audit
 after insert on commercial_candidate_approval_policies deferrable initially deferred
 for each row execute function verify_commercial_candidate_deadline_audit();
