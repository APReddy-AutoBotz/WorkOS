import {z} from 'zod';
import {assertElapsedReadScope} from './fixed-fee-elapsed.mjs';
import {assertCommercialAuthority} from './service.mjs';
import {fail} from './contracts.mjs';

const id=z.string().uuid();
const positive=z.coerce.number().int().min(1).max(2147483647);
export const baseForecastQuery=z.object({revision:positive.optional()}).strict();
export const baseForecastCommand=z.object({
  rateId:id,previousId:id.nullable(),requestId:id,precision:z.number().int().min(0).max(4),
  rounding:z.enum(['HALF_UP','HALF_EVEN','DOWN']),reason:z.string().trim().min(3).max(1000),
}).strict();
const scoped='organization_id=$1 and legal_entity_id=$2';
const projection='id,forecast_id as "forecastId",rate_id as "rateId",revision,previous_id as "previousId",'
  +'precision,rounding,rate_evidence as "rateEvidence",result,reason,actor_id as "actorId",active_role as "activeRole",'
  +'request_id as "requestId",created_at as "createdAt"';

export async function fixedFeeBaseForecast(client,req,input,scope,audit) {
  await assertElapsedReadScope(client,req,scope);
  await assertCommercialAuthority(client,req,'commercial.fixed_fee_margin.view');
  const {organizationId,legalEntityId}=req.organizationScope;
  const {success,data:forecastId}=id.safeParse(req.params.forecastId);
  if(!success) fail(400,'FORECAST_INVALID','A retained forecast identifier is required.');
  const keys=[organizationId,legalEntityId,forecastId];
  const {rows:[source]}=await client.query('select engagement_id as "engagementId",through_date::text as through,'
    +'version,report from commercial_fixed_fee_forecasts where '+scoped+' and id=$3 and engagement_id=$4',[...keys,req.params.id]);
  if(!source) fail(404,'FORECAST_UNAVAILABLE','The retained forecast is unavailable in this scope.');
  const {report,...forecast}=source;
  if(!audit){
    const {rows:[{offer}]}=await client.query('select commercial_base_rate_offer($1,$2,$3,$4) as offer',
      [organizationId,legalEntityId,report.currency,forecast.through]);
    const {rows:[saved]}=await client.query('select '+projection+' from commercial_fixed_fee_base_forecasts where '+scoped
      +' and forecast_id=$3 and ($4::int is null or revision=$4) order by revision desc limit 1',[...keys,input.revision ?? null]);
    if(input.revision!==undefined && !saved) fail(404,'FORECAST_UNAVAILABLE','The base-currency forecast revision is unavailable.');
    return {forecastId,...forecast,nativeCurrency:report.currency,offer,
      availability:{expectedRevenue:report.expectedTotalRevenue!=null,estimatedLaborCost:report.estimatedCost!=null},
      saved:saved ?? null};
  }

  const {sub,activeRole}=req.user;
  const {rows:[existing]}=await client.query('select '+projection+' from commercial_fixed_fee_base_forecasts where '+scoped
    +' and actor_id=$3 and request_id=$4',[organizationId,legalEntityId,sub,input.requestId]);
  if(existing){
    if(existing.activeRole!==activeRole || existing.forecastId!==forecastId || existing.previousId!==input.previousId ||
      existing.rateId!==input.rateId || existing.precision!==input.precision || existing.rounding!==input.rounding ||
      existing.reason!==input.reason) fail(409,'BASE_FORECAST_CHANGED','The original forecast conversion command differs.');
    return {forecastId,saved:existing,replayed:true};
  }
  const {rows:[saved]}=await client.query('insert into commercial_fixed_fee_base_forecasts '
    +'(organization_id,legal_entity_id,forecast_id,rate_id,previous_id,precision,rounding,reason,actor_id,'
    +'active_role,request_id,operation_id) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning '+projection,
    [...keys,input.rateId,input.previousId,input.precision,input.rounding,input.reason,sub,activeRole,input.requestId,req.operationId]);
  await audit(client,req,{
    module:'Commercial Drafting',entityType:'Fixed Fee Base Forecast',action:'Retain Base Currency Forecast',entityId:saved.id,
    oldValue:saved.previousId ? {id:saved.previousId} : null,
    newValue:{id:saved.id,forecastId,rateId:saved.rateId,revision:saved.revision},
    reason:'Retain a base-currency view of the selected fixed-fee forecast.',
    details:'Exact forecast amounts and exchange-rate evidence are retained in the protected revision.',
  });
  return {forecastId,saved,replayed:false};
}
