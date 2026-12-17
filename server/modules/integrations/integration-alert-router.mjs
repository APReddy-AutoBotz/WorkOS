import {Router} from 'express';
import {createHash, randomUUID} from 'node:crypto';
import {z} from 'zod';
import {allowedAlertTemplate, currentIntegrationAlert, integrationAlertActor, integrationAlertProviders,
  integrationAlertRecipientsCurrent, integrationAlertScope, integrationAlertTransaction, lockIntegrationAlert} from './integration-alert-service.mjs';

const uuid = z.string().uuid().transform(value => value.toLowerCase());
const id = z.string().trim().min(1).max(100);
const assignment = z.object({userId:uuid, role:id}).strict();
const common = {expectedPolicyId:uuid.nullable(), requestId:uuid, reason:z.string().trim().min(3).max(1000)};
const saveInput = z.discriminatedUnion('enabled', [
  z.object({...common, enabled:z.literal(false)}).strict(),
  z.object({...common, enabled:z.literal(true), failureLimit:z.number().int().min(1).max(1000),
    windowMinutes:z.number().int().min(1).max(1440), integrationAdministrator:assignment, operationsOwner:assignment,
    locale:z.string().trim().min(2).max(35).transform((value, ctx) => {
      try { return Intl.getCanonicalLocales(value)[0]; }
      catch { ctx.addIssue({code:'custom', message:'Invalid locale'}); return z.NEVER; }
    }),
    subject:z.string().trim().min(1).max(200).refine(allowedAlertTemplate),
    message:z.string().trim().min(1).max(2000).refine(allowedAlertTemplate),
  }).strict(),
]);

const policySummary = p => p ? ({id:p.id, provider:p.provider, version:p.version, enabled:p.enabled,
  failureLimit:p.failure_limit, windowMinutes:p.window_minutes, locale:p.locale, subject:p.subject, message:p.message,
  integrationAdministrator:{userId:p.integration_user_id, role:p.integration_role},
  operationsOwner:{userId:p.operations_user_id, role:p.operations_role}, createdAt:p.created_at}) : null;
const scopeFor = (r, provider) => ({organization_id:r.organizationScope.organizationId, legal_entity_id:r.organizationScope.legalEntityId, provider});
const fault = (statusCode, code, message) => Object.assign(Error(message), {statusCode, code});

export function createIntegrationAlertRouter({pool, requireDatabase, requireAuth, requirePermission, audit, sources, route, logError}) {
  const router = Router();
  router.use(requireDatabase, requireAuth, requirePermission('integrations.identity'), (_req, res, next) => {
    res.set('Cache-Control','no-store');
    next();
  });
  const run = execute => async (r, res) => {
    try { res.json(await integrationAlertTransaction(pool, client => execute(client, r))); }
    catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({code:error.code, error:error.message});
      logError('INTEGRATION_ALERT_API_FAILED');
      res.status(503).json({code:'INTEGRATION_ALERT_UNAVAILABLE', error:'Reload the alert status or retry with the original request ID.'});
    }
  };

  router.get('/policies', run(async (c, r) => {
    const {rows} = await c.query(`select distinct on (p.provider) p.*, k.failures, k.sampled_at, k.unavailable,
        k.open_incident_id, d.attempt_count, d.accepted_at,
        a.result as last_attempt_result
      from integration_alert_policies p left join integration_alert_checks k
        on (k.organization_id, k.legal_entity_id, k.provider, k.policy_id) = (p.organization_id, p.legal_entity_id, p.provider, p.id)
      left join integration_alert_dispatch d on d.incident_id = k.open_incident_id
      left join integration_alert_attempts a on (a.incident_id, a.attempt) = (d.incident_id, d.attempt_count)
      where (p.organization_id, p.legal_entity_id) = ($1,$2) order by p.provider, p.version desc`,
    integrationAlertScope(scopeFor(r)).slice(0,2));
    return {routeConfigured:Boolean(route), providers:integrationAlertProviders.map(provider => ({provider, configured:Boolean(sources[provider])})),
      policies:rows.map(row => ({...policySummary(row), routeCurrent:route?.destinationHash === row.route_hash,
        sampledAt:row.sampled_at, failures:row.failures, unavailable:row.unavailable, incidentId:row.open_incident_id,
        alertAttempts:row.attempt_count, alertAcceptedAt:row.accepted_at, alertLastResult:row.last_attempt_result}))};
  }));

  router.put('/policies/:provider', requirePermission('settings.manage'), run(async (c, r) => {
    const provider = z.enum(integrationAlertProviders).safeParse(r.params.provider);
    const parsed = saveInput.safeParse(r.body);
    if (!provider.success || !parsed.success) throw fault(400,'INTEGRATION_ALERT_INPUT','Use a supported provider and valid alert configuration.');
    const input = parsed.data, scope = scopeFor(r, provider.data), {sub:actor, activeRole} = r.user;
    await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))', [JSON.stringify([
      'integration-alert-config', scope.organization_id, scope.legal_entity_id, actor, input.requestId,
    ])]);
    await lockIntegrationAlert(c, scope);
    if (!await integrationAlertActor(c, scope, actor, activeRole, 'settings.manage', true) ||
      !await integrationAlertActor(c, scope, actor, activeRole, 'integrations.identity')) {
      throw fault(403,'INTEGRATION_ALERT_AUTHORITY','Current scoped integration and settings permissions are required.');
    }
    const fingerprint = createHash('sha256').update(JSON.stringify([provider.data, input])).digest('hex');
    const {rows:[receipt]} = await c.query(`select * from integration_alert_policies
      where (organization_id, legal_entity_id, actor_id, request_id) = ($1,$2,$3,$4)`,
    [...integrationAlertScope(scope).slice(0,2), actor, input.requestId]);
    if (receipt) {
      if (receipt.fingerprint !== fingerprint) throw fault(409,'INTEGRATION_ALERT_REPLAY_CONFLICT','The request ID belongs to different alert settings.');
      return {policy:policySummary(receipt), replayed:true};
    }
    const previous = await currentIntegrationAlert(c, scope);
    if ((previous?.id ?? null) !== input.expectedPolicyId || (!input.enabled && !previous?.enabled)) {
      throw fault(409,'INTEGRATION_ALERT_POLICY_CHANGED','Reload the current policy before changing it.');
    }
    if (input.enabled && (!route || !sources[provider.data])) {
      throw fault(409,'INTEGRATION_ALERT_ROUTE_UNAVAILABLE','Configure the provider and operational alert route before enabling this alert.');
    }
    const next = input.enabled ? {
      ...scope, failure_limit:input.failureLimit, window_minutes:input.windowMinutes,
      integration_user_id:input.integrationAdministrator.userId, integration_role:input.integrationAdministrator.role,
      operations_user_id:input.operationsOwner.userId, operations_role:input.operationsOwner.role,
      route_hash:route.destinationHash, locale:input.locale, subject:input.subject, message:input.message,
    } : previous;
    if (input.enabled && !await integrationAlertRecipientsCurrent(c, next)) {
      throw fault(403,'INTEGRATION_ALERT_RECIPIENT','Both mandatory recipients need a current role and access to the selected entity.');
    }
    const values = [...integrationAlertScope(scope), randomUUID(), (previous?.version ?? 0) + 1, input.enabled,
      next.failure_limit, next.window_minutes, next.integration_user_id, next.integration_role, next.operations_user_id, next.operations_role,
      next.route_hash, next.locale, next.subject, next.message, actor, activeRole, input.requestId, fingerprint, r.operationId, input.reason];
    const {rows:[saved]} = await c.query(`insert into integration_alert_policies
      (organization_id, legal_entity_id, provider, id, version, enabled, failure_limit, window_minutes, integration_user_id,
        integration_role, operations_user_id, operations_role, route_hash, locale, subject, message, actor_id, active_role,
        request_id, fingerprint, operation_id, reason) values (${values.map((_, index) => `$${index+1}`).join(',')}) returning *`, values);
    const {rows:[{ready}]} = await c.query(
      "select to_regprocedure('public.integration_alert_policy_audit(public.integration_alert_policies,boolean)') is not null as ready",
    );
    let evidence = {before_state:policySummary(previous), after_state:policySummary(saved)};
    if (ready) {
      await c.query("select set_config('workos.integration_alert_policy_correlation',$1,true)", [r.correlationId]);
      const {rows:[retained]} = await c.query(`select evidence.*
        from integration_alert_policies p cross join lateral integration_alert_policy_audit(p,true) evidence
        where p.id=$1`, [saved.id]);
      evidence = retained;
    }
    await audit(c, r, {module:'Integrations', action:'Configure Provider Degradation Alert', entityType:'IntegrationAlertPolicy',
      entityId:saved.id, oldValue:evidence.before_state, newValue:evidence.after_state, reason:input.reason,
      details:'Recorded an immutable provider alert policy version.'});
    return {policy:policySummary(saved), replayed:false};
  }));

  router.get('/incidents', run(async (c, r) => {
    const {rows} = await c.query(`select i.id, p.provider, i.event_key, i.policy_class, i.failures, i.sampled_at, i.operation_id,
        i.correlation_id, r.sampled_at as recovered_at, d.attempt_count, d.accepted_at, a.result as last_attempt_result
      from integration_alert_incidents i join integration_alert_policies p on p.id=i.policy_id
      join integration_alert_dispatch d on d.incident_id=i.id
      left join integration_alert_attempts a on (a.incident_id, a.attempt)=(d.incident_id, d.attempt_count)
      left join integration_alert_recoveries r on r.incident_id=i.id
      where (p.organization_id, p.legal_entity_id) = ($1,$2) order by i.sampled_at desc, i.id limit 50`,
    integrationAlertScope(scopeFor(r)).slice(0,2));
    return {incidents:rows};
  }));
  return router;
}
