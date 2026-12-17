import {Router} from 'express';
import {z} from 'zod';
import {WORK_CATEGORY_VERSION,validCategoryCatalog} from '../../../shared/work-category.mjs';
import {validCapabilityDate} from '../../../shared/workforce-capabilities.mjs';
import {validCapacityRange,shiftCapacityDate} from '../../../shared/worker-capacity.mjs';
import {lockWorkPolicy,workPolicyError} from './assignment-work-policy.mjs';
const date=z.string().refine(validCapabilityDate),fail=(code,message,statusCode=422)=>{const e=Error(message);Object.assign(e,{code,statusCode});throw e;};
export const createWorkCategoryRouter=({pool,requireDatabase,requireAuth,requirePermission,audit,logError=e=>console.error('Work category operation failed',e?.code||'UNKNOWN')})=>{
 const router=Router();router.use(requireDatabase,requireAuth);
 const scope=req=>({organizationId:req.organizationScope.organizationId,legalEntityId:req.organizationScope.legalEntityId,contractVersion:WORK_CATEGORY_VERSION}),params=req=>[req.organizationScope.organizationId,req.organizationScope.legalEntityId];
 const parse=(s,v)=>{const r=s.safeParse(v);if(!r.success)fail('WORK_CATEGORY_INVALID','Check explicit category/catalog fields, date, reason and source version.',400);return r.data;};
 const handle=(write,fn)=>async(req,res)=>{let c,begun=false;try{c=await pool.connect();await c.query(write?'begin':'begin isolation level repeatable read');begun=true;if(write)await lockWorkPolicy(c,req);const result=await fn(c,req);await c.query('commit');begun=false;res.status(write?201:200).json(result);}catch(e){if(begun)await c.query('rollback').catch(()=>{});if(workPolicyError(res,e))return;if(e.statusCode)res.status(e.statusCode).json({error:e.message,code:e.code});else if(['WCC04','23505','40001'].includes(e.code))res.status(409).json({error:'Catalog changed or adoption is not prospective. Reload before saving.',code:'WORK_CATEGORY_STALE'});else if(['WCC01','WCC05','WCC06','23514'].includes(e.code))res.status(422).json({error:e.code==='WCC06'?'Recorded work would be reclassified. Choose a clean prospective Weekly boundary.':'Category adoption requires explicit valid fields and an open authoritative Weekly start.',code:e.code==='WCC06'?'WORK_CATEGORY_ADOPTION_CONFLICT':'WORK_CATEGORY_AUTHORITY'});else{logError(e);res.status(503).json({error:'Category operation could not be confirmed. Read back before retrying.',code:'WORK_CATEGORY_UNAVAILABLE'});}}finally{c?.release();}};
 const columns='id,sequence,to_char(effective_from,\'YYYY-MM-DD\') "effectiveFrom",definition,created_at "createdAt",active_role "activeRole",source,reason';
 router.get('/catalogs',requirePermission('settings.manage'),handle(false,async(c,req)=>{const q=parse(z.object({before:z.string().regex(/^[1-9]\d*$/).refine(v=>Number(v)<=2147483647).optional()}).strict(),req.query),rows=(await c.query(`select ${columns} from work_category_catalog_versions where organization_id=$1 and legal_entity_id=$2 order by sequence desc`,params(req))).rows;if(rows.length>1000)fail('WORK_CATEGORY_LIMIT','Catalog history exceeds the supported source limit.',503);const selected=rows.filter(v=>q.before===undefined||v.sequence<Number(q.before)),serverDate=(await c.query("select to_char((clock_timestamp()at time zone'UTC')::date,'YYYY-MM-DD')d")).rows[0].d,activationDates=(await c.query("select to_char(starts_on,'YYYY-MM-DD')d from reporting_periods where organization_id=$1 and legal_entity_id=$2 and frequency='Weekly'and status='Open'and starts_on>=$3::date and starts_on>coalesce($4::date,'0001-01-01')order by starts_on limit 200",[...params(req),serverDate,rows[0]?.effectiveFrom??null])).rows.map(v=>v.d);return{...scope(req),serverDate,activationDates,latest:rows[0]??null,versions:selected.slice(0,10),nextBefore:selected.length>10?selected[9].sequence:null};}));
 router.post('/catalogs',requirePermission('settings.manage'),handle(true,async(c,req)=>{
  const input=parse(z.object({
   expectedLatestId:z.string().uuid().nullable(),effectiveFrom:date,
   definition:z.unknown().refine(validCategoryCatalog),reason:z.string().trim().min(1).max(1000),
  }).strict(),req.body);
  const {organizationId,legalEntityId}=req.organizationScope;
  const {sub:actorId,activeRole}=req.user;
  const {rows:[previous]}=await c.query(
   `select ${columns} from work_category_catalog_versions
      where organization_id=$1 and legal_entity_id=$2 order by sequence desc limit 1`,params(req),
  );
  if((previous?.id??null)!==input.expectedLatestId)
   fail('WORK_CATEGORY_STALE','Catalog changed. Reload before saving.',409);
  await c.query("select set_config('workos.category_catalog_context',$1,true)",[JSON.stringify({
   actorId,activeRole,organizationId,legalEntityId,operationId:req.operationId,correlationId:req.correlationId,
  })]);
  const {rows:[saved]}=await c.query(`
   insert into work_category_catalog_versions
    (organization_id,legal_entity_id,sequence,effective_from,contract_version,definition,actor_id,active_role,source,reason)
   values($1,$2,$3,$4,'work-category/1',$5,$6,$7,'Web',$8) returning ${columns}
  `,[...params(req),(previous?.sequence??0)+1,input.effectiveFrom,JSON.stringify(input.definition),actorId,activeRole,input.reason]);
  await audit(c,req,{
   module:'Timesheets',action:'Adopt Work Category Catalog',entityType:'WorkCategoryCatalog',entityId:saved.id,
   oldValue:previous??null,newValue:saved,reason:input.reason,details:'Explicit classification/context/inclusion choices; no inferred legacy mapping, financial authority or defaults.',
  });
  return {...scope(req),version:saved};
 }));
 router.get('/options',requirePermission('timesheets.submit'),handle(false,async(c,req)=>{const q=parse(z.object({startsOn:date,endsOn:date}).strict().refine(v=>validCapacityRange(v.startsOn,v.endsOn)),req.query),rows=(await c.query(`select ${columns} from work_category_catalog_versions where organization_id=$1 and legal_entity_id=$2 and effective_from<=$3::date order by effective_from`,[...params(req),q.endsOn])).rows;const days=[];for(let d=q.startsOn;d<=q.endsOn;d=shiftCapacityDate(d,1)){const p=rows.filter(v=>v.effectiveFrom<=d).at(-1);days.push({date:d,catalogId:p?.id??null,sequence:p?.sequence??0,effectiveFrom:p?.effectiveFrom??null,enabled:p?.definition.enabled??false,categories:p?.definition.enabled?p.definition.categories.filter(v=>v.active):[]});if(d==='9999-12-31')break;}return{...scope(req),startsOn:q.startsOn,endsOn:q.endsOn,days};}));
 return router;
};
