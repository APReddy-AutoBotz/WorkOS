import {Router} from 'express';
import {z} from 'zod';
import {workspaceSearchSql} from './search.mjs';

const input = z.object({q: z.string().trim().min(1).max(120)}).strict();

export function createWorkspaceSearchRouter({pool, requireDatabase, requireAuth, getEffectivePermissionsForUser}) {
  const router = Router();
  router.get('/', requireDatabase, requireAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const parsed = input.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({error: 'Enter a search term of 1 to 120 characters.'});
    const {organizationId, legalEntityId} = req.organizationScope;
    const {sub, activeRole, employeeRecordId, employeeId, countryDirectorId} = req.user;
    try {
      const permissions = await getEffectivePermissionsForUser(pool, sub, activeRole);
      const {rows} = await pool.query(workspaceSearchSql, [organizationId, legalEntityId,
        employeeRecordId ?? null, employeeId ?? null, countryDirectorId ?? null, activeRole, permissions, parsed.data.q]);
      return res.json({results: rows});
    } catch (error) {
      console.error('Workspace search failed.', error?.code ?? 'UNKNOWN');
      return res.status(503).json({error: 'Workspace search is unavailable.'});
    }
  });
  return router;
}
