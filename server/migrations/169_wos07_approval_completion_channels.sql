-- Final approval notices read canonical recipient records independently of the in-app decision.
create view approval_completion_channel_sources as
  select 'Work'::text as source_kind,i.organization_id,i.legal_entity_id,r.id as recipient_id,r.user_id,
    e.id as event_id,e.operation_id,e.template_id::text as template_id,e.locale,r.reasons,
    e.created_at,i.id as source_id
  from work_approval_recipients r join work_approval_events e on e.id=r.event_id
  join work_approval_instances i on i.id=e.instance_id
  join work_approval_policy_versions p on p.id=i.policy_id
  join work_approval_transitions t on (t.instance_id,t.sequence,t.operation_id)=(i.id,e.transition_sequence,e.operation_id)
  where e.event_key='approval.completed' and e.policy_class='INFORMATIONAL'
    and t.decision='Approved' and t.sequence=jsonb_array_length(p.definition->'stages')
  union all
  select 'Assignment',i.organization_id,i.legal_entity_id,r.id,r.user_id,
    e.id,e.operation_id,e.template_id::text,e.locale,r.reasons,
    e.created_at,i.id
  from assignment_approval_recipients r join assignment_approval_events e on e.id=r.event_id
  join assignment_approval_instances i on i.id=e.instance_id
  join assignment_approval_policies p on p.id=i.policy_id
  join assignment_approval_transitions t on (t.instance_id,t.sequence,t.operation_id)=(i.id,e.transition_sequence,e.operation_id)
  where e.event_key='approval.completed' and e.policy_class='INFORMATIONAL'
    and t.decision='Approved' and t.sequence=jsonb_array_length(p.definition->'stages')
  union all
  select 'Leave',i.organization_id,i.legal_entity_id,r.id,r.user_id,
    e.id,e.operation_id,e.template_id::text,e.locale,r.reasons,
    e.created_at,i.id
  from leave_approval_recipients r join leave_approval_events e on e.id=r.event_id
  join leave_approval_instances i on i.id=e.instance_id
  join leave_approval_policies p on p.id=i.policy_id
  join leave_approval_transitions t on (t.instance_id,t.sequence,t.operation_id)=(i.id,e.transition_sequence,e.operation_id)
  where e.event_key='approval.completed' and e.policy_class='INFORMATIONAL'
    and t.decision='Approved' and t.sequence=jsonb_array_length(p.definition->'stages')
  union all
  select 'CommercialCandidate',i.organization_id,i.legal_entity_id,r.id,r.user_id,
    e.id,e.operation_id,e.policy_id::text,e.locale,r.reasons,
    e.created_at,i.id
  from commercial_candidate_approval_recipients r join commercial_candidate_approval_events e on e.id=r.event_id
  join commercial_candidate_approval_instances i on i.id=e.instance_id
  join commercial_candidate_approval_policies p on p.id=i.policy_id
  join commercial_candidate_approval_transitions t on (t.instance_id,t.sequence,t.operation_id)=(i.id,e.transition_sequence,e.operation_id)
  where e.event_key='approval.completed' and e.policy_class='INFORMATIONAL'
    and t.decision='Approved' and t.sequence=jsonb_array_length(p.definition->'stages')
  union all
  select 'InvoiceBatch',i.organization_id,i.legal_entity_id,r.id,r.user_id,
    e.id,e.operation_id,e.policy_id::text,e.locale,r.reasons,
    e.created_at,i.id
  from invoice_batch_approval_recipients r join invoice_batch_approval_notices e on e.id=r.event_id
  join invoice_batch_approval_instances i on i.id=e.instance_id
  join invoice_batch_approval_policies p on p.id=i.policy_id
  join invoice_batch_approval_transitions t on (t.instance_id,t.sequence,t.operation_id)=(i.id,e.transition_sequence,e.operation_id)
  where e.event_key='approval.completed' and e.policy_class='INFORMATIONAL'
    and t.decision='Approved' and t.sequence=jsonb_array_length(p.definition->'stages')
  union all
  select 'Milestone',i.organization_id,i.legal_entity_id,r.id,r.user_id,
    e.id,e.operation_id,e.policy_id::text,e.locale,r.reasons,
    e.created_at,i.id
  from milestone_billing_recipients r join milestone_billing_notices e on e.id=r.event_id
  join milestone_billing_instances i on i.id=e.instance_id
  join milestone_billing_policies p on p.id=i.policy_id
  join milestone_billing_transitions t on (t.instance_id,t.sequence,t.operation_id)=(i.id,e.transition_sequence,e.operation_id)
  where e.event_key='approval.completed' and e.policy_class='INFORMATIONAL'
    and t.decision='Approved' and t.sequence=jsonb_array_length(p.definition->'stages')
  union all
  select 'TmBilling',i.organization_id,i.legal_entity_id,r.id,r.user_id,
    e.id,e.operation_id,e.policy_id::text,e.locale,r.reasons,
    e.created_at,i.id
  from tm_billing_eligibility_recipients r join tm_billing_eligibility_notices e on e.id=r.event_id
  join tm_billing_eligibility_instances i on i.id=e.instance_id
  join tm_billing_eligibility_policies p on p.id=i.policy_id
  join tm_billing_eligibility_transitions t on (t.instance_id,t.sequence,t.operation_id)=(i.id,e.transition_sequence,e.operation_id)
  where e.event_key='approval.completed' and e.policy_class='INFORMATIONAL'
    and t.decision='Approved' and t.sequence=jsonb_array_length(p.definition->'stages')
  union all
  select 'Budget',p.organization_id,p.legal_entity_id,n.id,n.recipient_id,n.event_id,n.operation_id,
    'Budget/approval.completed/'||n.template_version,'en',n.reasons,n.created_at,d.id
  from budget_approval_notices n join budget_approval_drafts d on d.id=n.draft_id
  join budget_approval_policies p on p.id=d.policy_id
  join budget_approval_transitions t on (t.draft_id,t.sequence,t.operation_id)=(d.id,n.transition_sequence,n.operation_id)
  where p.entity_type in ('Engagement','Project') and n.event_key='approval.completed'
    and t.outcome='Approved' and t.sequence=jsonb_array_length(p.stages)
  union all
  select 'PurchaseOrder',p.organization_id,p.legal_entity_id,n.id,n.recipient_id,n.event_id,n.operation_id,
    'PurchaseOrder/approval.completed/'||n.template_version,'en',n.reasons,n.created_at,d.id
  from po_release_review_notices n join budget_approval_drafts d on d.id=n.draft_id
  join budget_approval_policies p on p.id=d.policy_id
  join budget_approval_transitions t on (t.draft_id,t.sequence,t.operation_id)=(d.id,n.transition_sequence,n.operation_id)
  where p.entity_type='PurchaseOrder' and n.event_key='approval.completed'
    and t.outcome='Approved' and t.sequence=jsonb_array_length(p.stages)
  union all
  select 'ContractTerms',p.organization_id,p.legal_entity_id,n.id,n.recipient_id,n.event_id,n.operation_id,
    'ContractTerms/approval.completed/'||n.template_version,'en',n.reasons,n.created_at,d.id
  from contract_term_review_notices n join budget_approval_drafts d on d.id=n.draft_id
  join budget_approval_policies p on p.id=d.policy_id
  join budget_approval_transitions t on (t.draft_id,t.sequence,t.operation_id)=(d.id,n.transition_sequence,n.operation_id)
  where p.entity_type='ContractTerms' and n.event_key='approval.completed'
    and t.outcome='Approved' and t.sequence=jsonb_array_length(p.stages)
  union all
  select 'TmValuationPolicy',p.organization_id,p.legal_entity_id,n.id,n.recipient_id,n.event_id,n.operation_id,
    'TmValuationPolicy/approval.completed/'||n.template_version,'en',n.reasons,n.created_at,d.id
  from tm_valuation_policy_review_notices n join budget_approval_drafts d on d.id=n.draft_id
  join budget_approval_policies p on p.id=d.policy_id
  join budget_approval_transitions t on (t.draft_id,t.sequence,t.operation_id)=(d.id,n.transition_sequence,n.operation_id)
  where p.entity_type='TmValuationPolicy' and n.event_key='approval.completed'
    and t.outcome='Approved' and t.sequence=jsonb_array_length(p.stages)
  union all
  select 'InvoiceReversal',i.organization_id,i.legal_entity_id,n.id,n.recipient_id,
    'invoice-reversal-decision/'||i.id||'/'||d.sequence||'/approval.completed/'||d.operation_id,
    d.operation_id,i.policy_id::text,p.definition->>'locale',n.reasons,d.created_at,d.id
  from invoice_reversal_decision_notices n join invoice_reversal_decisions d on d.id=n.decision_id
  join invoice_reversal_reviews i on i.id=d.review_id join invoice_batch_approval_policies p on p.id=i.policy_id
  where n.event_key='approval.completed' and d.decision='Approved'
    and d.sequence=jsonb_array_length(p.definition->'stages');

create table approval_completion_channel_policies (
  like protected_approval_channel_policies including defaults including constraints,
  event_key text not null check(event_key='approval.completed'),
  check(mode in ('Disabled','Optional')),
  primary key(id),
  foreign key(organization_id,legal_entity_id) references legal_entities(organization_id,id),
  unique(organization_id,legal_entity_id,event_key,channel,revision),
  unique(id,organization_id,legal_entity_id,channel)
);
create trigger retain_approval_completion_channel_policy before update or delete on approval_completion_channel_policies
  for each row execute function reject_commercial_draft_rewrite();

create table approval_completion_channel_deliveries (
  like protected_approval_channel_deliveries including defaults including constraints,
  check(channel_decision in ('Enabled','SuppressedPreference')),
  primary key(id),
  foreign key(policy_id,organization_id,legal_entity_id,channel)
    references approval_completion_channel_policies(id,organization_id,legal_entity_id,channel),
  unique(organization_id,legal_entity_id,event_id,account_id,channel)
);
alter table approval_completion_channel_deliveries drop constraint protected_approval_channel_deliveries_source_kind_check,
  add constraint approval_completion_channel_source_kind check(source_kind in (
    'Work','Assignment','Leave','CommercialCandidate','InvoiceBatch','Milestone','TmBilling',
    'Budget','PurchaseOrder','ContractTerms','TmValuationPolicy','InvoiceReversal'
  ));
create index approval_completion_channel_deliveries_due on approval_completion_channel_deliveries(next_attempt_at,id)
  where status='Pending';
create index approval_completion_channel_deliveries_scope on approval_completion_channel_deliveries(organization_id,legal_entity_id,created_at desc,id);
create trigger retain_approval_completion_channel_delivery before update or delete on approval_completion_channel_deliveries
  for each row execute function retain_protected_approval_channel_authority();

create function guard_approval_completion_channel_source() returns trigger language plpgsql as $$
begin
  if not exists(
    select from approval_completion_channel_sources r
    join approval_completion_channel_policies p on (p.id,p.organization_id,p.legal_entity_id,p.channel)=
      (new.policy_id,new.organization_id,new.legal_entity_id,new.channel)
    join users u on u.id=r.user_id
    left join employees e on e.id=u.employee_record_id and (e.organization_id,e.legal_entity_id)=(r.organization_id,r.legal_entity_id)
    left join notification_preferences pref on pref.employee_id=e.id and pref.event_type=p.event_key
    where (r.organization_id,r.legal_entity_id,r.source_kind,r.recipient_id,r.user_id)=
      (new.organization_id,new.legal_entity_id,new.source_kind,new.in_app_recipient_id,new.account_id)
      and (r.event_id,r.operation_id,r.template_id,r.locale,r.reasons)=
        (new.event_id,new.operation_id,new.canonical_template_id,new.canonical_locale,new.recipient_reasons)
      and p.mode='Optional'
      and p.id=(select q.id from approval_completion_channel_policies q
        where (q.organization_id,q.legal_entity_id,q.channel)=(p.organization_id,p.legal_entity_id,p.channel)
          and q.effective_at<=r.created_at order by q.revision desc limit 1)
      and (new.channel_decision='Enabled')=coalesce(case new.channel when 'Email' then pref.email else pref.teams end,false)
  ) then raise exception 'A final scoped completion receipt and the recipient channel choice are required.' using errcode='ANC01'; end if;
  return new;
end $$;
create trigger guard_approval_completion_channel_source before insert on approval_completion_channel_deliveries
  for each row execute function guard_approval_completion_channel_source();

create table approval_completion_channel_attempts (
  like protected_approval_channel_attempts including defaults including constraints,
  primary key(id),
  foreign key(delivery_id) references approval_completion_channel_deliveries(id),
  unique(delivery_id,attempt)
);
create unique index approval_completion_channel_one_accepted_attempt on approval_completion_channel_attempts(delivery_id)
  where outcome='Accepted';
create index approval_completion_channel_unsettled on approval_completion_channel_attempts(started_at,id)
  where outcome is null;
create index approval_completion_channel_graph_failure_times on approval_completion_channel_attempts(settled_at,delivery_id)
  where provider='graph' and outcome in ('NotDelivered','Unconfirmed')
    and code in ('PROVIDER_REJECTED','PROVIDER_UNCONFIRMED') and (graph_failure_observed or status_code between 300 and 599);
create trigger retain_approval_completion_channel_attempt before update or delete on approval_completion_channel_attempts
  for each row execute function retain_protected_approval_channel_attempt();
create view approval_completion_graph_failures as
  select d.organization_id,d.legal_entity_id,d.channel,a.settled_at as observed_at
  from approval_completion_channel_attempts a join approval_completion_channel_deliveries d on d.id=a.delivery_id
  where a.provider='graph' and a.outcome in ('NotDelivered','Unconfirmed')
    and a.code in ('PROVIDER_REJECTED','PROVIDER_UNCONFIRMED') and (a.graph_failure_observed or a.status_code between 300 and 599);

create table approval_completion_channel_enqueue_failures (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null,
  legal_entity_id text not null,
  source_kind text not null,
  operation_id text not null,
  code text not null check(code='COMPLETION_CHANNEL_ENQUEUE_UNAVAILABLE'),
  created_at timestamptz not null default clock_timestamp(),
  foreign key(organization_id,legal_entity_id) references legal_entities(organization_id,id),
  unique(organization_id,legal_entity_id,source_kind,operation_id)
);
create trigger retain_approval_completion_enqueue_failure before update or delete on approval_completion_channel_enqueue_failures
  for each row execute function reject_commercial_draft_rewrite();
