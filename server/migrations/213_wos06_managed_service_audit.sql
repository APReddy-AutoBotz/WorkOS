-- The previous application may still write the original format during an upgrade.
-- New requests require exact protected references and a matching request correlation.
create function managed_service_audit_matches(
  receipt audit_logs, legacy_before jsonb, legacy_after jsonb, current_before jsonb, current_after jsonb
) returns boolean language sql stable as $$
  select case when nullif(current_setting('workos.managed_service_audit_correlation',true),'') is null
    then receipt.old_value is not distinct from legacy_before and receipt.new_value=legacy_after
    else receipt.correlation_id=current_setting('workos.managed_service_audit_correlation',true)
      and receipt.old_value is not distinct from current_before and receipt.new_value=current_after
  end
$$;

create or replace function require_service_unit_evidence_audit() returns trigger language plpgsql as $$
declare references_only jsonb; legacy jsonb;
begin
 references_only:=jsonb_build_object('engagementId',new.engagement_id,'versionId',new.version_id,
   'dimensionCode',new.dimension_code,'serviceDate',to_char(new.service_date,'YYYY-MM-DD'));
 legacy:=references_only || jsonb_build_object('quantity',new.quantity::text,'sourceReference',new.source_reference);
 if new.effort_hours is not null then
   legacy:=legacy || jsonb_build_object('effortHours',trim_scale(new.effort_hours)::text);
 end if;
 if not exists(select 1 from audit_logs a where organization_id=new.organization_id and legal_entity_id=new.legal_entity_id
   and user_id=new.actor_id::text and active_role=new.active_role and operation_id=new.operation_id and module='Commercial Drafting'
   and action='Recorded' and entity_type='Managed Service Evidence' and entity_id=new.id::text and source='Web'
   and managed_service_audit_matches(a,null,legacy,null,references_only))
 then raise exception 'Scoped service capture audit required' using errcode='MSU03'; end if;
 return null;
end $$;

create or replace function require_service_unit_review_audit() returns trigger language plpgsql as $$
declare pending jsonb:=jsonb_build_object('status','Pending'); decision jsonb;
begin
 decision:=jsonb_build_object('evidenceId',new.evidence_id,'decision',new.decision);
 if not exists(select 1 from audit_logs a where organization_id=new.organization_id and legal_entity_id=new.legal_entity_id and
   user_id=new.actor_id::text and active_role=new.active_role and operation_id=new.operation_id and source='Web' and module='Commercial Drafting'
   and action=new.decision and entity_type='Managed Service Review' and entity_id=new.id::text and
   managed_service_audit_matches(a,pending,decision || jsonb_build_object('reason',new.reason),pending,decision))
 then raise exception 'Service review audit required' using errcode='MSU06'; end if;
 return null;
end $$;

create or replace function require_service_period_review_audit() returns trigger language plpgsql as $$
declare pending jsonb:=jsonb_build_object('status','Pending'); decision jsonb;
begin
 decision:=jsonb_build_object('contractId',new.contract_id,'versionId',new.version_id,'startsOn',new.starts_on,
   'endsOn',new.ends_on,'currency',new.currency,'decision',new.decision);
 if not exists(select from audit_logs a where organization_id=new.organization_id and legal_entity_id=new.legal_entity_id and user_id=new.actor_id::text
 and active_role=new.active_role and source='Web' and operation_id=new.operation_id and module='Commercial Drafting' and entity_type='Managed Service Period Review'
 and entity_id=new.id::text and action=new.decision
 and managed_service_audit_matches(a,pending,decision || jsonb_build_object('amount',trim_scale(new.amount)::text,'reason',new.reason),
   pending,decision))
 then raise exception 'Period review audit required' using errcode='MSP03'; end if;
 return null;
end $$;

create or replace function require_service_valuation_audit() returns trigger language plpgsql as $$
declare kind text; legacy jsonb; references_only jsonb; prior jsonb;
begin
 if tg_table_name='commercial_service_unit_policies' then
   kind:='Service Valuation Policy';
   references_only:=jsonb_build_object('engagementId',new.engagement_id,'effectiveFrom',to_char(new.effective_from,'YYYY-MM-DD'),
     'profile',new.profile,'precision',new.precision_digits);
   legacy:=references_only || jsonb_build_object('reason',new.reason);
   select jsonb_build_object('policyId',v.id,'engagementId',v.engagement_id,'effectiveFrom',to_char(v.effective_from,'YYYY-MM-DD'),
     'profile',v.profile,'precision',v.precision_digits) into prior
   from commercial_service_unit_policies v
   where v.organization_id=new.organization_id and v.legal_entity_id=new.legal_entity_id and v.engagement_id=new.engagement_id
     and v.effective_from<new.effective_from
   order by v.effective_from desc limit 1;
 else
   kind:='Service Unit Valuation';
   references_only:=jsonb_build_object('evidenceId',new.evidence_id,'reviewId',new.review_id,'policyId',new.policy_id,
     'versionId',new.version_id,'currency',new.currency);
   legacy:=references_only || jsonb_build_object('quantity',new.quantity::text,'unitPrice',new.unit_price::text,'amount',new.amount::text);
 end if;
 if not exists(select 1 from audit_logs a where organization_id=new.organization_id and legal_entity_id=new.legal_entity_id and user_id=new.actor_id::text
   and active_role=new.active_role and operation_id=new.operation_id and source='Web' and module='Commercial Drafting' and entity_id=new.id::text
   and entity_type=kind and action='Recorded' and managed_service_audit_matches(a,null,legacy,prior,references_only))
 then raise exception 'Scoped valuation audit required' using errcode='MSV03'; end if;
 return null;
end $$;

create or replace function require_service_period_value_audit() returns trigger language plpgsql as $$
declare references_only jsonb;
begin
 references_only:=jsonb_build_object('engagementId',new.engagement_id,'reviewId',new.review_id,'policyId',new.policy_id,
   'versionId',new.version_id,'endsOn',new.ends_on,'currency',new.currency);
 if not exists(select from audit_logs a where organization_id=new.organization_id and legal_entity_id=new.legal_entity_id and user_id=new.actor_id::text
 and active_role=new.active_role and source='Web' and operation_id=new.operation_id and module='Commercial Drafting' and entity_type='Service Period Valuation' and entity_id=new.id::text
 and action='Recorded' and managed_service_audit_matches(a,null,
   references_only || jsonb_build_object('sourceAmount',trim_scale(new.source_amount)::text,'amount',new.amount::text),
   null,references_only))
 then raise exception 'Period valuation audit required' using errcode='MSV03'; end if;
 return null;
end $$;

create or replace function require_service_margin_version() returns trigger language plpgsql as $$
declare previous commercial_service_margin_versions; prior jsonb; saved jsonb;
begin
 if exists(select from unnest(array['commercial.contracts.view','employees.view','reports.view_utilization','commercial.cost_candidates.view',
    'commercial.service_cost.view','commercial.service_margin.view','commercial.service_margin.record']) p
    where not invoice_notice_actor_has(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role,p))
    or new.active_role in ('Employee','TeamLead','ProjectManager','CountryDirector') then
   raise exception 'Current financial reporting authority required' using errcode='MGM01';end if;
 select * into previous from commercial_service_margin_versions where organization_id=new.organization_id and legal_entity_id=new.legal_entity_id
   and engagement_id=new.engagement_id and month_start=new.month_start and version<new.version order by version desc limit 1;
 if previous.id is not null then
   prior:=jsonb_build_object('id',previous.id,'engagementId',previous.engagement_id,'monthStart',previous.month_start,'version',previous.version);
 end if;
 saved:=jsonb_build_object('engagementId',new.engagement_id,'monthStart',new.month_start,'version',new.version);
 if new.version<>coalesce(previous.version,0)+1 or previous.report=new.report or new.month_start>(now() at time zone 'UTC')::date
   or exists(select from jsonb_array_elements_text(new.report->'workers') worker where not rate_candidate_worker_visible(
      jsonb_build_object('organizationId',new.organization_id,'legalEntityId',new.legal_entity_id,'actorId',new.actor_id,'activeRole',new.active_role),worker))
   or (new.report->'receipts'='[]' and new.report->'work'='[]' and new.report->'billingEvents'='[]')
   or new.report is distinct from service_margin_report(new.organization_id,new.legal_entity_id,new.engagement_id,new.month_start)
   or not exists(select from audit_logs a where organization_id=new.organization_id and legal_entity_id=new.legal_entity_id
      and user_id=new.actor_id::text and active_role=new.active_role and operation_id=new.operation_id and entity_id=new.id::text
      and module='Commercial Drafting' and action='Retain Margin' and entity_type='Service Period Margin' and source='Web'
      and managed_service_audit_matches(a,null,saved,prior,saved)) then
   raise exception 'Period inputs or audit changed' using errcode='MGM02';end if;
 return null;
end $$;
