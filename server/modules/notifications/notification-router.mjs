import {moduleReleased} from '../module-releases.mjs';
import {Router} from 'express';
import {z} from 'zod';
import {safeNotificationDeliveryResults, safeNotificationMetadata, safeNotificationProvider} from './delivery-diagnostics.mjs';
import {registerProtectedApprovalChannelRoutes} from './protected-approval-channel-router.mjs';
import {approvalCompletionKey, approvalStageChannelLedger, assignmentNoticeChannelLedger, commercialPromptKey, commercialRiskKey, invoiceActionChannelLedger, invoiceExportSuccessKey, protectedApprovalCorrectionKey} from './protected-approval-channel-queue.mjs';
import {PERIOD_NOTICE_KEYS} from '../../../shared/work-period-notices.mjs';
import {OPERATIONAL_ALERT_EVENTS, operationalAlertPreferenceMessage} from '../../../shared/operational-alerts.mjs';

const requiredInAppEvents = new Set([protectedApprovalCorrectionKey, ...PERIOD_NOTICE_KEYS,
  ...approvalStageChannelLedger.eventKeys, ...assignmentNoticeChannelLedger.eventKeys,
  ...invoiceActionChannelLedger.eventKeys, commercialPromptKey, commercialRiskKey]);
const digestEvents = new Set([approvalCompletionKey, invoiceExportSuccessKey]);
const deliveryFrequency = z.enum(['Immediate', 'Daily']);

async function heldDeliveryAttempts(pool, req, rows, buildEmployeeScopeWhere) {
  const pending = rows.filter(row => row.status === 'Pending').map(row => row.id);
  if (!pending.length) return new Map();
  const {rows:[schema]} = await pool.query("select to_regclass('public.legacy_notification_channel_attempts') as available");
  if (!schema.available) return new Map();
  const params = [pending];
  const where = buildEmployeeScopeWhere(req, params, 'e');
  const {rows:held} = await pool.query(`
    select receipt.id, a.id as attempt_id from notification_delivery_attempts receipt
    join notification_events n on n.id=receipt.notification_id
    join employees e on e.id=n.recipient_employee_id
    join legacy_notification_channel_deliveries d on (d.notification_id,d.channel)=(n.id,receipt.channel)
      and (d.employee_id,d.organization_id,d.legal_entity_id)=(e.id,e.organization_id,e.legal_entity_id)
    join legacy_notification_channel_attempts a on (a.delivery_id,a.attempt)=(d.id,d.attempt_count)
    where receipt.id=any($1::text[]) and (${where}) and receipt.status='Pending'
      and d.status='Unconfirmed' and a.outcome='Unconfirmed' and a.provider=receipt.provider
      and a.id::text=receipt.response_metadata->>'attemptId'
  `, params);
  return new Map(held.map(row => [row.id,row.attempt_id]));
}

export const createNotificationRouter = ({
  pool,
  run,
  requireDatabase,
  requireAuth,
  requirePermission,
  requireNotificationRelease,
  buildEmployeeScopeWhere,
  getEffectivePermissionsForUser,
  audit,
  sendNotification,
  providers,
  logError = error => console.error(error),
}) => {
  if (!pool || typeof pool.query !== 'function' || typeof pool.connect !== 'function'
      || typeof run !== 'function' || typeof buildEmployeeScopeWhere !== 'function'
      || typeof audit !== 'function' || typeof sendNotification !== 'function'
      || ![requireDatabase, requireAuth, requirePermission, requireNotificationRelease].every(value => typeof value === 'function')
      || typeof logError !== 'function') {
    throw new TypeError('Notification routes require a database, identity guards, scope resolver, audit writer, and delivery adapter.');
  }

  const router = Router();
  registerProtectedApprovalChannelRoutes(router, {pool, requireDatabase, requireAuth, requirePermission,
    requireNotificationRelease, buildEmployeeScopeWhere, getEffectivePermissionsForUser, audit, providers});
  router.get('/notifications', requireDatabase, requireAuth, requirePermission('notifications.view'), async (req, res) => {
    const params = [];
    const where = buildEmployeeScopeWhere(req, params, 'e');
    await run(res, `
      select ne.*, e.name as recipient_name
      from notification_events ne
      left join employees e on e.id = ne.recipient_employee_id
      where ${where}
      order by ne.created_at desc
      limit 300
    `, params);
  });

  router.patch('/notifications/:id/read', requireDatabase, requireAuth, requirePermission('notifications.view'), async (req, res) => {
    let client;
    try {
      const params = [req.params.id];
      const where = buildEmployeeScopeWhere(req, params, 'e');
      const scopedRecipient = `ne.id = $1 and e.id = ne.recipient_employee_id and (${where})`;
      client = await pool.connect();
      await client.query('begin');
      const {rows: [updated]} = await client.query(`
        update notification_events ne
        set read_at = now()
        from employees e
        where ${scopedRecipient} and ne.read_at is null
        returning ne.*
      `, params);
      if (updated) {
        await audit(client, req, {
          module: 'Notifications',
          action: 'Mark Notification Read',
          entityType: 'NotificationEvent',
          entityId: updated.id,
          oldValue: {read_at: null},
          newValue: {read_at: updated.read_at},
          details: 'Recorded notification read acknowledgement',
        });
      }
      const event = updated ?? (await client.query(`
        select ne.* from notification_events ne, employees e
        where ${scopedRecipient} and ne.read_at is not null
      `, params)).rows[0];
      await client.query('commit');
      if (!event) {
        res.status(404).json({ error: 'Notification not found' });
        return;
      }
      res.json(event);
    } catch (error) {
      await client?.query('rollback').catch(logError);
      logError(error);
      res.status(500).json({ error: 'Notification read update failed' });
    } finally {
      client?.release();
    }
  });

  router.get('/notification-templates', requireDatabase, requireAuth, requirePermission('notifications.manage'), requireNotificationRelease, (_req, res) => {
    run(res, 'select * from notification_templates order by event_type, channel');
  });

  router.post('/notification-templates', requireDatabase, requireAuth, requirePermission('notifications.manage'), requireNotificationRelease, async (req, res) => {
    const schema = z.object({
      id: z.string().optional(),
      event_type: z.string().min(1),
      channel: z.enum(['InApp', 'Email', 'Teams']),
      subject: z.string().min(1),
      body: z.string().min(1),
      active: z.boolean().default(true),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    const client = await pool.connect();
    try {
      await client.query('begin');
      const key = [parsed.data.event_type, parsed.data.channel];
      // Serialize saves through the same key as ON CONFLICT, including the first insert.
      await client.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [JSON.stringify(['notification-template', ...key])]);
      const previous = (await client.query(`
        select * from notification_templates where event_type = $1 and channel = $2 for update
      `, key)).rows[0] ?? null;
      const result = await client.query(`
        insert into notification_templates (id, event_type, channel, subject, body, active)
        values (coalesce($1, 'notification-template-' || gen_random_uuid()::text), $2, $3, $4, $5, $6)
        on conflict (event_type, channel) do update set
          subject = excluded.subject,
          body = excluded.body,
          active = excluded.active,
          updated_at = now()
        returning *
      `, [parsed.data.id || null, parsed.data.event_type, parsed.data.channel, parsed.data.subject, parsed.data.body, parsed.data.active]);
      await audit(client, req, {
        module: 'Notifications',
        action: previous ? 'Update Notification Template' : 'Create Notification Template',
        entityType: 'NotificationTemplate',
        entityId: result.rows[0].id,
        oldValue: previous,
        newValue: result.rows[0],
        details: `${previous ? 'Updated' : 'Created'} notification template ${result.rows[0].event_type}`,
        organizationScope: null,
      });
      await client.query('commit');
      res.json(result.rows[0]);
    } catch (error) {
      await client.query('rollback');
      logError(error);
      res.status(500).json({ error: 'Notification template save failed' });
    } finally {
      client.release();
    }
  });

  router.get('/notification-preferences', requireDatabase, requireAuth, requirePermission('notifications.view'), requireNotificationRelease, async (req, res) => {
    const params = [];
    const where = buildEmployeeScopeWhere(req, params, 'e');
    await run(res, `
      select np.*, e.name as employee_name
      from notification_preferences np
      join employees e on e.id = np.employee_id
      where ${where}
      order by e.name, np.event_type
    `, params, rows => rows.map(row => OPERATIONAL_ALERT_EVENTS.includes(row.event_type)
      ? {...row, in_app:true, external_delivery_policy:'ConfiguredAlertRoute'} : row));
  });

  router.post('/notification-preferences', requireDatabase, requireAuth, requirePermission('notifications.view'), requireNotificationRelease, async (req, res) => {
    const schema = z.object({
      id: z.string().optional(),
      employee_id: z.string().min(1),
      event_type: z.string().min(1),
      in_app: z.boolean().default(true),
      email: z.boolean().default(false),
      teams: z.boolean().default(false),
      email_frequency: deliveryFrequency.optional(),
      teams_frequency: deliveryFrequency.optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    if (req.user.activeRole === 'Employee' && parsed.data.employee_id !== req.user.employeeRecordId && parsed.data.employee_id !== req.user.employeeId) {
      res.status(403).json({ error: 'Employees can update only their own notification preferences' });
      return;
    }
    const {email_frequency:emailFrequency, teams_frequency:teamsFrequency} = parsed.data;
    const changesFrequency = emailFrequency !== undefined || teamsFrequency !== undefined;
    const client = await pool.connect();
    try {
      await client.query('begin');
      const scopeParams = [parsed.data.employee_id];
      const scopeWhere = buildEmployeeScopeWhere(req, scopeParams, 'e');
      const targetEmployee = (await client.query(`
        select e.*
        from employees e
        where (e.id = $1 or e.employee_id = $1) and ${scopeWhere}
        limit 1
        for share of e
      `, scopeParams)).rows[0];
      if (!targetEmployee) {
        await client.query('rollback');
        res.status(403).json({ error: 'Notification preference is outside active-role data scope' });
        return;
      }
      if (OPERATIONAL_ALERT_EVENTS.includes(parsed.data.event_type)) {
        await client.query('rollback');
        return res.status(409).json({code:'OPERATIONAL_ALERT_POLICY_MANAGED', error:operationalAlertPreferenceMessage});
      }
      if (changesFrequency && !digestEvents.has(parsed.data.event_type)) {
        await client.query('rollback');
        return res.status(400).json({error:'Delivery frequency applies only to informational notices.'});
      }
      if (changesFrequency && targetEmployee.id !== req.user.employeeRecordId) {
        await client.query('rollback');
        return res.status(403).json({error:'Only the recipient can change their digest preferences.'});
      }
      if (changesFrequency) {
        const {rows:[schema]} = await client.query("select to_regclass('public.informational_preference_versions') as ready");
        if (!schema.ready) {
          await client.query('rollback');
          return res.status(503).json({error:'Digest preferences are unavailable.'});
        }
      }
      const key = [targetEmployee.id, parsed.data.event_type];
      await client.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [JSON.stringify(['notification-preference', ...key])]);
      const previous = (await client.query(`
        select * from notification_preferences where employee_id = $1 and event_type = $2 for update
      `, key)).rows[0] ?? null;
      const result = await client.query(`
        insert into notification_preferences (id, employee_id, event_type, in_app, email, teams)
        values (coalesce($1, 'notification-preference-' || gen_random_uuid()::text), $2, $3, $4, $5, $6)
        on conflict (employee_id, event_type) do update set
          in_app = excluded.in_app,
          email = excluded.email,
          teams = excluded.teams,
          updated_at = now()
        returning *
      `, [parsed.data.id || null, targetEmployee.id, parsed.data.event_type,
        requiredInAppEvents.has(parsed.data.event_type) || parsed.data.in_app, parsed.data.email, parsed.data.teams]);
      const preference = changesFrequency
        ? (await client.query(`update notification_preferences
            set email_frequency=coalesce($2,email_frequency), teams_frequency=coalesce($3,teams_frequency)
            where id=$1 returning *`, [result.rows[0].id, emailFrequency, teamsFrequency])).rows[0]
        : result.rows[0];
      await audit(client, req, {
        module: 'Notifications',
        action: previous ? 'Update Notification Preference' : 'Create Notification Preference',
        entityType: 'NotificationPreference',
        entityId: preference.id,
        oldValue: previous,
        newValue: preference,
        details: `${previous ? 'Updated' : 'Created'} notification preference ${preference.event_type}`,
      });
      await client.query('commit');
      res.json(preference);
    } catch (error) {
      await client.query('rollback');
      logError(error);
      res.status(500).json({ error: 'Notification preference save failed' });
    } finally {
      client.release();
    }
  });

  router.get('/notification-delivery-attempts', requireDatabase, requireAuth, requirePermission('notifications.manage'), requireNotificationRelease, async (req, res) => {
    try {
      const params = [];
      const where = buildEmployeeScopeWhere(req, params, 'e');
      const result = await pool.query(`select nda.id, nda.notification_id, nda.channel, nda.provider,
        nda.status, nda.attempted_at, nda.response_metadata
        from notification_delivery_attempts nda
        join notification_events ne on ne.id=nda.notification_id
        join employees e on e.id=ne.recipient_employee_id
        where ${where} order by nda.attempted_at desc, nda.id desc limit 300`,params);
      const held = await heldDeliveryAttempts(pool,req,result.rows,buildEmployeeScopeWhere);
      res.json(result.rows.map(row => ({...row, provider: safeNotificationProvider(row.provider),
        ...(held.has(row.id) ? {reconciliationAttemptId:held.get(row.id)} : {}),
        response_metadata:safeNotificationMetadata(row.response_metadata,row.status==='Failed')})));
    } catch (error) {
      logError(error);
      res.status(500).json({error:'Notification delivery history unavailable'});
    }
  });

  router.post('/notifications/test-delivery', requireDatabase, requireAuth, requirePermission('notifications.manage'), requireNotificationRelease, async (req, res) => {
    const schema = z.object({
      employee_id: z.string().min(1),
      channels: z.array(z.enum(['InApp', 'Email', 'Teams'])).min(1).default(['InApp']),
      title: z.string().min(1).default('Configured product notification test'),
      body: z.string().min(1).default('This validates configured notification delivery from Configured product.'),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    const client = await pool.connect();
    try {
      await client.query('begin');
      const scopeParams = [parsed.data.employee_id];
      const scopeWhere = buildEmployeeScopeWhere(req, scopeParams, 'e');
      const targetEmployee = (await client.query(`
        select e.*
        from employees e
        where (e.id = $1 or e.employee_id = $1) and ${scopeWhere}
        limit 1
      `, scopeParams)).rows[0];
      if (!targetEmployee) {
        await client.query('rollback');
        res.status(403).json({ error: 'Notification test recipient is outside active-role data scope' });
        return;
      }
      if (parsed.data.channels.includes('Teams') && !await moduleReleased(client, targetEmployee.organization_id,'teams')) {
        await client.query('rollback');
        return res.status(403).json({error:'Teams is disabled for this organization and environment',code:'MODULE_DISABLED'});
      }
      const {event, deliveryResults} = await sendNotification(client, req, {
        recipientEmployeeId: targetEmployee.id,
        eventType: 'TestDelivery',
        title: parsed.data.title,
        body: parsed.data.body,
        entityType: 'NotificationTest',
        entityId: targetEmployee.id,
        severity: 'Info',
        channels: parsed.data.channels,
        actionUrl: process.env.APP_URL || null,
      });
      await client.query('commit');
      res.json({...event, deliveryResults: safeNotificationDeliveryResults(deliveryResults)});
    } catch (error) {
      await client.query('rollback');
      logError(error);
      res.status(500).json({ error: 'Notification test delivery failed' });
    } finally {
      client.release();
    }
  });
  return router;
};
