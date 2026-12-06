import {z} from 'zod';
import {approvalCompletionChannelLedger, approvalStageChannelLedger, assignmentNoticeChannelLedger, commercialPromptChannelLedger, commercialRiskChannelLedger, invoiceActionChannelLedger, invoiceSuccessChannelLedger, protectedApprovalChannelLedger, workPeriodChannelLedger} from './protected-approval-channel-queue.mjs';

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
function registerChannelRoutes(router, options, path, ledger, {label, auditAction, auditDetails, invalidEvent, allowRequired = true}) {
  const {pool, requireDatabase, requireAuth, requirePermission, requireNotificationRelease,
    buildEmployeeScopeWhere, getEffectivePermissionsForUser, audit, providers} = options;
  const byEvent = Boolean(ledger.eventKeys);
  const guarded = handler => async (req, res) => {
    try {
      await handler(req, res);
    } catch (error) {
      const code = /^[A-Z0-9]{5}$/.test(error?.code) ? error.code : 'UNAVAILABLE';
      console.error(`${label} settings or evidence unavailable.`, code);
      if (!res.headersSent) res.status(503).json({error:`${label} settings or evidence are unavailable.`});
    }
  };
  const selectEvent = (req, res, next) => {
    if (!ledger.eventKeys.includes(req.params.eventKey)) {
      return res.status(400).json({error:invalidEvent});
    }
    next();
  };
  const manage = [requireDatabase, requireAuth, requirePermission('notifications.manage'), requireNotificationRelease,
    ...(byEvent ? [selectEvent] : [])];
  const settings = requirePermission('settings.manage');
  const eventParameters = (req, args) => byEvent ? [...args, req.params.eventKey] : args;
  const eventClause = (position, prefix = '') => byEvent ? `and ${prefix}event_key = $${position}` : '';
  const eventJoin = byEvent ? `join ${ledger.policies} p on p.id = d.policy_id` : '';

  router.get(path, ...manage, settings, guarded(async (req, res) => {
    const [organizationId, legalEntityId] = scope(req);
    const parameters = eventParameters(req, [organizationId, legalEntityId]);
    const {rows:policies} = await pool.query(`
      select distinct on (channel) ${policyFields} from ${ledger.policies}
      where (organization_id, legal_entity_id) = ($1, $2) and effective_at <= clock_timestamp()
        ${eventClause(3)}
      order by channel, revision desc
    `, parameters);
    const {rows:[unroutable]} = await pool.query(`
      select count(*)::int as count from ${ledger.deliveries} d
      join ${ledger.attempts} a on a.delivery_id = d.id and a.attempt = d.attempt_count
      ${eventJoin}
      where (d.organization_id, d.legal_entity_id) = ($1, $2) and d.employee_id is null
        and a.code = 'RECIPIENT_NOT_AUTHORIZED' ${eventClause(3, 'p.')}
    `, parameters);
    const enqueueFailures = !ledger.enqueueFailures ? undefined : (await pool.query(`
      select count(*)::int as count from ${ledger.enqueueFailures}
      where (organization_id, legal_entity_id)=($1,$2)
    `, [organizationId, legalEntityId])).rows[0].count;
    const recoveryReady = ledger === approvalCompletionChannelLedger && (await pool.query(
      "select to_regclass('public.approval_completion_queue_recovery_state') as ready")).rows[0]?.ready;
    const enqueueRecovery = recoveryReady ? (await pool.query(`
      select count(*) filter(where status='Pending')::int as pending,
        count(*) filter(where status='Recovered')::int as recovered,
        count(*) filter(where status='Exhausted')::int as exhausted
      from approval_completion_queue_recovery_state
      where (organization_id,legal_entity_id)=($1,$2)
    `,[organizationId,legalEntityId])).rows[0] : undefined;
    const readiness = (mode, ready) => ready && (mode !== 'mock' || process.env.APP_MODE !== 'production');
    const health = providers?.health;
    res.set('Cache-Control','no-store').json({
      organizationId, legalEntityId, policies, unroutableAttempts:unroutable.count, enqueueFailures, enqueueRecovery,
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
    if (!allowRequired && input.data.mode === 'Required') {
      return res.status(400).json({error:'Completion delivery follows recipient preferences.'});
    }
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
        select ${policyFields} ${byEvent ? ', event_key as "eventKey"' : ''} from ${ledger.policies}
        where (organization_id, legal_entity_id, channel) = ($1, $2, $3) ${eventClause(4)}
        order by revision desc limit 1
      `, eventParameters(req, parameters));
      if ((previous?.revision ?? 0) !== fields.expectedRevision) {
        await client.query('rollback');
        return res.status(409).json({error:'The channel policy changed. Reload before saving.'});
      }
      const {rows:[policy]} = await client.query(`
        insert into ${ledger.policies} (
          organization_id, legal_entity_id, channel, revision, mode, locale, subject, body, actor_id, active_role, reason
          ${byEvent ? ', event_key' : ''}
        ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11 ${byEvent ? ', $12' : ''})
        returning ${policyFields}
      `, eventParameters(req, [...parameters, fields.expectedRevision + 1, fields.mode, fields.locale, fields.subject,
        fields.body, req.user.sub, req.user.activeRole, fields.reason]));
      await audit(client, req, {
        module:'Notifications', action:auditAction,
        entityType:'NotificationChannelPolicy', entityId:policy.id, oldValue:previous ?? null,
        newValue:byEvent ? { ...policy, eventKey: req.params.eventKey } : policy, reason:fields.reason, source:'Web',
        details:auditDetails,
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
    const parameters = eventParameters(req, scope(req));
    const workerScope = buildEmployeeScopeWhere(req, parameters, 'e');
    const digestEvidence = ledger.digestSource && (await pool.query(
      "select to_regclass('public.informational_digest_attempt_evidence') as ready")).rows[0].ready;
    const {rows:attempts} = await pool.query(`select * from (
      select d.id as "deliveryId", a.id as "attemptId", null::uuid as "digestId", d.channel, a.provider, d.status, a.attempt,
        a.outcome, a.code, a.status_code as "statusCode", a.started_at as "attemptedAt", d.next_attempt_at as "nextAttemptAt"
      from ${ledger.deliveries} d
      join employees e on e.id = d.employee_id
      join ${ledger.attempts} a on a.delivery_id = d.id
      ${eventJoin}
      where (d.organization_id, d.legal_entity_id) = ($1, $2) and ${workerScope} ${eventClause(3, 'p.')}
      ${digestEvidence ? `
        union all
        select d.delivery_id,d.attempt_id,d.bundle_id,d.channel,d.provider,d.status,d.attempt,
          d.outcome,d.code,d.status_code,d.started_at,d.next_attempt_at
        from informational_digest_attempt_evidence d join employees e on e.id=d.employee_id
        where (d.organization_id,d.legal_entity_id)=($1,$2) and ${workerScope} ${eventClause(3,'d.')}
          and d.ledger='${ledger.digestSource}'
      ` : ''}
      ) evidence order by "attemptedAt" desc, "attemptId", "deliveryId" limit 100
    `, parameters);
    res.set('Cache-Control','no-store').json({attempts});
  }));
}

export function registerProtectedApprovalChannelRoutes(router, options) {
  registerChannelRoutes(router, options, '/notifications/protected-approval-channels', protectedApprovalChannelLedger, {
    label:'Protected approval channel',
    auditAction:'Change Protected Approval Channel Policy',
    auditDetails:'Published a prospective channel policy for protected approval corrections.',
  });
  registerChannelRoutes(router, options, '/notifications/work-period-channels/:eventKey', workPeriodChannelLedger, {
    label:'Work-period channel',
    auditAction:'Change Work Period Channel Policy',
    auditDetails:'Published a prospective channel policy for a work-period notice.',
    invalidEvent:'Select a supported work-period notice.',
  });
  registerChannelRoutes(router, options, '/notifications/approval-stage-channels/:eventKey', approvalStageChannelLedger, {
    label:'Approval-stage channel',
    auditAction:'Change Approval Stage Channel Policy',
    auditDetails:'Published a prospective channel policy for an approval stage notice.',
    invalidEvent:'Select a supported approval stage notice.',
  });
  registerChannelRoutes(router, options, '/notifications/assignment-channels/:eventKey', assignmentNoticeChannelLedger, {
    label:'Assignment notice channel',
    auditAction:'Change Assignment Notice Channel Policy',
    auditDetails:'Published a prospective channel policy for effective assignment notices.',
    invalidEvent:'Select a supported assignment notice.',
  });
  registerChannelRoutes(router, options, '/notifications/commercial-prompt-channels/:eventKey', commercialPromptChannelLedger, {
    label:'Commercial pre-submission channel',
    auditAction:'Change Commercial Prompt Channel Policy',
    auditDetails:'Published a prospective channel policy for commercial pre-submission prompts.',
    invalidEvent:'Select the commercial pre-submission event.',
  });
  registerChannelRoutes(router, options, '/notifications/commercial-risk-channels/:eventKey', commercialRiskChannelLedger, {
    label:'Commercial risk channel',
    auditAction:'Change Commercial Risk Channel Policy',
    auditDetails:'Published a prospective channel policy for commercial risk notices.',
    invalidEvent:'Select the commercial risk threshold event.',
  });
  registerChannelRoutes(router, options, '/notifications/invoice-action-channels/:eventKey', invoiceActionChannelLedger, {
    label:'Invoice remediation channel',
    auditAction:'Change Invoice Action Channel Policy',
    auditDetails:'Published a prospective channel policy for invoice remediation notices.',
    invalidEvent:'Select the invoice remediation event.',
  });
  registerChannelRoutes(router, options, '/notifications/approval-completion-channels/:eventKey', approvalCompletionChannelLedger, {
    label:'Approval completion channel',
    auditAction:'Change Approval Completion Channel Policy',
    auditDetails:'Published a prospective channel policy for approval completion notices.',
    invalidEvent:'Select the approval completion event.',
    allowRequired:false,
  });
  registerChannelRoutes(router, options, '/notifications/invoice-success-channels/:eventKey', invoiceSuccessChannelLedger, {
    label:'Invoice completion channel',
    auditAction:'Change Invoice Completion Channel Policy',
    auditDetails:'Published a prospective channel policy for invoice export and billing confirmation.',
    invalidEvent:'Select the invoice completion event.',
    allowRequired:false,
  });
}
