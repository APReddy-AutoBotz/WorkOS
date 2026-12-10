-- WOS-COM-004/009: retain organization-base figures for a closed, approved retainer statement.
create table commercial_retainer_base_statements (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null,
  legal_entity_id text not null,
  statement_id uuid not null references commercial_retainer_statements(id),
  review_id uuid not null references commercial_retainer_reviews(id),
  rate_id uuid not null references commercial_exchange_rate_versions(id),
  revision int not null check (revision>0),
  previous_id uuid references commercial_retainer_base_statements(id),
  precision smallint not null check (precision between 0 and 4),
  rounding text not null check (rounding in ('HALF_UP','HALF_EVEN','DOWN')),
  rate_evidence jsonb not null,
  result jsonb not null,
  reason text not null check (length(btrim(reason)) between 3 and 1000),
  actor_id uuid not null references users(id),
  active_role text not null,
  request_id uuid not null,
  operation_id text not null,
  created_at timestamptz not null default clock_timestamp(),
  foreign key (organization_id,legal_entity_id) references legal_entities(organization_id,id),
  unique (organization_id,legal_entity_id,statement_id,revision),
  unique (organization_id,legal_entity_id,actor_id,request_id)
);

create function guard_retainer_base_statement() returns trigger language plpgsql
set search_path=pg_catalog,public,pg_temp as $$
declare
  s commercial_retainer_statements;
  prior commercial_retainer_base_statements;
  price jsonb;
  rate_offer jsonb;
  source_base_fee numeric;
  source_overage numeric;
  expected_total numeric;
  converted_base_fee text;
  converted_overage text;
begin
  perform lock_commercial_candidate_identity(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role);
  if new.active_role in ('Employee','TeamLead','CountryDirector','ProjectManager')
    or exists(select from unnest(array['commercial.retainer_statements.decide','commercial.contracts.view',
      'employees.view','reports.view_utilization','commercial.rate_candidates.view']) required(permission)
      where invoice_notice_actor_has(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role,required.permission) is not true)
  then
    raise exception 'Current scoped retainer review authority is required.' using errcode='RFX01';
  end if;

  select * into s from commercial_retainer_statements where
    (organization_id,legal_entity_id,id)=(new.organization_id,new.legal_entity_id,new.statement_id);
  select r.id into new.review_id from commercial_retainer_reviews r where
    (r.organization_id,r.legal_entity_id,r.statement_id,r.source_hash,r.decision)=
    (s.organization_id,s.legal_entity_id,s.id,s.source_hash,'Approved');
  price := s.evidence->'price'->'periodPrice';
  source_base_fee := (price->>'baseFee')::numeric;
  source_overage := (price->>'overage')::numeric;
  expected_total := (price->>'total')::numeric;
  if new.review_id is null or s.evidence->'closed' is distinct from 'true'::jsonb or source_base_fee is null
    or source_overage is null or source_base_fee+source_overage is distinct from expected_total
  then
    raise exception 'An approved closed-period statement with complete amounts is required.' using errcode='RFX02';
  end if;

  perform pg_advisory_xact_lock_shared(hashtext('organization-profile:'||new.organization_id));
  perform pg_advisory_xact_lock(hashtextextended('retainer-base-statement:'||s.id::text,0));
  select * into prior from commercial_retainer_base_statements where
    (organization_id,legal_entity_id,statement_id)=(new.organization_id,new.legal_entity_id,new.statement_id)
    order by revision desc limit 1;
  rate_offer := commercial_base_rate_offer(new.organization_id,new.legal_entity_id,s.evidence->>'currency',s.ends_on);
  new.rate_evidence := rate_offer->'rate';
  if (new.rate_evidence->>'id')::uuid is distinct from new.rate_id or new.previous_id is distinct from prior.id then
    raise exception 'The dated exchange rate or prior revision changed.' using errcode='RFX02';
  end if;
  new.revision := coalesce(prior.revision,0)+1;
  converted_base_fee := commercial_tm_fixed(source_base_fee*(new.rate_evidence->>'rate')::numeric,new.precision,new.rounding);
  converted_overage := commercial_tm_fixed(source_overage*(new.rate_evidence->>'rate')::numeric,new.precision,new.rounding);
  new.result := jsonb_build_object('version','retainer-base-statement/1','currency',new.rate_evidence->>'toCurrency',
    'baseFee',converted_base_fee,'overage',converted_overage,
    'total',commercial_tm_fixed(converted_base_fee::numeric+converted_overage::numeric,new.precision,'DOWN'));
  return new;
end $$;
create trigger guard_retainer_base_statement before insert on commercial_retainer_base_statements
  for each row execute function guard_retainer_base_statement();
create trigger immutable_retainer_base_statement before update or delete on commercial_retainer_base_statements
  for each row execute function reject_commercial_draft_rewrite();

create function require_retainer_base_statement_audit() returns trigger language plpgsql
set search_path=pg_catalog,public,pg_temp as $$
begin
  if not exists(select from audit_logs a where
      (a.organization_id,a.legal_entity_id,a.user_id,a.active_role,a.source,a.operation_id,a.entity_id)
      =(new.organization_id,new.legal_entity_id,new.actor_id::text,new.active_role,'Web',new.operation_id,new.id::text)
      and (a.module,a.entity_type,a.action)=('Commercial Drafting','Retainer Base Statement','Retain Base Currency Statement')
      and a.old_value is not distinct from case when new.previous_id is not null then jsonb_build_object('id',new.previous_id) end
      and a.new_value=jsonb_build_object('id',new.id,'statementId',new.statement_id,'reviewId',new.review_id,
        'rateId',new.rate_id,'revision',new.revision))
  then
    raise exception 'Retainer conversion requires its exact audit receipt.' using errcode='RFX03';
  end if;
  return null;
end $$;
create constraint trigger require_retainer_base_statement_audit after insert on commercial_retainer_base_statements
  deferrable initially deferred for each row execute function require_retainer_base_statement_audit();
