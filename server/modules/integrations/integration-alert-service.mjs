import {randomUUID} from 'node:crypto';
import {startPeriodicWorker} from '../../runtime-lifecycle.mjs';

export const integrationAlertProviders = ['graph_email', 'graph_teams', 'finance_https'];
const providerNames = {graph_email: 'Graph Email', graph_teams: 'Graph Teams', finance_https: 'HTTPS finance'};
const graphEvents = {graph_email: 'EmailNotificationFailed', graph_teams: 'TeamsNotificationFailed'};
const graphChannels = {graph_email: 'Email', graph_teams: 'Teams'};
export const integrationAlertEventKey = 'integration.delivery_failed_or_degraded';
export const allowedAlertTemplate = text => !/[{}]/.test(text.replace(/\{\{(?:provider|failureCount|windowMinutes)\}\}/g, ''));

export async function integrationAlertTransaction(pool, run) {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const result = await run(client);
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export const integrationAlertScope = scope => [scope.organization_id, scope.legal_entity_id, scope.provider];
export const lockIntegrationAlert = (client, scope) => client.query(
  'select pg_advisory_xact_lock(hashtextextended($1, 0))',
  [JSON.stringify(['integration-alert', ...integrationAlertScope(scope)])],
);
export const currentIntegrationAlert = async (client, scope) => (await client.query(`select * from integration_alert_policies
  where (organization_id, legal_entity_id, provider) = ($1, $2, $3) order by version desc limit 1`,
integrationAlertScope(scope))).rows[0];

const lockIntegrationAuthorityScope = (client, scopeIds) => client.query(`
  select o.id from organizations o join legal_entities l on l.organization_id = o.id
  where (o.id, l.id) = ($1, $2) for share of o, l`, scopeIds);

export async function lockCurrentOperationalAlertScope(client, {organizationId, legalEntityId}) {
  const scopeIds = [organizationId, legalEntityId];
  await lockIntegrationAuthorityScope(client, scopeIds);
  // Read the effective profile after any concurrent profile publication commits.
  const {rows:[authority]} = await client.query('select integration_alert_scope_current($1,$2) as current', scopeIds);
  return authority.current;
}

export async function integrationAlertActor(client, scope, actor, role, permission, lock = false) {
  const args = [scope.organization_id, scope.legal_entity_id, actor, role, permission];
  if (lock) {
    await lockIntegrationAuthorityScope(client, args.slice(0, 2));
    await client.query('select lock_commercial_candidate_identity($1, $2, $3, $4)', args.slice(0, 4));
  }
  return (await client.query('select integration_alert_identity_current($1,$2,$3,$4,$5) valid', args)).rows[0].valid;
}

export async function integrationAlertRecipientsCurrent(client, policy) {
  const roles = [
    [policy.integration_user_id, policy.integration_role, ['integrations.identity', 'notifications.view']],
    [policy.operations_user_id, policy.operations_role, ['notifications.view']],
  ].sort(([a], [b]) => a.localeCompare(b));
  for (const [actor, role, permissions] of roles) {
    for (const [i, permission] of permissions.entries()) {
      if (!await integrationAlertActor(client, policy, actor, role, permission, i === 0)) return false;
    }
  }
  return true;
}

const scopeOf = policy => ({organizationId: policy.organization_id, legalEntityId: policy.legal_entity_id});
async function failureSample(client, policy, source) {
  const finance = policy.provider === 'finance_https';
  const parameters = [policy.organization_id, policy.legal_entity_id, policy.window_minutes,
    finance ? source : graphEvents[policy.provider]];
  // Keep sampling time and window edges in PostgreSQL, including microseconds.
  const counts = finance
    ? `from invoice_provider_attempts a join invoice_provider_exports e on e.id = a.export_id
       where (e.organization_id, e.legal_entity_id, e.destination_hash) = ($1,$2,$4)
         and a.result in ('unconfirmed','permanently_rejected') and a.attempted_at > since and a.attempted_at <= sampled`
    : `from integration_event_logs e where (e.organization_id, e.legal_entity_id, e.event_type) = ($1,$2,$4)
         and e.status = 'Failed' and e.response_payload->>'mode' = 'graph'
         and e.created_at > since and e.created_at <= sampled`;
  let protectedFailures = '';
  if (!finance) {
    const {rows:[schema]} = await client.query(`
      select to_regclass('public.protected_approval_graph_failures') as available,
        to_regclass('public.approval_stage_graph_failures') as stage,
        to_regclass('public.assignment_notice_graph_failures') as assignment,
        to_regclass('public.commercial_prompt_graph_failures') as commercial_prompt,
        to_regclass('public.commercial_risk_graph_failures') as commercial_risk,
        to_regclass('public.invoice_action_graph_failures') as invoice_action,
        to_regclass('public.approval_completion_graph_failures') as completion,
        to_regclass('public.invoice_success_graph_failures') as invoice_success,
        to_regclass('public.informational_digest_graph_failures') as digest
    `);
    if (schema.available) {
      parameters.push(graphChannels[policy.provider]);
      protectedFailures = ` + (select count(*) from protected_approval_graph_failures p
        where (p.organization_id, p.legal_entity_id, p.channel) = ($1,$2,$5)
          and p.observed_at > since and p.observed_at <= sampled)`;
      if (schema.stage) protectedFailures += ` + (select count(*) from approval_stage_graph_failures p
        where (p.organization_id, p.legal_entity_id, p.channel) = ($1,$2,$5)
          and p.observed_at > since and p.observed_at <= sampled)`;
      if (schema.assignment) protectedFailures += ` + (select count(*) from assignment_notice_graph_failures p
        where (p.organization_id, p.legal_entity_id, p.channel) = ($1,$2,$5)
          and p.observed_at > since and p.observed_at <= sampled)`;
      if (schema.commercial_prompt) protectedFailures += ` + (select count(*) from commercial_prompt_graph_failures p
        where (p.organization_id, p.legal_entity_id, p.channel) = ($1,$2,$5)
          and p.observed_at > since and p.observed_at <= sampled)`;
      if (schema.commercial_risk) protectedFailures += ` + (select count(*) from commercial_risk_graph_failures p
        where (p.organization_id, p.legal_entity_id, p.channel) = ($1,$2,$5)
          and p.observed_at > since and p.observed_at <= sampled)`;
      if (schema.invoice_action) protectedFailures += ` + (select count(*) from invoice_action_graph_failures p
        where (p.organization_id, p.legal_entity_id, p.channel) = ($1,$2,$5)
          and p.observed_at > since and p.observed_at <= sampled)`;
      if (schema.completion) protectedFailures += ` + (select count(*) from approval_completion_graph_failures p
        where (p.organization_id, p.legal_entity_id, p.channel) = ($1,$2,$5)
          and p.observed_at > since and p.observed_at <= sampled)`;
      if (schema.invoice_success) protectedFailures += ` + (select count(*) from invoice_success_graph_failures p
        where (p.organization_id, p.legal_entity_id, p.channel) = ($1,$2,$5)
          and p.observed_at > since and p.observed_at <= sampled)`;
      if (schema.digest) protectedFailures += ` + (select count(*) from informational_digest_graph_failures p
        where (p.organization_id, p.legal_entity_id, p.channel) = ($1,$2,$5)
          and p.observed_at > since and p.observed_at <= sampled)`;
    }
  }
  const {rows:[sample]} = await client.query(`with bounds as (select statement_timestamp() sampled,
        statement_timestamp() - make_interval(mins => $3::int) since)
    select sampled::text, since::text, ((select count(*) ${counts})${protectedFailures})::int failures from bounds`,
  parameters);
  return sample;
}

const recordCheck = (client, policy, sample, incidentId, unavailable = null) => client.query(`insert into integration_alert_checks
  (organization_id, legal_entity_id, provider, policy_id, sampled_at, failures, open_incident_id, unavailable)
  values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict (organization_id, legal_entity_id, provider) do update
  set policy_id=excluded.policy_id, sampled_at=excluded.sampled_at, failures=excluded.failures,
      open_incident_id=excluded.open_incident_id, unavailable=excluded.unavailable`,
[...integrationAlertScope(policy), policy.id, sample.sampled, sample.failures, incidentId, unavailable]);

async function observeIntegrationAlert(client, scope, {sources, audit}) {
  await lockIntegrationAlert(client, scope);
  const policy = await currentIntegrationAlert(client, scope);
  if (!policy?.enabled) return;
  const {rows:[previous]} = await client.query(`select * from integration_alert_checks
    where (organization_id, legal_entity_id, provider) = ($1,$2,$3)`, integrationAlertScope(policy));
  const open = previous?.open_incident_id ?? null;
  const source = sources[policy.provider];
  if (!source) {
    const {rows:[clock]} = await client.query('select statement_timestamp()::text sampled');
    await recordCheck(client, policy, {...clock, failures:previous?.failures ?? 0}, open, 'SOURCE_UNAVAILABLE');
    return;
  }
  const sample = await failureSample(client, policy, source);
  if (sample.failures < policy.failure_limit) {
    if (open) {
      const operationId = `integration-alert/${open}/recovery`;
      await client.query(`insert into integration_alert_recoveries (incident_id, policy_id, sampled_at, failures)
        values ($1,$2,$3,$4)`, [open, policy.id, sample.sampled, sample.failures]);
      await audit(client, {operationId, correlationId:randomUUID(), organizationScope:scopeOf(policy)}, {
        module:'Integrations', action:'Recover Provider Degradation', entityType:'IntegrationAlert', entityId:open,
        source:'System', oldValue:{status:'degraded'}, newValue:{status:'recovered', failures:sample.failures},
        details:'The provider failure count fell below the configured threshold.',
      });
    }
    await recordCheck(client, policy, sample, null);
    return;
  }
  if (open) {
    await recordCheck(client, policy, sample, open);
    return;
  }
  if (!await integrationAlertRecipientsCurrent(client, policy)) {
    await recordCheck(client, policy, sample, null, 'RECIPIENT_UNAVAILABLE');
    return;
  }

  const id = randomUUID(), correlationId = randomUUID(), operationId = `integration-alert/${id}`;
  const variables = {provider:providerNames[policy.provider], failureCount:sample.failures, windowMinutes:policy.window_minutes};
  const render = template => template.replace(/\{\{(provider|failureCount|windowMinutes)\}\}/g, (_, key) => variables[key]);
  await client.query(`insert into integration_alert_incidents
    (id, policy_id, sampled_at, window_start, failures, title, body, operation_id, correlation_id)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
  [id, policy.id, sample.sampled, sample.since, sample.failures, render(policy.subject), render(policy.message), operationId, correlationId]);
  await client.query(`insert into integration_alert_recipients (id, incident_id, user_id, integration_role, operations_role)
    select gen_random_uuid(), $1, user_id, integration_role, operations_role from integration_alert_expected_recipients($2)`, [id, policy.id]);
  await client.query('insert into integration_alert_dispatch (incident_id) values ($1)', [id]);
  await audit(client, {operationId, correlationId, organizationScope:scopeOf(policy)}, {
    module:'Integrations', action:'Open Provider Degradation', entityType:'IntegrationAlert', entityId:id,
    source:'System', newValue:{provider:policy.provider, policyId:policy.id, failures:sample.failures, status:'degraded'},
    details:'The provider breached the configured threshold and the mandatory recipients were recorded.',
  });
  await recordCheck(client, policy, sample, id);
}

async function dispatchIntegrationAlert(client, {route, audit}) {
  const {rows:[event]} = await client.query(`select i.id, p.provider, i.event_key, i.policy_class, i.operation_id,
      i.correlation_id, i.sampled_at, i.window_start, i.failures, p.route_hash, d.attempt_count,
      p.organization_id, p.legal_entity_id
    from integration_alert_dispatch d join integration_alert_incidents i on i.id = d.incident_id
    join integration_alert_policies p on p.id = i.policy_id
    where d.accepted_at is null and d.next_attempt_at <= now()
    order by d.next_attempt_at, i.id limit 1 for update of d skip locked`);
  if (!event) return false;

  const scope = scopeOf(event);
  let result = 'route_unavailable';
  if (route?.destinationHash === event.route_hash && await lockCurrentOperationalAlertScope(client, scope)) {
    const accepted = await route.deliver({schemaVersion:'workos-integration-alert/1', operationId:event.operation_id,
      correlationId:event.correlation_id, eventKey:event.event_key, policyClass:event.policy_class, provider:event.provider,
      ...scope,
      sampledAt:event.sampled_at, windowStart:event.window_start, failures:event.failures});
    result = accepted ? 'accepted' : 'unconfirmed';
  }
  const attempt = event.attempt_count + 1;
  await client.query('insert into integration_alert_attempts (incident_id, attempt, result) values ($1,$2,$3)', [event.id, attempt, result]);
  await client.query(`update integration_alert_dispatch set attempt_count = $2,
    accepted_at = case when $3 = 'accepted' then clock_timestamp() end,
    next_attempt_at = clock_timestamp() + make_interval(secs => $4::int) where incident_id = $1`,
  [event.id, attempt, result, Math.min(900, 30 * 2 ** Math.min(attempt - 1, 5))]);
  await audit(client, {operationId:event.operation_id, correlationId:event.correlation_id, organizationScope:scope}, {
    module:'Integrations', action:'Dispatch Provider Degradation Alert', entityType:'IntegrationAlert', entityId:event.id,
    source:'System', oldValue:{status:'pending', attempt:attempt - 1}, newValue:{status:result, attempt, provider:event.provider},
    details:'Recorded the sanitized operational route result.',
  });
  return true;
}

export async function processIntegrationAlerts(pool, options) {
  const {rows:scopes} = await pool.query(`select * from (
    select distinct on (organization_id, legal_entity_id, provider) organization_id, legal_entity_id, provider, enabled
    from integration_alert_policies order by organization_id, legal_entity_id, provider, version desc
  ) current_policies where enabled`);
  for (const scope of scopes) {
    try { await integrationAlertTransaction(pool, client => observeIntegrationAlert(client, scope, options)); }
    catch { options.logError?.('INTEGRATION_ALERT_OBSERVATION_FAILED', scope); }
  }
  // One bounded external request per worker tick. Separate replicas may process other rows.
  await integrationAlertTransaction(pool, client => dispatchIntegrationAlert(client, options));
}

export function startIntegrationAlertWorker(pool, server, options) {
  const stop = startPeriodicWorker(async () => {
    try { await processIntegrationAlerts(pool, options); }
    catch { options.logError?.('INTEGRATION_ALERT_WORKER_UNAVAILABLE'); }
  });
  server.once('close', stop);
  return stop;
}
