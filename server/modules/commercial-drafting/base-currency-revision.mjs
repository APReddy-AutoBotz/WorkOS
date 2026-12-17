import {z} from 'zod';

const id=z.string().uuid();
export const baseCurrencyRevisionQuery=z.object({revision:z.coerce.number().int().min(1).max(2147483647).optional()}).strict();
export const baseCurrencyRevisionCommand=z.object({
  rateId:id,previousId:id.nullable(),requestId:id,precision:z.number().int().min(0).max(4),
  rounding:z.enum(['HALF_UP','HALF_EVEN','DOWN']),reason:z.string().trim().min(3).max(1000),
}).strict();

export const isBaseCurrencyReplay=(row,input,activeRole)=>
  row.activeRole===activeRole && row.previousId===input.previousId && row.rateId===input.rateId &&
  row.precision===input.precision && row.rounding===input.rounding && row.reason===input.reason;
