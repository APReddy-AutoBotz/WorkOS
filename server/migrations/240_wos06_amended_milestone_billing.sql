-- Resolve commercial versions for the milestone due date. The operational
-- lifecycle is checked separately on the day of review or invoice preparation.
alter table milestone_billing_instances add column source_terms jsonb;
alter table milestone_billing_instances add constraint milestone_billing_terms_object
  check (source_terms is null or jsonb_typeof(source_terms)='object');

create function milestone_billing_resolved_terms(org text,legal text,eng text,milestone text) returns jsonb
language sql stable set search_path=pg_catalog,public,pg_temp as $$
  select jsonb_build_object('contractVersionId',v.id,'contractAmendmentId',ca.id,'engagementAmendmentId',ea.id)
  from commercial_milestones m join commercial_engagements e
    on (e.organization_id,e.legal_entity_id,e.id)=(m.organization_id,m.legal_entity_id,m.engagement_id)
  join commercial_lifecycle_events initial on (initial.organization_id,initial.legal_entity_id,initial.entity_type,initial.entity_id,initial.sequence)
    =(org,legal,'Contract',e.contract_id,1)
  left join lateral (
    select a.id,a.contract_version_id,a.starts_on,a.ends_on from commercial_amendments a
    where (a.organization_id,a.legal_entity_id,a.entity_type,a.entity_id,a.contract_id)=(org,legal,'Contract',e.contract_id,e.contract_id)
      and a.effective_on<=m.due_on order by a.effective_on desc limit 1
  ) ca on true
  left join lateral (
    select a.id,a.contract_version_id,a.starts_on,a.ends_on from commercial_amendments a
    where (a.organization_id,a.legal_entity_id,a.entity_type,a.entity_id,a.contract_id)=(org,legal,'Engagement',e.id,e.contract_id)
      and a.effective_on<=m.due_on order by a.effective_on desc limit 1
  ) ea on true
  join commercial_contract_versions v on (v.organization_id,v.legal_entity_id,v.contract_id,v.id)
    =(org,legal,e.contract_id,coalesce(ca.contract_version_id,initial.contract_version_id))
    and v.id=coalesce(ea.contract_version_id,e.contract_version_id)
  where (m.organization_id,m.legal_entity_id,m.engagement_id,m.id)=(org,legal,eng,milestone)
    and e.origin='manual' and e.billable and e.model='milestone' and v.model=e.model
    and e.client_id is not null and m.amount>0 and m.currency=e.currency and m.currency=v.currency
    and v.effective_from<=m.due_on and m.due_on between v.starts_on and v.ends_on
    and m.due_on between coalesce(ca.starts_on,v.starts_on) and coalesce(ca.ends_on,v.ends_on)
    and m.due_on between coalesce(ea.starts_on,e.starts_on) and coalesce(ea.ends_on,e.ends_on);
$$;

create function milestone_billing_source_active(org text,legal text,eng text,milestone text,eng_lifecycle text,contract_lifecycle text)
returns boolean language sql stable set search_path=pg_catalog,public,pg_temp as $$
  select exists (
    select from commercial_milestones m join commercial_engagements e
      on (e.organization_id,e.legal_entity_id,e.id)=(m.organization_id,m.legal_entity_id,m.engagement_id)
    join lateral (select l.id,l.state from commercial_lifecycle_events l
      where (l.organization_id,l.legal_entity_id,l.entity_type,l.entity_id)=(org,legal,'Engagement',e.id)
        and l.effective_on<=(statement_timestamp() at time zone 'UTC')::date order by l.sequence desc limit 1)
      el on el.id=eng_lifecycle and el.state='Active'
    join lateral (select l.id,l.state from commercial_lifecycle_events l
      where (l.organization_id,l.legal_entity_id,l.entity_type,l.entity_id)=(org,legal,'Contract',e.contract_id)
        and l.effective_on<=(statement_timestamp() at time zone 'UTC')::date order by l.sequence desc limit 1)
      cl on cl.id=contract_lifecycle and cl.state='Active'
    where (m.organization_id,m.legal_entity_id,m.engagement_id,m.id)=(org,legal,eng,milestone)
      and e.origin='manual' and e.model='milestone' and e.billable
      and e.client_id is not null and e.contract_id is not null and m.amount>0 and m.currency=e.currency
  );
$$;

create or replace function milestone_billing_source_valid(org text,legal text,eng text,milestone text,eng_lifecycle text,contract_lifecycle text)
returns boolean language sql stable as $$
  select milestone_billing_source_active(org,legal,eng,milestone,eng_lifecycle,contract_lifecycle)
    and milestone_billing_resolved_terms(org,legal,eng,milestone) is not null;
$$;

create function milestone_billing_amended_terms(terms jsonb) returns jsonb
language sql immutable set search_path=pg_catalog,public,pg_temp as $$
  select case when terms->>'contractAmendmentId' is not null or terms->>'engagementAmendmentId' is not null then terms end;
$$;

create function milestone_billing_review_source_current(i milestone_billing_instances) returns boolean
language sql stable set search_path=pg_catalog,public,pg_temp as $$
  select milestone_billing_source_active(i.organization_id,i.legal_entity_id,i.engagement_id,i.milestone_id,i.engagement_lifecycle_id,i.contract_lifecycle_id)
    and (exists(select from billing_eligibility_events ev where ev.milestone_instance_id=i.id and ev.source_type='MILESTONE_ACCEPTANCE')
      or exists(select from milestone_billing_resolved_terms(i.organization_id,i.legal_entity_id,i.engagement_id,i.milestone_id) resolved(terms)
        where terms is not null and i.source_terms is not distinct from milestone_billing_amended_terms(terms)));
$$;

-- There are no changes to existing v1 evidence bytes. Amended reviews carry
-- v2 source evidence in the existing item and invoice evidence envelope.
create function milestone_billing_event_evidence(i milestone_billing_instances,decision_id uuid) returns jsonb
language sql stable set search_path=pg_catalog,public,pg_temp as $$
  select jsonb_build_object('milestoneId',m.id,'sourceVersion',case when i.source_terms is null then 1 else 2 end,
    'engagementId',e.id,'contractVersionId',coalesce(i.source_terms->>'contractVersionId',e.contract_version_id),
    'engagementLifecycleId',i.engagement_lifecycle_id,'contractLifecycleId',i.contract_lifecycle_id,
    'dueOn',to_char(m.due_on,'YYYY-MM-DD'),'evidence',i.evidence,'ownerUserId',i.owner_user_id,'ownerRole',i.owner_role,
    'policyId',i.policy_id,'decisionId',decision_id,'currency',m.currency,'amount',trim_scale(m.amount)::text)
    || case when i.source_terms is null then '{}'::jsonb else i.source_terms - 'contractVersionId' end
  from commercial_milestones m join commercial_engagements e
    on (e.organization_id,e.legal_entity_id,e.id)=(m.organization_id,m.legal_entity_id,m.engagement_id)
  where (m.organization_id,m.legal_entity_id,m.engagement_id,m.id)=(i.organization_id,i.legal_entity_id,i.engagement_id,i.milestone_id);
$$;

create or replace function milestone_billing_review_current(i milestone_billing_instances) returns boolean language sql stable as $$
 select milestone_billing_review_source_current(i)
  and exists(select 1 from milestone_billing_policies p where p.id=i.policy_id and p.organization_id=i.organization_id and p.legal_entity_id=i.legal_entity_id and p.engagement_id=i.engagement_id
   and p.effective_from<=(clock_timestamp() at time zone 'UTC')::date and p.id=(select id from milestone_billing_policies where organization_id=i.organization_id and legal_entity_id=i.legal_entity_id and engagement_id=i.engagement_id and effective_from<=(clock_timestamp() at time zone 'UTC')::date order by effective_from desc,sequence desc limit 1)
   and valid_milestone_billing_evidence(i.evidence,p.definition->'evidenceKinds'))
  and milestone_billing_actor_valid(i.organization_id,i.legal_entity_id,i.requester_user_id,i.active_role,'manager')
  and milestone_billing_actor_valid(i.organization_id,i.legal_entity_id,i.owner_user_id,i.owner_role,'manager')
  and not exists(select 1 from milestone_billing_invalidations z where z.instance_id=i.id)
  and not exists(select 1 from milestone_billing_owner_losses z where z.instance_id=i.id)
$$;

-- Guard append operations; deferred transaction and inbox checks validate commits.
create or replace function guard_milestone_billing_append() returns trigger language plpgsql as $$
declare ctx jsonb;i milestone_billing_instances;p milestone_billing_policies;prior milestone_billing_policies;t milestone_billing_transitions;e commercial_engagements;m commercial_milestones;ev billing_eligibility_events;notice milestone_billing_notices;rec milestone_billing_recipients;stage_def jsonb;template jsonb;n integer;recipient_role text;expected_reasons text[];expected_channel text;pref boolean;
begin
 begin ctx=nullif(current_setting('workos.milestone_billing_context',true),'')::jsonb;exception when others then ctx=null;end;
 if ctx is null or not exists(select 1 from users u join user_roles ur on ur.user_id=u.id join roles r on r.id=ur.role_id join user_organization_scopes sc on sc.user_id=u.id where u.id::text=ctx->>'actorId' and u.status='Active' and r.name=ctx->>'activeRole' and sc.organization_id=ctx->>'organizationId' and sc.legal_entity_id=ctx->>'legalEntityId' and sc.active) then raise exception 'Use the authenticated scoped milestone billing command.' using errcode='MBE01';end if;
 if tg_table_name='milestone_billing_policies' then
  perform pg_advisory_xact_lock(hashtextextended('commercial-lifecycle:'||new.organization_id||':'||new.legal_entity_id,0));
  perform pg_advisory_xact_lock(hashtext('milestone-billing-policy:'||new.organization_id||':'||new.legal_entity_id||':'||new.engagement_id));
  perform lock_commercial_candidate_identity(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role);
  select * into e from commercial_engagements where organization_id=new.organization_id and legal_entity_id=new.legal_entity_id and id=new.engagement_id for share;
  select * into prior from milestone_billing_policies where organization_id=new.organization_id and legal_entity_id=new.legal_entity_id and engagement_id=new.engagement_id order by sequence desc limit 1;
  if new.id::text is distinct from ctx->>'policyId' or new.organization_id is distinct from ctx->>'organizationId' or new.legal_entity_id is distinct from ctx->>'legalEntityId' or new.actor_id::text is distinct from ctx->>'actorId' or new.active_role is distinct from ctx->>'activeRole' or new.operation_id is distinct from ctx->>'operationId' or not milestone_billing_actor_valid(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role,'manager') or e.id is null or e.origin<>'manual' or e.model<>'milestone' or not e.billable or new.definition->>'engagementId' is distinct from e.id or new.sequence<>coalesce(prior.sequence,0)+1 or new.previous_id is distinct from prior.id or new.effective_from<(clock_timestamp() at time zone 'UTC')::date or(prior.id is not null and new.effective_from<prior.effective_from) then raise exception 'Explicit current scoped milestone policy required.' using errcode='MBE01';end if;
  for stage_def in select value from jsonb_array_elements(new.definition->'stages') loop perform lock_commercial_candidate_identity(new.organization_id,new.legal_entity_id,(stage_def->>'userId')::uuid,stage_def->>'role');if not milestone_billing_actor_valid(new.organization_id,new.legal_entity_id,(stage_def->>'userId')::uuid,stage_def->>'role','decider') then raise exception 'Each named approver needs current separate eligibility authority.' using errcode='MBE01';end if;end loop;return new;
 elsif tg_table_name='milestone_billing_instances' then
  perform pg_advisory_xact_lock(hashtextextended('commercial-lifecycle:'||new.organization_id||':'||new.legal_entity_id,0));
  perform pg_advisory_xact_lock(hashtext('milestone-billing-source:'||new.organization_id||':'||new.legal_entity_id||':'||new.milestone_id));
  perform pg_advisory_xact_lock(hashtext('milestone-billing-policy:'||new.organization_id||':'||new.legal_entity_id||':'||new.engagement_id));
  perform lock_commercial_candidate_identity(new.organization_id,new.legal_entity_id,new.requester_user_id,new.active_role);perform lock_commercial_candidate_identity(new.organization_id,new.legal_entity_id,new.owner_user_id,new.owner_role);
  select * into p from milestone_billing_policies where id=new.policy_id;
  new.source_terms:=ctx->'expectedSourceTerms';
  if new.source_terms='null'::jsonb then new.source_terms:=null;end if;
  if new.id::text is distinct from ctx->>'instanceId' or new.organization_id is distinct from ctx->>'organizationId' or new.legal_entity_id is distinct from ctx->>'legalEntityId' or new.requester_user_id::text is distinct from ctx->>'actorId' or new.active_role is distinct from ctx->>'activeRole' or new.operation_id is distinct from ctx->>'operationId' or not milestone_billing_review_current(new) or exists(select 1 from billing_eligibility_events where milestone_instance_id in(select id from milestone_billing_instances where milestone_id=new.milestone_id)) then raise exception 'An exact current milestone, named owner, policy and explicit evidence are required.' using errcode='MBE02';end if;
  for stage_def in select value from jsonb_array_elements(p.definition->'stages') loop perform lock_commercial_candidate_identity(new.organization_id,new.legal_entity_id,(stage_def->>'userId')::uuid,stage_def->>'role');if (stage_def->>'userId')::uuid in (new.requester_user_id,new.owner_user_id) or not milestone_billing_actor_valid(new.organization_id,new.legal_entity_id,(stage_def->>'userId')::uuid,stage_def->>'role','decider') then raise exception 'Each named approver must be independent and currently authorized.' using errcode='MBE02';end if;end loop;
  if exists(select 1 from milestone_billing_instances x where x.organization_id=new.organization_id and x.legal_entity_id=new.legal_entity_id and x.milestone_id=new.milestone_id and not exists(select 1 from milestone_billing_invalidations z where z.instance_id=x.id) and not exists(select 1 from milestone_billing_owner_losses z where z.instance_id=x.id) and not exists(select 1 from milestone_billing_transitions q join milestone_billing_policies pol on pol.id=x.policy_id where q.instance_id=x.id and(q.decision='Rejected' or q.sequence=jsonb_array_length(pol.definition->'stages')))) then raise exception 'A current milestone review is already pending.' using errcode='MBE02';end if;return new;
 elsif tg_table_name='milestone_billing_reads' then
  if new.user_id::text is distinct from ctx->>'actorId' or not exists(select 1 from milestone_billing_recipients recipient_row join milestone_billing_notices notif on notif.id=recipient_row.event_id join milestone_billing_instances x on x.id=notif.instance_id where recipient_row.id=new.recipient_id and recipient_row.user_id=new.user_id and recipient_row.in_app and x.organization_id=ctx->>'organizationId' and x.legal_entity_id=ctx->>'legalEntityId' and milestone_billing_actor_valid(x.organization_id,x.legal_entity_id,new.user_id,ctx->>'activeRole','viewer')) then raise exception 'Only the currently authorized recipient may acknowledge.' using errcode='MBE01';end if;return new;
 elsif tg_table_name='milestone_billing_deliveries' then select x.* into i from milestone_billing_instances x join milestone_billing_notices notif on notif.instance_id=x.id join milestone_billing_recipients recipient_row on recipient_row.event_id=notif.id where recipient_row.id=new.recipient_id and recipient_row.in_app;
 elsif tg_table_name='milestone_billing_recipients' then select x.* into i from milestone_billing_instances x join milestone_billing_notices notif on notif.instance_id=x.id where notif.id=new.event_id;
 elsif tg_table_name='approved_unbilled_items' then select * into ev from billing_eligibility_events where id=new.event_id;select * into i from milestone_billing_instances where id=ev.milestone_instance_id;
 elsif tg_table_name='billing_eligibility_events' then select * into i from milestone_billing_instances where id=new.milestone_instance_id;
 else select * into i from milestone_billing_instances where id=new.instance_id;end if;
 if i.id is null or i.id::text is distinct from ctx->>'instanceId' or i.organization_id is distinct from ctx->>'organizationId' or i.legal_entity_id is distinct from ctx->>'legalEntityId' then raise exception 'Scoped milestone review is unavailable.' using errcode='MBE01';end if;
 if tg_table_name='milestone_billing_invalidations' then
  perform pg_advisory_xact_lock(hashtext('milestone-billing-source:'||i.organization_id||':'||i.legal_entity_id||':'||i.milestone_id));perform lock_commercial_candidate_identity(i.organization_id,i.legal_entity_id,new.actor_id,new.active_role);
  select * into p from milestone_billing_policies where id=i.policy_id;select * into t from milestone_billing_transitions where instance_id=i.id order by sequence desc limit 1;
  if new.actor_id::text is distinct from ctx->>'actorId' or new.active_role is distinct from ctx->>'activeRole' or new.operation_id is distinct from ctx->>'operationId' or not milestone_billing_actor_valid(i.organization_id,i.legal_entity_id,new.actor_id,new.active_role,'manager') or t.decision='Rejected' or coalesce(t.sequence,0)>=jsonb_array_length(p.definition->'stages') then raise exception 'Only an authorized pending review may be invalidated.' using errcode='MBE02';end if;return new;
 elsif tg_table_name='milestone_billing_transitions' then
  perform pg_advisory_xact_lock(hashtextextended('commercial-lifecycle:'||i.organization_id||':'||i.legal_entity_id,0));perform pg_advisory_xact_lock(hashtext('milestone-billing-source:'||i.organization_id||':'||i.legal_entity_id||':'||i.milestone_id));perform pg_advisory_xact_lock(hashtext('milestone-billing-policy:'||i.organization_id||':'||i.legal_entity_id||':'||i.engagement_id));
  perform lock_commercial_candidate_identity(i.organization_id,i.legal_entity_id,new.actor_id,new.active_role);perform lock_commercial_candidate_identity(i.organization_id,i.legal_entity_id,i.requester_user_id,i.active_role);perform lock_commercial_candidate_identity(i.organization_id,i.legal_entity_id,i.owner_user_id,i.owner_role);
  select * into p from milestone_billing_policies where id=i.policy_id;select * into t from milestone_billing_transitions where instance_id=i.id order by sequence desc limit 1;n=coalesce(t.sequence,0);
  if not milestone_billing_review_current(i) or t.decision='Rejected' or n>=jsonb_array_length(p.definition->'stages') or new.sequence<>n+1 or new.stage<>n or new.actor_id::text is distinct from ctx->>'actorId' or new.active_role is distinct from ctx->>'activeRole' or new.operation_id is distinct from ctx->>'operationId' or new.actor_id in (i.requester_user_id,i.owner_user_id) or new.actor_id::text is distinct from p.definition->'stages'->n->>'userId' or new.active_role is distinct from p.definition->'stages'->n->>'role' or not milestone_billing_actor_valid(i.organization_id,i.legal_entity_id,new.actor_id,new.active_role,'decider') then raise exception 'A current independent named decision is required.' using errcode='MBE02';end if;return new;
 elsif tg_table_name='billing_eligibility_events' then
  new.created_at=clock_timestamp();
  select * into p from milestone_billing_policies where id=i.policy_id;select * into t from milestone_billing_transitions where id=new.milestone_decision_id and instance_id=i.id;select * into m from commercial_milestones where id=i.milestone_id;select * into e from commercial_engagements where id=i.engagement_id and organization_id=i.organization_id and legal_entity_id=i.legal_entity_id;
  if not milestone_billing_review_current(i) or t.id is null or t.decision<>'Approved' or t.sequence<>jsonb_array_length(p.definition->'stages') or new.id::text is distinct from ctx->>'eventId' or new.organization_id<>i.organization_id or new.legal_entity_id<>i.legal_entity_id or new.engagement_id<>i.engagement_id or new.client_id<>e.client_id or new.contract_id<>e.contract_id or new.currency<>m.currency or new.amount<>m.amount or new.eligible_on<>(new.created_at at time zone 'UTC')::date or new.billing_evidence is distinct from milestone_billing_event_evidence(i,t.id) or new.actor_id<>t.actor_id or new.actor_id::text is distinct from ctx->>'actorId' or new.active_role<>t.active_role or new.active_role is distinct from ctx->>'activeRole' or new.operation_id<>t.operation_id or new.operation_id is distinct from ctx->>'operationId' then raise exception 'Only the exact final milestone decision can establish billing eligibility.' using errcode='MBE03';end if;return new;
 elsif tg_table_name='approved_unbilled_items' then
  if ev.id is null or ev.source_type<>'MILESTONE_ACCEPTANCE' or new.source_type<>ev.source_type or new.organization_id<>ev.organization_id or new.legal_entity_id<>ev.legal_entity_id or new.id::text is distinct from ctx->>'itemId' then raise exception 'A single scoped milestone event item is required.' using errcode='MBE03';end if;return new;
 elsif tg_table_name='milestone_billing_notices' then
  select * into p from milestone_billing_policies where id=i.policy_id;select * into t from milestone_billing_transitions where instance_id=i.id and sequence=new.transition_sequence;select value into template from jsonb_array_elements(p.definition->'templates') where value->>'key'=new.event_key;
  if new.id is distinct from ctx->>'noticeId' or new.policy_id<>i.policy_id or new.operation_id is distinct from ctx->>'operationId' or new.locale is distinct from p.definition->>'locale' or template is null
   or(new.transition_sequence=0 and(new.event_key<>'approval.action_required' or new.stage<>0 or new.operation_id<>i.operation_id or i.requester_user_id::text is distinct from ctx->>'actorId' or i.active_role is distinct from ctx->>'activeRole'))
   or(new.transition_sequence>0 and(t.id is null or t.operation_id<>new.operation_id or t.actor_id::text is distinct from ctx->>'actorId' or t.active_role is distinct from ctx->>'activeRole'
     or(t.decision='Rejected' and(new.event_key<>'approval.rejected_or_correction_required' or new.stage<>t.stage))
     or(t.decision='Approved' and t.sequence<jsonb_array_length(p.definition->'stages') and(new.event_key<>'approval.action_required' or new.stage<>t.sequence))
     or(t.decision='Approved' and t.sequence=jsonb_array_length(p.definition->'stages') and(new.event_key<>'approval.completed' or new.stage<>t.stage))))
   or new.title is distinct from replace(replace(template->>'subject','{{sourceRef}}','milestone/'||i.milestone_id),'{{stageNumber}}',(new.stage+1)::text)
   or new.body is distinct from replace(replace(template->>'body','{{sourceRef}}','milestone/'||i.milestone_id),'{{stageNumber}}',(new.stage+1)::text) then raise exception 'Only the exact configured notice may be emitted.' using errcode='MBE03';end if;return new;
 elsif tg_table_name='milestone_billing_recipients' then
  select * into notice from milestone_billing_notices where id=new.event_id;select * into p from milestone_billing_policies where id=i.policy_id;
  recipient_role=case when notice.event_key='approval.action_required' then p.definition->'stages'->notice.stage->>'role' when new.user_id=i.requester_user_id then i.active_role else i.owner_role end;
  perform lock_commercial_candidate_identity(i.organization_id,i.legal_entity_id,new.user_id,recipient_role);
  expected_reasons=case when notice.event_key='approval.action_required' then array['current_stage_approver']::text[] when notice.event_key='approval.completed' then array['requester']::text[] when new.user_id=i.requester_user_id and new.user_id=i.owner_user_id then array['commercial_change_owner','requester']::text[] when new.user_id=i.requester_user_id then array['requester']::text[] else array['commercial_change_owner']::text[] end;
  select preference_row.in_app into pref from notification_preferences preference_row join users u on u.employee_record_id=preference_row.employee_id where u.id=new.user_id and preference_row.event_type=notice.event_key;
  expected_channel=case when notice.event_key<>'approval.completed' then 'Required' when not (p.definition->>'completionInApp')::boolean then 'SuppressedPolicy' when pref=false then 'SuppressedPreference' else 'Enabled' end;
  if notice.id is null or notice.id is distinct from ctx->>'noticeId' or not milestone_billing_actor_valid(i.organization_id,i.legal_entity_id,new.user_id,recipient_role,case when notice.event_key='approval.action_required' then 'decider' else 'manager' end)
   or(notice.event_key='approval.action_required' and new.user_id::text is distinct from p.definition->'stages'->notice.stage->>'userId')
   or(notice.event_key='approval.rejected_or_correction_required' and new.user_id not in(i.requester_user_id,i.owner_user_id))
   or(notice.event_key='approval.completed' and new.user_id<>i.requester_user_id)
   or new.reasons<>expected_reasons or new.channel_decision<>expected_channel or new.in_app<>(expected_channel in('Required','Enabled')) then raise exception 'Only configured current recipients may receive milestone notices.' using errcode='MBE03';end if;return new;
 elsif tg_table_name='milestone_billing_deliveries' then
  select * into rec from milestone_billing_recipients where id=new.recipient_id;select * into notice from milestone_billing_notices where id=rec.event_id;
  if notice.id is distinct from ctx->>'noticeId' or not rec.in_app then raise exception 'Only an in-app recipient may be delivered.' using errcode='MBE03';end if;return new;
 elsif tg_table_name='milestone_billing_notice_failures' then
  select * into p from milestone_billing_policies where id=i.policy_id;select * into t from milestone_billing_transitions where instance_id=i.id and sequence=new.transition_sequence;
  if t.id is null or t.decision<>'Approved' or t.sequence<>jsonb_array_length(p.definition->'stages') then raise exception 'Only informational completion may record a notice failure.' using errcode='MBE03';end if;return new;
 end if;
 -- Refuse any unrecognized append operation; commit checks are installed below.
 raise exception 'Milestone billing operation is not implemented.' using errcode='MBE03';
end $$;

create or replace function milestone_invoice_item_current(b invoice_draft_batches,item_uuid uuid,who uuid,held_role text)
returns boolean language sql stable as $$
 select exists(
  select 1 from approved_unbilled_items item
  join billing_eligibility_events ev on ev.id=item.event_id and ev.source_type=item.source_type
  join milestone_billing_instances i on i.id=ev.milestone_instance_id
  join milestone_billing_transitions t on t.id=ev.milestone_decision_id and t.instance_id=i.id
  join milestone_billing_policies p on p.id=i.policy_id
  join commercial_milestones m on m.id=i.milestone_id and m.organization_id=i.organization_id and m.legal_entity_id=i.legal_entity_id
  join commercial_engagements e on e.id=i.engagement_id and e.organization_id=i.organization_id and e.legal_entity_id=i.legal_entity_id
  where item.id=item_uuid and item.version=1 and item.source_type='MILESTONE_ACCEPTANCE'
   and item.organization_id=b.organization_id and item.legal_entity_id=b.legal_entity_id
   and ev.organization_id=b.organization_id and ev.legal_entity_id=b.legal_entity_id
   and i.organization_id=b.organization_id and i.legal_entity_id=b.legal_entity_id
   and ev.client_id=b.client_id and ev.contract_id=b.contract_id and ev.engagement_id=b.engagement_id and ev.currency=b.currency
   and b.period_basis='ELIGIBLE_DATE' and ev.eligible_on between b.period_start and b.period_end
   and ev.amount=m.amount and ev.currency=m.currency and m.engagement_id=i.engagement_id
   and t.decision='Approved' and t.sequence=jsonb_array_length(p.definition->'stages')
   and not exists(select 1 from milestone_billing_invalidations z where z.instance_id=i.id)
   and milestone_billing_review_source_current(i)
   and milestone_billing_actor_valid(b.organization_id,b.legal_entity_id,who,held_role,'viewer')
   and milestone_billing_actor_valid(b.organization_id,b.legal_entity_id,b.owner_user_id,b.owner_role,'viewer')
   and ev.billing_evidence=milestone_billing_event_evidence(i,t.id)
 )
$$;
