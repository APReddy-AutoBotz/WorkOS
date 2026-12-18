import {z} from 'zod';

const id = z.string().min(1).max(256).refine(value => value.trim() === value && !/[\u0000-\u001f]/.test(value));
const inventory = z.object({
  organizationId: id,
  legalEntityId: id,
  sources: z.array(z.object({
    kind: z.enum(['fixedFee', 'serviceMargin', 'purchaseOrder', 'retainer']),
    sourceId: id,
  }).strict()).min(1).max(100),
}).strict();

// Only the identifiers below enter the SQL text. Bind the operator's scope and
// source as data. Use the same effective policy and recipient functions as dispatch.
const routes = {
  fixedFee: ['fixed_fee_risk_notice_policies', 'engagement_id', 'fixed_fee_risk_recipients('],
  serviceMargin: ['fixed_fee_risk_notice_policies', 'engagement_id', "engagement_risk_recipients('managed_service',"],
  purchaseOrder: ['po_risk_notice_policies', 'purchase_order_id', 'po_risk_recipients('],
  retainer: ['retainer_risk_notice_policies', 'version_id', 'retainer_risk_recipients('],
};

export async function readRoutingInventory(input) {
  if (input.isTTY) throw new Error('Supply the inventory on stdin');
  const bytes = [];
  let size = 0;
  for await (const chunk of input) {
    size += chunk.length;
    if (size > 65536) throw new Error('Inventory too large');
    bytes.push(chunk);
  }
  return JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(Buffer.concat(bytes)));
}

// Run inside a single read-only, repeatable-read transaction. No event creation,
// recipient IDs, user-provided text, or financial values cross this boundary.
export async function checkCommercialRouting(client, input) {
  const {organizationId, legalEntityId, sources} = inventory.parse(input);
  const keys = new Set(sources.map(s => JSON.stringify([s.kind, s.sourceId])));
  if (keys.size !== sources.length) throw new Error('Duplicate source');
  const {rows:[{sampledAt}]} = await client.query('select now() as "sampledAt"');
  const checks = [];
  for (const {kind, sourceId} of sources) {
    const [table, key, resolver] = routes[kind];
    const {rows} = await client.query(`
      with policy as (
        select manager_id, manager_role, finance_id, finance_role
        from public.${table}
        where organization_id=$1 and legal_entity_id=$2 and ${key}=$3
          and effective_from <= (now() at time zone 'UTC')::date
        order by version desc limit 1
      )
      select (
        select count(distinct r.reason) = 3
        from public.${resolver}$1,$2,$3,p.manager_id,p.manager_role,p.finance_id,p.finance_role) r
        where r.user_id is not null and r.reason in
          ('engagement_owner','commercial_manager','finance_billing_owner')
      ) as resolved
      from policy p`, [organizationId, legalEntityId, sourceId]);
    // One account can hold several reasons. Count duties, not distinct people.
    const status = !rows.length ? 'POLICY_UNAVAILABLE'
      : rows[0].resolved === true ? 'RESOLVED' : 'RECIPIENTS_UNAVAILABLE';
    checks.push({position:checks.length + 1, kind, status});
  }
  return {sampledAt, checks, allListedResolved:checks.every(row => row.status === 'RESOLVED')};
}
