import {shiftCapacityDate} from '../../../shared/worker-capacity.mjs';

export const unbatchedAgingLimit = 100;
export const unbatchedAgingOwner = 'Finance / billing owner';
export const unbatchedAgingAction = 'Inspect the registered item and prepare or reconcile the invoice batch.';
const dayMs = 86_400_000;
const byDueDate = (a, b) => a.eligibleOn.localeCompare(b.eligibleOn) || a.itemId.localeCompare(b.itemId);

export async function unbatchedAgingPolicy(client, maxAgeDays, after) {
  if (maxAgeDays === undefined) return null;
  const {rows: [{asOf}]} = await client.query(
    "select to_char((transaction_timestamp() at time zone 'UTC')::date,'YYYY-MM-DD') as \"asOf\"",
  );
  const [afterDate, afterItemId] = after?.split('/') ?? [];
  return {asOf, maxAgeDays, cutoff: shiftCapacityDate(asOf, -maxAgeDays), after, afterDate, afterItemId};
}

export function retainUnbatchedAgingRows(retained, items, policy) {
  for (const item of items) {
    if (item.status !== 'AVAILABLE' || !item.controlOk || item.eligibleOn >= policy.cutoff) continue;
    if (policy.afterDate && byDueDate(item, {eligibleOn: policy.afterDate, itemId: policy.afterItemId}) <= 0) continue;
    const {itemId, itemVersion, eventId, eventVersion, engagementId, eligibleOn, sourceType, currency, amount} = item;
    retained.push({itemId, itemVersion, eventId, eventVersion, engagementId, eligibleOn, sourceType, currency, amount});
  }
  retained.sort(byDueDate);
  retained.splice(unbatchedAgingLimit + 1);
}

export function combineUnbatchedAgingReports(reports) {
  const [{asOf,maxAgeDays,after}] = reports;
  const ordered = reports.flatMap(report => report.signals).sort(byDueDate);
  const signals = ordered.slice(0,unbatchedAgingLimit);
  const last = (ordered.length > unbatchedAgingLimit || reports.some(report => report.next)) ? signals.at(-1) : null;
  return {asOf,maxAgeDays,after,signals,next:last ? last.eligibleOn + '/' + last.itemId : null};
}

export function unbatchedAgingReport(policy, rows) {
  const last = rows.length > unbatchedAgingLimit ? rows[unbatchedAgingLimit - 1] : null;
  return {
    asOf: policy.asOf,
    maxAgeDays: policy.maxAgeDays,
    after: policy.after ?? null,
    next: last ? last.eligibleOn + '/' + last.itemId : null,
    signals: rows.slice(0, unbatchedAgingLimit).map(row => ({
      ...row,
      ageDays: (Date.parse(policy.asOf) - Date.parse(row.eligibleOn)) / dayMs,
      severity: 'warning',
      owner: unbatchedAgingOwner,
      reason: 'The approved register item has no current invoice batch after the allowed age.',
      action: unbatchedAgingAction,
    })),
  };
}
