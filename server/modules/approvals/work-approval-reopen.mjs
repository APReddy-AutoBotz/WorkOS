import {randomUUID} from 'node:crypto';
import {canInspectApprovedWorkCorrection} from '../../../shared/work-approval.mjs';
import {readApprovedWorkCorrectionEvidence} from './approved-work-correction-evidence.mjs';
import {scopedWorkApproval,setWorkApprovalContext,workApprovalFail,workApprovalScope} from './work-approval-service.mjs';

export const approvedWorkReopenGrant='timesheets.reopen_approved';
const policyFields='id,sequence,enabled,reason,created_at as "createdAt"';
const receiptFields=`id,instance_id as "instanceId",policy_id as "policyId",actor_id as "actorId",
  active_role as "activeRole",request_id as "requestId",inspection_key as "inspectionKey",reason,
  operation_id as "operationId",created_at as "createdAt"`;
const policyAuditValue=policy=>policy ? {policyId:policy.id,sequence:policy.sequence,enabled:policy.enabled} : null;

export function assertWorkReopenAccess(req, action) {
  const permissions=req.user.permissions;
  const required=action==='configure'?'permissions.manage':action==='write'?approvedWorkReopenGrant:null;
  if (!canInspectApprovedWorkCorrection(req.user.activeRole,permissions) || (required && !permissions.includes(required)))
    workApprovalFail('WORK_REOPEN_FORBIDDEN','Current scoped work correction authority is required.',403);
}

export async function readWorkReopenPolicy(client,req) {
  assertWorkReopenAccess(req,'configure');
  const {rows:[policy]}=await client.query(`select ${policyFields} from work_approval_reopen_policies
    where organization_id=$1 and legal_entity_id=$2 order by sequence desc limit 1`,workApprovalScope(req));
  return policy??null;
}

export async function adoptWorkReopenPolicy(client,req,input,audit) {
  const previous=await readWorkReopenPolicy(client,req);
  if ((previous?.id??null)!==input.expectedLatestId)
    workApprovalFail('WORK_REOPEN_POLICY_CHANGED','Read the current reopen policy before saving.');
  await setWorkApprovalContext(client,req);
  const {rows:[policy]}=await client.query(`insert into work_approval_reopen_policies
    (id,organization_id,legal_entity_id,sequence,enabled,actor_id,active_role,reason,operation_id)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9) returning ${policyFields}`,
    [randomUUID(),...workApprovalScope(req),(previous?.sequence??0)+1,input.enabled,req.user.sub,req.user.activeRole,input.reason,req.operationId]);
  await audit(client,req,{module:'Approvals',action:'Adopt Work Reopen Policy',entityType:'WorkReopenPolicy',
    entityId:policy.id,reason:input.reason,details:'Recorded the approved timesheet reopen policy.',
    oldValue:policyAuditValue(previous),newValue:policyAuditValue(policy)});
  return policy;
}

export async function inspectWorkReopen(client,req,approval,evidence) {
  if (!req.user.permissions.includes(approvedWorkReopenGrant)) return null;
  const {rows:[basis]}=await client.query(`select policy_id as "policyId",eligibility,inspection_key as "inspectionKey"
    from approved_work_reopen_basis($1)`,[approval.i.id]);
  if (!basis) return null;
  if (req.user.sub===approval.i.requester_user_id ||
      [req.user.employeeRecordId,req.user.employeeId].includes(approval.i.employee_id))
    return {...basis,eligibility:'actor',inspectionKey:null};
  if (evidence.retainedReferences.length || evidence.overlappingAggregates.length)
    return {...basis,eligibility:'downstream',inspectionKey:null};
  return basis;
}

export async function readWorkReopenReceipt(client,req,id,options) {
  assertWorkReopenAccess(req,'read');
  await scopedWorkApproval(client,req,id,options);
  const {rows:[receipt]}=await client.query(`select ${receiptFields} from work_approval_reopens where instance_id=$1`,[id]);
  return receipt??null;
}

export async function reopenApprovedWork(client,req,id,input,options) {
  assertWorkReopenAccess(req,'write');
  const approval=await scopedWorkApproval(client,req,id,options);
  const {i}=approval;
  const {rows:[prior]}=await client.query(`select ${receiptFields} from work_approval_reopens where actor_id=$1 and request_id=$2`,
    [req.user.sub,input.requestId]);
  if (prior) {
    if (prior.instanceId!==id || prior.activeRole!==req.user.activeRole || prior.inspectionKey!==input.inspectionKey ||
        prior.policyId!==input.policyId || prior.reason!==input.reason)
      workApprovalFail('WORK_REOPEN_REQUEST_CONFLICT','The original request differs. Read the retained receipt.');
    return {receipt:prior,replayed:true};
  }
  const evidence=await readApprovedWorkCorrectionEvidence(client,req,approval);
  const basis=await inspectWorkReopen(client,req,approval,evidence);
  if (!basis || basis.eligibility!=='eligible' || basis.policyId!==input.policyId || basis.inspectionKey!==input.inspectionKey)
    workApprovalFail('WORK_REOPEN_SOURCE_CHANGED','The current approval, policy, periods or downstream evidence do not permit this reopen.');
  await setWorkApprovalContext(client,req,id);
  const {rows:[receipt]}=await client.query(`insert into work_approval_reopens
    (id,instance_id,policy_id,actor_id,active_role,request_id,inspection_key,reason,operation_id)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9) returning ${receiptFields}`,[randomUUID(),id,input.policyId,
    req.user.sub,req.user.activeRole,input.requestId,input.inspectionKey,input.reason,req.operationId]);
  const changed=await client.query(`update timesheets set status='Draft',approved_at=null,approved_by=null,
    submitted_at=null,updated_at=clock_timestamp() where id=$1 and status='Approved'`,[i.timesheet_id]);
  if (changed.rowCount!==1) workApprovalFail('WORK_REOPEN_SOURCE_CHANGED','The source is no longer approved.');
  const source={submissionId:i.submission_id,sourceToken:i.source_token};
  await options.audit(client,req,{module:'Approvals',action:'Reopen Approved Timesheet',entityType:'WorkApprovalInstance',
    entityId:id,reason:input.reason,details:'Returned the approved timesheet to an editable draft.',
    oldValue:{...source,timesheetStatus:'Approved'},newValue:{...source,reopenId:receipt.id,policyId:receipt.policyId,
      timesheetStatus:'Draft',outcome:'Reopened'}});
  return {receipt,replayed:false};
}
