import {z} from 'zod';
import {businessRules, rulesFromRows, sameRules} from '../../shared/deployment-business-rules.mjs';
import {createIdentityAccessMiddleware} from './identity-access/middleware.mjs';

const legacySettings = businessRules.extend({
  timesheetPolicyMaxHours: z.number().min(1).max(168).optional(),
  blockOverAllocation: z.boolean().optional(),
  demoSubmissionMode: z.boolean().optional(),
  currency: z.string().min(1).optional(),
});
const reviewedSettings = z.object({
  expected: businessRules.strict(),
  changes: businessRules.strict(),
}).strict();

export const saveDeploymentSettings = ({
  pool, audit, verifyToken, resolveOrganizationScope, getEffectivePermissionsForUser,
}) => async (req, res) => {
  const guarded = Object.hasOwn(req.body ?? {}, 'expected') || Object.hasOwn(req.body ?? {}, 'changes');
  const parsed = (guarded ? reviewedSettings : legacySettings).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({error: parsed.error.flatten()});
    return;
  }
  const changes = guarded ? parsed.data.changes : parsed.data;
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query('lock table system_settings in share row exclusive mode');
    // A queued request can outlive the permission, session or selected scope.
    const original = req.organizationScope;
    const {requireAuth} = createIdentityAccessMiddleware({database: client, verifyToken, resolveOrganizationScope});
    let current = false;
    await requireAuth(req, res, () => { current = true; });
    if (!current) {
      await client.query('rollback');
      return;
    }
    if (original.organizationId !== req.organizationScope.organizationId ||
        original.legalEntityId !== req.organizationScope.legalEntityId ||
        !(await getEffectivePermissionsForUser(client, req.user.sub, req.user.activeRole)).includes('settings.manage')) {
      await client.query('rollback');
      res.status(403).json({error: 'Settings access changed. Reload before editing.'});
      return;
    }
    const previous = (await client.query('select key, value from system_settings order by key')).rows;
    if (guarded && !sameRules(rulesFromRows(previous), parsed.data.expected)) {
      await client.query('rollback');
      res.status(409).json({code: 'SETTINGS_CHANGED', error: 'Business rules changed. Review current values before saving.'});
      return;
    }
    for (const [key, value] of Object.entries(changes)) {
      await client.query(`
        insert into system_settings (key, value, updated_at)
        values ($1, $2::jsonb, now())
        on conflict (key) do update set value = excluded.value, updated_at = now()
      `, [key, JSON.stringify(value)]);
    }
    await audit(client, req, {
      module: 'Settings',
      action: 'Update Settings',
      entityType: 'SystemSettings',
      entityId: 'system',
      oldValue: previous,
      newValue: changes,
      details: 'Updated system settings',
      // These settings govern the whole deployment and have no organization owner.
      organizationScope: null,
    });
    const result = await client.query('select key, value from system_settings order by key');
    await client.query('commit');
    res.json(result.rows);
  } catch (error) {
    await client.query('rollback');
    console.error(error);
    res.status(500).json({ error: 'Settings save failed' });
  } finally {
    client.release();
  }
};
