import {z} from 'zod';
import {CommercialDraftError, fail} from './contracts.mjs';
import {assertCommercialAuthority} from './service.mjs';

const pageSize = 25;
const field = z.string().trim().max(200).refine(value => !value.includes('\0'));
export const draftChoiceQuery = z.object({
  kind: z.enum(['clients', 'owners']),
  q: field.optional().default(''),
  after: field.refine(Boolean).optional(),
}).strict();

// The commercial workspace exposes active names and IDs in the selected entity.
// A personnel code adds a separate workforce permission and row-scope check.
// Apply both to the search predicate as well as to the displayed result.
async function visibleCode(client, req, params, buildEmployeeScopeWhere) {
  try {
    await assertCommercialAuthority(client, req, 'employees.view');
  } catch (error) {
    if (error instanceof CommercialDraftError && error.code === 'COMMERCIAL_PERMISSION_DENIED') return 'null::text';
    throw error;
  }
  const visible = buildEmployeeScopeWhere(req, params, 'e');
  return `case when (${visible}) then e.employee_id end`;
}

export async function draftChoices(client, req, {kind, q, after}, buildEmployeeScopeWhere) {
  await assertCommercialAuthority(client, req, 'commercial.contracts.manage');
  const {organizationId, legalEntityId} = req.organizationScope;
  const params = [organizationId, legalEntityId, q, after ?? null];
  const owners = kind === 'owners';
  const code = owners ? await visibleCode(client, req, params, buildEmployeeScopeWhere) : 'null::text';
  // Resolve the cursor inside the same authorized, filtered set. Never use a
  // foreign or inactive record as an ordering anchor. Search terms are literal.
  const {rows} = await client.query(`
    with choices as (
      select e.id, e.name, ${code} as code
      from ${owners ? 'employees' : 'clients'} e
      where e.organization_id=$1 and e.legal_entity_id=$2 and e.status='Active'
    ), matches as (
      select * from choices where $3='' or strpos(lower(name),lower($3))>0
        or strpos(lower(code),lower($3))>0
    )
    select id,name,code from matches
    where $4::text is null or (name,id) > (select name,id from matches where id=$4)
    order by name,id limit ${pageSize + 1}`, params);
  if (after && !rows.length) fail(409,'COMMERCIAL_CHOICE_PAGE_CHANGED','Refresh the search to see current choices.');
  const items = rows.slice(0, pageSize);
  return {kind, items, next: rows.length > pageSize ? items.at(-1).id : null};
}
