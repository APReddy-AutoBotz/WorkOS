import {createHash, randomUUID} from 'node:crypto';
import {z} from 'zod';
import {lockOrganizationScopeAuthority, resolveOrganizationScope} from '../../organization-setup.mjs';

const sendInput = z.object({
  recipient_employee_id: z.string().min(1),
  title: z.string().min(1).default('Configured product action required'),
  body: z.string().min(1).default('Open Configured product to complete this Teams action.'),
  retry_after_attempt_id: z.string().uuid().optional(),
});

const acceptedStatuses = new Set(['Delivered', 'Simulated']);
const actionLinkMarker = '\n\nAction link: ';
const deliveryConflict = {status:409, error:'Teams action delivery already has a different request'};
const terminalStatus = attempt => attempt.delivery_status ?? 'Unconfirmed';
const response = (token, actionUrl, intent, attempt) => ({
  ...token, action_url: actionUrl, notification_id: intent.notification_id,
  delivery_status: terminalStatus(attempt), delivery_attempt_id: attempt.id,
  delivery_retry_at: attempt.retry_at ?? null,
});

export function createManualTeamsActionSendHandler(options) {
  const {pool, audit, buildEmployeeScopeWhere, buildTeamsActionUrl, isTeamsActionEntityInScope,
    createNotificationEvent, sendNotification, logIntegrationEvent, canSend, logError} = options;

  async function readTarget(client, req, recipientAlias) {
    const {organizationId, legalEntityId} = req.organizationScope;
    const {rows:[token]} = await client.query(`select * from teams_action_tokens
      where token=$1 and organization_id=$2 and legal_entity_id=$3 for update`,
    [req.params.token, organizationId, legalEntityId]);
    if (!token) return {status:404, error:'Teams action token not found'};
    if (!await isTeamsActionEntityInScope(client, req, token.entity_type, token.entity_id)) {
      return {status:403, error:'Teams action target is outside active-role data scope'};
    }
    const params = [recipientAlias];
    const scope = buildEmployeeScopeWhere(req, params, 'e');
    const {rows:[recipient]} = await client.query(`select e.id from employees e
      where (e.id=$1 or e.employee_id=$1) and ${scope} order by (e.id=$1) desc, e.id limit 1 for share`, params);
    if (!recipient) return {status:403, error:'Teams action recipient is outside active-role data scope'};
    return {token, recipient, organizationId, legalEntityId};
  }

  function tokenUnavailable(token) {
    if (token.used_at) return {status:409, error:'Teams action token was already used'};
    if (new Date(token.expires_at).getTime() <= Date.now()) return {status:410, error:'Teams action token expired'};
    return null;
  }

  async function legacyDelivery(client, req, input, target, actionUrl) {
    const {token, recipient, organizationId, legalEntityId} = target;
    const {rows:[previous]} = await client.query(`select audit.user_id,audit.active_role,audit.new_value->>'deliveryStatus' as delivery_status,
      event.id,event.title,event.body from audit_logs audit
      left join notification_events event on event.id=audit.new_value->>'notificationId' and event.recipient_employee_id=$4
      where audit.organization_id=$1 and audit.legal_entity_id=$2 and audit.new_value->>'actionReference'=$3
        and audit.new_value->>'recipientEmployeeId'=$4 and audit.entity_type=$5 and audit.entity_id=$6
        and audit.module='Integrations' and audit.source='Teams' and audit.action='Send Teams Action Notification'
      order by audit.created_at desc,audit.id desc limit 1`,
    [organizationId, legalEntityId, token.id, recipient.id, token.entity_type, token.entity_id]);
    if (!previous) return null;
    const linkAt = previous.body?.lastIndexOf(actionLinkMarker) ?? -1;
    if (previous.user_id !== req.user.sub || previous.active_role !== req.user.activeRole || !previous.id ||
        previous.title !== input.title || linkAt < 0 || previous.body.slice(0,linkAt) !== input.body) return deliveryConflict;
    const deliveryStatus = acceptedStatuses.has(previous.delivery_status) ? previous.delivery_status : 'Unconfirmed';
    return {replay:{...token,action_url:actionUrl,notification_id:previous.id,delivery_status:deliveryStatus}};
  }

  async function reserve(client, req, input) {
    const target = await readTarget(client, req, input.recipient_employee_id);
    if (target.status) return target;
    const {token, recipient, organizationId, legalEntityId} = target;
    const actionUrl = buildTeamsActionUrl(token.token);
    const fingerprint = createHash('sha256').update(JSON.stringify([input.title, input.body])).digest('hex');
    let {rows:[intent]} = await client.query(`select * from teams_action_send_requests
      where organization_id=$1 and legal_entity_id=$2 and action_token_id=$3 and recipient_employee_id=$4`,
    [organizationId, legalEntityId, token.id, recipient.id]);
    let previous = null;
    if (intent) {
      if (intent.actor_id !== req.user.sub || intent.active_role !== req.user.activeRole || intent.request_fingerprint !== fingerprint) {
        return deliveryConflict;
      }
      ({rows:[previous]} = await client.query(`select *, retry_at>clock_timestamp() as retry_deferred
        from teams_action_send_attempts where request_id=$1 order by sequence desc limit 1`, [intent.id]));
      if (terminalStatus(previous) !== 'Failed' || input.retry_after_attempt_id !== previous.id || previous.retry_deferred) {
        return {replay:response(token, actionUrl, intent, previous)};
      }
    } else {
      const legacy = await legacyDelivery(client, req, input, target, actionUrl);
      if (legacy) return legacy;
      if (input.retry_after_attempt_id) return {status:409, error:'Teams action delivery has no retained attempt to retry'};
    }
    const unavailable = tokenUnavailable(token);
    if (unavailable) return unavailable;

    let event;
    if (intent) {
      ({rows:[event]} = await client.query('select * from notification_events where id=$1', [intent.notification_id]));
    } else {
      event = await createNotificationEvent(client, {
        recipientEmployeeId:recipient.id, eventType:'TeamsAction', title:input.title,
        body:`${input.body}${actionLinkMarker}${actionUrl}`, entityType:token.entity_type, entityId:token.entity_id,
      });
      ({rows:[intent]} = await client.query(`insert into teams_action_send_requests (id,organization_id,legal_entity_id,
        action_token_id,recipient_employee_id,notification_id,actor_id,active_role,request_fingerprint)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning *`,
      [randomUUID(), organizationId, legalEntityId, token.id, recipient.id, event.id, req.user.sub, req.user.activeRole, fingerprint]));
    }
    const {rows:[attempt]} = await client.query(`insert into teams_action_send_attempts (id,request_id,sequence,operation_id,correlation_id)
      values ($1,$2,$3,$4,$5) returning *`,
    [randomUUID(), intent.id, (previous?.sequence ?? 0)+1, req.operationId, req.correlationId]);
    const evidence = {recipientEmployeeId:recipient.id, notificationId:event.id, actionReference:token.id,
      deliveryRequestId:intent.id, deliveryAttemptId:attempt.id, sequence:attempt.sequence, deliveryStatus:'Unconfirmed'};
    await audit(client, req, {
      module:'Integrations', action:'Reserve Teams Action Notification', entityType:token.entity_type, entityId:token.entity_id,
      oldValue:previous ? {...evidence, deliveryAttemptId:previous.id, sequence:previous.sequence, deliveryStatus:'Failed'} : null,
      newValue:evidence, details:'Retained Teams action notification intent.', source:'Teams',
    });
    return {...target, intent, attempt, event, evidence, actionUrl, retry:Boolean(previous)};
  }

  async function operatorCanDispatch(client, req) {
    const {organizationId, legalEntityId} = req.organizationScope;
    await client.query('select lock_commercial_candidate_identity($1,$2,$3,$4)',
      [organizationId, legalEntityId, req.user.sub, req.user.activeRole]);
    const scope = await resolveOrganizationScope(client, req).catch(error => {
      if (error.code !== 'ORG_SCOPE_DENIED') throw error;
      return null;
    });
    return scope?.organizationId === organizationId && scope.legalEntityId === legalEntityId && await canSend(client, req);
  }

  async function dispatch(client, req, claim) {
    const {token, recipient, organizationId, legalEntityId, intent, attempt, event, evidence, actionUrl, retry} = claim;
    let deliveryStatus = 'Failed';
    let retryAfter = null;
    // Hold the selected scope across the final authorization check and provider contact.
    await lockOrganizationScopeAuthority(client, [organizationId, legalEntityId]);
    const current = await readTarget(client, req, recipient.id);
    if (!current.status && !tokenUnavailable(current.token) && await operatorCanDispatch(client, req)) {
      const {deliveryResults} = await sendNotification(client, req, {
        recipientEmployeeId:recipient.id, eventType:event.event_type, title:event.title, body:event.body,
        entityType:token.entity_type, entityId:token.entity_id, channels:['Teams'], actionUrl,
        teamsActionReference:token.id, retainedEvent:event, deliveryRequestId:attempt.id, teamsOnly:retry,
      });
      const teams = deliveryResults.find(result => result.channel === 'Teams');
      if (teams?.status === 'Delivered') deliveryStatus = teams.provider === 'mock' ? 'Simulated' : 'Delivered';
      if (teams?.status === 'Unconfirmed') deliveryStatus = 'Unconfirmed';
      retryAfter = teams?.retryAfterSeconds ?? null;
    }
    const {rows:[saved]} = await client.query(`update teams_action_send_attempts set delivery_status=$2,
      finished_at=clock_timestamp(), retry_at=case when $3::integer is not null then clock_timestamp()+make_interval(secs=>$3::integer) end
      where id=$1 and finished_at is null returning *`, [attempt.id, deliveryStatus, retryAfter]);
    const accepted = acceptedStatuses.has(deliveryStatus);
    const result = {...evidence, deliveryStatus};
    await logIntegrationEvent(client, {
      provider:'teams', eventType:accepted ? 'TeamsActionNotificationSent' : 'TeamsActionNotificationIncomplete',
      status:accepted ? 'Success' : deliveryStatus === 'Failed' ? 'Failed' : 'Pending',
      entityType:token.entity_type, entityId:token.entity_id,
      requestPayload:{recipientEmployeeId:recipient.id, action:token.action},
      responsePayload:{...result, operationId:req.operationId, correlationId:req.correlationId},
      organizationScope:{organizationId, legalEntityId},
    });
    await audit(client, req, {
      module:'Integrations', action:'Send Teams Action Notification', entityType:token.entity_type, entityId:token.entity_id,
      oldValue:evidence, newValue:{...result, action:token.action},
      details:`Teams action notification delivery status: ${deliveryStatus}`, source:'Teams',
    });
    return response(token, actionUrl, intent, saved);
  }

  return async (req, res) => {
    const parsed = sendInput.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({error:parsed.error.flatten()});
    let client;
    let claim;
    try {
      client = await pool.connect();
      await client.query('begin');
      const reserved = await reserve(client, req, parsed.data);
      await client.query('commit');
      if (reserved.status) return res.status(reserved.status).json({error:reserved.error});
      if (reserved.replay) return res.json(reserved.replay);
      claim = reserved;

      // A dispatch pass is claimed before any external call. An interrupted
      // pass remains unconfirmed and is never dispatched again on replay.
      await client.query('begin');
      const result = await dispatch(client, req, claim);
      await client.query('commit');
      return res.json(result);
    } catch (error) {
      await client?.query('rollback').catch(() => {});
      logError(req, error);
      if (claim) return res.json(response(claim.token, claim.actionUrl, claim.intent, claim.attempt));
      return res.status(500).json({error:'Teams action notification send failed'});
    } finally {
      client?.release();
    }
  };
}
