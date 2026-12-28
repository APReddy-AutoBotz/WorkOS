import * as z from 'zod';
import {scheduledPolicy} from '../../shared/service-valuation-policy.mjs';
import {canonicalHours,decimalQuantity} from '../../shared/work-hours.mjs';

const uuid=z.string().uuid();
const price=z.string().regex(/^(?:0|[1-9]\d{0,13})(?:\.\d{1,4})?$/);
const scope={
  engagementId:z.string().min(1),versionId:z.string().min(1),reviewId:uuid,currency:z.string().regex(/^[A-Z]{3}$/),
};
const units=z.object({
  ...scope,evidenceId:uuid,serviceDate:z.string().date(),unitPrice:price,
  quantity:z.string().regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,4})?$/).refine(value=>/[1-9]/.test(value)),
}).strict();
const period=z.object({...scope,endsOn:z.string().date(),sourceAmount:price}).strict();
export const valuationSource=z.union([units,period]);
export type ValuationSource=z.infer<typeof valuationSource>;
export type ValuationPolicy=z.infer<typeof scheduledPolicy>;
const fields={id:uuid,policyId:uuid,amount:z.string().regex(/^(?:0|[1-9]\d{0,25})(?:\.\d{1,4})?$/)};
const receipt=z.union([units.extend(fields),period.extend(fields)]);
type Receipt=z.infer<typeof receipt>;
const view=z.object({policy:scheduledPolicy.nullable(),valuation:receipt.nullable()}).strict();

export function appliesTo(source:ValuationSource,policy:ValuationPolicy) {
  return policy.engagementId===source.engagementId &&
    policy.effectiveFrom<=('serviceDate' in source?source.serviceDate:source.endsOn);
}

export function canRecordValue(source:ValuationSource,policy:ValuationPolicy) {
  return appliesTo(source,policy) && policy.profile===('evidenceId' in source?'accepted_unit':'approved_period');
}

// Check only the server's returned amount. Never send this comparison as a financial input.
function consistent(source:ValuationSource,policy:ValuationPolicy,result:Receipt) {
  if (!canRecordValue(source,policy) || result.policyId!==policy.id || policy.precision===null ||
      source.reviewId!==result.reviewId || source.engagementId!==result.engagementId ||
      source.versionId!==result.versionId || source.currency!==result.currency) return false;
  if ('evidenceId' in source) {
    if (!('evidenceId' in result) || source.evidenceId!==result.evidenceId || source.serviceDate!==result.serviceDate ||
        canonicalHours(source.quantity)!==canonicalHours(result.quantity) ||
        canonicalHours(source.unitPrice)!==canonicalHours(result.unitPrice)) return false;
  } else if (!('endsOn' in result) || source.endsOn!==result.endsOn ||
      canonicalHours(source.sourceAmount)!==canonicalHours(result.sourceAmount)) return false;

  const a=decimalQuantity('quantity' in source?source.quantity:source.sourceAmount);
  const b=decimalQuantity('unitPrice' in source?source.unitPrice:'1');
  const divisor=10n**BigInt(a.scale+b.scale);
  const scaled=a.units*b.units*10n**BigInt(policy.precision);
  const [whole,fraction='']=result.amount.split('.');
  return fraction.length===policy.precision && BigInt(whole+fraction)===(scaled+divisor/2n)/divisor;
}

export function inspectValuation(source:ValuationSource,value:unknown) {
  const parsed=view.safeParse(value);
  if (!parsed.success) return null;
  const {policy,valuation}=parsed.data;
  if (policy && !appliesTo(source,policy)) return null;
  if (valuation && (!policy || !consistent(source,policy,valuation))) return null;
  return parsed.data;
}

export function recordedValuation(source:ValuationSource,policy:ValuationPolicy,value:unknown) {
  const result=receipt.safeParse(value);
  return result.success && consistent(source,policy,result.data)?result.data:null;
}
