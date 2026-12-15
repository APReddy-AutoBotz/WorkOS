import {createHash} from 'node:crypto';
import {z} from 'zod';

const review = z.object({
  expectedVersion: z.string().regex(/^[a-f0-9]{64}$/),
  name: z.string().min(1),
  detail: z.string().min(1).optional(),
}).strict();

const detailOf = (kind, row) => kind === 'owners' ? row.region : kind === 'roles' ? row.department : undefined;

// The PostgreSQL row version detects intervening edits, including a change back
// to the same display values. This is a short-lived comparison, never authority.
function version(kind, row, revision) {
  return createHash('sha256').update(JSON.stringify([
    kind, row.id, row.name, detailOf(kind, row), row.active, revision,
  ])).digest('hex');
}

export const catalogList = (req, kind) => rows => rows.map(({review_revision, ...row}) => {
  if (req.apiVersion !== 'v1') return row;
  const visible = kind === 'owners' ? {region: row.region} : kind === 'roles'
    ? {department: row.department, active: row.active}
    : {catalog_type: row.catalog_type, active: row.active};
  return {id: row.id, name: row.name, ...visible, removalVersion: version(kind, row, review_revision)};
});

// Both adapters use the same row lock, dependency checks, audit and mutation.
// Keep the transaction metadata out of the prior record and the audit ledger.
export async function lockCatalogRemoval(client, req, res, kind) {
  const owner = kind === 'owners';
  const role = kind === 'roles';
  const expected = req.apiVersion === 'v1' ? review.safeParse(req.body) : null;
  if (expected && !expected.success) {
    await client.query('rollback');
    res.status(400).json({code: 'CATALOG_REVIEW_REQUIRED', error: 'Review the record before removal.'});
    return null;
  }
  const sql = owner ? 'select *, xmin::text as review_revision from country_directors where id = $1 for update'
    : role ? 'select *, xmin::text as review_revision from role_definitions where id = $1 for update'
    : 'select *, xmin::text as review_revision from catalog_items where id = $1 and catalog_type = $2 for update';
  const [record] = (await client.query(sql, owner || role ? [req.params.id] : [req.params.id, kind])).rows;
  if (!record) {
    await client.query('rollback');
    res.status(404).json({error: owner ? 'Country Director not found' : role ? 'Role definition not found' : 'Catalog item not found'});
    return null;
  }
  const {review_revision, ...row} = record;
  if (expected && ((!owner && row.active !== true) || expected.data.name !== row.name ||
    expected.data.detail !== detailOf(kind, row) || expected.data.expectedVersion !== version(kind, row, review_revision))) {
    await client.query('rollback');
    res.status(409).json({code: 'CATALOG_REVIEW_STALE', error: 'The record changed. Review the current list.'});
    return null;
  }
  return row;
}
