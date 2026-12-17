-- Compare each audit to the inserted review or decision instead of the latest
-- review state. Compatibility receipts keep their original validation.
create function commercial_review_state_audit_matches(
  entry audit_logs, refs jsonb, review_sequence integer, review_decision text, stage_count integer
) returns boolean language plpgsql stable as $$
declare
  version text := nullif(current_setting('workos.commercial_review_state_audit', true), '');
  review_status text;
  before_state jsonb;
  after_state jsonb;
begin
  if version is null then
    return entry.new_value = refs;
  end if;
  if version <> 'v1' or entry.source is distinct from 'Web' or entry.correlation_id is null then
    return false;
  end if;

  review_status := case
    when review_sequence = 0 then 'Pending'
    when review_decision = 'Rejected' then 'Rejected'
    when review_sequence = stage_count then 'Approved'
    else 'Pending'
  end;
  after_state := refs || jsonb_build_object(
    'status', review_status, 'sequence', review_sequence,
    'currentStage', case when review_status = 'Pending' then review_sequence end
  );

  if review_sequence > 0 then
    before_state := (refs - 'approvalEventId') || jsonb_build_object(
      'status', 'Pending', 'sequence', review_sequence - 1, 'currentStage', review_sequence - 1
    );
    after_state := after_state || jsonb_build_object('decision', review_decision);
  end if;

  if refs ? 'batchId' then
    before_state := case when review_sequence = 0
      then jsonb_build_object('batchId', refs->'batchId', 'batchStatus', 'Draft')
      else before_state || jsonb_build_object('batchStatus', 'Under Review')
    end;
    after_state := after_state || jsonb_build_object('batchStatus', case review_status
      when 'Pending' then 'Under Review' when 'Rejected' then 'Draft' else 'Approved'
    end);
  end if;

  return (entry.old_value is not distinct from before_state)
    and (entry.new_value is not distinct from after_state);
end $$;

create or replace function validate_commercial_candidate_approval_commit() returns trigger language plpgsql as $$
declare i commercial_candidate_approval_instances;p commercial_candidate_approval_policies;c commercial_rate_candidates;o commercial_candidate_owners;ev commercial_candidate_approval_events;rec commercial_candidate_approval_recipients;last commercial_candidate_approval_transitions;seq int;stage_no int;v_event_key text;state text;worker_user uuid;expected_users uuid[];expected_reasons text[];u uuid;tmpl jsonb;expected_operation text;
 audit_entity uuid;
 review_actor uuid;
 review_role text;
 review_decision text;
begin
 if tg_table_name='commercial_candidate_approval_instances' then
  i=new;seq=0;stage_no=0;v_event_key='approval.action_required';
  audit_entity=i.id;review_actor=i.requester_user_id;review_role=i.active_role;
 else
  select * into i from commercial_candidate_approval_instances where id=new.instance_id;
  seq=new.sequence;audit_entity=new.id;review_actor=new.actor_id;review_role=new.active_role;review_decision=new.decision;
 end if;
 select * into p from commercial_candidate_approval_policies where id=i.policy_id;select * into c from commercial_rate_candidates where id=i.candidate_id;select * into o from commercial_candidate_owners where id=i.owner_event_id;select * into last from commercial_candidate_approval_transitions where instance_id=i.id order by sequence desc limit 1;
 if p.id is null or c.id is null or o.id is null or not commercial_candidate_approval_is_current(i) then raise exception 'Candidate, owner or policy changed before commit.' using errcode='CCA04';end if;
 state=case when last.id is null then 'Pending' when last.decision='Rejected' then 'Rejected' when last.sequence=jsonb_array_length(p.definition->'stages') then 'Approved' else 'Pending' end;
 if tg_table_name='commercial_candidate_approval_transitions' then if new.decision='Rejected' then v_event_key='approval.rejected_or_correction_required';stage_no=new.stage;elsif new.sequence<jsonb_array_length(p.definition->'stages') then v_event_key='approval.action_required';stage_no=new.sequence;else v_event_key='approval.completed';stage_no=new.stage;end if;end if;
 if not exists(select 1 from approval_records a where a.entity_type='CommercialCandidateApproval' and a.entity_id=i.id::text and a.status=state and a.comments is null and a.due_at is null) then raise exception 'Commercial generic approval and stage must converge.' using errcode='CCA04';end if;
 expected_operation=case when tg_table_name='commercial_candidate_approval_instances' then i.operation_id else new.operation_id end;
 if nullif(current_setting('workos.commercial_review_state_audit', true), '') is not null
  and not exists (
    select 1 from audit_logs a
    where a.organization_id=i.organization_id and a.legal_entity_id=i.legal_entity_id
      and a.user_id=review_actor::text and a.active_role=review_role and a.module='Commercial Approval'
      and a.action=case when seq=0 then 'Request Candidate Approval' else 'Decide Candidate Approval' end
      and a.entity_type='CommercialCandidateApproval' and a.entity_id=audit_entity::text and a.operation_id=expected_operation
      and commercial_review_state_audit_matches(
        a,jsonb_build_object('approvalEventId',audit_entity,'instanceId',i.id),seq,review_decision,jsonb_array_length(p.definition->'stages')
      )
  )
 then raise exception 'Commercial review and status audit must commit together.' using errcode='CCA04';end if;
 select * into ev from commercial_candidate_approval_events where instance_id=i.id and transition_sequence=seq and commercial_candidate_approval_events.event_key=v_event_key;
 if v_event_key='approval.completed' and ev.id is null and exists(select 1 from commercial_candidate_approval_notification_failures where instance_id=i.id and transition_sequence=seq) then return null;end if;
 select t into tmpl from jsonb_array_elements(p.definition->'templates') t where t->>'key'=v_event_key;
 if ev.id is null or ev.stage<>stage_no or ev.policy_id<>p.id or ev.operation_id is distinct from expected_operation or ev.locale is distinct from p.definition->>'locale' or tmpl is null or ev.title is distinct from replace(replace(tmpl->>'subject','{{sourceRef}}','commercial-candidate/'||i.candidate_id::text),'{{stageNumber}}',(stage_no+1)::text) or ev.body is distinct from replace(replace(tmpl->>'body','{{sourceRef}}','commercial-candidate/'||i.candidate_id::text),'{{stageNumber}}',(stage_no+1)::text) or (select count(*) from commercial_candidate_approval_events where instance_id=i.id and transition_sequence=seq)<>1 then raise exception 'Exactly one sanitized canonical stage event is required.' using errcode='CCA04';end if;
 if v_event_key='approval.action_required' then expected_users=array_remove(array[(p.definition->'stages'->stage_no->>'userId')::uuid,
    commercial_delegated_stage_actor(i.id,stage_no,ev.created_at)],null);
 else
  if c.kind='cost' then
   if(select count(*) from users u join user_organization_scopes s on s.user_id=u.id where u.employee_record_id=c.binding_id and u.status='Active' and s.organization_id=i.organization_id and s.legal_entity_id=i.legal_entity_id and s.active)<>1 then raise exception 'Affected worker account unavailable.' using errcode='CCA04';end if;
   select u.id into worker_user from users u join user_organization_scopes s on s.user_id=u.id where u.employee_record_id=c.binding_id and u.status='Active' and s.organization_id=i.organization_id and s.legal_entity_id=i.legal_entity_id and s.active;
  end if;
  select array_agg(distinct x) into expected_users from unnest(case when v_event_key='approval.rejected_or_correction_required' then array[i.requester_user_id,o.owner_user_id,worker_user] else array[i.requester_user_id,worker_user] end)x where x is not null;
 end if;
 if(select count(*) from commercial_candidate_approval_recipients where event_id=ev.id)<>cardinality(expected_users) then raise exception 'The complete canonical recipient set is required.' using errcode='CCA04';end if;
 foreach u in array expected_users loop
  if not exists(select 1 from users usr join user_organization_scopes sc on sc.user_id=usr.id join user_roles ur on ur.user_id=usr.id join roles role on role.id=ur.role_id where usr.id=u and usr.status='Active' and sc.organization_id=i.organization_id and sc.legal_entity_id=i.legal_entity_id and sc.active and (exists(select 1 from role_permissions rp where rp.role_name=role.name and rp.permission_key='notifications.view' and rp.enabled) or exists(select 1 from user_permission_grants g where g.user_id=usr.id and g.permission_key='notifications.view')) and (exists(select 1 from role_permissions rp where rp.role_name=role.name and rp.permission_key='employees.view' and rp.enabled) or exists(select 1 from user_permission_grants g where g.user_id=usr.id and g.permission_key='employees.view'))) then raise exception 'Required notification recipient is no longer available.' using errcode='CCA04';end if;
  if v_event_key='approval.action_required' and not commercial_candidate_decider_valid(i.organization_id,i.legal_entity_id,c,u,p.definition->'stages'->stage_no->>'role') then raise exception 'Current-stage approver is unavailable.' using errcode='CCA04';end if;
  if v_event_key<>'approval.action_required' and u=i.requester_user_id and not commercial_approval_inbox_identity_valid(i.organization_id,i.legal_entity_id,c,u,i.active_role) then raise exception 'Requester source access is unavailable.' using errcode='CCA04';end if;
  select * into rec from commercial_candidate_approval_recipients where event_id=ev.id and user_id=u;
  select array_agg(reason order by reason) into expected_reasons from (select 'current_stage_approver' reason where v_event_key='approval.action_required' union all select 'requester' where v_event_key<>'approval.action_required' and u=i.requester_user_id union all select 'commercial_change_owner' where v_event_key='approval.rejected_or_correction_required' and u=o.owner_user_id union all select 'affected_worker' where v_event_key<>'approval.action_required' and u=worker_user) q;
  if rec.id is null or (select array_agg(x order by x) from unnest(rec.reasons)x) is distinct from expected_reasons then raise exception 'Mandatory recipient reasons must be exact.' using errcode='CCA04';end if;
  if (v_event_key<>'approval.completed' and (not rec.in_app or rec.channel_decision<>'Required')) or (rec.in_app and not exists(select 1 from commercial_candidate_approval_deliveries d where d.recipient_id=rec.id and d.channel='InApp' and d.status='Delivered')) then raise exception 'Every required in-app recipient must commit.' using errcode='CCA04';end if;
 end loop;return null;
end $$;

create or replace function validate_tm_billing_review_commit() returns trigger language plpgsql as $$
declare i tm_billing_eligibility_instances;p tm_billing_eligibility_policies;v commercial_tm_valuations;last tm_billing_eligibility_transitions;ev tm_billing_eligibility_notices;rec tm_billing_eligibility_recipients;evt billing_eligibility_events;seq int;stage_no int;v_event_key text;approval_status text;worker_id text;worker_user uuid;expected_users uuid[];expected_reasons text[];u uuid;tmpl jsonb;op text;review_actor uuid;review_role text;audit_entity uuid;review_decision text;
begin
 if tg_table_name='tm_billing_eligibility_instances' then i=new;seq=0;stage_no=0;v_event_key='approval.action_required';op=i.operation_id;review_actor=i.requester_user_id;review_role=i.active_role;audit_entity=i.id;else select * into i from tm_billing_eligibility_instances where id=new.instance_id;seq=new.sequence;op=new.operation_id;review_actor=new.actor_id;review_role=new.active_role;audit_entity=new.id;review_decision=new.decision;end if;
 select * into p from tm_billing_eligibility_policies where id=i.policy_id;select * into v from commercial_tm_valuations where id=i.snapshot_id;select * into last from tm_billing_eligibility_transitions where instance_id=i.id order by sequence desc limit 1;
 if p.id is null or v.id is null or not tm_billing_review_current(i) then raise exception 'Billing source, owner or policy changed before commit.' using errcode='TBE04';end if;
 if tg_table_name='tm_billing_eligibility_transitions' and (not tm_billing_actor_valid(i.organization_id,i.legal_entity_id,review_actor,review_role,'decider') or not tm_billing_worker_visible(i.organization_id,i.legal_entity_id,i.snapshot_id,review_actor,review_role)) then raise exception 'The named decider lost current scope before commit.' using errcode='TBE04';end if;
 approval_status=case when last.id is null then 'Pending' when last.decision='Rejected' then 'Rejected' when last.sequence=jsonb_array_length(p.definition->'stages') then 'Approved' else 'Pending' end;
 if tg_table_name='tm_billing_eligibility_transitions' then if new.decision='Rejected' then v_event_key='approval.rejected_or_correction_required';stage_no=new.stage;elsif new.sequence<jsonb_array_length(p.definition->'stages') then v_event_key='approval.action_required';stage_no=new.sequence;else v_event_key='approval.completed';stage_no=new.stage;end if;end if;
 if not exists(select 1 from approval_records a where a.entity_type='TmBillingEligibilityApproval' and a.entity_id=i.id::text and a.status=approval_status and a.comments is null and a.due_at is null) then raise exception 'Generic approval and protected decision must converge.' using errcode='TBE04';end if;
 if not exists(select 1 from audit_logs a where a.organization_id=i.organization_id and a.legal_entity_id=i.legal_entity_id and a.user_id=review_actor::text and a.active_role=review_role and a.module='T&M Billing Eligibility' and a.action=(case when tg_table_name='tm_billing_eligibility_instances' then 'Request Review' else 'Decide Review' end) and a.entity_id=audit_entity::text and a.operation_id=op and commercial_review_state_audit_matches(
    a,jsonb_build_object('instanceId',i.id,'snapshotId',i.snapshot_id),seq,review_decision,jsonb_array_length(p.definition->'stages')
  )) then raise exception 'Review and redacted audit must commit together.' using errcode='TBE04';end if;
 if approval_status='Approved' then
  select * into evt from billing_eligibility_events where instance_id=i.id and decision_id=last.id and snapshot_id=i.snapshot_id;
  if evt.id is null or not exists(select 1 from approved_unbilled_items item where item.event_id=evt.id and item.organization_id=i.organization_id and item.legal_entity_id=i.legal_entity_id) then raise exception 'Final approval requires one event and register item.' using errcode='TBE04';end if;
 elsif exists(select 1 from billing_eligibility_events where instance_id=i.id) then raise exception 'Pending or rejected decisions cannot create eligibility.' using errcode='TBE04';end if;
 select * into ev from tm_billing_eligibility_notices where instance_id=i.id and transition_sequence=seq and tm_billing_eligibility_notices.event_key=v_event_key;
 if v_event_key='approval.completed' and ev.id is null and exists(select 1 from tm_billing_eligibility_notice_failures where instance_id=i.id and transition_sequence=seq) then return null;end if;
 select x into tmpl from jsonb_array_elements(p.definition->'templates') x where x->>'key'=v_event_key;
 if ev.id is null or ev.stage<>stage_no or ev.policy_id<>p.id or ev.operation_id is distinct from op or ev.locale is distinct from p.definition->>'locale' or tmpl is null or ev.title is distinct from replace(replace(tmpl->>'subject','{{sourceRef}}','tm-eligibility/'||i.snapshot_id::text),'{{stageNumber}}',(stage_no+1)::text) or ev.body is distinct from replace(replace(tmpl->>'body','{{sourceRef}}','tm-eligibility/'||i.snapshot_id::text),'{{stageNumber}}',(stage_no+1)::text) or(select count(*) from tm_billing_eligibility_notices where instance_id=i.id and transition_sequence=seq)<>1 then raise exception 'One canonical sanitized stage event is required.' using errcode='TBE04';end if;
 if v_event_key='approval.action_required' then expected_users=array[(p.definition->'stages'->stage_no->>'userId')::uuid];
 else
  select h.employee_id into worker_id from timesheets h join work_submission_evidence s on s.timesheet_id=h.id where s.id=v.submission_id;
  if(select count(*) from users usr join user_organization_scopes sc on sc.user_id=usr.id where usr.employee_record_id=worker_id and usr.status='Active' and sc.organization_id=i.organization_id and sc.legal_entity_id=i.legal_entity_id and sc.active)<>1 then raise exception 'Affected worker account unavailable.' using errcode='TBE04';end if;
  select usr.id into worker_user from users usr join user_organization_scopes sc on sc.user_id=usr.id where usr.employee_record_id=worker_id and usr.status='Active' and sc.organization_id=i.organization_id and sc.legal_entity_id=i.legal_entity_id and sc.active;
  select array_agg(distinct x) into expected_users from unnest(case when v_event_key='approval.rejected_or_correction_required' then array[i.requester_user_id,i.owner_user_id,worker_user] else array[i.requester_user_id,worker_user] end)x where x is not null;
 end if;
 if(select count(*) from tm_billing_eligibility_recipients where event_id=ev.id)<>cardinality(expected_users) then raise exception 'The complete canonical recipient set is required.' using errcode='TBE04';end if;
 foreach u in array expected_users loop
  if not exists(select 1 from users usr join user_organization_scopes sc on sc.user_id=usr.id join user_roles ur on ur.user_id=usr.id join roles role on role.id=ur.role_id where usr.id=u and usr.status='Active' and sc.organization_id=i.organization_id and sc.legal_entity_id=i.legal_entity_id and sc.active and (exists(select 1 from role_permissions rp where rp.role_name=role.name and rp.permission_key='notifications.view' and rp.enabled) or exists(select 1 from user_permission_grants g where g.user_id=usr.id and g.permission_key='notifications.view')) and (exists(select 1 from role_permissions rp where rp.role_name=role.name and rp.permission_key='employees.view' and rp.enabled) or exists(select 1 from user_permission_grants g where g.user_id=usr.id and g.permission_key='employees.view'))) then raise exception 'Required notification recipient is unavailable.' using errcode='TBE04';end if;
  if v_event_key='approval.action_required' and (not tm_billing_worker_visible(i.organization_id,i.legal_entity_id,i.snapshot_id,u,p.definition->'stages'->stage_no->>'role') or not tm_billing_actor_valid(i.organization_id,i.legal_entity_id,u,p.definition->'stages'->stage_no->>'role','decider')) then raise exception 'Current-stage approver is unavailable.' using errcode='TBE04';end if;
  select * into rec from tm_billing_eligibility_recipients where event_id=ev.id and user_id=u;
  select array_agg(reason order by reason) into expected_reasons from(select 'current_stage_approver' reason where v_event_key='approval.action_required' union all select 'requester' where v_event_key<>'approval.action_required' and u=i.requester_user_id union all select 'commercial_change_owner' where v_event_key='approval.rejected_or_correction_required' and u=i.owner_user_id union all select 'affected_worker' where v_event_key<>'approval.action_required' and u=worker_user) q;
  if rec.id is null or(select array_agg(x order by x) from unnest(rec.reasons)x) is distinct from expected_reasons then raise exception 'Mandatory recipient reasons must be exact.' using errcode='TBE04';end if;
  if(v_event_key<>'approval.completed' and(not rec.in_app or rec.channel_decision<>'Required')) or(rec.in_app and not exists(select 1 from tm_billing_eligibility_deliveries d where d.recipient_id=rec.id and d.channel='InApp' and d.status='Delivered')) then raise exception 'Each required in-app recipient must commit.' using errcode='TBE04';end if;
 end loop;return null;
end $$;

create or replace function validate_milestone_billing_commit() returns trigger language plpgsql as $$
declare i milestone_billing_instances;p milestone_billing_policies;last milestone_billing_transitions;notice milestone_billing_notices;rec milestone_billing_recipients;event billing_eligibility_events;seq integer;stage_no integer;v_event_key text;state text;op text;actor uuid;actor_role text;audit_id uuid;review_decision text;expected_users uuid[];expected_reasons text[];who uuid;template jsonb;pref boolean;expected_channel text;
begin
 if tg_table_name='milestone_billing_instances' then i=new;seq=0;stage_no=0;v_event_key='approval.action_required';op=i.operation_id;actor=i.requester_user_id;actor_role=i.active_role;audit_id=i.id;
 else select * into i from milestone_billing_instances where id=new.instance_id;seq=new.sequence;op=new.operation_id;actor=new.actor_id;actor_role=new.active_role;audit_id=new.id;review_decision=new.decision;end if;
 select * into p from milestone_billing_policies where id=i.policy_id;select * into last from milestone_billing_transitions where instance_id=i.id order by sequence desc limit 1;
 if p.id is null or not milestone_billing_review_current(i) then raise exception 'Milestone source, owner or policy changed before commit.' using errcode='MBE04';end if;
 if tg_table_name='milestone_billing_transitions' and not milestone_billing_actor_valid(i.organization_id,i.legal_entity_id,actor,actor_role,'decider') then raise exception 'Named approver lost authority before commit.' using errcode='MBE04';end if;
 state=case when last.id is null then 'Pending' when last.decision='Rejected' then 'Rejected' when last.sequence=jsonb_array_length(p.definition->'stages') then 'Approved' else 'Pending' end;
 if tg_table_name='milestone_billing_transitions' then if new.decision='Rejected' then v_event_key='approval.rejected_or_correction_required';stage_no=new.stage;elsif new.sequence<jsonb_array_length(p.definition->'stages') then v_event_key='approval.action_required';stage_no=new.sequence;else v_event_key='approval.completed';stage_no=new.stage;end if;end if;
 if not exists(select 1 from approval_records a where a.entity_type='MilestoneBillingEligibilityApproval' and a.entity_id=i.id::text and a.status=state and a.comments is null and a.due_at is null) then raise exception 'Compatibility and protected decision must converge.' using errcode='MBE04';end if;
 if not exists(select 1 from audit_logs a where a.organization_id=i.organization_id and a.legal_entity_id=i.legal_entity_id and a.user_id=actor::text and a.active_role=actor_role and a.module='Milestone Billing Eligibility' and a.action=(case when tg_table_name='milestone_billing_instances' then 'Request Review' else 'Decide Review' end) and a.entity_id=audit_id::text and a.operation_id=op and commercial_review_state_audit_matches(
    a,jsonb_build_object('instanceId',i.id,'milestoneId',i.milestone_id),seq,review_decision,jsonb_array_length(p.definition->'stages')
  )) then raise exception 'Review and redacted audit must commit together.' using errcode='MBE04';end if;
 if state='Approved' then
  select * into event from billing_eligibility_events where milestone_instance_id=i.id and milestone_decision_id=last.id and source_type='MILESTONE_ACCEPTANCE';
  if event.id is null or not exists(select 1 from approved_unbilled_items item where item.event_id=event.id and item.source_type=event.source_type and item.organization_id=i.organization_id and item.legal_entity_id=i.legal_entity_id) then raise exception 'Final approval requires one event and register item.' using errcode='MBE04';end if;
 elsif exists(select 1 from billing_eligibility_events where milestone_instance_id=i.id) then raise exception 'Pending or rejected decisions cannot create eligibility.' using errcode='MBE04';end if;
 select * into notice from milestone_billing_notices where instance_id=i.id and transition_sequence=seq and milestone_billing_notices.event_key=v_event_key;
 if v_event_key='approval.completed' and notice.id is null and exists(select 1 from milestone_billing_notice_failures where instance_id=i.id and transition_sequence=seq) then return null;end if;
 select value into template from jsonb_array_elements(p.definition->'templates') where value->>'key'=v_event_key;
 if notice.id is null or notice.stage<>stage_no or notice.policy_id<>p.id or notice.operation_id is distinct from op or notice.locale is distinct from p.definition->>'locale' or template is null or notice.title is distinct from replace(replace(template->>'subject','{{sourceRef}}','milestone/'||i.milestone_id),'{{stageNumber}}',(stage_no+1)::text) or notice.body is distinct from replace(replace(template->>'body','{{sourceRef}}','milestone/'||i.milestone_id),'{{stageNumber}}',(stage_no+1)::text) then raise exception 'One configured canonical notice is required.' using errcode='MBE04';end if;
 if v_event_key='approval.action_required' then expected_users=array[(p.definition->'stages'->stage_no->>'userId')::uuid];
 elsif v_event_key='approval.rejected_or_correction_required' then select array_agg(distinct x order by x) into expected_users from unnest(array[i.requester_user_id,i.owner_user_id])x;
 else expected_users=array[i.requester_user_id];end if;
 if (select array_agg(user_id order by user_id) from milestone_billing_recipients where event_id=notice.id) is distinct from expected_users then raise exception 'Every expected recipient must be recorded atomically.' using errcode='MBE04';end if;
 foreach who in array expected_users loop
  select * into rec from milestone_billing_recipients where event_id=notice.id and user_id=who;
  expected_reasons=case when v_event_key='approval.action_required' then array['current_stage_approver']::text[] when v_event_key='approval.completed' then array['requester']::text[] when who=i.requester_user_id and who=i.owner_user_id then array['commercial_change_owner','requester']::text[] when who=i.requester_user_id then array['requester']::text[] else array['commercial_change_owner']::text[] end;
  select n.in_app into pref from notification_preferences n join users u on u.employee_record_id=n.employee_id where u.id=who and n.event_type=v_event_key;
  expected_channel=case when v_event_key<>'approval.completed' then 'Required' when not (p.definition->>'completionInApp')::boolean then 'SuppressedPolicy' when pref=false then 'SuppressedPreference' else 'Enabled' end;
  if rec.reasons<>expected_reasons or rec.channel_decision<>expected_channel or rec.in_app<>(expected_channel in ('Required','Enabled')) or(rec.in_app and not exists(select 1 from milestone_billing_deliveries d where d.recipient_id=rec.id)) or(not rec.in_app and exists(select 1 from milestone_billing_deliveries d where d.recipient_id=rec.id)) then raise exception 'Recipient reasons and required delivery must match.' using errcode='MBE04';end if;
 end loop;return null;
end $$;

create or replace function complete_invoice_batch_review() returns trigger language plpgsql as $$
declare i invoice_batch_approval_instances;p invoice_batch_approval_policies;last_decision invoice_batch_approval_transitions;ev invoice_batch_approval_notices;rec invoice_batch_approval_recipients;seq int;stage_no int;v_event_key text;v_status text;op text;actor uuid;held_role text;audit_entity uuid;review_decision text;expected_users uuid[];u uuid;reasons text[];tmpl jsonb;begin
 if tg_table_name='invoice_batch_approval_instances' then i=new;seq=0;stage_no=0;v_event_key='approval.action_required';op=i.operation_id;actor=i.requester_user_id;held_role=i.active_role;audit_entity=i.id;
 else select * into i from invoice_batch_approval_instances where id=new.instance_id;seq=new.sequence;op=new.operation_id;actor=new.actor_id;held_role=new.active_role;audit_entity=new.id;review_decision=new.decision;end if;
 select * into p from invoice_batch_approval_policies where id=i.policy_id;select * into last_decision from invoice_batch_approval_transitions where instance_id=i.id order by sequence desc limit 1;
 if p.id is null or not invoice_batch_approval_pin_current(i) then raise exception 'Source, occupancy, owner or requester changed before commit.' using errcode='IBA03';end if;
 if tg_table_name='invoice_batch_approval_transitions' and (not invoice_batch_approval_actor_valid(i.organization_id,i.legal_entity_id,actor,held_role,'decider') or exists(select 1 from invoice_draft_lines l where l.batch_id=i.batch_id and not invoice_source_line_visible(i.organization_id,i.legal_entity_id,l.batch_id,l.item_id,actor,held_role))) then raise exception 'Decider authority or scope changed before commit.' using errcode='IBA03';end if;
 v_status=case when last_decision.id is null then 'Pending' when last_decision.decision='Rejected' then 'Rejected' when last_decision.sequence=jsonb_array_length(p.definition->'stages') then 'Approved' else 'Pending' end;
 if tg_table_name='invoice_batch_approval_transitions' then if new.decision='Rejected' then v_event_key='approval.rejected_or_correction_required';stage_no=new.stage;elsif new.sequence<jsonb_array_length(p.definition->'stages') then v_event_key='approval.action_required';stage_no=new.sequence;else v_event_key='approval.completed';stage_no=new.stage;end if;end if;
 if not exists(select 1 from approval_records a where a.entity_type='InvoiceBatchApproval' and a.entity_id=i.id::text and a.status=v_status and a.comments is null and a.due_at is null) or invoice_batch_governed_state(i.batch_id) is distinct from (case when v_status='Pending' then 'Under Review' when v_status='Rejected' then 'Draft' else 'Approved' end) then raise exception 'Generic approval and batch state must converge.' using errcode='IBA03';end if;
 if not exists(select 1 from audit_logs a where a.organization_id=i.organization_id and a.legal_entity_id=i.legal_entity_id and a.user_id=actor::text and a.active_role=held_role and a.module='Invoice Batch Approval' and a.action=(case when tg_table_name='invoice_batch_approval_instances' then 'Request Review' else 'Decide Review' end) and a.entity_id=audit_entity::text and a.operation_id=op and commercial_review_state_audit_matches(
    a,jsonb_build_object('instanceId',i.id,'batchId',i.batch_id),seq,review_decision,jsonb_array_length(p.definition->'stages')
  )) then raise exception 'Review and redacted audit must commit together.' using errcode='IBA03';end if;
 select * into ev from invoice_batch_approval_notices where instance_id=i.id and transition_sequence=seq and invoice_batch_approval_notices.event_key=v_event_key;
 if v_event_key='approval.completed' and ev.id is null and exists(select 1 from invoice_batch_approval_notice_failures where instance_id=i.id and transition_sequence=seq) then return null;end if;
 select x into tmpl from jsonb_array_elements(p.definition->'templates') x where x->>'key'=v_event_key;
 if ev.id is null or ev.stage<>stage_no or ev.policy_id<>p.id or ev.operation_id is distinct from op or ev.locale is distinct from p.definition->>'locale' or tmpl is null or ev.title is distinct from replace(replace(tmpl->>'subject','{{sourceRef}}','invoice-batch/'||i.batch_id::text),'{{stageNumber}}',(stage_no+1)::text) or ev.body is distinct from replace(replace(tmpl->>'body','{{sourceRef}}','invoice-batch/'||i.batch_id::text),'{{stageNumber}}',(stage_no+1)::text) or(select count(*) from invoice_batch_approval_notices where instance_id=i.id and transition_sequence=seq)<>1 then raise exception 'One sanitized canonical stage event is required.' using errcode='IBA03';end if;
 if v_event_key='approval.action_required' and (not invoice_batch_approval_actor_valid(i.organization_id,i.legal_entity_id,(p.definition->'stages'->stage_no->>'userId')::uuid,p.definition->'stages'->stage_no->>'role','decider') or exists(select 1 from invoice_draft_lines l where l.batch_id=i.batch_id and not invoice_source_line_visible(i.organization_id,i.legal_entity_id,l.batch_id,l.item_id,(p.definition->'stages'->stage_no->>'userId')::uuid,p.definition->'stages'->stage_no->>'role'))) then raise exception 'Current-stage authority and scope must persist through commit.' using errcode='IBA03';end if;
 select array_agg(distinct x.recipient order by x.recipient) into expected_users from invoice_batch_expected_recipients(i,v_event_key,stage_no) x;
 if expected_users is null or(select count(*) from invoice_batch_approval_recipients where event_id=ev.id)<>cardinality(expected_users) then raise exception 'The complete protected recipient set is required.' using errcode='IBA03';end if;
 foreach u in array expected_users loop
  if not exists(select 1 from users usr join user_organization_scopes sc on sc.user_id=usr.id join user_roles ur on ur.user_id=usr.id join roles role on role.id=ur.role_id where usr.id=u and usr.status='Active' and sc.organization_id=i.organization_id and sc.legal_entity_id=i.legal_entity_id and sc.active and (exists(select 1 from role_permissions rp where rp.role_name=role.name and rp.permission_key='notifications.view' and rp.enabled) or exists(select 1 from user_permission_grants g where g.user_id=usr.id and g.permission_key='notifications.view')) and (exists(select 1 from role_permissions rp where rp.role_name=role.name and rp.permission_key='employees.view' and rp.enabled) or exists(select 1 from user_permission_grants g where g.user_id=usr.id and g.permission_key='employees.view'))) then raise exception 'A protected recipient lost current authority.' using errcode='IBA03';end if;
  select array_agg(distinct x.reason order by x.reason) into reasons from invoice_batch_expected_recipients(i,v_event_key,stage_no) x where x.recipient=u;
  select * into rec from invoice_batch_approval_recipients where event_id=ev.id and user_id=u;
  if rec.id is null or(select array_agg(x order by x) from unnest(rec.reasons)x) is distinct from reasons or(v_event_key<>'approval.completed' and(not rec.in_app or rec.channel_decision<>'Required')) or(rec.in_app and not exists(select 1 from invoice_batch_approval_deliveries d where d.recipient_id=rec.id and d.channel='InApp' and d.status='Delivered')) then raise exception 'Every exact recipient and required in-app delivery must commit.' using errcode='IBA03';end if;
 end loop;return null;
end $$;
