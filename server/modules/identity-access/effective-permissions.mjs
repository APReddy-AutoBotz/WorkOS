// Read each decision from one PostgreSQL statement snapshot. Never cache it across
// requests or take the query off the caller's transaction client.
const permissionInputs = `
  select count(*) > 0 as configured,
         coalesce(array_agg(permission_key) filter (where enabled), '{}'::text[]) as role_keys,
         array(select permission_key from user_permission_grants where user_id = $2) as account_keys`;
const roleFilter = ' from role_permissions where role_name = $1';
const currentPermissions = permissionInputs + `,
         exists(select 1 from organization_audit_grants where user_id = $2) as audit_reader` + roleFilter;
const beforeOrganizationAudit = permissionInputs + roleFilter;

async function readInputs(client, params) {
  try {
    return (await client.query(currentPermissions, params)).rows[0];
  } catch (error) {
    if (error?.code !== '42P01') throw error;
    // An installation before the audit table can still have explicit role denials.
    // Resolve those and the individual grants before considering legacy defaults.
    try {
      return (await client.query(beforeOrganizationAudit, params)).rows[0];
    } catch (legacyError) {
      if (legacyError?.code !== '42P01') throw legacyError;
      return {configured: false, account_keys: []};
    }
  }
}

export const createEffectivePermissionReader = (defaultsForRole, organizationAuditKey) =>
  async (client, userId, activeRole) => {
    const row = await readInputs(client, [activeRole, userId]);
    // An explicitly configured role with every key disabled has no role permissions.
    const roleKeys = row.configured ? row.role_keys : defaultsForRole(activeRole);
    const keys = new Set([...roleKeys, ...row.account_keys]);
    if (row.audit_reader) keys.add(organizationAuditKey);
    if (activeRole !== 'Admin') keys.delete('permissions.manage');
    return [...keys];
  };
