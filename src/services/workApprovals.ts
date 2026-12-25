import {assignmentEffectiveNoticeKey, assignmentEffectiveTemplateId} from '../../shared/assignment-effective-notice.mjs';
import {createCanonicalDelegationClient,validInstanceDelegations,validStageReceipt,type DelegationBinding} from './canonicalDelegations';
import {createLeaveApprovalClient,decodeLeaveNotice,type LeaveApprovalNotice} from './leaveApprovals';
import { reversalDecisionClient } from './reversalReviewDecisions';
import {createAssignmentApprovalClient,decodeAssignmentApprovalNotice,type AssignmentApprovalNotice} from './assignmentApprovals';
import {createPeriodNoticeClient,decodePeriodNotice,type PeriodNotice} from './workPeriodNotices';
import { canInspectApprovedWorkCorrection, canManageWorkReassignment, effectiveWorkReviewStages, workStageReassignmentAt, WORK_APPROVAL_VERSION, APPROVAL_EVENT_KEYS, approvalKeys, approvalUuid, approvalHash, approvalText, approvalState, approvalEventIdentity, budgetApprovalEventIdentity, purchaseOrderReviewEventIdentity, contractTermReviewEventIdentity, tmValuationPolicyReviewEventIdentity, validWorkApprovalPolicy } from '../../shared/work-approval.mjs';
import { canonicalHours, sumHours } from '../../shared/work-hours.mjs';
import { evidenceUrlIsValid } from '../../shared/work-evidence.mjs';
import { validCapabilityDate, compareCapabilityIds } from '../../shared/workforce-capabilities.mjs';
import { api, ApiClientError, getOrganizationScope, getToken, type ApiRequestContext } from './apiClient';
import { authService } from './authService';
import { getEffectivePermissions } from './permissions';
export type WorkStage = {
    userId: string;
    role: string;
};
export type WorkApprovalDefinition = {
    entityType: 'Timesheet';
    workerIds: string[];
    stages: WorkStage[];
    locale: string;
    completionInApp: boolean;
    stageDueMinutes?: number;
    reminderLeadMinutes?: number;
    escalationUserId?: string;
    overdueTemplate?: {key:string;subject:string;body:string};
    templates: Array<{
        key: string;
        subject: string;
        body: string;
    }>;
};
export type WorkPolicy = {
    id: string;
    sequence: number;
    effectiveFrom: string;
    definition: WorkApprovalDefinition;
    actorId: string;
    activeRole: string;
    reason: string;
    createdAt: string;
};
export type WorkStageState = {
    status: 'Pending' | 'Approved' | 'Rejected';
    sequence: number;
    currentStage: number | null;
};
export type WorkDecisionReceipt = {
    delegationBindingId?: string;
    id: string;
    instanceId: string;
    sequence: number;
    stage: number;
    decision: 'Approved' | 'Rejected';
    actorId: string;
    activeRole: string;
    requestId: string;
    operationId: string;
    reason: string;
    outcome: WorkStageState;
    createdAt: string;
};
export type WorkApprovalSource = {
    weekEnding: string;
    totalHoursExact: string;
    billableHoursExact: string;
    currentHeaderStatus: string;
    isCurrentSubmission: boolean;
    entries: Array<{
        id: string;
        date: string;
        workType: string;
        projectId: string | null;
        clientName: string | null;
        category: string | null;
        categoryCode: string | null;
        hoursExact: string;
        billable: boolean;
        remark: string | null;
        evidenceUrl: string | null;
        workReference: string | null;
    }>;
};
export type WorkApprovalWithdrawal = {
    id:string;
    instanceId:string;
    actorId:string;
    activeRole:string;
    requestId:string;
    sourceToken:string;
    sequence:number;
    operationId:string;
    reason:string;
    createdAt:string;
};
export type WorkStageReassignment = {
    id:string;instanceId:string;stage:number;priorId:string|null;previousReviewerId:string;reviewerId:string;
    reviewerRole:string;actorId:string;activeRole:string;reason:string;requestId:string;sourceToken:string;
    operationId:string;createdAt:string;recipientId:string;
};
export type WorkReassignmentInspection = {
    instanceId:string;sourceToken:string;stage:number;reviewerId:string;reviewerRole:string;priorId:string|null;
    canReassign:boolean;reviewerAvailable:boolean;candidates:{id:string;username:string}[];nextAfter:string|null;
};
export const hasWorkReassignmentManagement=()=>{
    const user=authService.getCurrentUser();
    return Boolean(user && canManageWorkReassignment(user.role,getEffectivePermissions(user)));
};
export const currentWorkReassignment=(instance:WorkApprovalInstance)=>
    workStageReassignmentAt(instance.reassignments,instance.state.currentStage) as WorkStageReassignment|undefined;
export const workReviewStages=(instance:WorkApprovalInstance):WorkStage[]=>
    effectiveWorkReviewStages(instance.policy.stages,instance.reassignments);
const validWorkStageReceipt=(instance:WorkApprovalInstance,receipt:WorkDecisionReceipt)=>{
    const change=workStageReassignmentAt(instance.reassignments,receipt.stage) as WorkStageReassignment|undefined;
    return change ? !receipt.delegationBindingId && change.reviewerId===receipt.actorId && change.reviewerRole===receipt.activeRole &&
        change.createdAt<=receipt.createdAt : validStageReceipt(instance.policy.stages,instance.delegations,receipt);
};

export type WorkApprovalInstance = {
    reassignments?:WorkStageReassignment[];
    canWithdraw?:true;
    withdrawal?:WorkApprovalWithdrawal;
    delegations?: DelegationBinding[];
    id: string;
    timesheetId: string;
    submissionId: string;
    submissionSequence: number;
    sourceToken: string;
    requesterUserId: string;
    worker: {
        id: string;
        code: string;
        name: string;
    };
    createdAt: string;
    policy: {
        id: string;
        sequence: number;
        effectiveFrom: string;
        stages: WorkStage[];
    };
    state: WorkStageState | {status:'Cancelled';sequence:number;currentStage:null};
    transitions: WorkDecisionReceipt[];
    stageReminders?: Array<{stage:number;deliveredAt:string;readAt:string|null}>;
    overdueDeliveries?: Array<{stage:number;dueAt:string;attempts:number;status:'Pending'|'Recipient unavailable'|'Delivered'}>;
    notificationFailures: Array<{
        sequence: number;
        code: 'INFORMATIONAL_NOTIFICATION_UNAVAILABLE';
        createdAt: string;
    }>;
    source: WorkApprovalSource | null;
};
export const approvedWorkReferenceLabels = {
    tmValuation: 'Time and materials valuation',
    fixedFeeCost: 'Fixed-fee work cost',
    fixedFeeProgress: 'Fixed-fee progress value',
    retainerStatement: 'Retainer statement',
    managedServiceMargin: 'Managed-service month-end margin',
    fixedFeeForecast: 'Fixed-fee forecast',
    tmPeriodSnapshot: 'Time and materials period snapshot',
    fixedFeeTransition: 'Fixed-fee valuation transition',
    fixedFeeStatement: 'Fixed-fee period statement',
    billingReview: 'Billing eligibility review',
    billingEligibility: 'Billing eligibility event',
    billingCorrection: 'Billing correction',
    billingRegister: 'Billing register item',
    invoiceDraftLine: 'Invoice draft line history',
    invoiceReservation: 'Current invoice reservation',
    invoiceReview: 'Invoice approval history',
    invoiceExport: 'Invoice CSV export',
    invoiceConfirmation: 'Billing confirmation',
} as const;
export const approvedWorkAggregateLabels = {
    fixedFeeForecast: 'Fixed-fee forecast',
} as const;
export type ApprovedWorkCorrectionEvidence = {
    instanceId:string;
    sourceToken:string;
    periods:'open'|'closed'|'unverified';
    retainedReferences:(keyof typeof approvedWorkReferenceLabels)[];
    overlappingAggregates:(keyof typeof approvedWorkAggregateLabels)[];
    policyAuthority:'unconfigured'|'configured';
    reopen?:ApprovedWorkReopenBasis;
};
export type ApprovedWorkReopenBasis = {
    policyId:string|null;
    eligibility:'disabled'|'period'|'downstream'|'unverified'|'actor'|'eligible';
    inspectionKey:string|null;
};
export type WorkReopenPolicy = {id:string;sequence:number;enabled:boolean;reason:string;createdAt:string};
export type WorkReopenReceipt = {
    id:string;instanceId:string;policyId:string;actorId:string;activeRole:string;requestId:string;
    inspectionKey:string;reason:string;operationId:string;createdAt:string;
};
export const hasApprovedWorkCorrectionInspection = () => {
    const user = authService.getCurrentUser();
    return Boolean(user && canInspectApprovedWorkCorrection(user.role, getEffectivePermissions(user)));
};
export type WorkApprovalPage = {
    instance: WorkApprovalInstance;
    actorUserId: string;
    ownerKey: string;
};
export type WorkApprovalNotification = {
    reminder?: true;
    id: string;
    eventId: string;
    instanceId: string;
    timesheetId: string;
    submissionId: string;
    transitionSequence: number;
    eventKey: string;
    policyClass: 'ACTION_REQUIRED' | 'INFORMATIONAL' | 'CONTROL_MANDATORY';
    templateId: string;
    operationId: string;
    locale: string;
    title: string;
    body: string;
    reasons: string[];
    channelDecision: 'Required' | 'Enabled';
    createdAt: string;
    readAt: string | null;
};
export type CommercialCandidateNotice={kind:'commercial-candidate-approval';id:string;eventId:string;instanceId:string;candidateId:string;transitionSequence:number;eventKey:string;policyClass:'ACTION_REQUIRED'|'INFORMATIONAL'|'CONTROL_MANDATORY';reminder?:true;templateId:string;operationId:string;locale:string;title:string;body:string;reasons:string[];channelDecision:'Required'|'Enabled';deliveryId:string;deliveryStatus:'Delivered';createdAt:string;readAt:string|null};
export type TmBillingNotice=Omit<CommercialCandidateNotice,'kind'|'candidateId'>&{kind:'tm-billing-eligibility';snapshotId:string};
const commercialNotice = (v: unknown): CommercialCandidateNotice => {
    if (!object(v) || v.kind !== 'commercial-candidate-approval') return invalid();
    const reminder = v.reminder === true && v.eventKey === 'approval.action_required';
    const overdue = v.eventKey === 'approval.overdue_or_escalated';
    const fields = ['kind','id','eventId','instanceId','candidateId','transitionSequence','eventKey','policyClass',
        'templateId','operationId','locale','title','body','reasons','channelDecision','deliveryId','deliveryStatus','createdAt','readAt'];
    if (!keys(v, reminder ? [...fields,'reminder'] : fields) || !uuid(v.id) || !uuid(v.instanceId) || !uuid(v.candidateId) ||
        !integer(v.transitionSequence,0,10) || (!overdue && !APPROVAL_EVENT_KEYS.includes(v.eventKey as string)) ||
        !uuid(v.templateId) || !text(v.operationId) || (reminder && v.operationId !== 'reminder') ||
        (overdue && v.operationId !== 'deadline') ||
        v.eventId !== approvalEventIdentity(v.instanceId,v.transitionSequence,v.eventKey,v.operationId)
            .replace(/^work-approval\//,'commercial-candidate-approval/') ||
        !text(v.locale,100) || !text(v.title,1200) || !text(v.body,12000) || !uuid(v.deliveryId) ||
        v.deliveryStatus !== 'Delivered' || !instant(v.createdAt) || (v.readAt !== null && !instant(v.readAt))) return invalid();
    const allowed = overdue ? ['current_stage_approver','escalation_target'] : reminder ? ['current_stage_approver'] :
        ['requester','commercial_change_owner','affected_worker','current_stage_approver'];
    if (!Array.isArray(v.reasons) || v.reasons.length < 1 || v.reasons.some(r => !allowed.includes(r)) ||
        v.reasons.join(',') !== [...new Set(v.reasons)].sort().join(',')) return invalid();
    const complete = v.eventKey === 'approval.completed';
    if (v.policyClass !== (complete ? 'INFORMATIONAL' : overdue ? 'CONTROL_MANDATORY' : 'ACTION_REQUIRED') ||
        v.channelDecision !== (complete ? 'Enabled' : 'Required')) return invalid();
    return v as CommercialCandidateNotice;
};
const tmBillingNotice=(v:unknown):TmBillingNotice=>{if(!object(v)||!keys(v,['kind','id','eventId','instanceId','snapshotId','transitionSequence','eventKey','policyClass','templateId','operationId','locale','title','body','reasons','channelDecision','deliveryId','deliveryStatus','createdAt','readAt'])||v.kind!=='tm-billing-eligibility'||!uuid(v.id)||!uuid(v.instanceId)||!uuid(v.snapshotId)||!integer(v.transitionSequence,0,10)||!APPROVAL_EVENT_KEYS.includes(v.eventKey as string)||!uuid(v.templateId)||!text(v.operationId)||v.eventId!==approvalEventIdentity(v.instanceId,v.transitionSequence,v.eventKey,v.operationId).replace(/^work-approval\//,'tm-billing-eligibility/')||!text(v.locale,100)||!text(v.title,1200)||!text(v.body,12000)||!Array.isArray(v.reasons)||v.reasons.length<1||v.reasons.some(r=>!['requester','commercial_change_owner','affected_worker','current_stage_approver'].includes(r))||v.reasons.join(',')!==[...new Set(v.reasons)].sort().join(',')||!uuid(v.deliveryId)||v.deliveryStatus!=='Delivered'||!instant(v.createdAt)||v.readAt!==null&&!instant(v.readAt)||(v.eventKey==='approval.completed'?v.policyClass!=='INFORMATIONAL'||v.channelDecision!=='Enabled':v.policyClass!=='ACTION_REQUIRED'||v.channelDecision!=='Required'))return invalid();return v as TmBillingNotice;};
export type InvoiceBatchNotice = Omit<CommercialCandidateNotice,'kind'|'candidateId'|'policyClass'> & {
    kind:'invoice-batch-approval'|'invoice-reversal-review'|'invoice-reversal-decision';
    batchId:string; policyClass:'ACTION_REQUIRED'|'INFORMATIONAL'|'CONTROL_MANDATORY'; reminder?:true;
};
const invoiceBatchNotice = (v:unknown):InvoiceBatchNotice => {
    if (!object(v) || !['invoice-batch-approval','invoice-reversal-review','invoice-reversal-decision'].includes(String(v.kind))) return invalid();
    const reminder=v.kind==='invoice-batch-approval' && v.reminder===true && v.eventKey==='approval.action_required';
    const overdue=v.kind==='invoice-batch-approval' && v.eventKey==='approval.overdue_or_escalated';
    if (!keys(v,['kind','id','eventId','instanceId','batchId','transitionSequence','eventKey','policyClass','templateId','operationId',
        'locale','title','body','reasons','channelDecision','deliveryId','deliveryStatus','createdAt','readAt',...(reminder?['reminder']:[])]) ||
        !uuid(v.id) || !uuid(v.instanceId) || !uuid(v.batchId) || !integer(v.transitionSequence,0,10) ||
        (!APPROVAL_EVENT_KEYS.includes(v.eventKey as string) && !overdue) || !uuid(v.templateId) || !text(v.operationId) ||
        (reminder && v.operationId!=='reminder') || (overdue && v.operationId!=='deadline') ||
        v.eventId!==approvalEventIdentity(v.instanceId,v.transitionSequence,v.eventKey,v.operationId).replace(/^work-approval\//,String(v.kind)+'/') ||
        !text(v.locale,100) || !text(v.title,1200) || !text(v.body,12000) || !Array.isArray(v.reasons) || v.reasons.length<1 ||
        v.reasons.join(',')!==[...new Set(v.reasons)].sort().join(',') || !uuid(v.deliveryId) || v.deliveryStatus!=='Delivered' ||
        !instant(v.createdAt) || (v.readAt!==null && !instant(v.readAt))) return invalid();
    const allowed = overdue ? ['current_stage_approver','escalation_target'] : reminder ? ['current_stage_approver'] :
        ['requester','invoice_batch_owner','finance_preparer','affected_worker','current_stage_approver'];
    if (v.reasons.some(r=>!allowed.includes(r)) || (v.kind==='invoice-reversal-review' &&
        (v.eventKey!=='approval.action_required' || v.id!==v.instanceId || v.transitionSequence!==0 || v.reasons.join(',')!=='current_stage_approver'))) return invalid();
    const completion = v.eventKey==='approval.completed';
    if (v.policyClass!==(overdue?'CONTROL_MANDATORY':completion?'INFORMATIONAL':'ACTION_REQUIRED') ||
        v.channelDecision!==(completion?'Enabled':'Required')) return invalid();
    return v as InvoiceBatchNotice;
};
export type InvoiceExportNotice=Omit<CommercialCandidateNotice,'kind'|'candidateId'|'instanceId'|'transitionSequence'|'policyClass'>&{kind:'invoice-export';batchId:string;policyClass:'INFORMATIONAL'|'OPERATIONAL_CRITICAL'};
const invoiceExportNotice=(v:unknown):InvoiceExportNotice=>{if(!object(v)||!keys(v,['kind','id','eventId','batchId','eventKey','policyClass','templateId','operationId','locale','title','body','reasons','channelDecision','deliveryId','deliveryStatus','createdAt','readAt'])||v.kind!=='invoice-export'||!uuid(v.id)||!uuid(v.eventId)||!uuid(v.batchId)||!uuid(v.templateId)||!text(v.operationId)||!text(v.locale,100)||!text(v.title,1200)||!text(v.body,12000)||!Array.isArray(v.reasons)||v.reasons.length<1||v.reasons.some(r=>!['invoice_batch_owner','finance_billing_owner','integration_administrator'].includes(r))||v.reasons.join(',')!==[...new Set(v.reasons)].sort().join(',')||!uuid(v.deliveryId)||v.deliveryStatus!=='Delivered'||!instant(v.createdAt)||v.readAt!==null&&!instant(v.readAt)||(v.eventKey==='invoice_batch.export_failed'?(v.policyClass!=='OPERATIONAL_CRITICAL'||v.channelDecision!=='Required'):v.eventKey==='invoice_batch.exported_or_billed_confirmed'?(v.policyClass!=='INFORMATIONAL'||v.channelDecision!=='Enabled'):true))return invalid();return v as InvoiceExportNotice;};
export type RetainerRiskNotice=Omit<InvoiceExportNotice,'kind'|'batchId'|'policyClass'>&{kind:'retainer-risk';versionId:string;startsOn:string;endsOn:string;metric:'expiry'|'overconsumption';policyClass:'CONTROL_MANDATORY'};
const retainerRiskNotice=(v:unknown):RetainerRiskNotice=>{
  if (!object(v) || !keys(v,['kind','id','eventId','versionId','startsOn','endsOn','metric','eventKey','policyClass','templateId','operationId','locale','title','body','reasons','channelDecision','deliveryId','deliveryStatus','createdAt','readAt'])
    || v.kind!=='retainer-risk' || !uuid(v.id) || !uuid(v.eventId) || !text(v.versionId) || !validCapabilityDate(v.startsOn) || !validCapabilityDate(v.endsOn)
    || (v.metric!=='expiry' && v.metric!=='overconsumption') || v.eventKey!=='commercial.risk_threshold_breached' || v.policyClass!=='CONTROL_MANDATORY'
    || !uuid(v.templateId) || v.operationId!==v.eventId || !text(v.locale,64) || !text(v.title,200) || !text(v.body,2000)
    || !Array.isArray(v.reasons) || !v.reasons.length || v.reasons.some(r=>!['commercial_manager','engagement_owner','finance_billing_owner'].includes(r))
    || v.reasons.join(',')!==[...new Set(v.reasons)].sort().join(',') || v.channelDecision!=='Required'
    || v.deliveryId!==v.id || v.deliveryStatus!=='Delivered' || !instant(v.createdAt) || (v.readAt!==null && !instant(v.readAt))) return invalid();
  return v as RetainerRiskNotice;
};
export type PurchaseOrderRiskNotice=Omit<InvoiceExportNotice,'kind'|'batchId'|'policyClass'>&{kind:'purchase-order-risk';orderId:string;metric:'expiry'|'exhaustion'|'threshold';policyClass:'CONTROL_MANDATORY'};
const purchaseOrderRiskNotice=(v:unknown):PurchaseOrderRiskNotice=>{
  if (!object(v) || !keys(v,['kind','id','eventId','orderId','metric','eventKey','policyClass','templateId','operationId','locale','title','body','reasons','channelDecision','deliveryId','deliveryStatus','createdAt','readAt'])
    || v.kind!=='purchase-order-risk' || !uuid(v.id) || !uuid(v.eventId) || !text(v.orderId)
    || (v.metric!=='expiry' && v.metric!=='exhaustion' && v.metric!=='threshold') || v.eventKey!=='commercial.risk_threshold_breached' || v.policyClass!=='CONTROL_MANDATORY'
    || !uuid(v.templateId) || v.operationId!==v.eventId || !text(v.locale,64) || !text(v.title,200) || !text(v.body,2000)
    || !Array.isArray(v.reasons) || !v.reasons.length || v.reasons.some(r=>!['commercial_manager','engagement_owner','finance_billing_owner'].includes(r))
    || v.reasons.join(',')!==[...new Set(v.reasons)].sort().join(',') || v.channelDecision!=='Required'
    || v.deliveryId!==v.id || v.deliveryStatus!=='Delivered' || !instant(v.createdAt) || (v.readAt!==null && !instant(v.readAt))) return invalid();
  return v as PurchaseOrderRiskNotice;
};
export type FixedFeeRiskNotice=Omit<InvoiceExportNotice,'kind'|'batchId'|'policyClass'>&{kind:'fixed-fee-risk';engagementId:string;metric:'effort'|'laborCost';policyClass:'CONTROL_MANDATORY'};
export type MonthlyMarginRiskNotice=Omit<FixedFeeRiskNotice,'kind'|'metric'>&{kind:'monthly-margin-risk';metric:'margin';monthStart:string};
const engagementRiskNotice=(v:unknown):FixedFeeRiskNotice|MonthlyMarginRiskNotice=>{
  const monthly=object(v) && v.kind==='monthly-margin-risk';
  if (!object(v) || !keys(v,['kind','id','eventId','engagementId','metric',...(monthly?['monthStart']:[]),'eventKey','policyClass','templateId','operationId','locale','title','body','reasons','channelDecision','deliveryId','deliveryStatus','createdAt','readAt'])
    || (!monthly && v.kind!=='fixed-fee-risk') || !uuid(v.id) || !uuid(v.eventId) || !text(v.engagementId)
    || (monthly ? v.metric!=='margin' || !validCapabilityDate(v.monthStart) : v.metric!=='effort' && v.metric!=='laborCost') || v.eventKey!=='commercial.risk_threshold_breached' || v.policyClass!=='CONTROL_MANDATORY'
    || !uuid(v.templateId) || v.operationId!==v.eventId || !text(v.locale,64) || !text(v.title,200) || !text(v.body,2000)
    || !Array.isArray(v.reasons) || !v.reasons.length || v.reasons.some(r=>!['commercial_manager','engagement_owner','finance_billing_owner'].includes(r))
    || v.reasons.join(',')!==[...new Set(v.reasons)].sort().join(',') || v.channelDecision!=='Required'
    || v.deliveryId!==v.id || v.deliveryStatus!=='Delivered' || !instant(v.createdAt) || (v.readAt!==null && !instant(v.readAt))) return invalid();
  return v as FixedFeeRiskNotice|MonthlyMarginRiskNotice;
};
export type InvoiceActionNotice=Omit<InvoiceExportNotice,'kind'|'policyClass'>&{kind:'invoice-action';policyClass:'ACTION_REQUIRED'};
const milestoneBillingNotice=(v:unknown):MilestoneBillingNotice=>{if(!object(v)||!keys(v,['kind','id','eventId','instanceId','milestoneId','transitionSequence','eventKey','policyClass','templateId','operationId','locale','title','body','reasons','channelDecision','deliveryId','deliveryStatus','createdAt','readAt'])||v.kind!=='milestone-billing-eligibility'||!uuid(v.id)||!uuid(v.instanceId)||!text(v.milestoneId)||!integer(v.transitionSequence,0,10)||!APPROVAL_EVENT_KEYS.includes(v.eventKey as string)||!uuid(v.templateId)||!text(v.operationId)||v.eventId!==approvalEventIdentity(v.instanceId,v.transitionSequence,v.eventKey,v.operationId).replace(/^work-approval\//,'milestone-billing/')||!text(v.locale,100)||!text(v.title,1200)||!text(v.body,12000)||!Array.isArray(v.reasons)||v.reasons.length<1||v.reasons.some(r=>!['requester','commercial_change_owner','current_stage_approver'].includes(r))||v.reasons.join(',')!==[...new Set(v.reasons)].sort().join(',')||!uuid(v.deliveryId)||v.deliveryStatus!=='Delivered'||!instant(v.createdAt)||v.readAt!==null&&!instant(v.readAt)||(v.eventKey==='approval.completed'?v.policyClass!=='INFORMATIONAL'||v.channelDecision!=='Enabled':v.policyClass!=='ACTION_REQUIRED'||v.channelDecision!=='Required'))return invalid();return v as MilestoneBillingNotice;};
const invoiceActionNotice=(v:unknown):InvoiceActionNotice=>{if(!object(v)||!keys(v,['kind','id','eventId','batchId','eventKey','policyClass','templateId','operationId','locale','title','body','reasons','channelDecision','deliveryId','deliveryStatus','createdAt','readAt'])||v.kind!=='invoice-action'||!uuid(v.id)||!uuid(v.eventId)||!uuid(v.batchId)||!uuid(v.templateId)||!text(v.operationId)||!text(v.locale,100)||!text(v.title,1200)||!text(v.body,12000)||!Array.isArray(v.reasons)||v.reasons.length<1||v.reasons.some(r=>!['invoice_batch_owner','finance_preparer'].includes(r))||v.reasons.join(',')!==[...new Set(v.reasons)].sort().join(',')||!uuid(v.deliveryId)||v.deliveryStatus!=='Delivered'||!instant(v.createdAt)||v.readAt!==null&&!instant(v.readAt)||v.eventKey!=='invoice_batch.action_required'||v.policyClass!=='ACTION_REQUIRED'||v.channelDecision!=='Required')return invalid();return v as InvoiceActionNotice;};
export type MilestoneBillingNotice=Omit<CommercialCandidateNotice,'kind'|'candidateId'>&{kind:'milestone-billing-eligibility';milestoneId:string};
type IntegrationAlertNotice = Omit<InvoiceExportNotice, 'kind' | 'batchId' | 'eventKey' | 'policyClass' | 'channelDecision'> & {
    kind: 'integration-alert';
    provider: 'graph_email' | 'graph_teams' | 'finance_https';
    eventKey: 'integration.delivery_failed_or_degraded';
    policyClass: 'OPERATIONAL_CRITICAL';
    channelDecision: 'Required';
};
const integrationAlertNotice = (v: unknown): IntegrationAlertNotice => {
    if (!object(v) || !keys(v, ['kind', 'id', 'eventId', 'provider', 'eventKey', 'policyClass', 'templateId', 'operationId',
        'locale', 'title', 'body', 'reasons', 'channelDecision', 'deliveryId', 'deliveryStatus', 'createdAt', 'readAt']) ||
        v.kind !== 'integration-alert' || !uuid(v.id) || !uuid(v.eventId) || !uuid(v.templateId) ||
        !['graph_email', 'graph_teams', 'finance_https'].includes(v.provider as string) ||
        v.eventKey !== 'integration.delivery_failed_or_degraded' || v.policyClass !== 'OPERATIONAL_CRITICAL' ||
        v.operationId !== 'integration-alert/' + v.eventId || !text(v.locale, 100) || !text(v.title, 1200) ||
        !text(v.body, 12000) || !Array.isArray(v.reasons) || !v.reasons.length ||
        v.reasons.some(r => !['integration_administrator', 'operations_owner'].includes(r)) ||
        v.reasons.join(',') !== [...new Set(v.reasons)].sort().join(',') || v.channelDecision !== 'Required' ||
        v.deliveryId !== v.id || v.deliveryStatus !== 'Delivered' || !instant(v.createdAt) ||
        (v.readAt !== null && !instant(v.readAt))) return invalid();
    return v as IntegrationAlertNotice;
};
type CommercialApprovalPromptNotice = Omit<InvoiceExportNotice, 'kind' | 'batchId' | 'eventKey' | 'policyClass' | 'channelDecision' | 'templateId'> & {
    kind: 'commercial-approval-prompt';
    candidateId: string;
    templateVersion: 1;
    eventKey: 'commercial.approval_required';
    policyClass: 'ACTION_REQUIRED';
    channelDecision: 'Required';
};
const commercialApprovalPromptNotice = (v: unknown): CommercialApprovalPromptNotice => {
    if (!object(v) || !keys(v, ['kind', 'id', 'eventId', 'candidateId', 'eventKey', 'policyClass', 'templateVersion', 'operationId',
        'locale', 'title', 'body', 'reasons', 'channelDecision', 'deliveryId', 'deliveryStatus', 'createdAt', 'readAt']) ||
        v.kind !== 'commercial-approval-prompt' || !uuid(v.id) || !uuid(v.eventId) || !uuid(v.candidateId) ||
        v.eventKey !== 'commercial.approval_required' || v.policyClass !== 'ACTION_REQUIRED' || v.templateVersion !== 1 ||
        !text(v.operationId) || !['en', 'es', 'fr'].includes(v.locale as string) || !text(v.title, 200) || !text(v.body, 2000) ||
        !Array.isArray(v.reasons) || !v.reasons.length || v.reasons.some(r => !['commercial_change_owner', 'requester'].includes(r)) ||
        v.reasons.join(',') !== [...new Set(v.reasons)].sort().join(',') || v.channelDecision !== 'Required' ||
        v.deliveryId !== v.id || v.deliveryStatus !== 'Delivered' || !instant(v.createdAt) ||
        (v.readAt !== null && !instant(v.readAt))) return invalid();
    return v as CommercialApprovalPromptNotice;
};
type StagedCommercialNotice = Omit<CommercialApprovalPromptNotice,'kind'|'eventKey'|'candidateId'|'policyClass'|'channelDecision'> & {
    draftId:string; sourceId:string; transitionSequence:number|null;
    eventKey:string; policyClass:'ACTION_REQUIRED'|'INFORMATIONAL'|'CONTROL_MANDATORY'; channelDecision:'Required'|'Enabled'; reminder?:true;
} & ({kind:'budget-approval';sourceType:'Engagement'|'Project'}|{kind:'purchase-order-review';sourceType:'PurchaseOrder'}|{kind:'contract-term-review';sourceType:'ContractTerms'}|{kind:'tm-valuation-policy-review';sourceType:'TmValuationPolicy'});
const stagedCommercialNotice = (v: unknown): StagedCommercialNotice => {
    if (!object(v)) return invalid();
    const reminder=v.reminder===true;
    const overdue=v.eventKey==='approval.overdue_or_escalated';
    const timed=reminder||overdue;
    const reasons=overdue?['current_stage_approver','escalation_target']:reminder?['current_stage_approver']:
        ['commercial_change_owner','requester','current_stage_approver'];
    if (!keys(v,['kind','id','eventId','draftId','sourceType','sourceId','eventKey','policyClass','templateVersion','operationId','transitionSequence',
        'locale','title','body','reasons','channelDecision','deliveryId','deliveryStatus','createdAt','readAt',...(reminder?['reminder']:[])]) ||
        (v.kind!=='budget-approval' && v.kind!=='purchase-order-review' && v.kind!=='contract-term-review' && v.kind!=='tm-valuation-policy-review') || !uuid(v.id) || !uuid(v.draftId) ||
        (v.kind==='purchase-order-review' ? v.sourceType!=='PurchaseOrder' : v.kind==='contract-term-review' ? v.sourceType!=='ContractTerms' : v.kind==='tm-valuation-policy-review' ? v.sourceType!=='TmValuationPolicy' : v.sourceType!=='Engagement' && v.sourceType!=='Project') || !text(v.sourceId,200) ||
        (reminder && v.eventKey!=='approval.action_required') ||
        (!overdue && v.eventKey!=='commercial.approval_required' && !APPROVAL_EVENT_KEYS.includes(v.eventKey as string)) ||
        (v.eventKey==='commercial.approval_required' ? v.transitionSequence!==null : !integer(v.transitionSequence,0,timed?9:10)) ||
        v.templateVersion!==1 || (timed ? typeof v.locale!=='string' || !/^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8}){0,4}$/.test(v.locale) || !uuid(v.operationId)
            : v.locale!=='en' || !text(v.operationId)) || !text(v.title,timed?1200:200) || !text(v.body,timed?12000:2000) ||
        v.eventId!==(v.kind==='purchase-order-review'?purchaseOrderReviewEventIdentity:v.kind==='contract-term-review'?contractTermReviewEventIdentity:v.kind==='tm-valuation-policy-review'?tmValuationPolicyReviewEventIdentity:budgetApprovalEventIdentity)(v.draftId,v.transitionSequence,v.eventKey,v.operationId) ||
        !Array.isArray(v.reasons) || !v.reasons.length || v.reasons.some(r=>!reasons.includes(r)) ||
        v.reasons.join(',')!==[...new Set(v.reasons)].sort().join(',') ||
        (v.eventKey==='approval.completed' ? v.policyClass!=='INFORMATIONAL'||v.channelDecision!=='Enabled' :
            v.policyClass!==(overdue?'CONTROL_MANDATORY':'ACTION_REQUIRED')||v.channelDecision!=='Required') ||
        v.deliveryId!==v.id || v.deliveryStatus!=='Delivered' || !instant(v.createdAt) || (v.readAt!==null && !instant(v.readAt))) return invalid();
    return v as StagedCommercialNotice;
};
type AssignmentEffectiveNotice = Omit<InvoiceExportNotice,'kind'|'batchId'|'eventKey'|'policyClass'|'channelDecision'> & {
    kind:'assignment-effective';
    assignmentId:string;
    sourceVersion:string;
    eventKey:'assignment.created_or_materially_changed';
    policyClass:'ACTION_REQUIRED';
    channelDecision:'Required';
};
const assignmentEffectiveNotice = (v:unknown):AssignmentEffectiveNotice => {
    if (!object(v) || !keys(v,['kind','id','eventId','assignmentId','sourceVersion','eventKey','policyClass','templateId',
        'operationId','locale','title','body','reasons','channelDecision','deliveryId','deliveryStatus','createdAt','readAt']) ||
        v.kind!=='assignment-effective' || !uuid(v.id) || !uuid(v.sourceVersion) || v.eventId!==v.sourceVersion ||
        !text(v.assignmentId) || v.eventKey!==assignmentEffectiveNoticeKey || v.templateId!==assignmentEffectiveTemplateId ||
        !text(v.operationId) || !text(v.locale,100) || !text(v.title,200) || !text(v.body,2000) ||
        !Array.isArray(v.reasons) || !['affected_worker','assignment_manager','affected_worker,assignment_manager'].includes(v.reasons.join(',')) ||
        v.policyClass!=='ACTION_REQUIRED' || v.channelDecision!=='Required' || v.deliveryId!==v.id ||
        v.deliveryStatus!=='Delivered' || !instant(v.createdAt) || (v.readAt!==null && !instant(v.readAt))) return invalid();
    return v as AssignmentEffectiveNotice;
};
export type CanonicalWorkNotice=AssignmentEffectiveNotice|StagedCommercialNotice|CommercialApprovalPromptNotice|IntegrationAlertNotice|LeaveApprovalNotice|MonthlyMarginRiskNotice|RetainerRiskNotice|PurchaseOrderRiskNotice|FixedFeeRiskNotice|MilestoneBillingNotice|InvoiceActionNotice|InvoiceExportNotice|InvoiceBatchNotice|CommercialCandidateNotice|TmBillingNotice|WorkApprovalNotification|PeriodNotice|AssignmentApprovalNotice;
export type WorkApprovalContext = ApiRequestContext & {
    mode: 'read' | 'configure' | 'reopen-policy' | 'decide' | 'inbox' | 'assignment' | 'assignment-decide' | 'leave' | 'leave-decide' | 'delegation';
    identityKey: string;
    username: string;
    accountIdentity: string;
    activeRole: string;
    actorId?: string;
    isCurrent: () => boolean;
};
const roles = ['settings.manage', 'permissions.manage', 'notifications.manage', 'approvals.view', 'employees.view'];
const identity = () => { const u = authService.getCurrentUser(); return u && JSON.stringify([u.id, u.employeeId, u.userName, u.role, u.permissionRole, u.cdId, [...getEffectivePermissions(u)].sort()]); };
export const captureWorkApprovalContext = (mode: WorkApprovalContext['mode'] = 'read', isCurrent = () => true): WorkApprovalContext | null => { const u = authService.getCurrentUser(), scope = getOrganizationScope(), p = getEffectivePermissions(u); if (!u?.id || !u.userName || !scope?.organizationId || !scope.legalEntityId || (mode !== 'inbox' && mode !== 'delegation' && !p.includes('employees.view')) || mode === 'configure' && !roles.every(k => p.includes(k)) || mode === 'reopen-policy' && (!canInspectApprovedWorkCorrection(u.role,p) || !p.includes('permissions.manage')) || mode === 'decide' && !['timesheets.approve', 'timesheets.submit', 'projects.view', 'approvals.view', 'notifications.view'].every(k => p.includes(k)) || mode === 'assignment' && !['allocations.manage','allocations.view','projects.view'].every(k=>p.includes(k)) || mode === 'assignment-decide' && !['allocations.manage','allocations.view','projects.view','approvals.view','notifications.view'].every(k=>p.includes(k)) || mode === 'leave' && !p.includes('leave.self_service') || mode === 'leave-decide' && !['leave.self_service','leave.approve','approvals.view','notifications.view'].every(k=>p.includes(k)) || mode === 'read' && !p.includes('timesheets.submit') || mode === 'delegation' && !['approvals.view','notifications.view'].every(k=>p.includes(k)) || mode === 'inbox' && !p.includes('notifications.view'))
    return null; return { mode, scope: { ...scope }, token: getToken(), identityKey: identity()!, username: u.userName, accountIdentity: u.id, activeRole: u.role, isCurrent }; };
export const isWorkApprovalContextCurrent = (c: WorkApprovalContext) => { const n = captureWorkApprovalContext(c.mode); return Boolean(c.isCurrent() && n && n.identityKey === c.identityKey && n.token === c.token && n.scope.organizationId === c.scope.organizationId && n.scope.legalEntityId === c.scope.legalEntityId); };
const owner = (c: WorkApprovalContext | null) => { if (!c || !isWorkApprovalContextCurrent(c))
    throw new ApiClientError('Work approval account, active role or scope changed. Reload explicitly.', { status: 403 }); return c; };
const invalid = (): never => { throw new ApiClientError('Work approval acknowledgement could not be confirmed. Read current history before retrying.', { status: 503 }); };
const object = (v: unknown): v is Record<string, unknown> => Boolean(v && typeof v === 'object' && !Array.isArray(v)), keys = (v: unknown, k: string[]) => approvalKeys(v, k), text = (v: unknown, max = 200) => approvalText(v, max), uuid = (v: unknown): v is string => approvalUuid(v), hash = (v: unknown): v is string => approvalHash(v), integer = (v: unknown, min = 0, max = 2147483647) => Number.isInteger(v) && Number(v) >= min && Number(v) <= max, instant = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d\d-\d\dT.*Z$/.test(v) && !Number.isNaN(Date.parse(v));
const digest = async (v: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v)))).map(n => n.toString(16).padStart(2, '0')).join('');
const canonical = (x: unknown) => JSON.stringify(x, (_k, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v);
const ownerKey = (c: WorkApprovalContext) => digest(JSON.stringify([c.username, c.accountIdentity, c.activeRole, c.scope.organizationId, c.scope.legalEntityId]));
const stages = (v: unknown): v is WorkStage[] => Array.isArray(v) && v.length >= 1 && v.length <= 10 && v.every(s => keys(s, ['userId', 'role']) && uuid(s.userId) && text(s.role, 100));
const state = (v: unknown): v is WorkStageState => object(v) && keys(v, ['status', 'sequence', 'currentStage']) && ['Pending', 'Approved', 'Rejected'].includes(String(v.status)) && integer(v.sequence, 0, 10) && (v.currentStage === null || integer(v.currentStage, 0, 9));
const sameState = (a: {
    status: string;
    sequence: number;
    currentStage: number | null;
}, b: {
    status: string;
    sequence: number;
    currentStage: number | null;
}) => a.status === b.status && a.sequence === b.sequence && a.currentStage === b.currentStage;
export const decodeWorkDecision = (v: unknown, instance?: string): WorkDecisionReceipt => { if (!object(v) || !keys(v, ['id', 'instanceId', 'sequence', 'stage', 'decision', 'actorId', 'activeRole', 'requestId', 'operationId', 'reason', 'outcome', 'createdAt',...('delegationBindingId' in v?['delegationBindingId']:[])]) || 'delegationBindingId' in v&&!uuid(v.delegationBindingId) || !uuid(v.id) || !uuid(v.instanceId) || instance !== undefined && v.instanceId !== instance || !integer(v.sequence, 1, 10) || !integer(v.stage, 0, 9) || !['Approved', 'Rejected'].includes(String(v.decision)) || !uuid(v.actorId) || !text(v.activeRole, 100) || !uuid(v.requestId) || !text(v.operationId) || !text(v.reason, 1000) || !state(v.outcome) || v.outcome.sequence !== v.sequence || !instant(v.createdAt))
    return invalid(); return v as WorkDecisionReceipt; };
const decodeWorkWithdrawal = (v:unknown):WorkApprovalWithdrawal => {
    if (!object(v) || !keys(v,['id','instanceId','actorId','activeRole','requestId','sourceToken','sequence','operationId','reason','createdAt']) ||
        !uuid(v.id) || !uuid(v.instanceId) || !uuid(v.actorId) || !uuid(v.requestId) || !hash(v.sourceToken) ||
        !text(v.activeRole,100) || !integer(v.sequence,0,9) || !text(v.operationId) || !text(v.reason,1000) || !instant(v.createdAt))
        return invalid();
    return v as unknown as WorkApprovalWithdrawal;
};
const decodeWorkReassignment=(v:unknown):WorkStageReassignment=>{
    if (!object(v) || !keys(v,['id','instanceId','stage','priorId','previousReviewerId','reviewerId','reviewerRole','actorId',
        'activeRole','reason','requestId','sourceToken','operationId','createdAt','recipientId']) ||
        !uuid(v.id) || !uuid(v.instanceId) || !integer(v.stage,0,9) || (v.priorId!==null && !uuid(v.priorId)) ||
        !uuid(v.previousReviewerId) || !uuid(v.reviewerId) || v.previousReviewerId===v.reviewerId || !text(v.reviewerRole,100) ||
        !uuid(v.actorId) || v.actorId===v.reviewerId || v.activeRole!=='Admin' || !text(v.reason,1000) ||
        !uuid(v.requestId) || !hash(v.sourceToken) || !text(v.operationId) || !instant(v.createdAt) || !uuid(v.recipientId))
        return invalid();
    return v as WorkStageReassignment;
};
export const decodeWorkApprovalInstance = (v: unknown, id?: string): WorkApprovalInstance => {
    if (!object(v) || !keys(v, ['id', 'timesheetId', 'submissionId', 'submissionSequence', 'sourceToken', 'requesterUserId', 'worker', 'createdAt', 'policy', 'state', 'transitions', 'notificationFailures', 'source',...(Object.hasOwn(v,'delegations')?['delegations']:[]),...(Object.hasOwn(v,'stageReminders')?['stageReminders']:[]),...(Object.hasOwn(v,'overdueDeliveries')?['overdueDeliveries']:[]),...(Object.hasOwn(v,'canWithdraw')?['canWithdraw']:[]),...(Object.hasOwn(v,'withdrawal')?['withdrawal']:[]),...(Object.hasOwn(v,'reassignments')?['reassignments']:[])]) || !uuid(v.id) || id !== undefined && v.id !== id || !uuid(v.timesheetId) || !text(v.submissionId) || !integer(v.submissionSequence, 1) || !hash(v.sourceToken) || !uuid(v.requesterUserId) || !object(v.worker) || !keys(v.worker, ['id', 'code', 'name']) || !text(v.worker.id) || !text(v.worker.code) || !text(v.worker.name, 2000) || !instant(v.createdAt) || !object(v.policy) || !keys(v.policy, ['id', 'sequence', 'effectiveFrom', 'stages']) || !uuid(v.policy.id) || !integer(v.policy.sequence, 1) || !validCapabilityDate(v.policy.effectiveFrom) || !stages(v.policy.stages) || !Array.isArray(v.transitions) || v.transitions.length > 10 || !object(v.state) || !Array.isArray(v.notificationFailures) || v.notificationFailures.length > 10)
        return invalid();
    if (v.stageReminders!==undefined && (!Array.isArray(v.stageReminders) ||
        v.stageReminders.some(x=>!object(x) || !keys(x,['stage','deliveredAt','readAt']) || !integer(x.stage,0,9) ||
          !instant(x.deliveredAt) || (x.readAt!==null && !instant(x.readAt))))) return invalid();
    if (v.overdueDeliveries!==undefined && (!Array.isArray(v.overdueDeliveries) || v.overdueDeliveries.length>10 ||
        v.overdueDeliveries.some(x=>!object(x) || !keys(x,['stage','dueAt','attempts','status']) || !integer(x.stage,0,9) ||
          !instant(x.dueAt) || !integer(x.attempts,0) || !['Pending','Recipient unavailable','Delivered'].includes(String(x.status))))) return invalid();
    const quantity = (q: unknown) => { try {
        return typeof q === 'string' && q.length <= 200 && canonicalHours(q) === q;
    }
    catch {
        return false;
    } };
    if (v.source !== null) {
        const s = v.source;
        if (!object(s) || !keys(s, ['weekEnding', 'totalHoursExact', 'billableHoursExact', 'currentHeaderStatus', 'isCurrentSubmission', 'entries']) || !validCapabilityDate(s.weekEnding) || !quantity(s.totalHoursExact) || !quantity(s.billableHoursExact) || !['Draft', 'Submitted', 'Approved', 'Rejected'].includes(String(s.currentHeaderStatus)) || typeof s.isCurrentSubmission !== 'boolean' || !Array.isArray(s.entries) || s.entries.length < 1 || s.entries.length > 100)
            return invalid();
        for (const e of s.entries) {
            if (!keys(e, ['id', 'date', 'workType', 'projectId', 'clientName', 'category', 'categoryCode', 'hoursExact', 'billable', 'remark', 'evidenceUrl', 'workReference']) || !uuid(e.id) || !validCapabilityDate(e.date) || !text(e.workType) || !quantity(e.hoursExact) || typeof e.billable !== 'boolean' || ['projectId', 'clientName', 'category', 'categoryCode', 'remark', 'workReference'].some(k => e[k] !== null && !text(e[k], 10000)) || !evidenceUrlIsValid(e.evidenceUrl))
                return invalid();
        }
        if (new Set(s.entries.map(e => e.id)).size !== s.entries.length || sumHours(s.entries.map(e => e.hoursExact)) !== s.totalHoursExact || sumHours(s.entries.filter(e => e.billable).map(e => e.hoursExact)) !== s.billableHoursExact)
            return invalid();
    }
    if(!validInstanceDelegations(v,v.policy.stages as WorkStage[]))return invalid();
    const row = v as unknown as WorkApprovalInstance, receipts = row.transitions.map(t => decodeWorkDecision(t, row.id));
    if (row.reassignments!==undefined && !Array.isArray(row.reassignments)) return invalid();
    const byStage = new Map<number,WorkStageReassignment>();
    for (const value of row.reassignments??[]) {
        const change=decodeWorkReassignment(value), prior=byStage.get(change.stage), initial=row.policy.stages[change.stage];
        if (!initial || change.instanceId!==row.id || change.sourceToken!==row.sourceToken || change.stage>receipts.length ||
            change.priorId!==(prior?.id??null) || change.previousReviewerId!==(prior?.reviewerId??initial.userId) ||
            change.reviewerRole!==initial.role || (prior && change.createdAt<prior.createdAt)) return invalid();
        byStage.set(change.stage,change);
    }
    try {
        const actual = approvalState(row.policy.stages, receipts);
        if (Object.hasOwn(v,'withdrawal')) {
            const w = decodeWorkWithdrawal(row.withdrawal);
            if (w.instanceId!==row.id || w.actorId!==row.requesterUserId || w.sourceToken!==row.sourceToken ||
                w.sequence!==actual.sequence || actual.status!=='Pending' || !keys(row.state,['status','sequence','currentStage']) ||
                !sameState(row.state,{status:'Cancelled',sequence:w.sequence,currentStage:null}) ||
                row.source?.isCurrentSubmission && row.source.currentHeaderStatus!=='Rejected' && row.source.currentHeaderStatus!=='Draft' ||
                Object.hasOwn(v,'canWithdraw')) return invalid();
        } else if (!state(row.state) || !sameState(actual,row.state) ||
            Object.hasOwn(v,'canWithdraw') && (row.canWithdraw!==true || actual.status!=='Pending' ||
                row.source!==null && (!row.source.isCurrentSubmission || row.source.currentHeaderStatus!=='Submitted'))) {
            return invalid();
        }
        for (const [t, i] of receipts.map((t, i) => [t, i] as const)) {
            if (!validWorkStageReceipt(row,t) || t.actorId === row.requesterUserId || !sameState(t.outcome, approvalState(row.policy.stages, receipts.slice(0, i + 1))))
                return invalid();
        }
    }
    catch {
        return invalid();
    }
    if (new Set(receipts.map(t => t.requestId)).size !== receipts.length || new Set(row.notificationFailures.map(f => f.sequence)).size !== row.notificationFailures.length || row.notificationFailures.some(f => !keys(f, ['sequence', 'code', 'createdAt']) || f.code !== 'INFORMATIONAL_NOTIFICATION_UNAVAILABLE' || !instant(f.createdAt) || !receipts.some(t => t.sequence === f.sequence && t.outcome.status === 'Approved')))
        return invalid();
    return row;
};
const policy = (v: unknown): WorkPolicy => { if (!object(v) || !keys(v, ['id', 'sequence', 'effectiveFrom', 'definition', 'actorId', 'activeRole', 'reason', 'createdAt']) || !uuid(v.id) || !integer(v.sequence, 1) || !validCapabilityDate(v.effectiveFrom) || !validWorkApprovalPolicy(v.definition) || !uuid(v.actorId) || !text(v.activeRole) || !text(v.reason, 1000) || !instant(v.createdAt))
    return invalid(); return v as WorkPolicy; };
const notification = (v: unknown): CanonicalWorkNotice => {
    if(object(v)&&(v.kind==='invoice-batch-approval'||v.kind==='invoice-reversal-review'||v.kind==='invoice-reversal-decision'))return invoiceBatchNotice(v);
    if(object(v)&&v.kind==='commercial-candidate-approval')return commercialNotice(v);
    if (object(v) && (v.kind==='budget-approval' || v.kind==='purchase-order-review' || v.kind==='contract-term-review' || v.kind==='tm-valuation-policy-review')) return stagedCommercialNotice(v);
    if (object(v) && v.kind==='leave-approval') return decodeLeaveNotice(v);
    if (object(v) && (v.kind==='assignment-approval' || v.kind==='assignment-creation-approval')) return decodeAssignmentApprovalNotice(v);
    if (object(v) && 'reminder' in v) {
        const {reminder, ...original} = v;
        if (reminder !== true || 'kind' in original || original.eventKey !== 'approval.action_required') return invalid();
        const decoded = notification(original);
        if ('kind' in decoded) return invalid();
        return {...decoded, reminder: true};
    }
    if (object(v) && v.kind === 'integration-alert') return integrationAlertNotice(v);
    if (object(v) && v.kind === 'commercial-approval-prompt') return commercialApprovalPromptNotice(v);
    if(object(v)&&v.kind==='retainer-risk')return retainerRiskNotice(v);
    if(object(v)&&v.kind==='purchase-order-risk')return purchaseOrderRiskNotice(v);
    if(object(v)&&(v.kind==='fixed-fee-risk'||v.kind==='monthly-margin-risk'))return engagementRiskNotice(v);
    if(object(v)&&v.kind==='milestone-billing-eligibility')return milestoneBillingNotice(v); if(object(v)&&v.kind==='assignment-effective')return assignmentEffectiveNotice(v); if(object(v)&&v.kind==='invoice-action')return invoiceActionNotice(v); if(object(v)&&v.kind==='invoice-export')return invoiceExportNotice(v);if(object(v)&&v.kind==='tm-billing-eligibility')return tmBillingNotice(v);
    if(object(v)&&v.kind==='work-period')return decodePeriodNotice(v); if (!object(v) || !keys(v, ['id', 'eventId', 'instanceId', 'timesheetId', 'submissionId', 'transitionSequence', 'eventKey', 'policyClass', 'templateId', 'operationId', 'locale', 'title', 'body', 'reasons', 'channelDecision', 'createdAt', 'readAt']) || !uuid(v.id) || !uuid(v.instanceId) || !uuid(v.timesheetId) || !text(v.submissionId) || !integer(v.transitionSequence, 0, 10) || (!APPROVAL_EVENT_KEYS.includes(v.eventKey as string) && v.eventKey!=='approval.overdue_or_escalated') || !uuid(v.templateId) || !text(v.operationId) || v.eventId !== approvalEventIdentity(v.instanceId, v.transitionSequence, v.eventKey, v.operationId) || !text(v.locale, 100) || !text(v.title, 1200) || !text(v.body, 12000) || !Array.isArray(v.reasons) || v.reasons.length < 1 || v.reasons.some(r => !(v.eventKey==='approval.overdue_or_escalated'?['current_stage_approver','escalation_target']:['requester','affected_worker','current_stage_approver']).includes(r)) || v.reasons.join(',') !== [...new Set(v.reasons)].sort().join(',') || !instant(v.createdAt) || v.readAt !== null && !instant(v.readAt) || (v.eventKey === 'approval.completed' ? v.policyClass !== 'INFORMATIONAL' || v.channelDecision !== 'Enabled' : v.policyClass !== (v.eventKey==='approval.overdue_or_escalated'?'CONTROL_MANDATORY':'ACTION_REQUIRED') || v.channelDecision !== 'Required'))
    return invalid(); return v as WorkApprovalNotification; };
const request = async (method: 'GET' | 'POST', tail: string, c: WorkApprovalContext | null, body?: Record<string, unknown>) => { const captured = owner(c), expected = await ownerKey(captured); owner(captured); const raw = await api.requestWithContext<unknown>(method, '/api/v1/work-approvals' + tail, body ? { ...body, expectedOwnerKey: expected } : undefined, captured); owner(captured); if (!object(raw) || raw.contractVersion !== WORK_APPROVAL_VERSION || raw.organizationId !== captured.scope.organizationId || raw.legalEntityId !== captured.scope.legalEntityId || raw.ownerKey !== expected || !uuid(raw.actorUserId) || captured.actorId !== undefined && raw.actorUserId !== captured.actorId)
    return invalid(); captured.actorId = raw.actorUserId; return raw; };
const decodeReopenPolicy = (value:unknown):WorkReopenPolicy|null => {
    if (value===null) return null;
    if (!object(value) || !keys(value,['id','sequence','enabled','reason','createdAt']) || !uuid(value.id) ||
        !integer(value.sequence,1) || typeof value.enabled!=='boolean' || !text(value.reason,1000) || !instant(value.createdAt))
        return invalid();
    return value as WorkReopenPolicy;
};
const decodeReopenReceipt = (value:unknown, instanceId:string):WorkReopenReceipt|null => {
    if (value===null) return null;
    if (!object(value) || !keys(value,['id','instanceId','policyId','actorId','activeRole','requestId','inspectionKey','reason','operationId','createdAt']) ||
        value.instanceId!==instanceId || !uuid(value.id) || !uuid(value.policyId) || !uuid(value.actorId) || !uuid(value.requestId) ||
        !hash(value.inspectionKey) || value.activeRole!=='Admin' || !text(value.reason,1000) || !text(value.operationId) || !instant(value.createdAt))
        return invalid();
    return value as WorkReopenReceipt;
};
export const workApprovals = {
    delegations:createCanonicalDelegationClient(request),
    reversalReview:reversalDecisionClient(request),
    leave:createLeaveApprovalClient(request),
    assignments:createAssignmentApprovalClient(request),
    deadlines:createPeriodNoticeClient(request),
    choices: async (afterWorker: string | null, afterUser: string | null, c: WorkApprovalContext | null) => { const ctx = owner(c); if (ctx.mode !== 'configure')
        return invalid(); const q = new URLSearchParams({ ...afterWorker ? { afterWorker } : {}, ...afterUser ? { afterUser } : {} }), r = await request('GET', '/choices?' + q, ctx); if (!Array.isArray(r.workers) || r.workers.length > 200 || !Array.isArray(r.users) || r.users.length > 200 || !validCapabilityDate(r.today))
        return invalid(); let wp = afterWorker ?? '', up = afterUser ?? ''; for (const w of r.workers) {
        if (!keys(w, ['id', 'code', 'name', 'status']) || !text(w.id) || !text(w.code) || !text(w.name, 2000) || !text(w.status) || compareCapabilityIds(w.id, wp) <= 0)
            return invalid();
        wp = w.id;
    } for (const u of r.users) {
        if (!keys(u, ['id', 'username', 'roles']) || !uuid(u.id) || !text(u.username) || !Array.isArray(u.roles) || u.roles.length > 50 || u.roles.some(k => !text(k, 100)) || u.roles.join(',') !== [...new Set(u.roles)].sort().join(',') || compareCapabilityIds(u.id, up) <= 0)
            return invalid();
        up = u.id;
    } if (r.nextWorker !== null && (r.workers.length !== 200 || r.nextWorker !== wp) || r.nextUser !== null && (r.users.length !== 200 || r.nextUser !== up))
        return invalid(); return r as unknown as {
        workers: Array<{
            id: string;
            code: string;
            name: string;
            status: string;
        }>;
        users: Array<{
            id: string;
            username: string;
            roles: string[];
        }>;
        nextWorker: string | null;
        nextUser: string | null;
        today: string;
    }; },
    policies: async (before: number | null, c: WorkApprovalContext | null) => { const ctx = owner(c); if (ctx.mode !== 'configure' || before !== null && !integer(before, 1))
        return invalid(); const r = await request('GET', '/policies' + (before ? '?before=' + before : ''), ctx); if (!Array.isArray(r.policies) || r.policies.length > 10)
        return invalid(); let seq = before ?? 2147483648; const rows = r.policies.map(v => { const p = policy(v); if (p.sequence >= seq)
        return invalid(); seq = p.sequence; return p; }); if (r.nextBefore !== null && (rows.length !== 10 || r.nextBefore !== seq))
        return invalid(); return { policies: rows, nextBefore: r.nextBefore as number | null }; },
    adopt: async (expectedLatestId: string | null, effectiveFrom: string, definition: WorkApprovalDefinition, reason: string, c: WorkApprovalContext | null) => { const ctx = owner(c); if (ctx.mode !== 'configure' || expectedLatestId !== null && !uuid(expectedLatestId) || !validCapabilityDate(effectiveFrom) || !validWorkApprovalPolicy(definition) || !text(reason.trim(), 1000))
        return invalid(); const r = await request('POST', '/policies', ctx, { expectedLatestId, effectiveFrom, definition, reason }), p = policy(r.policy); if (p.actorId !== r.actorUserId || p.activeRole !== ctx.activeRole || p.effectiveFrom !== effectiveFrom || p.reason !== reason.trim() || JSON.stringify(p.definition) !== JSON.stringify(definition)) {
        if (p.actorId !== r.actorUserId || p.activeRole !== ctx.activeRole || p.effectiveFrom !== effectiveFrom || p.reason !== reason.trim() || canonical(p.definition) !== canonical(definition))
            return invalid();
    } return p; },
    list: async (after: string | null, c: WorkApprovalContext | null, timesheetId?: string) => { const ctx = owner(c); if (after !== null && !uuid(after) || timesheetId !== undefined && !uuid(timesheetId))
        return invalid(); const q = new URLSearchParams({ ...after ? { after } : {}, ...timesheetId ? { timesheetId } : {} }), r = await request('GET', '/instances?' + q, ctx); if (!Array.isArray(r.instances) || r.instances.length > 20)
        return invalid();
        const dates = r.weekEndings;
        if (dates !== undefined && (!object(dates) || Object.keys(dates).length !== r.instances.length)) return invalid();
        let prior = after ?? '';
        const rows = r.instances.map(v => {
            const instance = decodeWorkApprovalInstance(v);
            if (compareCapabilityIds(instance.id, prior) <= 0 || timesheetId && instance.timesheetId !== timesheetId)
                return invalid();
            prior = instance.id;
            if (dates === undefined) return instance;
            const weekEnding = dates[instance.id];
            if (typeof weekEnding !== 'string' || !validCapabilityDate(weekEnding)) return invalid();
            return { ...instance, weekEnding };
        });
        if (r.nextAfter !== null && (rows.length !== 20 || r.nextAfter !== prior)) return invalid();
        return { instances: rows, nextAfter: r.nextAfter as string | null, actorUserId: r.actorUserId as string, ownerKey: r.ownerKey as string }; },
    current: async (timesheetId:string,c:WorkApprovalContext|null):Promise<WorkApprovalPage|null> => {
        const ctx = owner(c);
        if (ctx.mode!=='read' || !uuid(timesheetId)) return invalid();
        const query = new URLSearchParams({timesheetId,current:'true'});
        const r = await request('GET','/instances?'+query,ctx);
        if (!Array.isArray(r.instances) || r.instances.length>1 || r.nextAfter!==null) return invalid();
        if (!r.instances.length) return null;
        const instance = decodeWorkApprovalInstance(r.instances[0]);
        if (instance.timesheetId!==timesheetId || instance.source!==null ||
            instance.canWithdraw && instance.requesterUserId!==r.actorUserId) return invalid();
        return {instance,actorUserId:r.actorUserId as string,ownerKey:r.ownerKey as string};
    },
    instance: async (id: string, c: WorkApprovalContext | null): Promise<WorkApprovalPage> => { const ctx = owner(c); if (!uuid(id))
        return invalid(); const r = await request('GET', '/instances/' + encodeURIComponent(id), ctx); const decoded = decodeWorkApprovalInstance(r.instance, id); if (!decoded.source)
        return invalid(); return { instance: decoded, actorUserId: r.actorUserId as string, ownerKey: r.ownerKey as string }; },
    reopenPolicy: async (c:WorkApprovalContext|null) => {
        const ctx=owner(c);
        if (ctx.mode!=='reopen-policy') return invalid();
        return decodeReopenPolicy((await request('GET','/reopen-policy',ctx)).policy);
    },
    adoptReopenPolicy: async (expectedLatestId:string|null,enabled:boolean,reason:string,c:WorkApprovalContext|null) => {
        const ctx=owner(c);
        if (ctx.mode!=='reopen-policy' || (expectedLatestId!==null && !uuid(expectedLatestId)) || !text(reason.trim(),1000)) return invalid();
        const policy=decodeReopenPolicy((await request('POST','/reopen-policy',ctx,{expectedLatestId,enabled,reason:reason.trim()})).policy);
        if (!policy || policy.enabled!==enabled || policy.reason!==reason.trim() || policy.id===expectedLatestId) return invalid();
        return policy;
    },
    reopenReceipt: async (id:string,c:WorkApprovalContext|null) => {
        const ctx=owner(c);
        if (ctx.mode!=='read' || !uuid(id) || !hasApprovedWorkCorrectionInspection()) return invalid();
        return decodeReopenReceipt((await request('GET','/instances/'+id+'/reopenings',ctx)).receipt,id);
    },
    reopen: async (id:string,basis:ApprovedWorkReopenBasis,reason:string,requestId:string,c:WorkApprovalContext|null) => {
        const ctx=owner(c), {policyId,inspectionKey}=basis;
        if (ctx.mode!=='read' || !uuid(id) || !uuid(requestId) || !uuid(policyId) || !hash(inspectionKey) ||
            basis.eligibility!=='eligible' || !text(reason.trim(),1000)) return invalid();
        const result=await request('POST','/instances/'+id+'/reopenings',ctx,{policyId,inspectionKey,reason:reason.trim(),requestId});
        const receipt=decodeReopenReceipt(result.receipt,id);
        if (!receipt || receipt.policyId!==policyId || receipt.inspectionKey!==inspectionKey || receipt.requestId!==requestId ||
            receipt.actorId!==result.actorUserId || receipt.reason!==reason.trim() || typeof result.replayed!=='boolean') return invalid();
        return receipt;
    },
    inspectReassignment: async (page:WorkApprovalPage,after:string|null,c:WorkApprovalContext|null) => {
        const ctx=owner(c),v=page.instance;
        if (ctx.mode!=='read' || !hasWorkReassignmentManagement() || v.state.status!=='Pending' ||
            page.ownerKey!==await ownerKey(ctx) || (after!==null && !uuid(after))) return invalid();
        const q=after ? '?after='+encodeURIComponent(after) : '';
        const {inspection:i}=await request('GET','/instances/'+v.id+'/reassignments'+q,ctx);
        if (!object(i) || !keys(i,['instanceId','sourceToken','stage','reviewerId','reviewerRole','priorId',
            'canReassign','reviewerAvailable','candidates','nextAfter']) || i.instanceId!==v.id || i.sourceToken!==v.sourceToken ||
            i.stage!==v.state.currentStage || !uuid(i.reviewerId) || !text(i.reviewerRole,100) ||
            (i.priorId!==null && !uuid(i.priorId)) || typeof i.canReassign!=='boolean' || typeof i.reviewerAvailable!=='boolean' ||
            !Array.isArray(i.candidates) || i.candidates.length>100 || i.candidates.some(candidate=>
                !object(candidate) || !keys(candidate,['id','username']) || !uuid(candidate.id) || !text(candidate.username)) ||
            (i.nextAfter!==null && (!uuid(i.nextAfter) || i.nextAfter!==i.candidates.at(-1)?.id))) return invalid();
        return i as WorkReassignmentInspection;
    },
    reassign: async (inspection:WorkReassignmentInspection,reviewerId:string,reason:string,requestId:string,c:WorkApprovalContext|null) => {
        const ctx=owner(c);
        if (ctx.mode!=='read' || !hasWorkReassignmentManagement() || !inspection.canReassign || !uuid(reviewerId) ||
            !uuid(requestId) || !text(reason.trim(),1000)) return invalid();
        const result=await request('POST','/instances/'+inspection.instanceId+'/reassignments',ctx,{
            expectedSourceToken:inspection.sourceToken,expectedSequence:inspection.stage,expectedPriorId:inspection.priorId,
            reviewerId,reason:reason.trim(),requestId});
        const receipt=decodeWorkReassignment(result.receipt);
        if (typeof result.replayed!=='boolean' || receipt.instanceId!==inspection.instanceId || receipt.sourceToken!==inspection.sourceToken ||
            receipt.stage!==inspection.stage || receipt.priorId!==inspection.priorId || receipt.previousReviewerId!==inspection.reviewerId ||
            receipt.reviewerRole!==inspection.reviewerRole || receipt.reviewerId!==reviewerId || receipt.reason!==reason.trim() ||
            receipt.requestId!==requestId || receipt.actorId!==result.actorUserId) return invalid();
        return receipt;
    },
    correctionEvidence: async (page:WorkApprovalPage, c:WorkApprovalContext | null):Promise<ApprovedWorkCorrectionEvidence> => {
        const ctx = owner(c), {instance} = page;
        if (ctx.mode!=='read' || !hasApprovedWorkCorrectionInspection() || instance.state.status!=='Approved' ||
            page.ownerKey!==await ownerKey(ctx)) return invalid();
        const {correctionEvidence:v} = await request('GET','/instances/'+encodeURIComponent(instance.id)+'/correction-evidence',ctx);
        if (!object(v) || !keys(v,['instanceId','sourceToken','periods','retainedReferences','overlappingAggregates','policyAuthority',...(v.reopen!==undefined?['reopen']:[])]) ||
            v.instanceId!==instance.id || v.sourceToken!==instance.sourceToken ||
            !['open','closed','unverified'].includes(String(v.periods)) || !['unconfigured','configured'].includes(String(v.policyAuthority)) ||
            !Array.isArray(v.retainedReferences) || v.retainedReferences.some(key=>typeof key!=='string' || !Object.hasOwn(approvedWorkReferenceLabels,key)) ||
            !Array.isArray(v.overlappingAggregates) || v.overlappingAggregates.some(key=>typeof key!=='string' || !Object.hasOwn(approvedWorkAggregateLabels,key)))
            return invalid();
        if (v.reopen!==undefined) {
            const b=v.reopen;
            if (!object(b) || !keys(b,['policyId','eligibility','inspectionKey']) ||
                !['disabled','period','downstream','unverified','actor','eligible'].includes(String(b.eligibility)) ||
                (b.policyId!==null && !uuid(b.policyId)) ||
                (b.eligibility==='eligible' ? !uuid(b.policyId) || !hash(b.inspectionKey) : b.inspectionKey!==null) ||
                (b.policyId!==null)!==(v.policyAuthority==='configured')) return invalid();
        }
        return v as ApprovedWorkCorrectionEvidence;
    },
    decide: async (page: WorkApprovalPage, decision: 'Approved' | 'Rejected', reason: string, requestId: string, c: WorkApprovalContext | null) => { const ctx = owner(c), v = page.instance; if (ctx.mode !== 'decide' || v.state.status !== 'Pending' || !uuid(requestId) || !text(reason.trim(), 1000) || page.ownerKey !== await ownerKey(ctx))
        return invalid(); const reassigned=currentWorkReassignment(v); const r = await request('POST', '/instances/' + encodeURIComponent(v.id) + '/decisions', ctx, { expectedSourceToken: v.sourceToken, expectedSequence: v.state.sequence, ...(reassigned ? {expectedReassignmentId:reassigned.id} : {}), requestId, decision, reason }), receipt = decodeWorkDecision(r.receipt, v.id); if (typeof r.replayed !== 'boolean' || r.sourceToken !== v.sourceToken || r.actorUserId !== page.actorUserId || receipt.actorId !== page.actorUserId || receipt.activeRole !== ctx.activeRole || receipt.requestId !== requestId || receipt.decision !== decision || receipt.reason !== reason.trim() || receipt.sequence !== v.state.sequence + 1 || receipt.stage !== v.state.currentStage || !validWorkStageReceipt(v,receipt) || !sameState(receipt.outcome, approvalState(v.policy.stages, [...v.transitions, receipt])))
        return invalid(); return { receipt, replayed: r.replayed as boolean, sourceToken: r.sourceToken as string }; },
    withdraw: async (page:WorkApprovalPage,reason:string,requestId:string,c:WorkApprovalContext|null):Promise<WorkApprovalPage> => {
        const ctx = owner(c), v = page.instance;
        if (ctx.mode!=='read' || !v.canWithdraw || v.state.status!=='Pending' || v.requesterUserId!==page.actorUserId ||
            !uuid(requestId) || !text(reason.trim(),1000) || page.ownerKey!==await ownerKey(ctx)) return invalid();
        const r = await request('POST','/instances/'+encodeURIComponent(v.id)+'/withdrawals',ctx,{
            expectedSourceToken:v.sourceToken,expectedSequence:v.state.sequence,requestId,reason,
        });
        const result = decodeWorkApprovalInstance(r.instance,v.id), w=result.withdrawal;
        if (typeof r.replayed!=='boolean' || r.actorUserId!==page.actorUserId || !w || w.actorId!==page.actorUserId ||
            w.activeRole!==ctx.activeRole || w.requestId!==requestId || w.reason!==reason.trim() || w.sourceToken!==v.sourceToken ||
            w.sequence!==v.state.sequence || result.timesheetId!==v.timesheetId || result.submissionId!==v.submissionId ||
            canonical(result.transitions)!==canonical(v.transitions) || canonical(result.policy)!==canonical(v.policy) ||
            !result.source || !r.replayed && (!result.source.isCurrentSubmission || result.source.currentHeaderStatus!=='Rejected')) return invalid();
        return {instance:result,actorUserId:page.actorUserId,ownerKey:page.ownerKey};
    },
    inbox: async (after: string | null, c: WorkApprovalContext | null) => { const ctx = owner(c); if (ctx.mode !== 'inbox' || after !== null && !uuid(after))
        return invalid(); const r = await request('GET', '/inbox' + (after ? '?after=' + after : ''), ctx); if (!Array.isArray(r.notifications) || r.notifications.length > 20)
        return invalid(); let prior = after ?? ''; const rows = r.notifications.map(v => { const n = notification(v); if (compareCapabilityIds(n.id, prior) <= 0)
        return invalid(); prior = n.id; return n; }); if (r.nextAfter !== null && (rows.length !== 20 || r.nextAfter !== prior))
        return invalid(); return { notifications: rows, nextAfter: r.nextAfter as string | null }; },
    read: async (n: CanonicalWorkNotice, c: WorkApprovalContext | null) => { const ctx = owner(c); if (ctx.mode !== 'inbox')
        return invalid(); const r = await request('POST', '/inbox/' + encodeURIComponent(n.id) + '/read', ctx, {}), out = notification(r.notification); if (Object.keys(n).some(k => k !== 'readAt' && JSON.stringify((out as unknown as Record<string,unknown>)[k]) !== JSON.stringify((n as unknown as Record<string,unknown>)[k])) || out.readAt === null || n.readAt && n.readAt !== out.readAt)
        return invalid(); return out; }
};
