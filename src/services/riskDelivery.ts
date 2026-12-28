import * as z from 'zod';

const failure = z.enum(['POLICY_UNAVAILABLE','RECIPIENTS_UNAVAILABLE','DELIVERY_UNAVAILABLE']).nullable();
const instant = z.string().datetime({offset:true}).refine(value=>Number.isFinite(Date.parse(value)));
const scanFailure = z.literal('EVALUATION_UNAVAILABLE').nullable();
const attempt = z.object({attempt:z.number().int().positive(), at:instant, failure}).strict();
const dispatch = z.object({
  attempts:z.number().int().nonnegative(), deliveredAt:instant.nullable(), failure,
  nextAttempt:instant.nullable(), history:z.array(attempt).max(5),
}).strict();
export type RiskDelivery = z.infer<typeof dispatch>;

function consistent(row: RiskDelivery, legacy = false) {
  const delivered = row.deliveredAt !== null;
  if (delivered === (row.nextAttempt !== null)) return false;
  if (row.attempts === 0) return !delivered && row.failure === null && row.history.length === 0;
  if (delivered !== (row.failure === null)) return false;
  // Fixed-fee dispatches predate the attempt log (migration 109). Only an older suffix can be absent.
  if (!legacy && row.history.length !== Math.min(5,row.attempts)) return false;
  return row.history.every((item,index) => item.attempt === row.attempts-index &&
    (index === 0 ? item.failure === row.failure : item.failure !== null));
}

function unique<T>(rows: T[], key: (row: T) => string) {
  return new Set(rows.map(key)).size === rows.length;
}

const engagementAlert = dispatch.extend({
  sourceAmendmentId:z.string().min(1).refine(value=>!!value.trim()), through:z.string().date(),
});
const budget = engagementAlert.extend({metric:z.enum(['effort','laborCost'])}).refine(row=>consistent(row,true));
const margin = engagementAlert.extend({metric:z.literal('margin'),marginVersionId:z.string().uuid()})
  .refine(row=>consistent(row));

export function engagementDeliveries(id:string, monthly:boolean) {
  const engagementId = z.literal(id);
  return monthly ? z.object({
    engagementId, scan:z.null(),
    events:z.array(margin).max(20).refine(rows=>unique(rows,row=>row.marginVersionId)),
  }).strict() : z.object({
    engagementId, scan:z.object({scanDate:z.string().date(),scanFailure}).strict().nullable(),
    events:z.array(budget).max(20).refine(rows=>unique(rows,row=>row.metric+row.sourceAmendmentId)),
  }).strict();
}

const retainer = dispatch.extend({
  id:z.string().uuid(), kind:z.enum(['expiry','overconsumption']), startsOn:z.string().date(), endsOn:z.string().date(),
}).refine(row=>consistent(row) && row.startsOn <= row.endsOn);
const order = dispatch.extend({
  id:z.string().uuid(), kind:z.enum(['expiry','exhaustion','threshold']),
  basis:z.enum(['expiry_date','opening_balance','commitment']), riskDate:z.string().date(),
}).refine(row=>consistent(row) && (row.kind === 'expiry') === (row.basis === 'expiry_date'));

export const retainerDeliveries = (id:string) => z.object({
  versionId:z.literal(id), scanFailure,
  events:z.array(retainer).max(20).refine(rows=>unique(rows,row=>row.id)),
}).strict();
export const orderDeliveries = (id:string) => z.object({
  orderId:z.literal(id),
  events:z.array(order).max(20).refine(rows=>unique(rows,row=>row.id)),
}).strict();
