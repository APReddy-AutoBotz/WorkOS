import {Router} from 'express';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {ACTUAL_WORK_VERSION,actualWorkCsv} from '../../../shared/actual-work.mjs';
import {shiftCapacityDate,validCapacityRange} from '../../../shared/worker-capacity.mjs';
import {validCapabilityDate} from '../../../shared/workforce-capabilities.mjs';
import {capacityFailure,capacityHash,capacityCanonical,scopedCapacityWorker} from './worker-capacity-service.mjs';
import {calculateScopedActualWork,resolveActualOwnWorker} from './actual-work-service.mjs';
const date=z.string().refine(validCapabilityDate),hash=z.string().regex(/^[a-f0-9]{64}$/),uuid=z.string().uuid();
const rangeFields={startsOn:date,endsOn:date,expectedOwnerKey:hash.optional()},range=z.object({...rangeFields,expectedCapacityToken:hash.optional()}).strict().refine(v=>validCapacityRange(v.startsOn,v.endsOn));
export const createActualWorkRouter=({pool,requireDatabase,requireAuth,requirePermission,buildEmployeeScopeWhere,audit,own=false,logError=e=>console.error('Actual-work operation failed',e?.code||'UNKNOWN')})=>{
 const router=Router();router.use(requireDatabase,requireAuth,requirePermission('employees.view'));for(const p of own?['employee_workspace.view','timesheets.submit','projects.view']:['reports.view_utilization'])router.use(requirePermission(p));
 const parse=(schema,v)=>{const p=schema.safeParse(v);if(!p.success)capacityFailure('ACTUAL_WORK_INVALID','Choose explicit period/source/identity fields and a valid request/reason.',400);return p.data;};
 const worker=async(c,req,expected)=>own?resolveActualOwnWorker(c,req,buildEmployeeScopeWhere,expected):({id:(await scopedCapacityWorker(c,req,req.params.id,buildEmployeeScopeWhere)).id,ownerKey:null});
 const envelope=(req,w)=>({contractVersion:ACTUAL_WORK_VERSION,organizationId:req.organizationScope.organizationId,legalEntityId:req.organizationScope.legalEntityId,ownerKey:w.ownerKey});
 const workerView=w=>Object.fromEntries(['id','code','name','status'].map(k=>[k,w[k]]));
 const handle=(write,fn)=>async(req,res)=>{let c,begun=false,sessionLock=null,discard=false;try{c=await pool.connect();if(write){const w=await worker(c,req,req.body?.expectedOwnerKey);sessionLock=`actual-work-evidence:${req.organizationScope.organizationId}:${req.organizationScope.legalEntityId}:${w.id}`;await c.query('select pg_advisory_lock(hashtextextended($1,0))',[sessionLock]);}await c.query('begin isolation level repeatable read');begun=true;const out=await fn(c,req);await c.query('commit');begun=false;res.status(out.status??200).json(out.body??out);}catch(e){if(begun)await c.query('rollback').catch(()=>{});if(e.statusCode)res.status(e.statusCode).json({error:e.message,code:e.code});else if(['23505','40001','WAC03'].includes(e.code))res.status(409).json({error:'Actual-work evidence or inputs changed. Read history before retrying.',code:'ACTUAL_WORK_CONFLICT'});else if(['23514','WAC01','WAC02'].includes(e.code))res.status(422).json({error:'Actual-work evidence authority is invalid.',code:'ACTUAL_WORK_AUTHORITY'});else{logError(e);res.status(503).json({error:'Actual-work result could not be confirmed. Read history before retrying.',code:'ACTUAL_WORK_UNAVAILABLE'});}}finally{if(c&&sessionLock)try{await c.query('select pg_advisory_unlock(hashtextextended($1,0))',[sessionLock]);}catch{discard=true;}c?.release(discard);}};
 const prefix=own?'':'/workers/:id';
 if (own) router.get('/latest', (req,res,next) => {
   res.set('Cache-Control','no-store');
   next();
 }, handle(false,async (c,req) => {
   const q = parse(z.object({expectedOwnerKey:hash.optional()}).strict(),req.query);
   const w = await worker(c,req,q.expectedOwnerKey);
   const {asOfDate,period} = await readLatestActual(c,req,w,buildEmployeeScopeWhere);
   return {...envelope(req,w),asOfDate,period:period && {...period,worker:workerView(period.worker)}};
 }));
 if(!own)router.get('/workers',handle(false,async(c,req)=>{const q=parse(z.object({after:z.string().min(1).max(200).optional()}).strict(),req.query),p=[],where=buildEmployeeScopeWhere(req,p,'e');p.push(q.after??null);const rows=(await c.query(`select e.id,e.employee_id code,e.name,e.status from employees e where ${where} and($${p.length}::text is null or e.id collate "C">$${p.length} collate "C") order by e.id collate "C" limit 201`,p)).rows;return{...envelope(req,{ownerKey:null}),workers:rows.slice(0,200),nextAfter:rows.length>200?rows[199].id:null};}));
 router.get(prefix+'/period',handle(false,async(c,req)=>{const q=parse(range,req.query),w=await worker(c,req,q.expectedOwnerKey),computed=await calculateScopedActualWork(c,req,w.id,q.startsOn,q.endsOn,buildEmployeeScopeWhere);if(q.expectedCapacityToken&&q.expectedCapacityToken!==computed.result.capacity.sourceToken)capacityFailure('ACTUAL_CAPACITY_CHANGED','Capacity changed. Reload your selected period before combining results.',409);return{...envelope(req,w),worker:workerView(computed.worker),result:computed.result};}));
 const evidenceView=e=>({id:e.id,sequence:e.sequence,requestId:e.request_id,createdAt:e.created_at,activeRole:e.active_role,source:e.source,reason:e.reason,result:e.result,artifact:{fileName:`actual-work-${e.id}.csv`,sha256:e.artifact_sha256,bytes:e.artifact_bytes}});
 router.post(prefix+'/evidence',requirePermission('reports.export'),handle(true,async(c,req)=>{
  const input=parse(z.object({...rangeFields,expectedSourceToken:hash,requestId:uuid,reason:z.string().trim().min(1).max(1000)}).strict().refine(v=>validCapacityRange(v.startsOn,v.endsOn)&&(!own||v.expectedOwnerKey!==undefined)),req.body),w=await worker(c,req,input.expectedOwnerKey),scope=[req.organizationScope.organizationId,req.organizationScope.legalEntityId,w.id],fingerprint=capacityHash(capacityCanonical({actorId:req.user.sub,activeRole:req.user.activeRole,startsOn:input.startsOn,endsOn:input.endsOn,expectedSourceToken:input.expectedSourceToken,reason:input.reason})),prior=(await c.query('select * from actual_work_evidence where organization_id=$1 and legal_entity_id=$2 and employee_id=$3 and request_id=$4',[...scope,input.requestId])).rows[0];
  if(prior){if(prior.request_fingerprint!==fingerprint)capacityFailure('ACTUAL_REQUEST_CONFLICT','This request identity has different content. Read retained history.',409);return{status:200,body:{...envelope(req,w),employeeId:w.id,evidence:evidenceView(prior),csv:prior.artifact_csv,replayed:true}};}
  const computed=await calculateScopedActualWork(c,req,w.id,input.startsOn,input.endsOn,buildEmployeeScopeWhere);if(computed.result.sourceToken!==input.expectedSourceToken)capacityFailure('ACTUAL_SOURCE_CHANGED','Work, approval, classification or capacity changed. Calculate again before retaining/exporting.',409);
  const id=randomUUID(),csv=actualWorkCsv(req.organizationScope,computed.result),sha=capacityHash(csv),bytes=Buffer.byteLength(csv,'utf8'),sequence=(await c.query('select coalesce(max(sequence),0)+1 n from actual_work_evidence where organization_id=$1 and legal_entity_id=$2 and employee_id=$3',scope)).rows[0].n;
  await c.query("select set_config('workos.actual_work_context',$1,true)",[JSON.stringify({
    actorId:req.user.sub,activeRole:req.user.activeRole,organizationId:scope[0],legalEntityId:scope[1],employeeId:w.id,
    operationId:req.operationId,correlationId:req.correlationId,
  })]);
  const saved=(await c.query("insert into actual_work_evidence(id,organization_id,legal_entity_id,employee_id,sequence,request_id,request_fingerprint,starts_on,ends_on,calculation_version,input_canonical,source_token,result,artifact_csv,artifact_sha256,artifact_bytes,actor_id,active_role,source,reason)values($1,$2,$3,$4,$5,$6,$7,$8,$9,'actual-work/1',$10,$11,$12,$13,$14,$15,$16,$17,'Web',$18)returning *",[id,...scope,sequence,input.requestId,fingerprint,input.startsOn,input.endsOn,computed.inputCanonical,computed.result.sourceToken,JSON.stringify(computed.result),csv,sha,bytes,req.user.sub,req.user.activeRole,input.reason])).rows[0];
  await audit(c,req,{module:'Reports',action:'Retain Actual Work Evidence',entityType:'ActualWorkEvidence',entityId:id,
    newValue:{id,employeeId:w.id,startsOn:input.startsOn,endsOn:input.endsOn,sequence,calculationVersion:saved.calculation_version,
      sourceToken:computed.result.sourceToken,status:computed.result.status,includedHoursExact:computed.result.includedHoursExact,eligibleAvailableHoursExact:computed.result.eligibleAvailableHoursExact,artifactSha256:sha,artifactBytes:bytes},
    reason:input.reason,details:'Server-scoped operational actual-hours calculation/CSV; no financial, approval or source mutation.'});return{status:201,body:{...envelope(req,w),employeeId:w.id,evidence:evidenceView(saved),csv,replayed:false}};
 }));
 router.get(prefix+'/evidence',handle(false,async(c,req)=>{const q=parse(z.object({...rangeFields,before:z.string().regex(/^[1-9]\d*$/).refine(v=>Number(v)<=2147483647).optional()}).strict().refine(v=>validCapacityRange(v.startsOn,v.endsOn)),req.query),w=await worker(c,req,q.expectedOwnerKey),rows=(await c.query('select * from actual_work_evidence where organization_id=$1 and legal_entity_id=$2 and employee_id=$3 and starts_on=$4 and ends_on=$5 and($6::integer is null or sequence<$6)order by sequence desc limit 11',[req.organizationScope.organizationId,req.organizationScope.legalEntityId,w.id,q.startsOn,q.endsOn,q.before?Number(q.before):null])).rows;return{...envelope(req,w),employeeId:w.id,startsOn:q.startsOn,endsOn:q.endsOn,evidence:rows.slice(0,10).map(evidenceView),nextBefore:rows.length>10?rows[9].sequence:null};}));
 router.get(prefix+'/evidence/:evidenceId/artifact',requirePermission('reports.export'),handle(false,async(c,req)=>{const q=parse(z.object(rangeFields).strict().refine(v=>validCapacityRange(v.startsOn,v.endsOn)),req.query),id=parse(uuid,req.params.evidenceId),w=await worker(c,req,q.expectedOwnerKey),row=(await c.query('select * from actual_work_evidence where id=$1 and organization_id=$2 and legal_entity_id=$3 and employee_id=$4 and starts_on=$5 and ends_on=$6',[id,req.organizationScope.organizationId,req.organizationScope.legalEntityId,w.id,q.startsOn,q.endsOn])).rows[0];if(!row)capacityFailure('ACTUAL_EVIDENCE_NOT_FOUND','Retained actual-work evidence is unavailable in this scope.',404);await audit(c,req,{module:'Reports',action:'Retrieve Actual Work Artifact',entityType:'ActualWorkEvidence',entityId:id,newValue:{id,employeeId:w.id,sourceToken:row.source_token,artifactSha256:row.artifact_sha256,artifactBytes:row.artifact_bytes},details:'Retrieved the existing immutable scoped artifact; no new calculation/acceptance or financial delivery.'});return{...envelope(req,w),employeeId:w.id,evidence:evidenceView(row),csv:row.artifact_csv,replayed:true};}));
 return router;
};

export async function readLatestActual(c,req,w,buildEmployeeScopeWhere) {
   const {organizationId,legalEntityId} = req.organizationScope;
   const {rows:[latest]} = await c.query(`
     with source as (select (now() at time zone 'UTC')::date as today)
     select to_char(source.today,'YYYY-MM-DD') as "asOfDate",
       to_char((select t.week_ending from timesheets t
         where t.employee_id=$1 and t.organization_id=$2 and t.legal_entity_id=$3
           and t.status='Approved' and t.week_ending <= source.today
         order by t.week_ending desc limit 1),'YYYY-MM-DD') as "weekEnding"
     from source`, [w.id,organizationId,legalEntityId]);
   const response = {asOfDate:latest.asOfDate};
   if (!latest.weekEnding) return {...response,period:null};
   const end = latest.weekEnding;
   const computed = await calculateScopedActualWork(c,req,w.id,shiftCapacityDate(end,-6),end,buildEmployeeScopeWhere);
   return {...response,period:{worker:computed.worker,result:computed.result}};
}
