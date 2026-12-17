import {compareHours} from '../../../shared/work-hours.mjs';
import {assessRetainerCapacity} from './retainer-risk-register.mjs';

const capacityPermissions=['commercial.contracts.view','employees.view','reports.view_utilization'];

async function approvedWorkIsReconciled(client,scope,contractId,checkedOn,versionIds) {
  const {rows:[{verified}]}=await client.query(`select not exists (
    select from commercial_engagements eng
    join commercial_project_bindings binding on (binding.organization_id,binding.legal_entity_id,binding.engagement_id,binding.model)
      =(eng.organization_id,eng.legal_entity_id,eng.id,eng.model)
    join timesheet_entries entry on entry.project_id=binding.project_id
    join timesheets sheet on (sheet.organization_id,sheet.legal_entity_id,sheet.id)
      =(binding.organization_id,binding.legal_entity_id,entry.timesheet_id) and sheet.status='Approved'
    where (eng.organization_id,eng.legal_entity_id,eng.contract_id,eng.model)=($1,$2,$3,'retainer')
      and entry.hours>0 and entry.work_date<=$4::date and exists (
        select from commercial_contract_versions v
        cross join lateral jsonb_to_recordset(v.retainer_periods) period("startsOn" date,"endsOn" date)
        where (v.organization_id,v.legal_entity_id,v.contract_id)=($1,$2,$3) and v.id=any($5::text[])
          and entry.work_date>=v.effective_from and entry.work_date between period."startsOn" and period."endsOn"
      ) and not exists (
        select from lateral (select s.id,s.entries from work_submission_evidence s
          where (s.organization_id,s.legal_entity_id,s.timesheet_id)=($1,$2,sheet.id)
          order by s.sequence desc limit 1) submission
        join lateral (select d.status from work_submission_decisions d where d.submission_id=submission.id
          order by d.created_at desc,d.id desc limit 1) decision on decision.status='Approved'
        cross join lateral jsonb_array_elements(submission.entries) line(value)
        where value->>'entryId'=entry.id::text and value->>'kind'='governed' and value->>'bindingId'=binding.id
          and exists(select from employees worker where (worker.organization_id,worker.legal_entity_id,worker.id)=($1,$2,sheet.employee_id))
          and value->>'projectId'=entry.project_id and value->>'workDate'=entry.work_date::text
          and value->>'billable'=entry.billable::text
          and case when value->>'hours' ~ '^[0-9]{1,6}([.][0-9]{1,4})?$' then (value->>'hours')::numeric=entry.hours else false end
          and value->'references'->0->>'contractVersionId'=any($5::text[])
          and commercial_tm_terms_match(binding,eng,value->'references',entry.work_date)
      )
    ) as verified`,[...scope,contractId,checkedOn,versionIds]);
  return verified;
}

export async function readClosureRetainerCapacity(client,req,{contractId,model,checkedOn}) {
  const hourlyOveragePeriods=[];
  if (!contractId || (model && model!=='retainer')) return {findings:[],hourlyOveragePeriods};
  const {organizationId,legalEntityId}=req.organizationScope;
  const scope=[organizationId,legalEntityId];
  const {rows:[access]}=await client.query(`select
    exists(select from commercial_contract_versions v
      where (v.organization_id,v.legal_entity_id,v.contract_id,v.model)=($1,$2,$3,'retainer')) as applicable,
    not exists(select from unnest($6::text[]) needed(permission)
      where invoice_notice_actor_has($1,$2,$4::uuid,$5,needed.permission) is not true) as authorized`,
  [...scope,contractId,req.user.sub,req.user.activeRole,capacityPermissions]);
  if (!access.applicable) return {findings:[],hourlyOveragePeriods};
  if (!access.authorized) return {findings:null,hourlyOveragePeriods};

  const {rows:versions}=await client.query(`select v.id,v.contract_id,v.retainer_periods,v.effective_from::text,
    v.retainer_capacity_policy,v.retainer_overage_policy,v.starts_on::text,v.ends_on::text
    from commercial_contract_versions v
    where (v.organization_id,v.legal_entity_id,v.contract_id,v.model)=($1,$2,$3,'retainer') and v.effective_from<=$4::date
      and (exists(select from commercial_lifecycle_events e where (e.organization_id,e.legal_entity_id,e.entity_type,e.entity_id,e.contract_version_id)
        =($1,$2,'Contract',$3,v.id) and e.state='Active' and e.effective_on<=$4::date)
      or exists(select from commercial_amendments a where (a.organization_id,a.legal_entity_id,a.entity_type,a.entity_id,a.contract_version_id)
        =($1,$2,'Contract',$3,v.id) and a.effective_on<=$4::date))`,[...scope,contractId,checkedOn]);
  if (versions.length && !await approvedWorkIsReconciled(client,scope,contractId,checkedOn,versions.map(v=>v.id)))
    return {findings:['capacityNeedsReconciliation'],hourlyOveragePeriods};
  const findings=new Set();
  for (const version of versions) {
    if (!version.retainer_capacity_policy) {
      findings.add('capacityPolicyUnavailable');
      continue;
    }
    const assessed=await assessRetainerCapacity(client,scope,version,checkedOn);
    for (const period of assessed) {
      const {capacity}=period;
      if (!capacity) {
        findings.add('capacityNeedsReconciliation');
        continue;
      }
      if (compareHours(capacity.remaining,'0')>0) findings.add('unusedCapacity');
      if (period===assessed.at(-1) && compareHours(capacity.carriedOut,'0')>0) findings.add('carriedCapacity');
      if (compareHours(capacity.expired,'0')>0) findings.add('expiredCapacity');
      if (compareHours(capacity.overage,'0')>0) {
        if (version.retainer_overage_policy==='no_charge') findings.add('waivedOverage');
        else if (version.retainer_overage_policy==='contract_hourly_at_period_end') {
          findings.add('hourlyOverage');
          if (period.endsOn<checkedOn) hourlyOveragePeriods.push({
            versionId:version.id,startsOn:period.startsOn,endsOn:period.endsOn,hours:capacity.overage,
          });
        }
        else findings.add('overagePolicyUnavailable');
      }
    }
  }
  return {findings:[...findings].sort(),hourlyOveragePeriods};
}
