import * as z from 'zod';
import {currency, preview, revision} from '../../shared/configured-exchange-rates.mjs';
import {decimalQuantity} from '../../shared/work-hours.mjs';
import type {OrganizationScope} from './apiClient';

export const rateChange=revision.extend({expectedBaseCurrency:currency});
export const conversion=preview;
export type RateChange=z.infer<typeof rateChange>;
const version=z.object({
  id:z.string().uuid(),revision:z.number().int().positive().max(2147483647),
  fromCurrency:currency,toCurrency:currency,rateOn:z.string().date(),
  rate:revision.shape.rate,createdAt:z.string().datetime({offset:true}),
  sourceReference:z.string().min(1).max(200),reason:z.string().min(3).max(1000),
}).strict().refine(row=>row.fromCurrency!==row.toCurrency &&
  row.sourceReference.trim()===row.sourceReference && row.reason.trim()===row.reason);
const history=z.object({
  organizationId:z.string().min(1),legalEntityId:z.string().min(1),
  fromCurrency:currency,rateOn:z.string().date(),baseCurrency:currency,versions:z.array(version).max(50),
}).strict();
export type RateSelection=z.infer<typeof history>;
export type RateVersion=z.infer<typeof version>;

export function inspectRates(value:unknown,scope:OrganizationScope,fromCurrency:string,rateOn:string) {
  const row=history.parse(value);
  const latest=row.versions[0]?.revision??0;
  if (row.organizationId!==scope.organizationId || row.legalEntityId!==scope.legalEntityId ||
      row.fromCurrency!==fromCurrency || row.rateOn!==rateOn ||
      row.versions.length!==Math.min(latest,50) || new Set(row.versions.map(item=>item.id)).size!==row.versions.length ||
      row.versions.some((item,index)=>item.fromCurrency!==fromCurrency || item.rateOn!==rateOn ||
        item.revision!==latest-index)) throw new Error('Inconsistent rate history');
  // Historical revisions can reference a previous base currency. Only current pairs can be previewed.
  return row;
}

export function matchesRateChange(rate:RateVersion|undefined,change:RateChange,nextRevision:number) {
  return !!rate && rate.revision===nextRevision && rate.id!==change.expectedId &&
    rate.fromCurrency===change.fromCurrency && rate.toCurrency===change.expectedBaseCurrency &&
    rate.rateOn===change.rateOn && rate.rate===change.rate &&
    rate.sourceReference===change.sourceReference && rate.reason===change.reason;
}

export function rateReceipt(value:unknown,change:RateChange,nextRevision:number) {
  const {rate}=z.object({rate:version}).strict().parse(value);
  if (!matchesRateChange(rate,change,nextRevision)) throw new Error('Unverified rate revision');
  return rate;
}

const result=z.object({
  rate:version,amount:preview.shape.amount,convertedAmount:z.string().regex(/^-?(0|[1-9]\d{0,26})(\.\d{1,4})?$/),
  precision:preview.shape.precision,rounding:preview.shape.rounding,
}).strict();
export type RatePreview=z.infer<typeof result>;

// Verify the returned decimal text only. No converted amount is submitted or persisted by the browser.
export function checkPreview(value:unknown,command:z.infer<typeof preview>,selected:RateVersion) {
  const row=result.parse(value);
  if (row.amount!==command.amount || row.rounding!==command.rounding || row.precision!==command.precision ||
      command.expectedId!==selected.id || command.fromCurrency!==selected.fromCurrency || command.rateOn!==selected.rateOn ||
      (Object.keys(selected) as (keyof RateVersion)[]).some(key=>selected[key]!==row.rate[key]))
    throw new Error('Conversion inputs differ');
  const amount=decimalQuantity(row.amount.replace(/^-/,''));
  const rate=decimalQuantity(selected.rate);
  const dividend=amount.units*rate.units*10n**BigInt(row.precision);
  const divisor=10n**BigInt(amount.scale+rate.scale);
  const twice=2n*(dividend%divisor);
  let rounded=dividend/divisor;
  if (row.rounding!=='DOWN' && (twice>divisor || (twice===divisor &&
      (row.rounding==='HALF_UP' || rounded%2n===1n)))) rounded++;
  if (row.amount.startsWith('-')) rounded=-rounded;
  if ((row.convertedAmount.split('.')[1]?.length??0)!==row.precision ||
      row.convertedAmount.startsWith('-')!==(rounded<0n) || BigInt(row.convertedAmount.replace('.',''))!==rounded)
    throw new Error('Conversion amount differs');
  return row;
}
