import {assignmentPlannedPercentage} from './assignment-planned-load.mjs';
import {Router} from 'express';
import {z} from 'zod';
import {ASSIGNMENT_VERSION,validPlannedAssignment,assignmentActivePercentage,validFixedHours,distributeFixedHours} from '../../../shared/assignment-version.mjs';
import {validCapabilityDate} from '../../../shared/workforce-capabilities.mjs';
import {validCapacityRange} from '../../../shared/worker-capacity.mjs';
import {validateAssignmentPolicy,lockWorkPolicy,workPolicyError} from '../work-capture/assignment-work-policy.mjs';
import {setAssignmentVersionContext} from './assignment-version-context.mjs';
import {calculateScopedCapacity} from './worker-capacity-service.mjs';
const hash=z.string().regex(/^[a-f0-9]{64}$/),date=z.string().refine(validCapabilityDate);
const fail=(code,message,statusCode=422)=>{const e=new Error(message);e.code=code;e.statusCode=statusCode;throw e;};
const publicBinding=v=>v?.status==='observed_binding'?{status:'observed_binding',bindingId:v.bindingId,model:v.model}:{status:'not_recorded'};
const scope=req=>({organizationId:req.organizationScope.organizationId,legalEntityId:req.organizationScope.legalEntityId,contractVersion:ASSIGNMENT_VERSION});
export const createAssignmentVersionRouter=({pool,requireDatabase,requireAuth,requirePermission,buildEmployeeScopeWhere,buildProjectScopeWhere,getSetting,audit,recordAllocationChangeApproval,logError=e=>console.error('Assignment version operation failed',e?.code||'UNKNOWN')})=>{
 const router=Router();router.use(requireDatabase,requireAuth,requirePermission('timesheets.submit'),requirePermission('employees.view'),requirePermission('projects.view'));
 const parse=(schema,v)=>{const p=schema.safeParse(v);if(!p.success)fail('ASSIGNMENT_VERSION_INVALID','Check complete assignment fields, exact percentage, dates, source versions and reason.',400);return p.data;};
 const handle=(write,fn)=>async(req,res)=>{let c,begun=false;try{c=await pool.connect();await c.query(write?'begin':'begin isolation level repeatable read');begun=true;if(write)await lockWorkPolicy(c,req);const value=await fn(c,req);await c.query('commit');begun=false;res.status(write?201:200).json(value);}catch(e){if(begun)await c.query('rollback').catch(()=>{});if(workPolicyError(res,e))return;if(e.statusCode)res.status(e.statusCode).json({error:e.message,code:e.code});else if(['23505','40001'].includes(e.code))res.status(409).json({error:'Assignment source changed. Reload before saving.',code:'ASSIGNMENT_VERSION_STALE'});else{logError(e);res.status(503).json({error:'Assignment operation could not be confirmed. Read back before retrying.',code:'ASSIGNMENT_VERSION_UNAVAILABLE'});}}finally{c?.release();}};
 const current=async(c,req,id,lock=false)=>{const params=[],ew=buildEmployeeScopeWhere(req,params,'e'),pw=buildProjectScopeWhere(req,params,'p');params.push(id);const a=(await c.query(`select a.*,a.start_date::text,a.end_date::text,resource_assignment_revision(a) revision,assignment_version_snapshot(a) snapshot,assignment_binding_observation(a) "bindingObservation" from project_allocations a join employees e on e.id=a.employee_id and e.organization_id=a.organization_id and e.legal_entity_id=a.legal_entity_id join projects p on p.id=a.project_id and p.organization_id=a.organization_id and p.legal_entity_id=a.legal_entity_id where ${ew} and ${pw} and a.id=$${params.length} ${lock?'for update of a':''}`,params)).rows[0];if(!a)fail('ASSIGNMENT_VERSION_NOT_FOUND','Assignment is unavailable in the current scope.',404);return a;};
 const latest=async(c,a)=>(await c.query('select id,sequence,source_revision from assignment_versions where assignment_id=$1 and organization_id=$2 and legal_entity_id=$3 order by sequence desc limit 1',[a.id,a.organization_id,a.legal_entity_id])).rows[0];
 const view=(a,v)=>{if(v&&v.source_revision!==a.revision)fail('ASSIGNMENT_VERSION_SOURCE_UNAVAILABLE','Assignment history and current source do not agree. Reload before editing.',503);return{revision:a.revision,snapshot:a.snapshot,bindingObservation:publicBinding(a.bindingObservation),versionId:v?.id??null,sequence:v?.sequence??0};};
 const versionView=v=>({id:v.id,sequence:v.sequence,visible:true,changeKind:v.change_kind,revision:v.source_revision,snapshot:v.snapshot,bindingObservation:publicBinding(v.binding_observation),recordedAt:v.recorded_at,activeRole:v.active_role,source:v.source,reason:v.reason,importBatchId:v.import_batch_id,sourceIdentifier:v.source_identifier,...(v.overlap_policy_evidence?{overlapPolicyEvidence:v.overlap_policy_evidence}:{})});
 router.get('/assignments/:id',handle(false,async(c,req)=>{
  const q=parse(z.object({before:z.string().regex(/^[1-9]\d*$/).refine(v=>Number(v)<=2147483647).optional()}).strict(),req.query),a=await current(c,req,req.params.id),v=await latest(c,a),rows=(await c.query('select v.*,(select e.decision from assignment_overlap_evidence e where e.assignment_version_id=v.id and e.organization_id=v.organization_id and e.legal_entity_id=v.legal_entity_id)overlap_policy_evidence from assignment_versions v where assignment_id=$1 and organization_id=$2 and legal_entity_id=$3 and ($4::integer is null or sequence<$4) order by sequence desc limit 11',[a.id,a.organization_id,a.legal_entity_id,q.before?Number(q.before):null])).rows,versions=[];
  for(const row of rows.slice(0,10)){const p=[],ew=buildEmployeeScopeWhere(req,p,'e'),pw=buildProjectScopeWhere(req,p,'p');p.push(row.snapshot.employeeId,row.snapshot.projectId);const visible=(await c.query(`select 1 from employees e cross join projects p where ${ew} and ${pw} and e.id=$${p.length-1} and p.id=$${p.length} limit 1`,p)).rowCount;versions.push(visible?versionView(row):{id:row.id,sequence:row.sequence,visible:false});}
  return{...scope(req),assignmentId:a.id,current:view(a,v),versions,nextBefore:rows.length>10?rows[9].sequence:null};
 }));
 router.get('/assignments/:id/context',handle(false,async(c,req)=>{
  const q=parse(z.object({startsOn:date,endsOn:date,expectedRevision:hash,fixedHours:z.string().refine(validFixedHours).optional()}).strict().refine(v=>validCapacityRange(v.startsOn,v.endsOn)),req.query),a=await current(c,req,req.params.id);if(a.revision!==q.expectedRevision)fail('ASSIGNMENT_VERSION_STALE','Assignment source changed. Reload the selected assignment.',409);const calculated=await calculateScopedCapacity(c,req,a.employee_id,q.startsOn,q.endsOn,buildEmployeeScopeWhere);
  const plan = {};
  const fixedHours=q.fixedHours ?? (q.startsOn===a.snapshot.startsOn && q.endsOn===a.snapshot.endsOn && a.snapshot.quantityUnit==='hours' ? a.snapshot.quantityExact : undefined);
  if(fixedHours !== undefined){
   if(q.startsOn !== a.snapshot.startsOn || q.endsOn !== a.snapshot.endsOn)
    fail('ASSIGNMENT_RANGE_MISMATCH','Use the full assignment date range to distribute fixed hours.',400);
   plan.fixedHours = fixedHours;
   plan.dailyFixedHours = distributeFixedHours(fixedHours, calculated.result.days);
  }
  return{...scope(req),...plan,assignmentId:a.id,revision:a.revision,capacity:calculated.result,declaredPercentageByDate:calculated.result.days.map(d=>({date:d.date,percentageExact:assignmentActivePercentage(a.snapshot,d.date)}))};
 }));
 router.post('/assignments/:id/versions',requirePermission('allocations.manage'),handle(true,async(c,req)=>{
  const input=parse(z.object({expectedRevision:hash,expectedLatestId:z.string().uuid().nullable(),definition:z.unknown().refine(validPlannedAssignment),reason:z.string().trim().min(1).max(1000)}).strict(),req.body),a=await current(c,req,req.params.id,true),v=await latest(c,a);view(a,v);if(a.revision!==input.expectedRevision||(v?.id??null)!==input.expectedLatestId)fail('ASSIGNMENT_VERSION_STALE','Assignment or retained source version changed. Reload before saving.',409);
  const d=input.definition;
  const percentage=await assignmentPlannedPercentage(c,req,a.employee_id,d,buildEmployeeScopeWhere);
  const values={employee_id:a.employee_id,project_id:a.project_id,role_on_project:d.role,percentage,start_date:d.startsOn,end_date:d.endsOn,billable:d.billable,status:d.status,comments:d.comment};await validateAssignmentPolicy(c,req,values);
  if(await getSetting('blockOverAllocation',false)&&d.status==='Active'){
   const blocked=(await c.query(`select coalesce(sum(percentage),0)+$1::numeric>100 blocked from project_allocations where employee_id=$2 and organization_id=$3 and legal_entity_id=$4 and id<>$5 and status='Active' and daterange(start_date,end_date,'[]')&&daterange($6::date,$7::date,'[]')`,[percentage,a.employee_id,a.organization_id,a.legal_entity_id,a.id,d.startsOn,d.endsOn])).rows[0].blocked;if(blocked)fail('ASSIGNMENT_LEGACY_OVERLAP_BLOCKED','The selected legacy percentage-overlap guard rejects this change. No capacity conversion or exception is inferred.');
  }
  await setAssignmentVersionContext(c,req,{employeeId:a.employee_id,projectId:a.project_id,reason:input.reason});
  const saved=(await c.query(`update project_allocations set role_on_project=$1,percentage=$2::numeric,start_date=$3::date,end_date=$4::date,billable=$5,status=$6,comments=$7,fixed_hours=$11::numeric,updated_at=clock_timestamp() where id=$8 and organization_id=$9 and legal_entity_id=$10 returning *,start_date::text,end_date::text`,[d.role,percentage,d.startsOn,d.endsOn,d.billable,d.status,d.comment,a.id,a.organization_id,a.legal_entity_id,d.quantityUnit==='hours'?d.quantityExact:null])).rows[0];
  const previousSource={...a};delete previousSource.revision;delete previousSource.snapshot;delete previousSource.bindingObservation;
  await audit(c,req,{module:'Allocations',action:'Update Allocation',entityType:'Allocation',entityId:a.id,oldValue:previousSource,newValue:saved,reason:input.reason,details:'Updated assignment quantity and dates against the retained source revision.'});
  const employee=(await c.query('select * from employees where id=$1',[a.employee_id])).rows[0],project=(await c.query('select * from projects where id=$1',[a.project_id])).rows[0];await recordAllocationChangeApproval(c,req,{action:'Update',allocation:saved,previous:previousSource,employee,project});
  const refreshed=await current(c,req,a.id),next=await latest(c,refreshed),retained=(await c.query('select v.*,(select e.decision from assignment_overlap_evidence e where e.assignment_version_id=v.id and e.organization_id=v.organization_id and e.legal_entity_id=v.legal_entity_id)overlap_policy_evidence from assignment_versions v where id=$1',[next.id])).rows[0];return{...scope(req),assignmentId:a.id,current:view(refreshed,next),version:versionView(retained)};
 }));
 return router;
};
