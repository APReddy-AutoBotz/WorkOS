import * as z from 'zod';
import {api} from './apiClient';
import {assertCommercialDraftingContext,type CommercialDraftingContext} from './commercialDrafting';
import {commercialReviewNextBefore,commercialReviewPageQuery,commercialStageDeadline} from './commercialReviewTiming';

export const commercialApprovalSourceKinds=['EngagementBudget','ProjectBudget','PurchaseOrder','ContractTerms','TmValuationPolicy'] as const;
export type CommercialApprovalSourceKind=typeof commercialApprovalSourceKinds[number];

const textId=z.string().trim().min(1).max(200);
const uuid=z.string().uuid(), timestamp=z.string().datetime({offset:true});
const source=z.object({kind:z.enum(commercialApprovalSourceKinds),id:textId}).strict();
const history=z.object({
  sequence:z.number().int().min(0).max(10),outcome:z.enum(['Submitted','Approved','Rejected']),
  actorId:uuid,activeRole:z.string().min(1),operationId:z.string().min(1),reason:z.string(),createdAt:timestamp,
  delegationBindingId:uuid.nullable(),
}).strict();
const retirement=z.object({
  id:uuid,actorId:uuid,activeRole:z.string().min(1),reason:z.string(),createdAt:timestamp,
}).strict();
const record=z.object({
  id:uuid,source,policyId:uuid,status:z.enum(['Draft','Pending','Approved','Rejected','Cancelled']),
  disposition:z.enum(['Applied','Withdrawn','Superseded']).nullable(),
  currentStage:z.number().int().min(0).max(9).nullable(),stageCount:z.number().int().min(1).max(10),createdAt:timestamp,
  stageDeadline:commercialStageDeadline.unwrap().nullable(),applicationId:textId.nullable(),retirement:retirement.nullable(),
  history:z.array(history).max(11),
}).strict().refine(row=>{
  const entries=row.history;
  if (entries.some((entry,index)=>entry.sequence!==index || (index===0)!==(entry.outcome==='Submitted') ||
      index>0 && index<entries.length-1 && entry.outcome!=='Approved')) return false;
  const steps=entries.length-1;
  if (steps>row.stageCount) return false;
  const state=steps<0?'Draft':entries.at(-1)?.outcome==='Rejected'?'Rejected':steps===row.stageCount?'Approved':'Pending';
  const disposition=row.disposition;
  if (row.status!==(disposition==='Withdrawn'||disposition==='Superseded'?'Cancelled':state) ||
      (row.applicationId!==null)!==(disposition==='Applied') || (row.retirement!==null)!==(row.status==='Cancelled'))
    return false;
  if (disposition==='Withdrawn' && state!=='Pending' || (disposition==='Applied'||disposition==='Superseded') && state!=='Approved')
    return false;
  if (row.currentStage!==(row.status==='Pending'?steps:null)) return false;
  return !row.stageDeadline || row.currentStage===row.stageDeadline.stage;
});
const response=z.object({
  contractVersion:z.literal('commercial-approval-records/1'),organizationId:textId,legalEntityId:textId,
  source,records:z.array(record).max(20),nextBefore:commercialReviewNextBefore,
}).strict();
export type CommercialApprovalRecord=z.infer<typeof record>;

function recordPath(kind:CommercialApprovalSourceKind,id:string) {
  switch (kind) {
    case 'EngagementBudget': return '/api/v1/commercial-drafting/amendments/Engagement/'+id+'/budget-approvals';
    case 'ProjectBudget': return '/api/v1/commercial-drafting/amendments/Project/'+id+'/budget-approvals';
    case 'PurchaseOrder': return '/api/v1/commercial-drafting/purchase-orders/'+id+'/release-reviews';
    case 'ContractTerms': return '/api/v1/commercial-drafting/contracts/'+id+'/term-reviews';
    case 'TmValuationPolicy': return '/api/v1/governed-tm-valuations/engagements/'+id+'/valuation-policy-reviews';
  }
}

export async function readCommercialApprovalRecords(
  kind:CommercialApprovalSourceKind,reference:string,context:CommercialDraftingContext|null,before?:string,
) {
  const owner=assertCommercialDraftingContext(context,false);
  const selection=source.parse({kind,id:reference});
  const path=recordPath(kind,encodeURIComponent(selection.id))+'/approval-records';
  const value=await api.requestWithContext<unknown>('GET',path+commercialReviewPageQuery({before}),undefined,owner.request);
  assertCommercialDraftingContext(owner,false);
  const result=response.parse(value);
  const {organizationId,legalEntityId}=owner.request.scope;
  const matches=(item:typeof selection)=>item.kind===kind && item.id===selection.id;
  if (result.organizationId!==organizationId || result.legalEntityId!==legalEntityId || !matches(result.source) ||
      result.records.some(row=>!matches(row.source)) || new Set(result.records.map(row=>row.id)).size!==result.records.length ||
      result.nextBefore && (result.records.length!==20 || !result.nextBefore.endsWith('~'+result.records.at(-1)?.id)))
    throw new Error('The approval record response could not be verified.');
  return result;
}
