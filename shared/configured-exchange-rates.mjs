import * as z from 'zod';

export const currency = z.string().regex(/^[A-Z]{3}$/);
const rateOn = z.string().date();
export const selection = z.object({fromCurrency:currency, rateOn}).strict();
export const revision = selection.extend({
  expectedId:z.string().uuid().nullable(),
  expectedBaseCurrency:currency.optional(),
  requestId:z.string().uuid(),
  rate:z.string().regex(/^(?:0|[1-9]\d{0,9})(?:\.\d{1,12})?$/).refine(value => /[1-9]/.test(value)),
  sourceReference:z.string().trim().min(1).max(200),
  reason:z.string().trim().min(3).max(1000),
});
export const preview = selection.extend({
  expectedId:z.string().uuid(),
  amount:z.string().regex(/^-?(?:0|[1-9]\d{0,15})(?:\.\d{1,4})?$/),
  precision:z.number().int().min(0).max(4),
  rounding:z.enum(['HALF_UP','HALF_EVEN','DOWN']),
});
