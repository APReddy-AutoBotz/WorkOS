-- Keep exact revision evidence in the audit trail and protected values in the scoped ledgers.
create function commercial_rate_candidate_audit(saved commercial_rate_candidates, include_revision boolean)
returns table (before_state jsonb, after_state jsonb)
language plpgsql stable set search_path=pg_catalog,public,pg_temp as $$
declare prior commercial_rate_candidates;
begin
  select * into prior from commercial_rate_candidates
  where id=saved.previous_id and (organization_id,legal_entity_id,stream_id)=
    (saved.organization_id,saved.legal_entity_id,saved.stream_id);

  if prior.id is not null then
    before_state:=jsonb_build_object('candidateId',prior.id,'kind',prior.kind);
  end if;
  after_state:=jsonb_build_object('candidateId',saved.id,'kind',saved.kind);

  if include_revision then
    if prior.id is not null then
      before_state:=before_state || jsonb_build_object(
        'streamId',prior.stream_id,'sequence',prior.sequence,'previousId',prior.previous_id
      );
    end if;
    after_state:=after_state || jsonb_build_object(
      'streamId',saved.stream_id,'sequence',saved.sequence,'previousId',saved.previous_id,
      'effectiveWindowChanged',prior.id is not null
        and (prior.effective_from,prior.effective_to) is distinct from (saved.effective_from,saved.effective_to),
      'currencyChanged',prior.id is not null and prior.currency is distinct from saved.currency,
      'unitChanged',prior.id is not null and prior.unit is distinct from saved.unit,
      'amountChanged',prior.id is not null and prior.amount is distinct from saved.amount,
      'priorityChanged',prior.id is not null and prior.priority is distinct from saved.priority,
      'reasonChanged',prior.id is not null and prior.reason is distinct from saved.reason
    );
  end if;
  return next;
end $$;

create function commercial_candidate_owner_audit(saved commercial_candidate_owners, include_revision boolean)
returns table (before_state jsonb, after_state jsonb)
language plpgsql stable set search_path=pg_catalog,public,pg_temp as $$
declare prior commercial_candidate_owners;
begin
  select * into prior from commercial_candidate_owners
  where id=saved.previous_id and (organization_id,legal_entity_id,candidate_id)=
    (saved.organization_id,saved.legal_entity_id,saved.candidate_id);

  if prior.id is not null then
    before_state:=jsonb_build_object('ownerEventId',prior.id,'candidateId',prior.candidate_id);
  end if;
  after_state:=jsonb_build_object('ownerEventId',saved.id,'candidateId',saved.candidate_id);

  if include_revision then
    if prior.id is not null then
      before_state:=before_state || jsonb_build_object('sequence',prior.sequence,'previousId',prior.previous_id);
    end if;
    after_state:=after_state || jsonb_build_object(
      'sequence',saved.sequence,'previousId',saved.previous_id,
      'ownerUserChanged',prior.id is not null and prior.owner_user_id is distinct from saved.owner_user_id,
      'ownerRoleChanged',prior.id is not null and prior.owner_role is distinct from saved.owner_role,
      'reasonChanged',prior.id is not null and prior.reason is distinct from saved.reason
    );
  end if;
  return next;
end $$;

create or replace function complete_commercial_rate_candidate() returns trigger
language plpgsql set search_path=pg_catalog,public,pg_temp as $$
declare
  ctx jsonb:=nullif(current_setting('workos.rate_candidate_context',true),'')::jsonb;
begin
  -- The previous API carries the operation ID but has no correlation key in its write context.
  if not exists (
    select from commercial_rate_candidate_audit(new,ctx ? 'correlationId') expected
    join audit_logs a on a.entity_id=new.id::text
    where (a.organization_id,a.legal_entity_id,a.user_id,a.active_role,a.source)=
      (new.organization_id,new.legal_entity_id,new.actor_id::text,new.active_role,'Web')
      and (a.module,a.action,a.entity_type,a.operation_id)=
        ('Rate Candidate','Record Candidate','RateCandidate',new.operation_id)
      and length(a.correlation_id)>0
      and (not (ctx ? 'correlationId') or a.correlation_id=ctx->>'correlationId')
      and a.old_value is not distinct from expected.before_state
      and a.new_value=expected.after_state
  ) then
    raise exception 'Candidate revision and sanitized audit must commit together.' using errcode='RCC04';
  end if;
  return null;
end $$;

create or replace function complete_candidate_owner() returns trigger
language plpgsql set search_path=pg_catalog,public,pg_temp as $$
declare
  ctx jsonb:=nullif(current_setting('workos.candidate_owner_context',true),'')::jsonb;
begin
  if not exists (
    select from commercial_candidate_owner_audit(new,ctx ? 'correlationId') expected
    join audit_logs a on a.entity_id=new.id::text
    where (a.organization_id,a.legal_entity_id,a.user_id,a.active_role,a.source)=
      (new.organization_id,new.legal_entity_id,new.actor_id::text,new.active_role,'Web')
      and (a.module,a.action,a.entity_type,a.operation_id)=
        ('Commercial Owner','Assign Owner','CommercialCandidateOwner',new.operation_id)
      and length(a.correlation_id)>0
      and (not (ctx ? 'correlationId') or a.correlation_id=ctx->>'correlationId')
      and a.old_value is not distinct from expected.before_state
      and a.new_value=expected.after_state
  ) then
    raise exception 'Candidate owner revision and sanitized audit must commit together.' using errcode='RCO04';
  end if;
  return null;
end $$;
