import {z} from 'zod';

const channel = z.enum(['Email', 'Teams']);
const plainCopy = (maximum) => z.string().trim().min(1).max(maximum)
  .refine(value => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]|\{\{|\}\}/u.test(value));
const command = z.object({
  expectedOrganizationId:z.string().min(1),
  expectedLegalEntityId:z.string().min(1),
  expectedRevision:z.number().int().min(0).max(2147483646),
  mode:z.enum(['Disabled', 'Optional', 'Required']),
  locale:z.string().max(35).regex(/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/),
  subject:plainCopy(160).refine(value => !/[\r\n\t]/u.test(value)),
  body:plainCopy(2000),
  reason:z.string().trim().min(1).max(1000),
}).strict();
const scope = req => [req.organizationScope.organizationId, req.organizationScope.legalEntityId];
const policyFields = 'id, channel, revision, mode, locale, subject, body, reason, effective_at as "effectiveAt"';
const guarded = handler => async (req, res) => {
  try {
    await handler(req, res);
  } catch (error) {
    const code = /^[A-Z0-9]{5}$/.test(error?.code) ? error.code : 'UNAVAILABLE';
    console.error('Protected approval channel settings or evidence unavailable.', code);
    if (!res.headersSent) res.status(503).json({error:'Protected approval channel settings or evidence are unavailable.'});
  }
};

export function registerProtectedApprovalChannelRoutes(router, options) {
  const {pool, requireDatabase, requireAuth, requirePermission, requireNotificationRelease,
    buildEmployeeScopeWhere, getEffectivePermissionsForUser, audit, providers} = options;
  const manage = [requireDatabase, requireAuth, requirePermission('notifications.manage'), requireNotificationRelease];
  const settings = requirePermission('settings.manage');
  const path = '/notifications/protected-approval-channels';

  router.get(path, ...manage, settings, guarded(async (req, res) => {
    const [organizationId, legalEntityId] = scope(req);
    const {rows:policies} = await pool.query(`
      select distinct on (channel) ${policyFields} from protected_approval_channel_policies
      where (organization_id, legal_entity_id) = ($1, $2) and effective_at <= clock_timestamp()
      order by channel, revision desc
    `, [organizationId, legalEntityId]);
    const {rows:[unroutable]} = await pool.query(`
      select count(*)::int as count from protected_approval_channel_deliveries d
      join protected_approval_channel_attempts a on a.delivery_id = d.id and a.attempt = d.attempt_count
      where (d.organization_id, d.legal_entity_id) = ($1, $2) and d.employee_id is null
        and a.code = 'RECIPIENT_NOT_AUTHORIZED'
    `, [organizationId, legalEntityId]);
    const readiness = (mode, ready) => ready && (mode !== 'mock' || process.env.APP_MODE !== 'production');
    const health = providers?.health;
    res.set('Cache-Control','no-store').json({
      organizationId, legalEntityId, policies, unroutableAttempts:unroutable.count,
      providers:{
        Email:{mode:health?.emailProvider ?? 'unknown', ready:readiness(health?.emailProvider, health?.emailCredentialReady ?? false)},
        Teams:{mode:health?.teamsProvider ?? 'unknown', ready:readiness(health?.teamsProvider, health?.teamsCredentialReady ?? false)},
      },
    });
  }));

  router.put(path + '/:channel', ...manage, settings, guarded(async (req, res) => {
    const selectedChannel = channel.safeParse(req.params.channel);
    const input = command.safeParse(req.body);
    if (!selectedChannel.success || !input.success) return res.status(400).json({error:'Supply a valid scoped channel policy.'});
    const [organizationId, legalEntityId] = scope(req);
    const fields = input.data;
    if (fields.expectedOrganizationId !== organizationId || fields.expectedLegalEntityId !== legalEntityId) {
      return res.status(409).json({error:'The selected legal entity changed. Reload the notification policy.'});
    }
    const client = await pool.connect();
    let discard = false;
    try {
      await client.query('begin');
      const actor = await client.query(`
        select u.id from users u
        join user_roles ur on ur.user_id = u.id join roles r on r.id = ur.role_id
        join user_organization_scopes s on s.user_id = u.id
        where u.id = $1 and u.status = 'Active' and r.name = $2
          and (s.organization_id, s.legal_entity_id) = ($3, $4) and s.active
        for share of u, ur, s
      `, [req.user.sub, req.user.activeRole, organizationId, legalEntityId]);
      const permissions = actor.rowCount && getEffectivePermissionsForUser
        ? await getEffectivePermissionsForUser(client, req.user.sub, req.user.activeRole) : [];
      if (!['notifications.manage', 'settings.manage'].every(permission => permissions.includes(permission))) {
        await client.query('rollback');
        return res.status(403).json({error:'Current scoped notification settings access is required.'});
      }
      const selectedScope = await client.query(`
        select id from legal_entities where (organization_id, id) = ($1, $2) for update
      `, [organizationId, legalEntityId]);
      if (!selectedScope.rowCount) {
        await client.query('rollback');
        return res.status(403).json({error:'The selected legal entity is unavailable.'});
      }
      const parameters = [organizationId, legalEntityId, selectedChannel.data];
      const {rows:[previous]} = await client.query(`
        select ${policyFields} from protected_approval_channel_policies
        where (organization_id, legal_entity_id, channel) = ($1, $2, $3)
        order by revision desc limit 1
      `, parameters);
      if ((previous?.revision ?? 0) !== fields.expectedRevision) {
        await client.query('rollback');
        return res.status(409).json({error:'The channel policy changed. Reload before saving.'});
      }
      const {rows:[policy]} = await client.query(`
        insert into protected_approval_channel_policies (
          organization_id, legal_entity_id, channel, revision, mode, locale, subject, body, actor_id, active_role, reason
        ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
        returning ${policyFields}
      `, [...parameters, fields.expectedRevision + 1, fields.mode, fields.locale, fields.subject, fields.body,
        req.user.sub, req.user.activeRole, fields.reason]);
      await audit(client, req, {
        module:'Notifications', action:'Change Protected Approval Channel Policy', entityType:'NotificationChannelPolicy',
        entityId:policy.id, oldValue:previous ?? null, newValue:policy, reason:fields.reason, source:'Web',
        details:'Published a prospective channel policy for protected approval corrections.',
      });
      await client.query('commit');
      return res.status(201).json(policy);
    } catch (error) {
      await client.query('rollback').catch(() => { discard = true; });
      throw error;
    } finally {
      client.release(discard);
    }
  }));

  router.get(path + '/attempts', ...manage, guarded(async (req, res) => {
    const parameters = scope(req);
    const workerScope = buildEmployeeScopeWhere(req, parameters, 'e');
    const {rows:attempts} = await pool.query(`
      select d.id as "deliveryId", a.id as "attemptId", d.channel, a.provider, d.status, a.attempt,
        a.outcome, a.code, a.status_code as "statusCode", a.started_at as "attemptedAt", d.next_attempt_at as "nextAttemptAt"
      from protected_approval_channel_deliveries d
      join employees e on e.id = d.employee_id
      join protected_approval_channel_attempts a on a.delivery_id = d.id
      where (d.organization_id, d.legal_entity_id) = ($1, $2) and ${workerScope}
      order by a.started_at desc, a.id limit 100
    `, parameters);
    res.set('Cache-Control','no-store').json({attempts});
  }));
}
