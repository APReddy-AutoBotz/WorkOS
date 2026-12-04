import {reviewGrant as retainerReviewGrant} from './retainer-statement.mjs';
import {periodReviewGrant} from './service-period-review.mjs';
import {reviewGrant as unitReviewGrant} from './service-unit-review.mjs';

const retainerPermissions=['commercial.contracts.view','employees.view','reports.view_utilization',
  'commercial.rate_candidates.view',retainerReviewGrant];

const scheduledPeriods=`
  select version.id,version.model,period."startsOn" starts_on,period."endsOn" ends_on,overage.hours as overage_hours,
    life.state='Active' and period."startsOn">=coalesce(amendment.starts_on,version.starts_on)
      and period."endsOn"<=coalesce(amendment.ends_on,version.ends_on)
      and not exists (select from commercial_lifecycle_events event
        where (event.organization_id,event.legal_entity_id,event.entity_type,event.entity_id)=($1,$2,'Contract',$3)
          and event.effective_on>period."startsOn" and event.effective_on<=period."endsOn")
      and not exists (select from commercial_amendments event
        where (event.organization_id,event.legal_entity_id,event.entity_type,event.entity_id)=($1,$2,'Contract',$3)
          and event.effective_on>period."startsOn" and event.effective_on<=period."endsOn") as continuous
  from versions version
  cross join lateral jsonb_to_recordset(case version.model when 'retainer' then version.retainer_periods
    else version.service_period_charges end) period("startsOn" date,"endsOn" date,"baseFee" numeric,amount numeric)
  left join jsonb_to_recordset($9::jsonb) overage("versionId" text,"startsOn" date,"endsOn" date,hours numeric)
    on version.model='retainer' and period."baseFee"=0
      and (overage."versionId",overage."startsOn",overage."endsOn")=(version.id,period."startsOn",period."endsOn")
  join lateral (select state,contract_version_id from commercial_lifecycle_events event
    where (event.organization_id,event.legal_entity_id,event.entity_type,event.entity_id)=($1,$2,'Contract',$3)
      and event.effective_on<=period."startsOn" order by event.sequence desc limit 1) life on true
  left join lateral (select contract_version_id,starts_on,ends_on from commercial_amendments event
    where (event.organization_id,event.legal_entity_id,event.entity_type,event.entity_id)=($1,$2,'Contract',$3)
      and event.effective_on<=period."startsOn" order by event.sequence desc limit 1) amendment on true
  where (version.model='retainer' and $6::boolean or version.model='managed_service' and $7::boolean)
    and period."endsOn"<$5::date and period."startsOn">=version.effective_from
    and (coalesce(period.amount,period."baseFee")>0 or overage.hours>0)
    and coalesce(amendment.contract_version_id,life.contract_version_id)=version.id`;

export async function readClosureServiceDecisions(client,req,{contractId,model,engagementIds,checkedOn,hourlyOveragePeriods}) {
  const empty={retainer:[],servicePeriods:[],serviceUnits:[]};
  if (!contractId || (model && !['managed_service','retainer'].includes(model))) return empty;
  const {organizationId,legalEntityId}=req.organizationScope;
  const scope=[organizationId,legalEntityId,contractId];
  const {rows:[access]}=await client.query(`select
    exists(select from commercial_contract_versions where (organization_id,legal_entity_id,contract_id,model)=($1,$2,$3,'retainer')
      and ($7::text is null or $7='retainer')) as retainer,
    exists(select from commercial_contract_versions where (organization_id,legal_entity_id,contract_id,model)=($1,$2,$3,'managed_service')
      and ($7::text is null or $7='managed_service')) as periods,
    exists(select from commercial_engagements where (organization_id,legal_entity_id,contract_id,model)=($1,$2,$3,'managed_service')
      and id=any($6::text[])) as units,
    budget_approval_actor_valid($1,$2,$4::uuid,$5,$8::text[]) as "retainerAllowed",
    budget_approval_actor_valid($1,$2,$4::uuid,$5,array['commercial.contracts.view',$9::text]) as "periodsAllowed",
    budget_approval_actor_valid($1,$2,$4::uuid,$5,array['commercial.contracts.view',$10::text]) as "unitsAllowed"`,
  [...scope,req.user.sub,req.user.activeRole,engagementIds,model,retainerPermissions,periodReviewGrant,unitReviewGrant]);

  const retainer=access.retainer && access.retainerAllowed;
  const periods=access.periods && access.periodsAllowed;
  const units=access.units && access.unitsAllowed;
  const {rows:[findings]}=await client.query(`with versions as materialized (
    select id,model,retainer_periods,service_period_charges,effective_from,starts_on,ends_on from commercial_contract_versions
    where (organization_id,legal_entity_id,contract_id)=($1,$2,$3) and model in ('retainer','managed_service')
  ), periods as (${scheduledPeriods}), latest_statement as materialized (
    select distinct on (statement.version_id,statement.starts_on) statement.*,retainer_preparer_is_current(statement) as current_preparer
    from commercial_retainer_statements statement
    where $6::boolean and (statement.organization_id,statement.legal_entity_id,statement.contract_id)=($1,$2,$3)
    order by statement.version_id,statement.starts_on,statement.sequence desc
  ), retainer_sources as (
    select case
      when period.id is not null and period.continuous is not true then 'retainerTermsNeedReconciliation'
      when statement.id is null then 'retainerStatementsAwaitingPreparation'
      when version.id is null or statement.ends_on>=$5::date
        or (review.decision is distinct from 'Approved' and statement.current_preparer is not true)
        or (review.id is not null and review.source_hash is distinct from statement.source_hash) then 'retainerStatementsNeedRevalidation'
      when review.id is null then 'retainerStatementsAwaitingDecision'
      when review.decision='Rejected' and period.id is not null then 'retainerStatementsAwaitingPreparation'
      when review.decision='Approved' and period.overage_hours is not null
        and (case when statement.evidence#>>'{price,hours}' ~ '^[0-9]+([.][0-9]+)?$'
          then (statement.evidence#>>'{price,hours}')::numeric end is distinct from period.overage_hours)
        then 'retainerStatementsNeedRevalidation'
    end as finding
    from latest_statement statement full join (select * from periods where model='retainer') period
      on (period.id,period.starts_on)=(statement.version_id,statement.starts_on)
    left join versions version on version.id=statement.version_id and version.model='retainer'
    left join commercial_retainer_reviews review on (review.organization_id,review.legal_entity_id,review.statement_id)=($1,$2,statement.id)
    where review.id is null or review.decision='Rejected' or review.source_hash is distinct from statement.source_hash
      or period.overage_hours is not null
  ), service_period_sources as (
    select case when period.continuous is not true then 'servicePeriodTermsNeedReconciliation'
      else 'servicePeriodsAwaitingDecision' end as finding
    from periods period where period.model='managed_service' and not exists (
      select from commercial_service_period_reviews review
      where (review.organization_id,review.legal_entity_id,review.contract_id,review.version_id,review.starts_on)
        =($1,$2,$3,period.id,period.starts_on))
  ), service_unit_sources as (
    select case when service_unit_effort_recorder_current(receipt)
      then 'serviceUnitsAwaitingDecision' else 'serviceUnitsNeedRevalidation' end as finding
    from commercial_service_unit_evidence receipt join commercial_engagements engagement
      on (engagement.organization_id,engagement.legal_entity_id,engagement.contract_id,engagement.id)
        =(receipt.organization_id,receipt.legal_entity_id,receipt.contract_id,receipt.engagement_id)
    where $8::boolean and (receipt.organization_id,receipt.legal_entity_id,receipt.contract_id)=($1,$2,$3)
      and receipt.engagement_id=any($4::text[]) and engagement.model='managed_service'
      and not exists (select from commercial_service_unit_reviews review
        where (review.organization_id,review.legal_entity_id,review.evidence_id)=($1,$2,receipt.id))
  ) select
    array(select distinct finding from retainer_sources where finding is not null order by finding) as retainer,
    array(select distinct finding from service_period_sources order by finding) as "servicePeriods",
    array(select distinct finding from service_unit_sources order by finding) as "serviceUnits"`,
  [...scope,engagementIds,checkedOn,retainer,periods,units,JSON.stringify(hourlyOveragePeriods)]);
  return {
    retainer:access.retainer&&!retainer?null:findings.retainer,
    servicePeriods:access.periods&&!periods?null:findings.servicePeriods,
    serviceUnits:access.units&&!units?null:findings.serviceUnits,
  };
}
