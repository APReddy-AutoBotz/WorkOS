create function project_cost_audit_state(entry jsonb) returns jsonb
language sql immutable set search_path=pg_catalog,public,pg_temp as $$
  select jsonb_build_object('id',entry->'id','bindingId',entry->'binding_id','incurredOn',entry->'incurred_on',
    'currency',entry->'currency','status',coalesce(entry->>'decision','Pending'))
$$;

create function fixed_fee_statement_audit_state(statement commercial_fixed_fee_statements) returns jsonb
language sql immutable set search_path=pg_catalog,public,pg_temp as $$
  select jsonb_build_object('id',statement.id,'engagementId',statement.engagement_id,'periodId',statement.period_id,
    'revision',statement.revision,'version',statement.version,'token',statement.token,
    'reductionExplained',statement.reduction_explanation is not null)
$$;

create or replace function require_project_cost_audit() returns trigger
language plpgsql set search_path=pg_catalog,public,pg_temp as $$
declare
  ctx jsonb:=nullif(current_setting('workos.project_cost',true),'')::jsonb;
  correlation_key text:=nullif(current_setting('workos.fixed_fee_audit_correlation',true),'');
  before_state jsonb;
  after_state jsonb;
begin
  if correlation_key is not null then
    if tg_op='UPDATE' then before_state:=project_cost_audit_state(to_jsonb(old)); end if;
    after_state:=project_cost_audit_state(to_jsonb(new));
  else
    -- The previous binary uses the full cost ledger entry, including its canonical decimal amount.
    if tg_op='UPDATE' then before_state:=to_jsonb(old)||jsonb_build_object('amount',trim_scale(old.amount)::text); end if;
    after_state:=to_jsonb(new)||jsonb_build_object('amount',trim_scale(new.amount)::text);
  end if;

  if not exists (
    select from audit_logs a where (a.organization_id,a.legal_entity_id,a.user_id,a.active_role,a.operation_id,a.entity_id)=
      (new.organization_id,new.legal_entity_id,ctx->>'actor',ctx->>'role',ctx->>'operation',new.id::text)
      and (a.module,a.entity_type,a.source,a.action)=('Commercial Drafting','Project Cost','Web',coalesce(new.decision,'Prepared'))
      and length(a.correlation_id)>0 and (correlation_key is null or a.correlation_id=correlation_key)
      and a.old_value is not distinct from before_state and a.new_value=after_state
  ) then
    raise exception 'Project cost requires transactional audit' using errcode='PCE02';
  end if;
  return null;
end $$;

create or replace function complete_fixed_fee_transition() returns trigger language plpgsql as $$
declare correlation_key text:=nullif(current_setting('workos.fixed_fee_audit_correlation',true),'');
begin
 if new.active_role in ('Employee','TeamLead','CountryDirector','ProjectManager') or
 exists(select from unnest(array['commercial.contracts.view','commercial.fixed_fee_cost.view','commercial.cost_candidates.view',
   'employees.view','reports.view_utilization','commercial.fixed_fee_transition.approve']) p
   where invoice_notice_actor_has(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role,p) is not true)
 or not exists(select from fixed_fee_transition_terms(new.organization_id,new.legal_entity_id,new.engagement_id,(now() at time zone 'UTC')::date) t
   join lateral(select * from commercial_fixed_fee_progress_values v where v.organization_id=new.organization_id and v.legal_entity_id=new.legal_entity_id
     and v.engagement_id=new.engagement_id and v.through_date=t.closing_date order by version desc limit 1) v on true
   where t.policy=new.policy_id and v.id=new.snapshot_id and v.report->>'currency'=t.currency
     and (v.report-array['billableHours','nonBillableHours','verifiedHours','entries','unresolved','amount'])
       =fixed_fee_progress_basis(new.organization_id,new.legal_entity_id,new.engagement_id,t.closing_date)
     and fixed_fee_progress_amount(t.allocation-(v.report->>'amount')::numeric,1,1,t.digits) is not null)
 or not exists(select from audit_logs where organization_id=new.organization_id and legal_entity_id=new.legal_entity_id
   and user_id=new.actor_id::text and active_role=new.active_role and operation_id=new.operation_id and entity_id=new.id::text
   and module='Commercial Drafting' and entity_type='Fixed Fee Transition' and action='Approved' and source='Web'
   and old_value is null and length(correlation_id)>0
   and case when correlation_key is null then
     new_value->>'policyId'=new.policy_id and new_value->>'snapshotId'=new.snapshot_id::text and new_value->>'reason'=new.reason
   else correlation_id=correlation_key and new_value=jsonb_build_object('approvalId',new.id,
     'engagementId',new.engagement_id,'policyId',new.policy_id,'snapshotId',new.snapshot_id) end)
 then raise exception 'Verified transition, current authority and matching approval audit required' using errcode='MFT01';end if;
 return null;
end $$;

create or replace function complete_fixed_fee_statement() returns trigger language plpgsql as $$
declare p reporting_periods%rowtype; prior commercial_fixed_fee_statements%rowtype; opening numeric; closing numeric; currency_code text;
 correlation_key text:=nullif(current_setting('workos.fixed_fee_audit_correlation',true),'');
begin
 select * into p from reporting_periods where organization_id=new.organization_id and legal_entity_id=new.legal_entity_id and id=new.period_id for share;
 select currency into currency_code from commercial_engagements where organization_id=new.organization_id and legal_entity_id=new.legal_entity_id
   and id=new.engagement_id and model='fixed_fee';
 select * into prior from commercial_fixed_fee_statements where organization_id=new.organization_id and legal_entity_id=new.legal_entity_id
   and engagement_id=new.engagement_id and period_id=new.period_id and id<>new.id order by version desc limit 1;
 opening:=fixed_fee_statement_amount(new.organization_id,new.legal_entity_id,new.engagement_id,p.starts_on-1,new.report->'opening',true);
 closing:=fixed_fee_statement_amount(new.organization_id,new.legal_entity_id,new.engagement_id,p.ends_on,new.report->'closing',false);
 if p.id is null or p.status not in ('Financially Locked','Closed') or p.ends_on>(now() at time zone 'UTC')::date or p.revision<>new.revision
 or new.report->'period' is distinct from jsonb_build_object('id',p.id,'revision',p.revision,'status',p.status,'startsOn',p.starts_on,
    'endsOn',p.ends_on,'opening',p.starts_on-1,'frequency',p.frequency)
 or currency_code is null or new.report->>'currency' is distinct from currency_code or new.report->>'engagementId' is distinct from new.engagement_id
 or opening is null or closing is null or ((closing<opening) is distinct from (new.reduction_explanation is not null)) or (new.report->'opening'->>'amount')::numeric is distinct from opening
 or (new.report->'closing'->>'amount')::numeric is distinct from closing or (new.report->>'movement')::numeric is distinct from closing-opening
 or new.version<>coalesce(prior.version,0)+1 or (prior.id is not null and not exists(select from audit_logs where organization_id=new.organization_id
    and legal_entity_id=new.legal_entity_id and module='Organization Setup' and entity_type='Reporting Period' and entity_id=p.id
    and action='Reopen Financial Period' and (new_value->>'revision')::int>prior.revision and (new_value->>'revision')::int<p.revision))
 or new.active_role in ('Employee','TeamLead','CountryDirector','ProjectManager') or exists(select from unnest(array['commercial.contracts.view',
   'commercial.fixed_fee_cost.view','commercial.cost_candidates.view','employees.view','reports.view_utilization','commercial.fixed_fee_statement.sign']) k
   where invoice_notice_actor_has(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role,k) is not true)
 or not exists(select from audit_logs where organization_id=new.organization_id and legal_entity_id=new.legal_entity_id and user_id=new.actor_id::text
   and active_role=new.active_role and operation_id=new.operation_id and module='Commercial Drafting' and entity_type='Fixed Fee Period Statement'
   and entity_id=new.id::text and action='Signed' and source='Web' and length(correlation_id)>0
   and case when correlation_key is null then
     old_value is not distinct from case when prior.id is not null then
       jsonb_build_object('id',prior.id,'version',prior.version,'revision',prior.revision) end
     and new_value=jsonb_build_object('periodId',p.id,'revision',new.revision,'version',new.version,
       'token',new.token,'report',new.report,'reason',new.reason,'reductionExplanation',new.reduction_explanation)
   else correlation_id=correlation_key
     and old_value is not distinct from case when prior.id is not null then fixed_fee_statement_audit_state(prior) end
     and new_value=fixed_fee_statement_audit_state(new) end)
 then raise exception 'Locked period, retained balances, signer and matching audit required' using errcode='MFS01';end if;
 return null;
end $$;
