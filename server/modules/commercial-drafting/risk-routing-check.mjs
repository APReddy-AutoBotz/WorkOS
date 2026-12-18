import {z} from 'zod';

const id = z.string().min(1).max(256).refine(value => value.trim() === value && !/[\u0000-\u001f]/.test(value));
const scope = z.object({
  organizationId: id,
  legalEntityId: id,
}).strict();
const inventory = scope.extend({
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

// Every stored source in the entity belongs in the preflight, including
// versions without usage, without a current policy or without queued alerts.
const sourceTables = {
  fixedFee: ['commercial_engagements', "model='fixed_fee'"],
  serviceMargin: ['commercial_engagements', "model='managed_service'"],
  purchaseOrder: ['commercial_purchase_orders', 'true'],
  retainer: ['commercial_contract_versions', "model='retainer'"],
};

// sourceId is a fixed SQL expression, never the operator's input.
function resolveDuties(kind, sourceId) {
  const [table, key, resolver] = routes[kind];
  return `
  with policy as (
    select manager_id, manager_role, finance_id, finance_role
    from public.${table}
    where organization_id=$1 and legal_entity_id=$2 and ${key}=${sourceId}
      and effective_from <= (now() at time zone 'UTC')::date
    order by version desc limit 1
  )
  select (
    select count(distinct r.reason) = 3
    from public.${resolver}$1,$2,${sourceId},p.manager_id,p.manager_role,p.finance_id,p.finance_role) r
    where r.user_id is not null and r.reason in
      ('engagement_owner','commercial_manager','finance_billing_owner')
  ) as resolved
  from policy p`;
}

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
    const {rows} = await client.query(resolveDuties(kind, '$3'), [organizationId, legalEntityId, sourceId]);
    // One account can hold several reasons. Count duties, not distinct people.
    const status = !rows.length ? 'POLICY_UNAVAILABLE'
      : rows[0].resolved === true ? 'RESOLVED' : 'RECIPIENTS_UNAVAILABLE';
    checks.push({position:checks.length + 1, kind, status});
  }
  return {sampledAt, checks, allListedResolved:checks.every(row => row.status === 'RESOLVED')};
}

// The source table drives this query. Starting from policies would lose
// exactly the unconfigured records the operator needs to count.
export async function checkCommercialCoverage(client, input) {
  const {organizationId, legalEntityId} = scope.parse(input);
  // Fail if row-level security would silently filter the operator's snapshot.
  await client.query('set local row_security = off');
  const {rows:[{sampledAt}]} = await client.query('select now() as "sampledAt"');
  const counts = {};
  for (const [kind, [table, condition]] of Object.entries(sourceTables)) {
    const {rows:[summary]} = await client.query(`
      with outcomes as materialized (
        select policy.resolved
        from public.${table} source
        left join lateral (${resolveDuties(kind, 'source.id')}) policy on true
        where source.organization_id=$1 and source.legal_entity_id=$2 and ${condition}
      )
      select count(*)::int as total,
        count(*) filter (where resolved is true)::int as resolved,
        count(*) filter (where resolved is null)::int as "missingPolicy",
        count(*) filter (where resolved is false)::int as "unavailableRecipients"
      from outcomes`, [organizationId, legalEntityId]);
    counts[kind] = summary;
  }
  const rows = Object.values(counts);
  const complete = rows.some(row => row.total > 0) && rows.every(row => row.total === row.resolved);
  return {sampledAt, counts, complete};
}
