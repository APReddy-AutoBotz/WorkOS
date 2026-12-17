import {Router} from 'express';
import {z} from 'zod';
import {ASSIGNMENT_OVERLAP_VERSION,validOverlapDefinition} from '../../../shared/assignment-overlap-policy.mjs';
import {validCapacityRange} from '../../../shared/worker-capacity.mjs';
import {validCapabilityDate} from '../../../shared/workforce-capabilities.mjs';
import {lockWorkPolicy,workPolicyError} from '../work-capture/assignment-work-policy.mjs';
import {overlapScope,overlapAssessment,overlapDefinitionRow} from './assignment-overlap-policy.mjs';
const date=z.string().refine(validCapabilityDate),fail=(code,message,statusCode=422)=>{const e=Error(message);Object.assign(e,{code,statusCode});throw e;};
export const createAssignmentOverlapRouter=({pool,requireDatabase,requireAuth,requirePermission,buildEmployeeScopeWhere,audit,logError=e=>console.error('Assignment overlap operation failed',e?.code||'UNKNOWN')})=>{
 const router=Router();router.use(requireDatabase,requireAuth,requirePermission('allocations.manage'),requirePermission('employees.view'),requirePermission('projects.view'));
 const scope=req=>({organizationId:req.organizationScope.organizationId,legalEntityId:req.organizationScope.legalEntityId,contractVersion:ASSIGNMENT_OVERLAP_VERSION});
 const parse=(s,v)=>{const r=s.safeParse(v);if(!r.success)fail('ASSIGNMENT_OVERLAP_INVALID','Check explicit percentage policy, prospective date, CAS and reason.',400);return r.data;};
 const handle=(write,fn)=>async(req,res)=>{let c,begun=false;try{c=await pool.connect();await c.query(write?'begin':'begin isolation level repeatable read');begun=true;if(write)await lockWorkPolicy(c,req);const result=await fn(c,req);await c.query('commit');begun=false;res.status(write?201:200).json(result);}catch(e){if(begun)await c.query('rollback').catch(()=>{});if(workPolicyError(res,e))return;if(e.statusCode)res.status(e.statusCode).json({error:e.message,code:e.code});else if(['ALP04','23505','40001'].includes(e.code))res.status(409).json({error:'Policy changed or adoption is not prospective. Reload before saving.',code:'ASSIGNMENT_OVERLAP_STALE'});else if(['ALP02','ALP03','23514'].includes(e.code))res.status(422).json({error:e.code==='ALP03'?'Policy would block existing future bookings. Remediate through normal source commands or choose a compatible explicit threshold.':'Native percentage policy authority is unavailable.',code:e.code==='ALP03'?'ASSIGNMENT_OVERLAP_ADOPTION_CONFLICT':'ASSIGNMENT_OVERLAP_AUTHORITY'});else{logError(e);res.status(503).json({error:'Policy operation could not be confirmed. Read back before retrying.',code:'ASSIGNMENT_OVERLAP_UNAVAILABLE'});}}finally{c?.release();}};
 const columns='id,sequence,to_char(effective_from,\'YYYY-MM-DD\') "effectiveFrom",definition,created_at "createdAt",active_role "activeRole",source,reason';
 router.get('/policies',requirePermission('settings.manage'),handle(false,async(c,req)=>{const q=parse(z.object({before:z.string().regex(/^[1-9]\d*$/).refine(v=>Number(v)<=2147483647).optional()}).strict(),req.query),rows=(await c.query(`select ${columns} from assignment_overlap_policy_versions where organization_id=$1 and legal_entity_id=$2 order by sequence desc`,overlapScope(req))).rows;if(rows.length>1000)fail('ASSIGNMENT_OVERLAP_LIMIT','Policy history exceeds the supported source limit.',503);const selected=rows.filter(v=>q.before===undefined||v.sequence<Number(q.before)),today=(await c.query("select to_char((clock_timestamp()at time zone'UTC')::date,'YYYY-MM-DD') d")).rows[0].d;return{...scope(req),serverDate:today,latest:rows[0]?overlapDefinitionRow(rows[0]):null,versions:selected.slice(0,10).map(overlapDefinitionRow),nextBefore:selected.length>10?selected[9].sequence:null};}));
 router.post('/policies',requirePermission('settings.manage'),handle(true,async(c,req)=>{
  const input=parse(z.object({
   expectedLatestId:z.string().uuid().nullable(),effectiveFrom:date,
   definition:z.unknown().refine(validOverlapDefinition),reason:z.string().trim().min(1).max(1000),
  }).strict(),req.body);
  const {organizationId,legalEntityId}=req.organizationScope;
  const {sub:actorId,activeRole}=req.user;
  const {rows:[previous]}=await c.query(
   `select ${columns} from assignment_overlap_policy_versions
      where organization_id=$1 and legal_entity_id=$2 order by sequence desc limit 1`,overlapScope(req),
  );
  if((previous?.id??null)!==input.expectedLatestId)
   fail('ASSIGNMENT_OVERLAP_STALE','Policy changed. Reload before saving.',409);
  await c.query("select set_config('workos.assignment_overlap_policy_context',$1,true)",[JSON.stringify({
   actorId,activeRole,organizationId,legalEntityId,operationId:req.operationId,correlationId:req.correlationId,
  })]);
  const {rows:[saved]}=await c.query(`
   insert into assignment_overlap_policy_versions
    (organization_id,legal_entity_id,sequence,effective_from,contract_version,definition,actor_id,active_role,source,reason)
   values($1,$2,$3,$4,'assignment-overlap/1',$5,$6,$7,'Web',$8) returning ${columns}
  `,[...overlapScope(req),(previous?.sequence??0)+1,input.effectiveFrom,JSON.stringify(input.definition),actorId,activeRole,input.reason]);
  await audit(c,req,{
   module:'Allocations',action:'Adopt Assignment Overlap Policy',entityType:'AssignmentOverlapPolicy',entityId:saved.id,
   oldValue:previous??null,newValue:saved,reason:input.reason,details:'Explicit native-percentage warning/block policy; no capacity conversion, buyer defaults, financial or approval authority.',
  });
  return {...scope(req),version:overlapDefinitionRow(saved)};
 }));
 router.get('/workers/:id/period',handle(false,async(c,req)=>{const q=parse(z.object({startsOn:date,endsOn:date}).strict().refine(v=>validCapacityRange(v.startsOn,v.endsOn)),req.query),p=[],where=buildEmployeeScopeWhere(req,p,'e');p.push(req.params.id);if(!(await c.query(`select 1 from employees e where ${where} and e.id=$${p.length}`,p)).rowCount)fail('ASSIGNMENT_OVERLAP_NOT_FOUND','Worker is unavailable in this scope.',404);return{...scope(req),result:await overlapAssessment(c,req,req.params.id,q.startsOn,q.endsOn)};}));
 return router;
};
