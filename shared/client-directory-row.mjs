const timestamp = value => value instanceof Date ? value.toISOString() : String(value);

export const normalizeClientDirectoryRow = row => ({
  id: String(row.id),
  name: String(row.name),
  industry: String(row.industry ?? 'Unclassified'),
  accountOwnerId: row.account_owner_id ? String(row.account_owner_id) : undefined,
  countryDirectorIds: Array.isArray(row.country_director_ids) ? row.country_director_ids : [],
  status: row.status,
  createdAt: timestamp(row.created_at),
  updatedAt: timestamp(row.updated_at),
});
