import {z} from 'zod';
import {purchaseOrderReviewEventIdentity} from '../../../shared/work-approval.mjs';
import {fail} from './contracts.mjs';
import {purchaseOrderRelease} from './purchase-order-release.mjs';
import {registerStagedCommercialSourceReview} from './staged-commercial-source-review.mjs';

const release='commercial.purchase_orders.release';
const reason=z.string().trim().min(3).max(1000);
const proposalSchema=z.object({draftId:z.string().uuid(),expectedPolicyId:z.string().uuid(),
  contractVersionId:z.string().min(1).max(200),reason}).strict();
const keys=r=>[r.organizationScope.organizationId,r.organizationScope.legalEntityId,r.params.id];

async function readSource(c,r) {
  const {rows:[record]}=await c.query(`select po.created_by,po.contract_version_id,rel.purchase_order_id as released,
    (clock_timestamp() at time zone 'UTC')::date::text today from commercial_purchase_orders po
    left join commercial_purchase_order_releases rel on rel.purchase_order_id=po.id
    where (po.organization_id,po.legal_entity_id,po.id)=($1,$2,$3)`,keys(r));
  if (!record) fail(404,'COMMERCIAL_NOT_FOUND','The scoped purchase order was not found.');
  return record;
}

async function evidence(c,r,command,record) {
  if (record.contract_version_id!==command.contractVersionId)
    fail(409,'PURCHASE_ORDER_REVIEW_STALE','Reload the current order terms before continuing.');
  const {rows:[result]}=await c.query('select po_release_review_terms($1,$2,$3) terms',keys(r));
  if (!result.terms) fail(409,'COMMERCIAL_RELEASE_UNAVAILABLE','The order must have positive value and cover today under the active contract terms.');
  return {before:{},after:result.terms};
}

export function registerPurchaseOrderReviewRoutes(router,handle,audit) {
  registerStagedCommercialSourceReview(router,handle,audit,{
    kind:'PurchaseOrder',path:'/purchase-orders/:id/release-reviews',configure:'commercial.purchase_order_reviews.configure',
    decidePermission:release,finalPermission:release,finalAction:'release',appliedIdField:'orderId',finalSchema:z.object({reason}).strict(),
    label:'Purchase Order Review',errorPrefix:'PURCHASE_ORDER_REVIEW',eventIdentity:purchaseOrderReviewEventIdentity,
    ownerError:'PURCHASE_ORDER_OWNER_UNAVAILABLE',canFinalizeOtherProposals:true,
    readSource,canPropose:(record,userId)=>record.created_by===userId,proposalSchema,
    proposalCommand:({contractVersionId,reason})=>({contractVersionId,reason}),reason:command=>command.reason,evidence,
    join:'left join commercial_purchase_order_releases rel on rel.release_review_id=d.id',
    linkedColumns:'rel.purchase_order_id released_order_id',
    finalize:(c,r,row,input,audit)=>purchaseOrderRelease(c,r,{contractVersionId:row.after_terms.contractVersionId,
      approvalReference:row.id,reason:input.reason},audit,row.id),
  });
}
