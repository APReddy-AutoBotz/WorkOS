import * as z from 'zod';

const namedRecipient=z.object({userId:z.string().uuid().toLowerCase(),role:z.string().trim().min(1).max(100)}).strict();
const locale=z.string().min(2).max(64).refine(value=>{
  try {return Intl.getCanonicalLocales(value)[0]===value;} catch {return false;}
});
export const riskPolicyCommand=z.object({
  expectedVersion:z.number().int().nonnegative(),effectiveFrom:z.string().date(),
  manager:namedRecipient,finance:namedRecipient,locale,title:z.string().trim().min(1).max(200),
  body:z.string().trim().min(1).max(2000),reason:z.string().trim().min(3).max(1000)
}).strict();

// Only normalize input. An altered response must not become a match after trimming.
const retainedText = max => z.string().min(1).max(max).refine(value => value === value.trim());
const recipient = z.object({userId:z.string().uuid(), role:retainedText(100)}).strict();
export const publishedRiskPolicy = z.object({
  id:z.string().uuid(), version:z.number().int().positive(), effectiveFrom:z.string().date(),
  manager:recipient, finance:recipient, locale, title:retainedText(200), body:retainedText(2000)
}).strict();

// A matching read describes current public settings. Only the server retains the author and reason.
export function matchesRiskPolicy(latest, command) {
  return !!latest && latest.version === command.expectedVersion + 1 &&
    ['effectiveFrom', 'locale', 'title', 'body'].every(key => latest[key] === command[key]) &&
    ['manager', 'finance'].every(key => latest[key].userId === command[key].userId &&
      latest[key].role === command[key].role);
}
