import {appendManagedServiceAudit} from './managed-service-audit.mjs';
import {createHash,randomUUID} from 'node:crypto';
import {z} from 'zod';
import {assertCommercialAuthority} from './service.mjs';
import {fail} from './contracts.mjs';

const monthStart=z.string().date().regex(/-01$/);
const thresholdPercent=z.string().regex(/^-?(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/);
function hundredths(value) {
  const [whole,fraction='']=value.replace(/^-/, '').split('.');
  const magnitude=BigInt(whole)*100n+BigInt(fraction.padEnd(2,'0'));
  return value.startsWith('-')?-magnitude:magnitude;
}
export const marginQuery=z.object({monthStart,version:z.coerce.number().int().positive().max(2147483647).optional(),thresholdPercent:thresholdPercent.optional(),monthEnd:z.literal('true').optional()}).strict().refine(input=>input.version!==undefined || (input.thresholdPercent===undefined && input.monthEnd===undefined));
export const portfolioQuery=z.object({monthStart,thresholdPercent,after:z.string().min(1).max(250).optional(),
  currencyView:z.literal('base').optional()}).strict();
export const marginCommand=z.object({monthStart,expectedToken:z.string().regex(/^[0-9a-f]{64}$/)}).strict();
export const marginRecordGrant='commercial.service_margin.record';
export async function assertMarginScope(client,req,buildEmployeeScopeWhere) {
  for (const grant of ['employees.view','reports.view_utilization','commercial.service_cost.view','commercial.cost_candidates.view','commercial.service_margin.view'])
    await assertCommercialAuthority(client,req,grant);
  const coverage={entityWide:false};
  buildEmployeeScopeWhere(req,[],'worker',coverage);
  if (!coverage.entityWide) fail(403,'MARGIN_DENIED','Engagement-wide worker visibility is required.');
}
export async function assertMarginWorkerVisibility(client,req,workers) {
  const {organizationId,legalEntityId}=req.organizationScope;
  const ctx={organizationId,legalEntityId,actorId:req.user.sub,activeRole:req.user.activeRole};
  const {rows:[scope]}=await client.query(
    'select not exists(select from unnest($1::text[]) w where rate_candidate_worker_visible($2::jsonb,w) is not true) visible',
    [workers,JSON.stringify(ctx)]);
  if (!scope.visible) fail(403,'MARGIN_DENIED','Current access to all contributing workers is required.');
}

export async function servicePeriodMargin(client,req,input,buildEmployeeScopeWhere,audit) {
  await assertMarginScope(client,req,buildEmployeeScopeWhere);
  const {organizationId,legalEntityId}=req.organizationScope;
  const args=[organizationId,legalEntityId,req.params.id,input.monthStart];
  const {rows:[saved]}=await client.query(`select id,version,report,(select max(v.version) from commercial_service_margin_versions v where v.organization_id=$1 and v.legal_entity_id=$2 and v.engagement_id=$3 and v.month_start=$4) latest from commercial_service_margin_versions
    where organization_id=$1 and legal_entity_id=$2 and engagement_id=$3 and month_start=$4 and ($5::integer is null or version=$5)
    order by version desc limit 1`,[...args,input.version??null]);
  if (input.version && !saved) fail(404,'MARGIN_UNAVAILABLE','The selected financial period version is unavailable.');
  const report=input.version?saved.report:(await client.query(`select service_margin_report($1,$2,$3,$4::date) report
    where $4::date<=(now() at time zone 'UTC')::date`,args)).rows[0]?.report;
  if (!report) fail(404,'MARGIN_UNAVAILABLE','The selected financial period is unavailable.');
  await assertMarginWorkerVisibility(client,req,report.workers);
  const token=createHash('sha256').update(JSON.stringify([...args,report])).digest('hex');
  const data={engagementId:req.params.id,monthStart:input.monthStart,report,token};
  if (input.monthEnd) {
    const {rows:[assessment]}=await client.query(`select ends_on::text "monthEnd", threshold_percent::text "thresholdPercent",
      status from commercial_service_month_end_thresholds where margin_version_id=$1 and organization_id=$2 and legal_entity_id=$3`,
      [saved.id,organizationId,legalEntityId]);
    data.monthEndAssessment=assessment;
  }
  if (input.thresholdPercent!==undefined) {
    const actual=report.marginPercent;
    const status=actual===null?'Unavailable':hundredths(actual)<hundredths(input.thresholdPercent)?'Below':'AtOrAbove';
    data.thresholdComparison={thresholdPercent:input.thresholdPercent,status};
  }
  if (input.expectedToken && input.expectedToken!==token) fail(409,'MARGIN_CHANGED','Financial evidence changed. Inspect the period again.');
  if (saved && JSON.stringify(saved.report)===JSON.stringify(report)) return {...data,version:saved.version,latestVersion:saved.latest};
  if (!input.expectedToken) return {...data,version:null,latestVersion:saved?.version??0};
  if (!report.work.length && !report.receipts.length && !report.billingEvents.length) fail(409,'MARGIN_EMPTY','There is no financial evidence to retain.');
  const id=randomUUID(),version=(saved?.version??0)+1;
  await client.query(`insert into commercial_service_margin_versions
    (organization_id,legal_entity_id,engagement_id,month_start,id,version,report,actor_id,active_role,operation_id)
    values($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10)`,[...args,id,version,JSON.stringify(report),req.user.sub,req.user.activeRole,req.operationId]);
  await appendManagedServiceAudit(client,req,audit,{module:'Commercial Drafting',action:'Retain Margin',entityType:'Service Period Margin',entityId:id,
    oldValue:null,newValue:{engagementId:req.params.id,monthStart:input.monthStart,version},source:'Web',details:'Retained managed-service financial period.'},
    saved ? {id:saved.id,engagementId:req.params.id,monthStart:input.monthStart,version:saved.version} : null);
  return {...data,version,latestVersion:version};
}

const portfolioMembers=`select e.id,e.name,e.currency,v.version,v.id as margin_id,v.report->>'marginPercent' as percent
    from commercial_engagements e
    left join lateral (select id,version,report from commercial_service_margin_versions m
      where m.organization_id=e.organization_id and m.legal_entity_id=e.legal_entity_id
        and m.engagement_id=e.id and m.month_start=$3::date order by version desc limit 1) v on true
    where e.organization_id=$1 and e.legal_entity_id=$2 and e.model='managed_service'
      and $3::date <= (now() at time zone 'UTC')::date
      and (v.version is not null or (e.starts_on < $3::date+interval '1 month' and e.ends_on >= $3::date))
      and not exists(select from jsonb_array_elements_text(v.report->'workers') w
        where rate_candidate_worker_visible($5::jsonb,w) is not true)`;
const portfolioPage='where ($4::text is null or id>$4) order by id limit 51';
const portfolioColumns='id,name,currency,version,percent';

async function readBaseCurrencyPortfolio(client,args) {
  const {rows:[report]}=await client.query(`with converted as (
    select member.*, b.revision,b.rate_date,b.rate_evidence,b.result
    from (${portfolioMembers}) member
    left join lateral (
      select revision,rate_date,rate_evidence,result from commercial_service_margin_base_versions
      where organization_id=$1 and legal_entity_id=$2 and margin_id=member.margin_id
      order by revision desc limit 1
    ) b on true
  ), coverage as (
    select count(*)::int visible,
      count(*) filter(where version is null)::int unretained,
      count(*) filter(where version is not null and revision is null)::int unconverted,
      count(*) filter(where revision is not null and result->>'margin' is null)::int incomplete,
      count(*) filter(where result->>'margin' is not null)::int complete
    from converted
  ), amounts as (
    select result->>'currency' currency,count(*)::int as "engagementCount",
      sum((result->>'billable')::numeric) billable,sum((result->>'retainedCost')::numeric) cost
    from converted where (select visible=complete from coverage) group by result->>'currency'
  ), totals as (
    select currency,"engagementCount",trim_scale(billable)::text billable,trim_scale(cost)::text as "retainedCost",
      trim_scale(billable-cost)::text margin,
      commercial_base_margin(billable,cost,1,4,'DOWN')->>'marginPercent' as "marginPercent"
    from amounts
  ), page as (
    select ${portfolioColumns},case when revision is not null then (result-'version')||jsonb_build_object(
      'revision',revision,'rateDate',rate_date,'rateRevision',rate_evidence->'revision') end base
    from converted ${portfolioPage}
  )
  select to_jsonb(coverage) coverage,
    coalesce((select jsonb_agg(to_jsonb(totals) order by currency) from totals),'[]'::jsonb) totals,
    coalesce((select jsonb_agg(to_jsonb(page) order by id) from page),'[]'::jsonb) rows
  from coverage`,args);
  return report;
}

export async function portfolioMargins(client,req,input,buildEmployeeScopeWhere) {
  await assertMarginScope(client,req,buildEmployeeScopeWhere);
  const {organizationId,legalEntityId}=req.organizationScope;
  const ctx={organizationId,legalEntityId,actorId:req.user.sub,activeRole:req.user.activeRole};
  const args=[organizationId,legalEntityId,input.monthStart,input.after??null,JSON.stringify(ctx)];
  const wantsBase=input.currencyView==='base';
  const baseReport=wantsBase?await readBaseCurrencyPortfolio(client,args):null;
  const rows=baseReport?.rows ?? (await client.query(`select ${portfolioColumns} from (${portfolioMembers}) member ${portfolioPage}`,args)).rows;
  const threshold=hundredths(input.thresholdPercent);
  const items=rows.slice(0,50).map(row=>({...row,status:row.version===null?'Unretained':
    row.percent===null?'Unavailable':hundredths(row.percent)<threshold?'Below':'AtOrAbove'}));
  return {monthStart:input.monthStart,thresholdPercent:input.thresholdPercent,items,next:rows.length>50?items.at(-1).id:null,
    ...(baseReport?{baseCurrency:{coverage:baseReport.coverage,totals:baseReport.totals}}:{})};
}
