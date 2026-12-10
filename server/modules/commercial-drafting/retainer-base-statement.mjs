import {z} from 'zod';
import {assertRetainerStatementEvidenceScope,reviewGrant} from './retainer-statement.mjs';
import {isBaseCurrencyReplay} from './base-currency-revision.mjs';
import {assertCommercialAuthority} from './service.mjs';
import {fail} from './contracts.mjs';

const selector=z.object({id:z.string().min(1).max(200),versionId:z.string().min(1).max(200),
  startsOn:z.string().date(),statementId:z.string().uuid()});
const scoped='organization_id=$1 and legal_entity_id=$2';
const projection='id,statement_id as "statementId",review_id as "reviewId",rate_id as "rateId",revision,'
  +'previous_id as "previousId",precision,rounding,rate_evidence as "rateEvidence",result,reason,actor_id as "actorId",'
  +'active_role as "activeRole",request_id as "requestId",created_at as "createdAt"';

export async function retainerBaseStatement(client,req,input,workerScope,audit) {
  await assertCommercialAuthority(client,req,reviewGrant);
  await assertRetainerStatementEvidenceScope(client,req,workerScope);
  const path=selector.safeParse(req.params);
  if(!path.success) fail(400,'RETAINER_INVALID_DATE','An exact retained statement and service period are required.');
  const {id,versionId,startsOn,statementId}=path.data;
  const {organizationId,legalEntityId}=req.organizationScope;
  const scope=[organizationId,legalEntityId];
  const keys=[...scope,statementId];
  const {rows:[source]}=await client.query(
    'select s.ends_on::text as "endsOn",s.evidence->>\'currency\' as "nativeCurrency",r.id as "reviewId" '
    +'from commercial_retainer_statements s left join commercial_retainer_reviews r on '
    +'(r.organization_id,r.legal_entity_id,r.statement_id,r.source_hash,r.decision)='
    +"(s.organization_id,s.legal_entity_id,s.id,s.source_hash,'Approved') where "
    +'(s.organization_id,s.legal_entity_id,s.id,s.contract_id,s.version_id,s.starts_on)=($1,$2,$3,$4,$5,$6)',
    [...keys,id,versionId,startsOn]);
  if(!source) fail(404,'COMMERCIAL_NOT_FOUND','The scoped statement was not found.');
  if(!source.reviewId) fail(409,'RETAINER_BASE_APPROVAL_REQUIRED','The statement requires independent approval.');
  if(!audit){
    const {rows:[{offer}]}=await client.query('select commercial_base_rate_offer($1,$2,$3,$4) as offer',
      [...scope,source.nativeCurrency,source.endsOn]);
    const {rows:[saved]}=await client.query('select '+projection+' from commercial_retainer_base_statements where '+scoped
      +' and statement_id=$3 and ($4::int is null or revision=$4) order by revision desc limit 1',[...keys,input.revision ?? null]);
    if(input.revision!==undefined && !saved) fail(404,'COMMERCIAL_NOT_FOUND','The statement conversion revision is unavailable.');
    return {statementId,...source,offer,saved:saved ?? null};
  }

  const {sub,activeRole}=req.user;
  const {rows:[existing]}=await client.query('select '+projection+' from commercial_retainer_base_statements where '+scoped
    +' and actor_id=$3 and request_id=$4',[...scope,sub,input.requestId]);
  if(existing){
    if(existing.statementId!==statementId || existing.reviewId!==source.reviewId || !isBaseCurrencyReplay(existing,input,activeRole))
      fail(409,'RETAINER_BASE_CHANGED','The original statement conversion command differs.');
    return {statementId,saved:existing,replayed:true};
  }
  const {rows:[saved]}=await client.query('insert into commercial_retainer_base_statements '
    +'(organization_id,legal_entity_id,statement_id,rate_id,previous_id,precision,rounding,reason,actor_id,'
    +'active_role,request_id,operation_id) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning '+projection,
    [...keys,input.rateId,input.previousId,input.precision,input.rounding,input.reason,sub,activeRole,input.requestId,req.operationId]);
  await audit(client,req,{
    module:'Commercial Drafting',entityType:'Retainer Base Statement',action:'Retain Base Currency Statement',entityId:saved.id,
    oldValue:saved.previousId ? {id:saved.previousId} : null,
    newValue:{id:saved.id,statementId,reviewId:saved.reviewId,rateId:saved.rateId,revision:saved.revision},
    reason:'Retain approved retainer statement figures in organization base currency.',
    details:'Exact amounts and exchange-rate evidence are retained in the protected revision.',
  });
  return {statementId,saved,replayed:false};
}
