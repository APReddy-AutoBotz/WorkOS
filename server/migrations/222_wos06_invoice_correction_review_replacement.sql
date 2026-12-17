-- A correction request keeps one root review and an immutable chain of replacements.
alter table invoice_reversal_reviews
  add column supersedes_id uuid unique references invoice_reversal_reviews(id),
  add column replacement_request_id uuid unique,
  add column replacement_sequence integer,
  add column replacement_reason text,
  add constraint invoice_reversal_replacement_metadata check (
    (supersedes_id is null and replacement_request_id is null and replacement_sequence is null and replacement_reason is null)
    or (supersedes_id is not null and replacement_request_id is not null and replacement_sequence between 0 and 9
      and replacement_sequence is not null and replacement_reason is not null and length(btrim(replacement_reason)) between 3 and 1000)
  ),
  drop constraint invoice_reversal_reviews_request_id_key;
create unique index invoice_reversal_one_root_review on invoice_reversal_reviews(request_id) where supersedes_id is null;
create index invoice_reversal_reviews_request on invoice_reversal_reviews(request_id);

-- Both decisions and replacement change this row version so a transaction with
-- an older repeatable-read snapshot cannot append after a competing write.
create table invoice_reversal_review_write_locks (
  review_id uuid primary key references invoice_reversal_reviews(id)
);
create function lock_invoice_reversal_review_write(target_review uuid) returns void language sql volatile as $$
  insert into invoice_reversal_review_write_locks(review_id) values(target_review)
  on conflict(review_id) do update set review_id=excluded.review_id
$$;
create function guard_replaced_invoice_reversal_decision() returns trigger language plpgsql as $$
begin
  perform lock_invoice_reversal_review_write(new.review_id);
  if exists(select from invoice_reversal_reviews where supersedes_id=new.review_id) then
    raise exception 'This invoice correction review was replaced.' using errcode='IBA02';
  end if;
  return new;
end $$;
create trigger guard_replaced_invoice_reversal_decision before insert on invoice_reversal_decisions
  for each row execute function guard_replaced_invoice_reversal_decision();

create function guard_invoice_reversal_replacement() returns trigger language plpgsql as $$
declare
  prior invoice_reversal_reviews;
  ctx jsonb := nullif(current_setting('workos.work_approval_context',true),'')::jsonb;
  recorded integer;
  stages integer;
  rejected boolean;
begin
  if new.supersedes_id is null then return new; end if;
  select * into strict prior from invoice_reversal_reviews where id=new.supersedes_id;
  perform lock_invoice_reversal_review_write(prior.id);
  select count(*),coalesce(bool_or(decision='Rejected'),false) into recorded,rejected
    from invoice_reversal_decisions where review_id=prior.id;
  select jsonb_array_length(definition->'stages') into strict stages
    from invoice_batch_approval_policies where id=prior.policy_id;
  if (prior.request_id,prior.organization_id,prior.legal_entity_id,prior.actor_id,prior.active_role) is distinct from
    (new.request_id,new.organization_id,new.legal_entity_id,new.actor_id,new.active_role)
    or (ctx->>'instanceId',ctx->>'actorId',ctx->>'activeRole',ctx->>'organizationId',ctx->>'legalEntityId',ctx->>'operationId') is distinct from
    (new.id::text,new.actor_id::text,new.active_role,new.organization_id,new.legal_entity_id,new.operation_id)
    or rejected or recorded>=stages or recorded is distinct from new.replacement_sequence
    or exists(select from invoice_reversal_reviews where supersedes_id=prior.id) then
    raise exception 'Replace only the inspected pending review for this requester.' using errcode='IBA02';
  end if;
  return new;
end $$;
create trigger guard_invoice_reversal_replacement before insert on invoice_reversal_reviews
  for each row execute function guard_invoice_reversal_replacement();

create or replace function require_invoice_reversal_review_audit() returns trigger language plpgsql as $$
begin
  if not exists (
    select 1 from audit_logs a
    join invoice_line_reversal_requests req on req.id=new.request_id
    join invoice_csv_artifacts artifact on artifact.id=req.artifact_id
    cross join lateral (
      select jsonb_build_object('requestId',new.request_id,'policyId',new.policy_id,'reviewerId',new.reviewer_id,
        'reviewerRole',new.reviewer_role,'confirmationId',new.confirmation_id,'deliveryId',new.delivery_id) as receipt
    ) evidence
    where a.organization_id=new.organization_id and a.legal_entity_id=new.legal_entity_id
      and a.entity_id=new.id::text and a.user_id=new.actor_id::text and a.active_role=new.active_role
      and a.operation_id=new.operation_id and a.module='Invoice Corrections' and a.entity_type='Invoice Reversal Review'
      and (
        (new.supersedes_id is null
          and a.action=case when req.adjustment_kind is null then 'Submit Full Line Reversal' else 'Submit Charge Adjustment' end
          and (
            (a.reason=req.reason and a.old_value=jsonb_build_object('requestId',req.id,'reviewId',null)
              and a.new_value=evidence.receipt || jsonb_build_object('reviewId',new.id,'lineId',req.line_id,
                'batchId',artifact.batch_id,'state','Pending'))
            or (nullif(current_setting('workos.reversal_lifecycle_audit_version',true),'') is null
              and a.old_value is null and a.new_value=evidence.receipt)
          ))
        or (new.supersedes_id is not null and a.source='Web' and a.action='Replace Invoice Correction Review'
          and a.reason=new.replacement_reason
          and a.old_value=jsonb_build_object('requestId',req.id,'reviewId',new.supersedes_id,
            'state','Pending','sequence',new.replacement_sequence)
          and a.new_value=evidence.receipt || jsonb_build_object('reviewId',new.id,'lineId',req.line_id,
            'batchId',artifact.batch_id,'state','Pending','supersedesId',new.supersedes_id,
            'replacementRequestId',new.replacement_request_id))
      )
  ) then raise exception 'Submission requires matching reversal review audit evidence' using errcode='23514'; end if;
  return null;
end $$;
