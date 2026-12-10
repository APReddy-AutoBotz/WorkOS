-- The stage workers already retain delivery evidence. Record each timed in-app
-- delivery in the shared scoped audit history while preserving all prior rows.
create view approval_stage_notice_audit_sources as
select 'InvoiceBatch' as family, e.id as notice_id, e.kind, c.organization_id, c.legal_entity_id,
  c.instance_id, c.policy_id, c.stage, c.due_at, n.id as action_id, n.operation_id as source_operation,
  'InvoiceBatch' as source_type
from invoice_stage_notice_events e
join invoice_stage_notice_clocks c on c.action_id=e.action_id
join invoice_batch_approval_notices n on n.id=e.action_id
union all
select 'CommercialCandidate',e.id,e.kind,c.organization_id,c.legal_entity_id,
  c.instance_id,c.policy_id,c.stage,c.due_at,n.id,n.operation_id,'CommercialCandidate'
from commercial_stage_notice_events e
join commercial_stage_notice_clocks c on c.action_id=e.action_id
join commercial_candidate_approval_events n on n.id=e.action_id
union all
select 'CommercialReview',e.id,e.kind,c.organization_id,c.legal_entity_id,
  c.draft_id,c.policy_id,c.stage,c.due_at,null::text,c.opened_operation_id,c.entity_type
from commercial_review_stage_notice_events e
join commercial_review_stage_notice_clocks c on (c.draft_id,c.stage)=(e.draft_id,e.stage);

-- The action and the opening transition survive a decision on the stage.
-- Using them keeps a reminder auditable even if the stage closes in the same transaction.
create view assignment_leave_notice_audit_actions as
select 'Assignment' as origin, case when i.operation_kind='Creation' then 'Creation' else 'Material' end as source_type,
  e.id as action_id,e.operation_id as source_operation,i.organization_id,i.legal_entity_id,
  i.id as instance_id,i.policy_id,e.stage,
  coalesce(t.created_at,i.created_at)+make_interval(mins=>(p.definition->>'stageDueMinutes')::integer) as due_at
from assignment_approval_events e
join assignment_approval_instances i on i.id=e.instance_id
join assignment_approval_policies p on p.id=i.policy_id
left join assignment_approval_transitions t on t.instance_id=i.id and t.sequence=e.stage and t.decision='Approved'
where e.event_key='approval.action_required' and p.definition?'stageDueMinutes'
union all
select 'Leave','Leave',e.id,e.operation_id,i.organization_id,i.legal_entity_id,
  i.id,i.policy_id,e.stage,
  coalesce(t.created_at,i.created_at)+make_interval(mins=>(p.definition->>'stageDueMinutes')::integer)
from leave_approval_events e
join leave_approval_instances i on i.id=e.instance_id
join leave_approval_policies p on p.id=i.policy_id
left join leave_approval_transitions t on t.instance_id=i.id and t.sequence=e.stage and t.decision='Approved'
where e.event_key='approval.action_required' and p.definition?'stageDueMinutes';

create function audit_approval_stage_delivery() returns trigger
language plpgsql set search_path=pg_catalog,public,pg_temp as $$
declare
  stage_source record;
  audit_family text:=tg_argv[0];
  notice_key text;
  notice_kind text;
  attempt_number integer:=1;
  receipt_count integer;
  failure_code text;
  lineage jsonb;
begin
  case tg_table_name
    when 'work_approval_overdue_attempts' then
      select i.organization_id,i.legal_entity_id,i.id as instance_id,i.policy_id,e.stage,b.due_at,
        e.id as action_id,e.operation_id as source_operation,'Work' as source_type
      into strict stage_source
      from work_approval_overdue_stages b
      join work_approval_instances i on i.id=b.instance_id
      join work_approval_events e on (e.instance_id,e.stage)=(i.id,b.stage) and e.event_key='approval.action_required'
      where (b.instance_id,b.stage)=(new.instance_id,new.stage);
      notice_key:=new.instance_id::text || '/' || new.stage;
      notice_kind:='Overdue';
      attempt_number:=new.attempt;
      failure_code:=new.failure;
      receipt_count:=num_nonnulls(new.approver_receipt,new.escalation_receipt,new.delegate_receipt);

    when 'work_approval_stage_reminders' then
      select s.organization_id,s.legal_entity_id,s.instance_id,s.policy_id,e.stage,s.due_at,
        e.id as action_id,e.operation_id as source_operation,'Work' as source_type
      into strict stage_source
      from work_approval_recipients r
      join work_approval_events e on e.id=r.event_id and e.event_key='approval.action_required'
      join work_approval_timed_stages s on (s.instance_id,s.stage)=(e.instance_id,e.stage)
      where r.id=new.recipient_id;
      notice_key:=new.id::text;
      notice_kind:='Reminder';
      receipt_count:=1;

    when 'assignment_leave_overdue_attempts' then
      select a.organization_id,a.legal_entity_id,a.instance_id,a.policy_id,a.stage,b.due_at,
        a.action_id,a.source_operation,a.source_type
      into strict stage_source
      from assignment_leave_deadline_breaches b
      join assignment_leave_notice_audit_actions a
        on (a.origin='Assignment' and a.action_id=b.assignment_event_id)
        or (a.origin='Leave' and a.action_id=b.leave_event_id)
      where b.id=new.breach_id;
      notice_key:=new.breach_id::text;
      notice_kind:='Overdue';
      attempt_number:=new.attempt;
      failure_code:=new.failure;
      select count(*) into receipt_count from assignment_leave_overdue_receipts r
        where (r.breach_id,r.attempt)=(new.breach_id,new.attempt);

    when 'assignment_leave_stage_reminders' then
      select a.organization_id,a.legal_entity_id,a.instance_id,a.policy_id,a.stage,a.due_at,
        a.action_id,a.source_operation,a.source_type
      into strict stage_source
      from assignment_leave_notice_audit_actions a
      where (a.origin='Assignment' and exists(select from assignment_approval_recipients r
        where r.id=new.assignment_recipient_id and r.event_id=a.action_id))
        or (a.origin='Leave' and exists(select from leave_approval_recipients r
        where r.id=new.leave_recipient_id and r.event_id=a.action_id));
      notice_key:=new.id::text;
      notice_kind:='Reminder';
      receipt_count:=1;

    else
      select c.organization_id,c.legal_entity_id,c.instance_id,c.policy_id,c.stage,c.due_at,
        c.action_id,c.source_operation,c.source_type,c.kind
      into strict stage_source from approval_stage_notice_audit_sources c
      where c.family=audit_family and c.notice_id=new.event_id;
      notice_key:=new.event_id::text;
      notice_kind:=stage_source.kind;
      attempt_number:=new.attempt;
      failure_code:=new.failure;
      execute format('select count(*) from %s where event_id=$1 and attempt=$2',tg_argv[1]::regclass)
        into receipt_count using new.event_id,new.attempt;
  end case;

  if stage_source.due_at is null or stage_source.source_operation is null
    or (failure_code is null) is distinct from (receipt_count>0) then
    raise exception 'Timed approval audit must match its stage and delivery receipts' using errcode='23514';
  end if;

  lineage:=jsonb_build_object('sourceKind',audit_family,'sourceType',stage_source.source_type,
    'noticeId',notice_key,'noticeKind',notice_kind,'approvalInstanceId',stage_source.instance_id,
    'policyId',stage_source.policy_id,'stage',stage_source.stage,
    'dueAt',to_char(stage_source.due_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'sourceActionId',stage_source.action_id,'sourceOperationId',stage_source.source_operation);

  insert into audit_logs(user_id,user_name,user_role,active_role,source,module,action,entity_type,entity_id,
    old_value,new_value,details,reason,operation_id,correlation_id,organization_id,legal_entity_id)
  values ('system','system','system','system','System','Approvals','Deliver Timed Approval Notice','ApprovalStageNotice',
    notice_key,
    lineage || jsonb_build_object('attempt',attempt_number-1,'status',case when attempt_number=1 then 'Pending' else 'Failed' end,'receiptCount',0),
    lineage || jsonb_build_object('attempt',attempt_number,'status',case when failure_code is null then 'Delivered' else 'Failed' end,'receiptCount',receipt_count),
    'Timed in-app approval notice delivery.',
    coalesce(failure_code,case when notice_kind='Reminder' then 'REMINDER_WINDOW' else 'STAGE_OVERDUE' end),
    'approval-stage-delivery/' || tg_table_name || '/' || notice_key || '/' || attempt_number,
    stage_source.source_operation,stage_source.organization_id,stage_source.legal_entity_id);
  return null;
end $$;

-- Receipt-producing AFTER triggers run before the audit reads their committed
-- result. Refusing the audit still aborts the transaction that sent the notice.
create constraint trigger audit_approval_stage_delivery after insert on work_approval_overdue_attempts
deferrable initially deferred for each row execute function audit_approval_stage_delivery('Work');
create constraint trigger audit_approval_stage_delivery after insert on work_approval_stage_reminders
deferrable initially deferred for each row execute function audit_approval_stage_delivery('Work');
create constraint trigger audit_approval_stage_delivery after insert on assignment_leave_overdue_attempts
deferrable initially deferred for each row execute function audit_approval_stage_delivery('AssignmentLeave');
create constraint trigger audit_approval_stage_delivery after insert on assignment_leave_stage_reminders
deferrable initially deferred for each row execute function audit_approval_stage_delivery('AssignmentLeave');
create constraint trigger audit_approval_stage_delivery after insert on invoice_stage_notice_attempts
deferrable initially deferred for each row execute function audit_approval_stage_delivery('InvoiceBatch','public.invoice_stage_notice_receipts');
create constraint trigger audit_approval_stage_delivery after insert on commercial_stage_notice_attempts
deferrable initially deferred for each row execute function audit_approval_stage_delivery('CommercialCandidate','public.commercial_stage_notice_receipts');
create constraint trigger audit_approval_stage_delivery after insert on commercial_review_stage_notice_attempts
deferrable initially deferred for each row execute function audit_approval_stage_delivery('CommercialReview','public.commercial_review_stage_notice_receipts');
