-- Keep request transaction evidence separate from the shared audit record.
create table authority_audit_origins (
  audit_id uuid primary key references audit_logs(id),
  transaction_key text not null
);
create index authority_audit_origins_transaction_idx
  on authority_audit_origins(transaction_key);

-- Include the transaction start time so restored history from another
-- PostgreSQL cluster cannot match solely on a reused transaction ID.
create function authority_audit_transaction_key() returns text
language sql stable set search_path=pg_catalog,public,pg_temp as $$
  select pg_current_xact_id()::text || '/' || extract(epoch from transaction_timestamp())::text
$$;
create function stamp_authority_audit_origin() returns trigger
language plpgsql set search_path=pg_catalog,public,pg_temp as $$
begin
  if new.user_id<>'system' and nullif(new.active_role,'') is not null
    and nullif(new.operation_id,'') is not null and nullif(new.correlation_id,'') is not null
    and new.source not in ('Database','System','Export','Import','Notify') then
    insert into authority_audit_origins(audit_id,transaction_key)
    values(new.id,authority_audit_transaction_key());
  end if;
  return null;
end $$;

create trigger stamp_authority_audit_origin after insert on audit_logs
for each row execute function stamp_authority_audit_origin();

create function guard_authority_audit_origin() returns trigger
language plpgsql set search_path=pg_catalog,public,pg_temp as $$
begin
  if pg_trigger_depth()<2 then
    raise exception 'Authority origins require an inserted request audit' using errcode='23514';
  end if;
  return new;
end $$;

create trigger guard_authority_audit_origin before insert on authority_audit_origins
for each row execute function guard_authority_audit_origin();
create trigger immutable_authority_audit_origin before update or delete on authority_audit_origins
for each row execute function prevent_audit_log_mutation();

create function record_authority_projection_audit(
  action_name text, entity_kind text, entity_key text, organization text, legal_entity text,
  projection_operation text, previous jsonb, saved jsonb, cause text
) returns void language plpgsql set search_path=pg_catalog,public,pg_temp as $$
declare
  current_transaction text:=authority_audit_transaction_key();
  deployment_projection boolean:=organization is null and legal_entity is null;
  origin record;
  operator_role text:=coalesce(nullif(current_setting('role'),'none'),session_user);
begin
  if pg_trigger_depth()<1 then
    raise exception 'Authority projections must be recorded by a database trigger' using errcode='23514';
  end if;

  -- An exact legal-entity origin takes precedence over a deployment origin.
  -- Deployment projections can refer to a single coherent request in any scope.
  select a.id,a.user_id,a.user_name,a.active_role,a.operation_id,a.correlation_id,
    count(*) over (partition by case when deployment_projection then null else a.organization_id end,
      case when deployment_projection then null else a.legal_entity_id end) as matching_rows
  into origin
  from authority_audit_origins marker join audit_logs a on a.id=marker.audit_id
  where marker.transaction_key=current_transaction
    and (deployment_projection or (a.organization_id=organization and a.legal_entity_id=legal_entity)
      or (a.organization_id is null and a.legal_entity_id is null))
  order by (a.organization_id is not null) desc,a.id
  limit 1;

  if origin.id is not null and exists (
    select 1 from authority_audit_origins marker join audit_logs a on a.id=marker.audit_id
    where marker.transaction_key=current_transaction
      and (a.user_id,a.user_name,a.active_role,a.operation_id,a.correlation_id) is distinct from
        (origin.user_id,origin.user_name,origin.active_role,origin.operation_id,origin.correlation_id)
  ) then
    -- There is no safe way to choose between distinct requests in one transaction.
    origin.user_id:=null;
    origin.user_name:=null;
    origin.active_role:=null;
    origin.operation_id:=null;
    origin.correlation_id:=null;
  end if;

  if origin.operation_id is not null then
    saved:=saved || jsonb_build_object('originOperationId',origin.operation_id);
    if origin.matching_rows=1 then
      saved:=saved || jsonb_build_object('originAuditId',origin.id);
    end if;
  end if;

  insert into audit_logs(user_id,user_name,user_role,active_role,source,module,action,entity_type,entity_id,
    old_value,new_value,details,reason,operation_id,correlation_id,organization_id,legal_entity_id)
  values (coalesce(origin.user_id,session_user),coalesce(origin.user_name,session_user),
    coalesce(origin.active_role,operator_role),coalesce(origin.active_role,operator_role),'Database','Commercial Authority',
    action_name,entity_kind,entity_key,previous,saved,'Retained database authority evidence.',cause,
    projection_operation,coalesce(origin.correlation_id,'database-authority/' || pg_current_xact_id()::text),organization,legal_entity);
end $$;

create function audit_commercial_owner_loss() returns trigger
language plpgsql set search_path=pg_catalog,public,pg_temp as $$
declare
  owner_key text:=to_jsonb(new)->>tg_argv[1];
  owning_scope record;
begin
  execute format('select organization_id,legal_entity_id from %s where id=$1::uuid',tg_argv[0]::regclass)
    into owning_scope using owner_key;
  if owning_scope.organization_id is null or owning_scope.legal_entity_id is null then
    raise exception 'Ownership-loss audit requires the scope of the affected workflow' using errcode='23514';
  end if;
  perform record_authority_projection_audit('Record Commercial Owner Loss',tg_argv[2],owner_key,
    owning_scope.organization_id,owning_scope.legal_entity_id,'commercial-owner-loss/' || tg_argv[2] || '/' || owner_key,
    jsonb_build_object('authorityLossRecorded',false),
    jsonb_build_object('authorityLossRecorded',true,'cause',new.cause),new.cause);
  return null;
end $$;

create constraint trigger audit_commercial_owner_loss after insert on commercial_candidate_owner_losses
deferrable initially deferred for each row
execute function audit_commercial_owner_loss('public.commercial_candidate_approval_instances','instance_id','CommercialCandidateReview');
create constraint trigger audit_commercial_owner_loss after insert on tm_billing_owner_losses
deferrable initially deferred for each row
execute function audit_commercial_owner_loss('public.tm_billing_eligibility_instances','instance_id','TmBillingReview');
create constraint trigger audit_commercial_owner_loss after insert on milestone_billing_owner_losses
deferrable initially deferred for each row
execute function audit_commercial_owner_loss('public.milestone_billing_instances','instance_id','MilestoneBillingReview');
create constraint trigger audit_commercial_owner_loss after insert on invoice_draft_owner_losses
deferrable initially deferred for each row
execute function audit_commercial_owner_loss('public.invoice_draft_batches','batch_id','InvoiceDraftBatch');

-- Preserve existing generations without inventing historical link state.
alter table invoice_reviewer_link_changes
  add column prior_linked boolean,
  add column link_state text check(link_state in ('Linked','Unlinked','Removed'));

create or replace function record_invoice_reviewer_link_change() returns trigger
language plpgsql as $$
declare
  changed_account uuid:=old.id;
  status text;
begin
  if tg_op='DELETE' then
    status:='Removed';
  else
    status:=case when new.employee_record_id is null then 'Unlinked' else 'Linked' end;
  end if;
  insert into invoice_reviewer_link_changes(account_id,generation,prior_linked,link_state)
    select changed_account,coalesce(max(generation),0)+1,old.employee_record_id is not null,status
    from invoice_reviewer_link_changes where account_id=changed_account;
  return null;
end $$;

create trigger guard_invoice_reviewer_generation before insert on invoice_reviewer_link_changes
for each row execute function guard_commercial_owner_loss();

create function audit_invoice_reviewer_generation() returns trigger
language plpgsql set search_path=pg_catalog,public,pg_temp as $$
begin
  if new.prior_linked is null or new.link_state is null then
    raise exception 'Reviewer generation requires the account link transition' using errcode='23514';
  end if;
  perform record_authority_projection_audit('Record Reviewer Identity Generation','ReviewerIdentity',new.account_id::text,
    null,null,'reviewer-identity/' || new.account_id || '/' || new.generation,
    jsonb_build_object('generation',new.generation-1,
      'linkState',case when new.prior_linked then 'Linked' else 'Unlinked' end),
    jsonb_build_object('generation',new.generation,'linkState',new.link_state),
    case when new.link_state='Removed' then 'account_removed' else 'employee_link_changed' end);
  return null;
end $$;

create constraint trigger audit_invoice_reviewer_generation after insert on invoice_reviewer_link_changes
deferrable initially deferred for each row execute function audit_invoice_reviewer_generation();
