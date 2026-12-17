import {z} from 'zod';
import {assertCommercialAuthority} from './service.mjs';
import {assertMarginScope, assertMarginWorkerVisibility, marginRecordGrant} from './service-period-margin.mjs';
import {baseCurrencyRevisionCommand,isBaseCurrencyReplay} from './base-currency-revision.mjs';
import {fail} from './contracts.mjs';

const id=z.string().uuid();
export const serviceMarginBaseCommand=baseCurrencyRevisionCommand.extend({rateId:id.nullable(),profileId:id});
const selector=z.object({id:z.string().min(1).max(200),monthStart:z.string().date().regex(/-01$/),
  version:z.coerce.number().int().positive().max(2147483647)});
const scoped='organization_id=$1 and legal_entity_id=$2';
const projection='id,margin_id as "marginId",profile_id as "profileId",rate_id as "rateId",rate_date::text as "rateDate",'
  +'revision,previous_id as "previousId",precision,rounding,rate_evidence as "rateEvidence",result,reason,'
  +'actor_id as "actorId",active_role as "activeRole",request_id as "requestId",created_at as "createdAt"';

export async function serviceMarginBase(client,req,input,buildEmployeeScopeWhere,audit) {
  await assertMarginScope(client,req,buildEmployeeScopeWhere);
  if(audit) await assertCommercialAuthority(client,req,marginRecordGrant);
  const path=selector.safeParse(req.params);
  if(!path.success) fail(400,'COMMERCIAL_INVALID_REQUEST','Select an exact retained managed-service month and version.');
  const {id:engagementId,monthStart,version:sourceVersion}=path.data;
  const {organizationId,legalEntityId}=req.organizationScope;
  const scope=[organizationId,legalEntityId];
  const {rows:[source]}=await client.query('select s.id as "marginId",s.created_at as "retainedAt",s.report->>\'currency\' as "nativeCurrency",'
    +'s.report->\'workers\' workers,service_margin_base_rate_date(s)::text as "rateDate" '
    +'from commercial_service_margin_versions s where (s.organization_id,s.legal_entity_id,s.engagement_id,s.month_start,s.version)=($1,$2,$3,$4,$5)',
  [...scope,engagementId,monthStart,sourceVersion]);
  if(!source) fail(404,'MARGIN_UNAVAILABLE','The scoped native margin version was not found.');
  await assertMarginWorkerVisibility(client,req,source.workers);
  const keys=[...scope,source.marginId];

  if(!audit){
    const {rows:[{offer}]}=await client.query('select service_margin_base_offer(s) offer from commercial_service_margin_versions s where s.id=$1',[source.marginId]);
    const {rows:[saved]}=await client.query('select '+projection+' from commercial_service_margin_base_versions where '
      +scoped+' and margin_id=$3 and ($4::int is null or revision=$4) order by revision desc limit 1',[...keys,input.revision ?? null]);
    if(input.revision!==undefined && !saved) fail(404,'MARGIN_UNAVAILABLE','The selected base-currency revision was not found.');
    const {rows:[{latestRevision}]}=await client.query('select coalesce(max(revision),0) as "latestRevision" from commercial_service_margin_base_versions where '
      +scoped+' and margin_id=$3',keys);
    const {workers:_,...selection}=source;
    return {engagementId,monthStart,sourceVersion,...selection,offer,saved:saved ?? null,latestRevision};
  }

  const {sub,activeRole}=req.user;
  const {rows:[existing]}=await client.query('select '+projection+' from commercial_service_margin_base_versions where '+scoped
    +' and actor_id=$3 and request_id=$4',[...scope,sub,input.requestId]);
  if(existing){
    if(existing.marginId!==source.marginId || existing.profileId!==input.profileId || !isBaseCurrencyReplay(existing,input,activeRole))
      fail(409,'SERVICE_MARGIN_BASE_CHANGED','The original managed-service conversion command differs.');
    return {engagementId,monthStart,sourceVersion,marginId:source.marginId,saved:existing,replayed:true};
  }
  const {rows:[saved]}=await client.query('insert into commercial_service_margin_base_versions '
    +'(organization_id,legal_entity_id,margin_id,profile_id,rate_id,previous_id,precision,rounding,reason,actor_id,active_role,request_id,operation_id)'
    +' values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) returning '+projection,
  [...keys,input.profileId,input.rateId,input.previousId,input.precision,input.rounding,input.reason,sub,activeRole,input.requestId,req.operationId]);
  await audit(client,req,{
    module:'Commercial Drafting',entityType:'Service Base Margin',action:'Retain Base Currency Margin',entityId:saved.id,
    oldValue:saved.previousId ? {id:saved.previousId} : null,
    newValue:{id:saved.id,marginId:saved.marginId,profileId:saved.profileId,rateId:saved.rateId,rateDate:saved.rateDate,revision:saved.revision},
    reason:'Retain a managed-service margin in organization base currency.',
    details:'Amounts and dated currency evidence are retained with the protected revision.',
  });
  return {engagementId,monthStart,sourceVersion,marginId:source.marginId,saved,replayed:false};
}
