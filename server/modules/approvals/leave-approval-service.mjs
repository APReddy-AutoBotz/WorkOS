import {stageDeliveryHistory} from './assignment-leave-escalation.mjs';
import {enqueueApprovalNoticeChannels} from '../notifications/protected-approval-channel-queue.mjs';
import {sourceReminderInboxRows} from './source-reminder-inbox.mjs';
import {currentStageDeadline} from '../../../shared/approval-stage-deadline.mjs';
import {assertIndependentLeaveDecision} from '../leave/decision-independence.mjs';
import {delegationBindings,delegationReceiptProof,assertCanonicalActor,canonicalStageRecipients} from './canonical-delegation-service.mjs';
import {randomUUID} from 'node:crypto';
import {validLeaveApprovalPolicy,leaveApprovalIdentity} from '../../../shared/leave-approval.mjs';
import {approvalState,approvalRecipients,renderApprovalTemplate,approvalText} from '../../../shared/work-approval.mjs';
import {capacityCanonical,capacityHash} from '../planning/worker-capacity-service.mjs';
import {assertCalendarLeaveDecision} from '../leave/calendar-leave-service.mjs';
import {workApprovalScope as scope,workApprovalUser,workApprovalFail as fail} from './work-approval-service.mjs';
export const leaveDecisionPermissions=['leave.approve','leave.self_service','employees.view','approvals.view','notifications.view'];
export const setLeaveApprovalContext=(c,req,instanceId=null,action='Source')=>c.query("select set_config('workos.leave_approval_context',$1,true)",[JSON.stringify({actorId:req.user.sub,activeRole:req.user.activeRole,operationId:req.operationId,organizationId:req.organizationScope.organizationId,legalEntityId:req.organizationScope.legalEntityId,instanceId,action})]);
// Same ordering as canonical approval commands, before a transaction snapshot is
// acquired. Legacy leave mutations cannot race a final stage or source edit.
export const lockLeaveApprovalScope=async(c,req)=>{for(const prefix of ['work-approval-scope:','commercial-lifecycle:'])await c.query('select pg_advisory_lock(hashtextextended($1,0))',[prefix+scope(req).join(':')]);};
export const unlockLeaveApprovalScope=async(c,req)=>{for(const prefix of ['commercial-lifecycle:','work-approval-scope:'])await c.query('select pg_advisory_unlock(hashtextextended($1,0))',[prefix+scope(req).join(':')]);};
export const leavePolicyView=p=>({id:p.id,sequence:p.sequence,effectiveFrom:p.effective_from,definition:p.definition,actorId:p.actor_id,activeRole:p.active_role,reason:p.reason,createdAt:p.created_at});
export const leaveApprovalSource=async(c,req,id,o,lock=false)=>{
 const params=[id],where=o.buildEmployeeScopeWhere(req,params,'e'),row=(await c.query(`select lr.*,lr.start_date::text,lr.end_date::text,leave_source_snapshot(lr)snapshot,e.employee_id worker_code,e.name worker_name,e.status worker_status from leave_requests lr join employees e on e.id=lr.employee_id where lr.id=$1 and ${where} ${lock?'for update of lr,e':''}`,params)).rows[0];
 if(!row)fail('LEAVE_APPROVAL_NOT_FOUND','Leave source is unavailable in current worker scope.',404);return row;
};
export const leaveApprovalActor=async(c,req,stage,source,o)=>{
 const u=await workApprovalUser(c,req,stage.userId,o),permissions=await o.getEffectivePermissionsForUser(c,u.id,stage.role);
 if(!u.roles.includes(stage.role)||!leaveDecisionPermissions.every(k=>permissions.includes(k)))fail('LEAVE_APPROVAL_ACTOR_UNAVAILABLE','The named stage must retain its held role, leave-decision, source and inbox rights.');
 const actor={...req,user:{sub:u.id,username:u.username,activeRole:stage.role,employeeRecordId:u.employee_record_id,employeeId:u.employee_id,countryDirectorId:u.country_director_id,permissions}};
 if(source){const params=[source.employee_id],where=o.buildEmployeeScopeWhere(actor,params,'e');if(!(await c.query(`select 1 from employees e where e.id=$1 and ${where}`,params)).rowCount)fail('LEAVE_APPROVAL_ACTOR_UNAVAILABLE','The named stage has no current worker data scope.');if(source.id)await leaveApprovalSource(c,actor,source.id,o);
  if(stage.role==='TeamLead'&&!(await c.query('select 1 from employees where id=$1 and reporting_manager_id=$2',[source.employee_id,u.employee_record_id])).rowCount)fail('LEAVE_APPROVAL_ACTOR_UNAVAILABLE','A Team Lead stage requires its existing direct-report leave relationship.');
  if(stage.role==='CountryDirector'&&!(await c.query('select 1 from employees e left join employee_country_director_map m on m.employee_id=e.id where e.id=$1 and(e.primary_country_director_id=$2 or m.country_director_id=$2)',[source.employee_id,u.country_director_id])).rowCount)fail('LEAVE_APPROVAL_ACTOR_UNAVAILABLE','A Country Director stage requires its existing leave relationship.');
 }return actor;
};
export const scopedLeaveApproval=async(c,req,id,o)=>{
 const i=(await c.query('select *,statement_timestamp() as observed_at from leave_approval_instances where id=$1 and organization_id=$2 and legal_entity_id=$3',[id,...scope(req)])).rows[0];if(!i)fail('LEAVE_APPROVAL_NOT_FOUND','Leave review is unavailable.',404);
 const a=await leaveApprovalSource(c,req,i.request_id,o),p=(await c.query('select *,effective_from::text from leave_approval_policies where id=$1',[i.policy_id])).rows[0];if(!p||!validLeaveApprovalPolicy(p.definition))fail('LEAVE_APPROVAL_POLICY_UNAVAILABLE','Retained leave authority is unavailable.');
 const transitions=(await c.query('select * from leave_approval_transitions where instance_id=$1 order by sequence',[id])).rows,state=approvalState(p.definition.stages,transitions),current=(await c.query('select leave_approval_current($1)current',[id])).rows[0].current;
 const cancelled=(await c.query('select id,actor_id "actorId",active_role "activeRole",reason,previous_status "previousStatus",operation_id "operationId",created_at "createdAt" from leave_approval_cancellations where instance_id=$1',[id])).rows[0]??null;
 const notificationFailures=(await c.query('select transition_sequence sequence,code,created_at "createdAt" from leave_approval_notification_failures where instance_id=$1 order by transition_sequence',[id])).rows;
 await delegationReceiptProof(c,'Leave',transitions);const delegations=await delegationBindings(c,req,'Leave',id);const deliveries=await stageDeliveryHistory(c,'Leave',id);return{i,a,p,transitions,delegations,deliveries,state,current,cancelled,notificationFailures};
};
export const leaveApprovalReceipt=t=>({id:t.id,instanceId:t.instance_id,sequence:t.sequence,stage:t.stage,decision:t.decision,actorId:t.actor_id,activeRole:t.active_role,requestId:t.request_id,operationId:t.operation_id,reason:t.reason,outcome:t.outcome,createdAt:t.created_at,...(t.delegation_binding_id?{delegationBindingId:t.delegation_binding_id}:{})});
export const leaveApprovalView=v=> {
 const transitions=v.transitions.map(leaveApprovalReceipt);
 const stage=v.state.status==='Pending' && v.current ? v.state.currentStage : null;
 const deadline=currentStageDeadline(v.p.definition.stageDueMinutes,stage,v.i.created_at,transitions,v.i.observed_at);
 return {...(v.deliveries?.length ? {overdueDeliveries:v.deliveries} : {}),...(deadline ? {stageDeadline:deadline} : {}),...(v.delegations?.length?{delegations:v.delegations}:{}),id:v.i.id,requestId:v.i.request_id,revision:v.i.sequence,employeeId:v.i.employee_id,requesterUserId:v.i.requester_user_id,sourceToken:v.i.source_token,source:v.i.source_snapshot,currentSource:v.a.snapshot,currentStatus:v.a.status,current:v.current,createdAt:v.i.created_at,worker:{id:v.i.employee_id,code:v.a.worker_code,name:v.a.worker_name},policy:leavePolicyView(v.p),state:v.state,transitions,cancelled:v.cancelled,notificationFailures:v.notificationFailures};
};
const recipientScope=async(c,req,id,employeeId,o)=>{
 const u=await workApprovalUser(c,req,id,o);for(const role of u.roles){const permissions=await o.getEffectivePermissionsForUser(c,id,role);if(!['employees.view','notifications.view','leave.self_service'].every(k=>permissions.includes(k)))continue;const actor={...req,user:{sub:id,activeRole:role,employeeRecordId:u.employee_record_id,employeeId:u.employee_id,countryDirectorId:u.country_director_id,permissions}},p=[employeeId],where=o.buildEmployeeScopeWhere(actor,p,'e');if((await c.query(`select 1 from employees e where e.id=$1 and ${where}`,p)).rowCount)return;}fail('LEAVE_APPROVAL_RECIPIENT_UNAVAILABLE','Every mandatory recipient must retain its current scoped source and inbox relationship.');
};
const emit=async(c,req,v,key,sequence,stage,reason,o)=>{
 let resolved;if(key==='approval.action_required'){resolved=approvalRecipients(await canonicalStageRecipients(c,req,v,v.p.definition.stages,stage,v.a,leaveApprovalActor,o));}
 else{const users=(await c.query("select u.id from users u join user_organization_scopes s on s.user_id=u.id where u.employee_record_id=$1 and u.status='Active'and s.organization_id=$2 and s.legal_entity_id=$3 and s.active order by u.id limit 2",[v.i.employee_id,...scope(req)])).rows;if(users.length!==1)fail('LEAVE_APPROVAL_RECIPIENT_UNAVAILABLE','The affected worker must have exactly one current scoped account.');resolved=approvalRecipients([{userId:v.i.requester_user_id,reason:'requester'},{userId:users[0].id,reason:'affected_worker'}]);for(const r of resolved)await recipientScope(c,req,r.userId,v.i.employee_id,o);}
 const t=(await c.query('select * from leave_approval_templates where policy_id=$1 and event_key=$2',[v.p.id,key])).rows[0];if(!t||v.a.worker_code.length>200||v.i.request_id.length>233)fail('LEAVE_APPROVAL_TEMPLATE_UNAVAILABLE','Source/template cannot be represented in the canonical inbox.',422);
 // Only operating identifiers and the current decision reason are rendered. The
 // private leave source reason and calendar payload never enter notifications.
 const rendered=renderApprovalTemplate({key,subject:t.subject,body:t.body},{workerCode:v.a.worker_code,sourceRef:'leave/'+v.i.request_id,stageNumber:String(stage+1),decisionReason:reason??''});if(!approvalText(rendered.title,1200)||!approvalText(rendered.body,12000))fail('LEAVE_APPROVAL_TEMPLATE_UNAVAILABLE','Rendered notice exceeds the canonical inbox contract.',422);
 const id=leaveApprovalIdentity(v.i.id,sequence,key,req.operationId),mandatory=key!=='approval.completed';await c.query('insert into leave_approval_events(id,instance_id,transition_sequence,stage,event_key,policy_class,template_id,operation_id,locale,title,body)values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',[id,v.i.id,sequence,stage,key,mandatory?'ACTION_REQUIRED':'INFORMATIONAL',t.id,req.operationId,t.locale,rendered.title,rendered.body]);
 for (const r of resolved) {
   const pref = (await c.query('select p.in_app from notification_preferences p join users u on u.employee_record_id=p.employee_id where u.id=$1 and p.event_type=$2', [r.userId,key])).rows[0];
   const decision = mandatory ? 'Required' : !v.p.definition.completionInApp ? 'SuppressedPolicy' : pref?.in_app === false ? 'SuppressedPreference' : 'Enabled';
   const inApp = ['Required','Enabled'].includes(decision), rid = randomUUID();
   await c.query('insert into leave_approval_recipients(id,event_id,user_id,reasons,in_app,channel_decision)values($1,$2,$3,$4,$5,$6)',[rid,id,r.userId,r.reasons,inApp,decision]);
   if (inApp) await c.query("insert into leave_approval_deliveries(id,recipient_id,channel,status,attempt)values($1,$2,'InApp','Delivered',1)",[randomUUID(),rid]);
   await enqueueApprovalNoticeChannels(c, req, {
     eventKey:key,
     sourceKind:'Leave', eventId:id, recipientId:rid, accountId:r.userId, operationId:req.operationId,
     templateId:t.id, locale:t.locale, reasons:r.reasons,
   });
 }
};
export const prepareLeaveSourceEdit=async(c,req,id)=>{const i=(await c.query('select id from leave_approval_instances where request_id=$1 order by sequence desc limit 1',[id])).rows[0];if(i)await setLeaveApprovalContext(c,req,i.id,'Source');};
export const startLeaveApproval=async(c,req,row,o,isNew)=>{
 const prior=(await c.query('select * from leave_approval_instances where request_id=$1 order by sequence desc limit 1',[row.id])).rows[0];if(!prior&&!isNew)return null;
 const p=prior?(await c.query('select *,effective_from::text from leave_approval_policies where id=$1',[prior.policy_id])).rows[0]:(await c.query('select p.*,p.effective_from::text from leave_selected_approval_policy($1,$2,$3)p where p.id is not null',[...scope(req),row.employee_id])).rows[0];if(!p)return null;
 const a=await leaveApprovalSource(c,req,row.id,o),requester=prior?.requester_user_id??req.user.sub;if(!validLeaveApprovalPolicy(p.definition))fail('LEAVE_APPROVAL_POLICY_UNAVAILABLE','Adopted leave authority is invalid.');
 for(const stage of p.definition.stages){const actor=await leaveApprovalActor(c,req,stage,a,o);if(actor.user.sub===requester||[actor.user.employeeRecordId,actor.user.employeeId].includes(a.employee_id))fail('LEAVE_APPROVAL_SELF_DECISION','Requester and affected worker cannot be decision stages.',403);}
 await setLeaveApprovalContext(c,req);const id=randomUUID(),canonical=capacityCanonical({version:'leave-approval/1',policyId:p.id,requesterUserId:requester,source:a.snapshot});await c.query('insert into leave_approval_instances(id,organization_id,legal_entity_id,request_id,employee_id,sequence,policy_id,requester_user_id,actor_id,active_role,source_snapshot,source_token,source_canonical,operation_id)values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)',[id,...scope(req),a.id,a.employee_id,(prior?.sequence??0)+1,p.id,requester,req.user.sub,req.user.activeRole,a.snapshot,capacityHash(canonical),canonical,req.operationId]);
 await setLeaveApprovalContext(c,req,id);const v=await scopedLeaveApproval(c,req,id,o);await emit(c,req,v,'approval.action_required',0,0,null,o);
 const requesterName=(await c.query('select username from users where id=$1',[requester])).rows[0]?.username??null;
 await o.upsertApprovalRecord(c,req,{entityType:'LeaveRequest',entityId:a.id,subjectEmployeeId:a.employee_id,requesterId:requester,requesterName,status:'Pending',source:'Web',dueAt:null,suppressNotification:true});
 await o.audit(c,req,{module:'Approvals',action:prior?'Retain New Leave Source Review':'Start Configured Leave Approval',entityType:'LeaveApprovalInstance',entityId:id,newValue:{id,requestId:a.id,revision:v.i.sequence,policyId:p.id,sourceToken:v.i.source_token},details:'Exact retained leave revision and pinned named-stage policy; canonical mandatory in-app handoff, no availability effect or implicit SLA.'});return v;
};
export const assertLegacyLeaveApproval=async(c,id)=>{if((await c.query('select 1 from leave_approval_instances where request_id=$1',[id])).rowCount)fail('LEAVE_APPROVAL_ENGINE_REQUIRED','This leave request uses configured stages. Inspect its exact current review in Approvals.');};
export const retainLeaveCancellation=async(c,req,row,reason)=>{
 const i=(await c.query('select id from leave_approval_instances where request_id=$1 order by sequence desc limit 1',[row.id])).rows[0];if(!i)return;await setLeaveApprovalContext(c,req,i.id,'Cancel');await c.query('insert into leave_approval_cancellations(id,instance_id,actor_id,active_role,reason,previous_status,operation_id)values($1,$2,$3,$4,$5,$6,$7)',[randomUUID(),i.id,req.user.sub,req.user.activeRole,reason??null,row.status,req.operationId]);return true;
};
export const decideLeaveApproval=async(c,req,id,input,o)=>{
 const v=await scopedLeaveApproval(c,req,id,o),fingerprint=capacityHash({instanceId:id,actorId:req.user.sub,activeRole:req.user.activeRole,...input}),prior=(await c.query('select * from leave_approval_transitions where instance_id=$1 and request_id=$2',[id,input.requestId])).rows[0];
 await delegationReceiptProof(c,'Leave',prior?[prior]:[]);if(prior){if(prior.request_fingerprint!==fingerprint)fail('LEAVE_APPROVAL_REQUEST_CONFLICT','This decision identity has different content.');return{receipt:leaveApprovalReceipt(prior),sourceToken:v.i.source_token,replayed:true};}
 if(!v.current||v.state.status!=='Pending'||v.state.sequence!==input.expectedSequence||v.i.source_token!==input.expectedSourceToken)fail('LEAVE_APPROVAL_STALE','Source revision, status or current stage changed. Inspect current leave history.');
 const namedActor=await assertCanonicalActor(c,req,'Leave',v,v.p.definition.stages,v.a,leaveApprovalActor,o);
 if(req.user.sub===v.i.requester_user_id||[req.user.employeeRecordId,req.user.employeeId].includes(v.i.employee_id))fail('LEAVE_APPROVAL_SELF_DECISION','Requester and affected worker cannot decide.',403);
 const a=await leaveApprovalSource(c,req,v.i.request_id,o,true);if(a.worker_status!=='Active'||capacityCanonical(a.snapshot)!==capacityCanonical(v.i.source_snapshot))fail('LEAVE_APPROVAL_SOURCE_CHANGED','Current leave source or active worker changed.');
 await assertIndependentLeaveDecision(c,req,a,o.buildEmployeeScopeWhere);
 if(namedActor.user.sub!==req.user.sub)await assertIndependentLeaveDecision(c,namedActor,a,o.buildEmployeeScopeWhere);
 const sequence=v.state.sequence+1,next=approvalState(v.p.definition.stages,[...v.transitions,{sequence,stage:v.state.currentStage,decision:input.decision}]);
 if(next.status==='Approved'){
  if(!a.calendar_evidence_id)fail('LEAVE_APPROVAL_CALENDAR_UNAVAILABLE','Retained explicit calendar authority is unavailable. Establish the calendar and edit/requote this Submitted request before final approval.',422);
  await assertCalendarLeaveDecision(c,req,a,'Approved',o.buildEmployeeScopeWhere,o.getBusinessLeaveDays);
  const employee=(await c.query('select * from employees where id=$1 for update',[a.employee_id])).rows[0],year=o.getLeaveYear(a.start_date),{leaveType,balance}=await o.ensureLeaveBalanceForRequest(c,employee,a.leave_type_id,year,a.start_date);
  if(leaveType.paid&&balance){const reserved=(await c.query("select coalesce(sum(total_days),0)n from leave_requests where employee_id=$1 and leave_type_id=$2 and extract(year from start_date)::int=$3 and status in('Approved','Submitted')and id<>$4",[a.employee_id,a.leave_type_id,year,a.id])).rows[0].n,entitlement=Number(balance.opening_days)+Number(balance.accrued_days)+Number(balance.adjusted_days);if(entitlement-Number(reserved)<Number(a.total_days))fail('LEAVE_APPROVAL_BALANCE_CHANGED','Current paid leave balance no longer supports this request.',422);}
 }
 await setLeaveApprovalContext(c,req,id,'Decide');const t=(await c.query('insert into leave_approval_transitions(id,instance_id,sequence,stage,decision,actor_id,active_role,request_id,request_fingerprint,reason,operation_id,outcome)values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)returning *',[randomUUID(),id,sequence,v.state.currentStage,input.decision,req.user.sub,req.user.activeRole,input.requestId,fingerprint,input.reason,req.operationId,next])).rows[0];
 if(next.status!=='Pending'){await c.query('update leave_requests set status=$2,comments=$3,approver_id=$4,approver_name=$5,decided_at=now(),updated_at=now()where id=$1',[a.id,next.status,input.reason,req.user.employeeRecordId||req.user.sub,req.user.username]);await o.refreshLeaveBalancesForEmployee(c,a.employee_id,o.getLeaveYear(a.start_date));await o.decideApprovalRecord(c,req,{entityType:'LeaveRequest',entityId:a.id,status:next.status,comments:input.reason,suppressNotification:true});}
 await delegationReceiptProof(c,'Leave',[t]);
 if(next.status==='Pending')await emit(c,req,v,'approval.action_required',sequence,sequence,null,o);else if(next.status==='Rejected')await emit(c,req,v,'approval.rejected_or_correction_required',sequence,v.state.currentStage,input.reason,o);else{
  await c.query('savepoint leave_optional_completion');try{await emit(c,req,v,'approval.completed',sequence,v.state.currentStage,input.reason,o);await c.query('release savepoint leave_optional_completion');}catch{await c.query('rollback to savepoint leave_optional_completion');await c.query('release savepoint leave_optional_completion');await c.query("insert into leave_approval_notification_failures(id,instance_id,transition_sequence,code)values($1,$2,$3,'INFORMATIONAL_NOTIFICATION_UNAVAILABLE')",[randomUUID(),id,sequence]);}
 }
 await o.audit(c,req,{module:'Approvals',action:'Decide Configured Leave Stage',entityType:'LeaveApprovalInstance',entityId:id,oldValue:{status:v.state.status,sequence:v.state.sequence,sourceToken:v.i.source_token},newValue:leaveApprovalReceipt(t),reason:input.reason,details:'Exact current retained leave revision and named stage; only final approval applies current revalidated leave capacity once, with atomic canonical in-app handoff.'});return{receipt:leaveApprovalReceipt(t),sourceToken:v.i.source_token,replayed:false};
};
export const leaveApprovalInboxRows=async(c,req,o,{after=null,id = null, completionReceipt = false}={})=>{
 if(!req.user.permissions.includes('leave.self_service')||!(await c.query("select to_regclass('public.leave_approval_recipients')t")).rows[0].t)return[];
  const completionOnly = completionReceipt && id;
 const p=[req.user.sub,...scope(req),after,id],where=o.buildEmployeeScopeWhere(req,p,'worker');const original=(await c.query(`select 'leave-approval'kind,n.id,e.id "eventId",i.id "instanceId",i.request_id "requestId",i.sequence revision,e.transition_sequence "transitionSequence",e.stage,e.event_key "eventKey",e.policy_class "policyClass",e.template_id "templateId",e.operation_id "operationId",e.locale,e.title,e.body,n.reasons,n.channel_decision "channelDecision",d.id "deliveryId",d.status "deliveryStatus",e.created_at "createdAt",rd.read_at "readAt" from leave_approval_recipients n join leave_approval_events e on e.id=n.event_id join leave_approval_instances i on i.id=e.instance_id join employees worker on worker.id=i.employee_id and worker.organization_id=i.organization_id and worker.legal_entity_id=i.legal_entity_id ${completionOnly ? 'left join' : 'join'} leave_approval_deliveries d on d.recipient_id=n.id left join leave_approval_reads rd on rd.recipient_id=n.id and rd.user_id=n.user_id where n.user_id=$1 and i.organization_id=$2 and i.legal_entity_id=$3 and ${completionOnly ? "e.event_key='approval.completed'" : 'n.in_app'} and($4::uuid is null or n.id>$4)and($5::uuid is null or n.id=$5)and ${where} order by n.id limit 21`,p)).rows;
  if (completionOnly) return original;
    const reminderParams=[req.user.sub,...scope(req),after,id];
    const workerScope=o.buildEmployeeScopeWhere(req,reminderParams,'e');
    return [...original,...await sourceReminderInboxRows(c,reminderParams,workerScope,true)];
};
