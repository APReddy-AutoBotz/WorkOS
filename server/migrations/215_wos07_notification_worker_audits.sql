-- Append the scoped system audit in the same transaction as the worker transition.
-- Existing deliveries and attempt ledgers retain their original history and format.
create function audit_notification_channel_transition() returns trigger
language plpgsql set search_path=pg_catalog,public,pg_temp as $$
declare
  attempt_record record;
  verb text;
  result_status text;
  lineage jsonb;
  prior_state jsonb;
  saved_state jsonb;
  source_operation text;
begin
  execute format('select id, provider, outcome, code from %s where delivery_id=$1 and attempt=$2',
    tg_argv[0]::regclass) into attempt_record using new.id,new.attempt_count;
  if attempt_record.id is null then
    raise exception 'Notification transition requires its delivery attempt' using errcode='23514';
  end if;

  source_operation:=to_jsonb(new)->>'operation_id';
  lineage:=jsonb_build_object('deliveryId',new.id,'ledger',tg_argv[1],'channel',new.channel,
    'sourceOperationId',source_operation);
  prior_state:=lineage || jsonb_build_object('status',old.status,'attempt',old.attempt_count,
    'nextAttemptAt',old.next_attempt_at);
  saved_state:=lineage || jsonb_build_object('status',new.status,'attempt',new.attempt_count,
    'nextAttemptAt',new.next_attempt_at,'attemptId',attempt_record.id,'provider',attempt_record.provider);

  if new.status='Sending' then
    verb:='Claim Notification Channel Attempt';
  else
    result_status:=case when attempt_record.outcome='NotDelivered'
      then case when new.attempt_count<8 then 'Pending' else 'Failed' end
      else attempt_record.outcome end;
    if new.status is distinct from result_status then
      raise exception 'Notification settlement must match the delivery attempt outcome' using errcode='23514';
    end if;
    verb:='Settle Notification Channel Attempt';
    saved_state:=saved_state || jsonb_build_object('outcome',attempt_record.outcome);
  end if;

  insert into audit_logs(user_id,user_name,user_role,active_role,source,module,action,entity_type,entity_id,
    old_value,new_value,details,reason,operation_id,correlation_id,organization_id,legal_entity_id)
  values ('system','system','system','system','System','Notifications',verb,'NotificationChannelDelivery',new.id::text,
    prior_state,saved_state,'System delivery attempt',case when new.status='Sending' then null else attempt_record.code end,
    'notification-channel/' || attempt_record.id,coalesce(source_operation,new.id::text),new.organization_id,new.legal_entity_id);
  return null;
end $$;

-- The claim updates the delivery before inserting its attempt. Deferring keeps both
-- writes in the same transaction while allowing the audit to identify that attempt.
do $$
declare ledger record;
begin
  for ledger in
    select * from (values
      ('protected_approval_channel_deliveries','protected_approval_channel_attempts','ProtectedApproval'),
      ('work_period_channel_deliveries','work_period_channel_attempts','WorkPeriod'),
      ('approval_stage_channel_deliveries','approval_stage_channel_attempts','ApprovalStage'),
      ('assignment_notice_channel_deliveries','assignment_notice_channel_attempts','AssignmentNotice'),
      ('commercial_prompt_channel_deliveries','commercial_prompt_channel_attempts','CommercialPrompt'),
      ('commercial_risk_channel_deliveries','commercial_risk_channel_attempts','CommercialRisk'),
      ('invoice_action_channel_deliveries','invoice_action_channel_attempts','InvoiceAction'),
      ('approval_completion_channel_deliveries','approval_completion_channel_attempts','ApprovalCompletion'),
      ('invoice_success_channel_deliveries','invoice_success_channel_attempts','InvoiceSuccess'),
      ('informational_digest_deliveries','informational_digest_attempts','InformationalDigest'),
      ('legacy_notification_channel_deliveries','legacy_notification_channel_attempts','LegacyNotification')
    ) as families(deliveries,attempts,kind)
  loop
    execute format('create constraint trigger audit_notification_channel_transition after update on public.%I
      deferrable initially deferred for each row when (old.status is distinct from new.status)
      execute function audit_notification_channel_transition(%L,%L)',
      ledger.deliveries,'public.' || ledger.attempts,ledger.kind);
  end loop;
end $$;

create function audit_approval_completion_queue_recovery() returns trigger
language plpgsql set search_path=pg_catalog,public,pg_temp as $$
declare
  source_record approval_completion_channel_enqueue_failures;
  prior_attempt approval_completion_queue_recovery_attempts;
  lineage jsonb;
  next_status text;
begin
  select * into strict source_record from approval_completion_channel_enqueue_failures
  where id=new.failure_id for update;
  select * into prior_attempt from approval_completion_queue_recovery_attempts
  where failure_id=new.failure_id order by attempt desc limit 1;
  if new.attempt<>coalesce(prior_attempt.attempt,0)+1 or prior_attempt.outcome='Recovered' then
    raise exception 'Recovery attempt must advance a pending source by one' using errcode='23514';
  end if;

  if new.outcome='Recovered' and not exists(
    select from approval_completion_channel_sources src
    where (src.organization_id,src.legal_entity_id,src.source_kind,src.operation_id)=
      (source_record.organization_id,source_record.legal_entity_id,source_record.source_kind,source_record.operation_id)
  ) then
    raise exception 'Recovered approval completion requires its scoped source' using errcode='23514';
  end if;

  lineage:=jsonb_build_object('failureId',source_record.id,'sourceKind',source_record.source_kind,
    'sourceOperationId',source_record.operation_id);
  next_status:=case when new.outcome='Recovered' then 'Recovered'
    when new.attempt=8 then 'Exhausted' else 'Pending' end;
  insert into audit_logs(user_id,user_name,user_role,active_role,source,module,action,entity_type,entity_id,
    old_value,new_value,details,reason,operation_id,correlation_id,organization_id,legal_entity_id)
  values('system','system','system','system','System','Notifications','Retry Approval Completion Queue','ApprovalCompletionRecovery',
    source_record.id::text,lineage || jsonb_build_object('attempt',new.attempt-1,'status','Pending'),
    lineage || jsonb_build_object('attempt',new.attempt,'status',next_status,'outcome',new.outcome),
    'System approval completion queue recovery',case when new.outcome='Unavailable' then source_record.code end,
    'approval-completion-recovery/' || source_record.id || '/' || new.attempt,source_record.operation_id,
    source_record.organization_id,source_record.legal_entity_id);
  return new;
end $$;

create trigger audit_approval_completion_queue_recovery
before insert on approval_completion_queue_recovery_attempts for each row
execute function audit_approval_completion_queue_recovery();
