import { z } from 'zod';

export function permissionPreview({pool, systemRoles, getEffectivePermissionsForUser}) {
  const account = z.string().uuid();
  const query = z.object({role: z.enum(systemRoles)}).strict();
  return async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const userId = account.safeParse(req.params.userId);
    const input = query.safeParse(req.query);
    if (!userId.success || !input.success) {
      return res.status(400).json({error: 'Choose an account and an assigned role.'});
    }

    const {role} = input.data;
    const {organizationId, legalEntityId} = req.organizationScope;
    let client;
    try {
      client = await pool.connect();
      await client.query('begin isolation level repeatable read read only');
      const {rows: [target]} = await client.query(`
        select exists (
          select 1 from organization_audit_grants grant_row
          where grant_row.user_id = u.id and grant_row.organization_id = $3
        ) as organization_audit
        from users u
        join user_roles ur on ur.user_id = u.id
        join roles r on r.id = ur.role_id
        join user_organization_scopes scope on scope.user_id = u.id
        where u.id = $1 and u.status = 'Active' and r.name = $2
          and scope.organization_id = $3 and scope.legal_entity_id = $4 and scope.active
      `, [userId.data, role, organizationId, legalEntityId]);
      if (!target) {
        await client.query('rollback');
        return res.status(404).json({error: 'The account or assigned role is unavailable in this legal entity.'});
      }

      const keys = await getEffectivePermissionsForUser(client, userId.data, role);
      const permissions = keys.filter(key => key !== 'audit.organization.view' || target.organization_audit).sort();
      await client.query('commit');
      return res.json({userId: userId.data, role, organizationId, legalEntityId, permissions});
    } catch (error) {
      if (client) await client.query('rollback').catch(() => {});
      console.error('Permission preview unavailable.', error?.code ?? 'UNKNOWN');
      return res.status(503).json({error: 'Effective permissions could not be loaded.'});
    } finally {
      client?.release();
    }
  };
}
