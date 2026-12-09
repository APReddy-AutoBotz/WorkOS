import {randomUUID} from 'node:crypto';
import {canManageWorkReassignment} from '../../../shared/work-approval.mjs';
import {scopedWorkApproval,setWorkApprovalContext,workApprovalFail,workApprovalScope,
    workApprovalActor,workApprovalSourceToken} from './work-approval-service.mjs';

const cols=`r.id,r.instance_id "instanceId",r.stage,r.prior_id "priorId",r.previous_reviewer_id "previousReviewerId",
    r.reviewer_id "reviewerId",r.reviewer_role "reviewerRole",r.actor_id "actorId",r.active_role "activeRole",r.reason,
    r.request_id "requestId",r.source_token "sourceToken",r.operation_id "operationId",r.created_at "createdAt",recipient.id "recipientId"`;
const join='from work_approval_reassignments r join work_approval_recipients recipient on recipient.reassignment_id=r.id';

const assertManagement=req=>{
    if (!canManageWorkReassignment(req.user.activeRole,req.user.permissions)) workApprovalFail('WORK_REASSIGNMENT_FORBIDDEN','Current scoped approval administration is required.',403);
};
export const readWorkReassignments=async(c,id)=>{
    if (!(await c.query("select to_regclass('public.work_approval_reassignments') is not null ready")).rows[0].ready) return [];
    return (await c.query(`select ${cols} ${join} where r.instance_id=$1 order by r.created_at,r.id`,[id])).rows;
};
const stageWitness=v=>{
    if (v.state.status!=='Pending') workApprovalFail('WORK_REASSIGNMENT_STALE','Only the pending current stage can be reassigned.');
    const stage=v.state.currentStage, reviewer=v.effectiveStages[stage];
    const prior=v.reassignments.findLast(r=>r.stage===stage);
    return {stage,reviewerId:reviewer.userId,reviewerRole:reviewer.role,priorId:prior?.id??null};
};
export async function inspectWorkReassignment(c,req,id,after,o) {
    assertManagement(req);
    const v=await scopedWorkApproval(c,req,id,o,false,true), witness=stageWitness(v);
    if (!v.source?.isCurrentSubmission||v.source.currentHeaderStatus!=='Submitted')
        workApprovalFail('WORK_REASSIGNMENT_STALE','Inspect the current submitted source.');
    const {rows:[valid]}=await c.query('select work_reassignment_reviewer_valid($1,$2,$3) eligible',[id,witness.reviewerId,witness.reviewerRole]);
    const manageActor=req.user.sub!==witness.reviewerId && req.user.sub!==v.i.requester_user_id &&
        ![req.user.employeeRecordId,req.user.employeeId].includes(v.i.employee_id);
    const canReassign=!valid.eligible && manageActor;
    const excluded=[req.user.sub,witness.reviewerId,...v.policy.definition.stages.filter((_,i)=>i!==witness.stage).map(s=>s.userId),
        ...v.transitions.map(t=>t.actor_id)];
    const rows=canReassign?(await c.query(`select u.id,u.username from users u
        join user_roles ur on ur.user_id=u.id join roles held on held.id=ur.role_id and held.name=$2
        join user_organization_scopes s on s.user_id=u.id and s.organization_id=$3 and s.legal_entity_id=$4 and s.active
        where ($5::uuid is null or u.id>$5) and not(u.id=any($6::uuid[]))
          and work_reassignment_reviewer_valid($1,u.id,$2) is true
        order by u.id limit 101`,[id,witness.reviewerRole,...workApprovalScope(req),after,excluded])).rows:[];
    return {instanceId:id,sourceToken:v.i.source_token,...witness,canReassign,reviewerAvailable:valid.eligible===true,
        candidates:rows.slice(0,100),nextAfter:rows.length>100?rows[99].id:null};
}

export async function reassignPendingWork(c,req,id,input,o) {
    assertManagement(req);
    const v=await scopedWorkApproval(c,req,id,o,true);
    const {rows:[replay]}=await c.query(`select ${cols} ${join} where r.actor_id=$1 and r.request_id=$2`,[req.user.sub,input.requestId]);
    if (replay) {
        if (replay.instanceId!==id || replay.stage!==input.expectedSequence || replay.sourceToken!==input.expectedSourceToken ||
            replay.priorId!==input.expectedPriorId || replay.reviewerId!==input.reviewerId || replay.reason!==input.reason)
            workApprovalFail('WORK_REASSIGNMENT_REQUEST_CONFLICT','The request differs from the retained reassignment.');
        return {receipt:replay,replayed:true};
    }
    const current=stageWitness(v);
    if (current.stage!==input.expectedSequence || current.priorId!==input.expectedPriorId || v.i.source_token!==input.expectedSourceToken)
        workApprovalFail('WORK_REASSIGNMENT_STALE','The inspected stage or reviewer changed. Reload before reassigning.');
    const {rows:[header]}=await c.query("select *,week_ending::text from timesheets where id=$1 for update",[v.i.timesheet_id]);
    const {rows:[source]}=await c.query("select * from work_submission_evidence where timesheet_id=$1 order by sequence desc limit 1",[v.i.timesheet_id]);
    if (!source || header?.status!=='Submitted' || source.id!==v.i.submission_id || workApprovalSourceToken(header,source)!==v.i.source_token)
        workApprovalFail('WORK_REASSIGNMENT_STALE','The inspected submission changed.');
    await o.assertWorkDecisionAllowed(c,req,header);
    await workApprovalActor(c,req,{userId:input.reviewerId,role:current.reviewerRole},header,o);
    await setWorkApprovalContext(c,req,id);
    const receiptId=randomUUID(),recipientId=randomUUID();
    await c.query(`insert into work_approval_reassignments
        (id,instance_id,stage,prior_id,previous_reviewer_id,reviewer_id,reviewer_role,actor_id,active_role,request_id,source_token,reason,operation_id)
        values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [receiptId,id,current.stage,current.priorId,current.reviewerId,input.reviewerId,current.reviewerRole,
            req.user.sub,req.user.activeRole,input.requestId,v.i.source_token,input.reason,req.operationId]);
    const handoff=await c.query(`insert into work_approval_recipients(id,event_id,user_id,reasons,in_app,channel_decision,
        reassignment_id,reassigned_at) select $1,e.id,$2,array['current_stage_approver'],true,'Required',r.id,r.created_at
        from work_approval_events e join work_approval_reassignments r on r.id=$5 where e.instance_id=$3 and e.stage=$4 and e.transition_sequence=$4
          and e.event_key='approval.action_required'`,[recipientId,input.reviewerId,id,current.stage,receiptId]);
    if (handoff.rowCount!==1)
        workApprovalFail('WORK_REASSIGNMENT_HANDOFF_UNAVAILABLE','The original stage handoff is unavailable.');
    const basis={stage:current.stage,reviewerRole:current.reviewerRole,sourceToken:v.i.source_token};
    await o.audit(c,req,{module:'Approvals',action:'Reassign Work Approval Stage',entityType:'WorkApprovalInstance',entityId:id,
        oldValue:{...basis,reviewerId:current.reviewerId,reassignmentId:current.priorId},
        newValue:{...basis,reviewerId:input.reviewerId,reassignmentId:receiptId,recipientId},reason:input.reason,
        details:'Assigned the current pending stage to an eligible replacement reviewer.'});
    const {rows:[receipt]}=await c.query(`select ${cols} ${join} where r.id=$1`,[receiptId]);
    return {receipt,replayed:false};
}
