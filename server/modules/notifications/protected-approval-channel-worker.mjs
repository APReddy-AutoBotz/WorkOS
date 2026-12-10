import {startPeriodicWorker} from '../../runtime-lifecycle.mjs';
import {legacyChannelLedger, legacyChannelAuthorizer} from './legacy-channel-delivery.mjs';
import {protectedApprovalChannelAuthorizer} from './protected-approval-channel-authority.mjs';
import {approvalCompletionChannelLedger, approvalStageChannelLedger, assignmentNoticeChannelLedger, commercialPromptChannelLedger, commercialRiskChannelLedger, invoiceActionChannelLedger, invoiceSuccessChannelLedger, protectedApprovalChannelLedger, restoreApprovalCompletionProjection, workPeriodChannelLedger} from './protected-approval-channel-queue.mjs';
import {graphTransportFailureCode} from './notification-providers.mjs';
import {assembleInformationalDigest, informationalDigestLedger, informationalDigestMessage} from './informational-digest-queue.mjs';

const leaseSeconds = 120;
const maxAttempts = 8;

async function transact(pool, work) {
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query('begin');
    const result = await work(client);
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback').catch(() => { discard = true; });
    throw error;
  } finally {
    client.release(discard);
  }
}

async function claim(pool, providers, ledger) {
  return transact(pool, async client => {
    const {rows:[delivery]} = await client.query(`
      select id, channel, attempt_count from ${ledger.deliveries}
      where status = 'Pending' and next_attempt_at <= clock_timestamp()
      order by next_attempt_at, id limit 1 for update skip locked
    `);
    if (!delivery) return null;
    const attempt = delivery.attempt_count + 1;
    await client.query(`
      update ${ledger.deliveries}
      set status = 'Sending', next_attempt_at = null, attempt_count = $2 where id = $1
    `, [delivery.id, attempt]);
    const provider = providers.modeFor(delivery.channel);
    const {rows:[receipt]} = await client.query(`
      insert into ${ledger.attempts} (delivery_id, attempt, provider)
      values ($1, $2, $3) returning id
    `, [delivery.id, attempt, provider]);
    return {deliveryId:delivery.id, attemptId:receipt.id};
  });
}

async function settle(client, attempt, ledger, {
  outcome, code = null, statusCode = null, retryAfterSeconds = 0, graphFailureObserved = false,
}) {
  await client.query(`
    update ${ledger.attempts}
    set outcome = $2, code = $3, status_code = $4, graph_failure_observed = $5, settled_at = clock_timestamp()
    where id = $1
  `, [attempt.attempt_id, outcome, code, statusCode, graphFailureObserved]);
  const retry = outcome === 'NotDelivered' && attempt.attempt_count < maxAttempts;
  const status = retry ? 'Pending' : outcome === 'NotDelivered' ? 'Failed' : outcome;
  const retrySeconds = retry ? Math.max(60 * 2 ** (attempt.attempt_count - 1), retryAfterSeconds) : null;
  await client.query(`
    update ${ledger.deliveries} set status = $2,
      next_attempt_at = clock_timestamp() + make_interval(secs => $3::double precision)
    where id = $1
  `, [attempt.id, status, retrySeconds]);
}

async function recoverExpiredAttempt(pool, ledger) {
  return transact(pool, async client => {
    const {rows:[expired]} = await client.query(`
      select d.id, d.attempt_count, a.id as attempt_id
      from ${ledger.attempts} a
      join ${ledger.deliveries} d on (d.id, d.attempt_count) = (a.delivery_id, a.attempt)
      where a.outcome is null and d.status = 'Sending'
        and a.started_at <= clock_timestamp() - make_interval(secs => $1)
      order by a.started_at, a.id limit 1 for update of d, a skip locked
    `, [leaseSeconds]);
    if (!expired) return false;
    // A crash can occur after the provider accepts the send and before its
    // receipt commits. Expired claims require reconciliation instead of replay.
    await settle(client, expired, ledger, {outcome:'Unconfirmed', code:'ATTEMPT_EXPIRED'});
    return true;
  });
}

async function dispatch(pool, receipt, {providers, authorize}, ledger) {
  return transact(pool, async client => {
    const {rows:[attempt]} = await client.query(`
      select d.*, a.id as attempt_id, a.provider
        ${ledger.policies ? ', p.subject, p.body' : ''}
        ${ledger.eventKeys ? ', p.event_key' : ''}
      from ${ledger.deliveries} d
      join ${ledger.attempts} a on (a.delivery_id, a.attempt) = (d.id, d.attempt_count)
      ${ledger.policies ? `join ${ledger.policies} p on p.id = d.policy_id` : ''}
      where d.id = $1 and a.id = $2 and d.status = 'Sending' and a.outcome is null
      for update of d, a
    `, [receipt.deliveryId, receipt.attemptId]);
    if (!attempt) return;
    if (providers.modeFor(attempt.channel) !== attempt.provider) {
      await settle(client, attempt, ledger, {outcome:'Suppressed', code:'CHANNEL_DISABLED'});
      return;
    }
    const identity = await authorize(client, attempt);
    if ('code' in identity) {
      await settle(client, attempt, ledger, {outcome:'Suppressed', code:identity.code});
      return;
    }
    const message = {subject:identity.subject ?? attempt.subject, body:identity.body ?? attempt.body,
      requestId:attempt.attempt_id};
    let outcome;
    try {
      const sent = attempt.channel === 'Email'
        ? await providers.sendEmail(attempt.provider, {...message, recipient:{email:identity.email}})
        : await providers.sendTeams(attempt.provider, {...message, teamsUser:identity.teamsUser});
      outcome = {outcome:'Accepted', statusCode:sent.statusCode ?? null};
    } catch (error) {
      outcome = error?.deliveryOutcome === 'NotDelivered'
        ? {outcome:'NotDelivered', code:'PROVIDER_REJECTED'}
        : {outcome:'Unconfirmed', code:'PROVIDER_UNCONFIRMED'};
      outcome.graphFailureObserved = attempt.provider === 'graph' && error?.code === graphTransportFailureCode;
      if (Number.isInteger(error?.statusCode) && error.statusCode >= 300 && error.statusCode <= 599)
        outcome.statusCode = error.statusCode;
      if (Number.isSafeInteger(error?.retryAfterSeconds) && error.retryAfterSeconds > 0)
        outcome.retryAfterSeconds = error.retryAfterSeconds;
    }
    await settle(client, attempt, ledger, outcome);
  });
}

async function processChannels(pool, options, ledger, limit) {
  const {rows:[schema]} = await pool.query(`
    select to_regclass($1) is not null
      and to_regprocedure('public.integration_alert_scope_current(text,text)') is not null as ready
  `, [`public.${ledger.deliveries}`]);
  if (!schema.ready) return;
  for (let count = 0; count < limit; count++) {
    if (await recoverExpiredAttempt(pool, ledger)) continue;
    let receipt = await claim(pool, options.providers, ledger);
    if (!receipt && options.assemble && await transact(pool, options.assemble)) {
      receipt = await claim(pool, options.providers, ledger);
    }
    if (!receipt) break;
    await dispatch(pool, receipt, options, ledger);
  }
}

export function processProtectedApprovalChannels(pool, options, limit = 10) {
  return processChannels(pool, options, protectedApprovalChannelLedger, limit);
}

export function processLegacyNotificationChannels(pool, providers, limit = 10) {
  return processChannels(pool, {providers, authorize:legacyChannelAuthorizer(providers)}, legacyChannelLedger, limit);
}

async function retryCompletionProjection(client) {
  const {rows:[failure]} = await client.query(`
    select f.id,f.organization_id,f.legal_entity_id,f.source_kind,f.operation_id
    from approval_completion_channel_enqueue_failures f
    join approval_completion_queue_recovery_state state on state.id=f.id
    where state.status='Pending' and state.next_attempt_at<=clock_timestamp()
    order by state.next_attempt_at,f.id limit 1 for update of f skip locked
  `);
  if (!failure) return false;
  // Another recovery can commit while this statement acquires its row lock.
  // Recheck the latest state under that lock before making any projection.
  const {rows:[state]} = await client.query(`
    select attempts from approval_completion_queue_recovery_state
    where id=$1 and status='Pending' and next_attempt_at<=clock_timestamp()
  `, [failure.id]);
  if (!state) return true;

  await client.query('savepoint retry_completion_projection');
  let outcome = 'Recovered';
  try {
    await restoreApprovalCompletionProjection(client, failure);
  } catch {
    await client.query('rollback to savepoint retry_completion_projection');
    outcome = 'Unavailable';
  }
  await client.query('release savepoint retry_completion_projection');
  await client.query(`
    insert into approval_completion_queue_recovery_attempts(failure_id,attempt,outcome)
    values($1,$2,$3)
  `, [failure.id, state.attempts + 1, outcome]);
  return true;
}

export async function processApprovalCompletionQueueRecovery(pool, limit = 5) {
  const {rows:[schema]} = await pool.query("select to_regclass('public.approval_completion_queue_recovery_state') as ready");
  if (!schema.ready) return;
  for (let count = 0; count < limit; count++) {
    if (!await transact(pool, retryCompletionProjection)) break;
  }
}

function startChannelWorker(pool, providers, approvalOptions, ...definitions) {
  const tasks = definitions.map(([ledger, name, options]) => ({ledger, name, options:options ?? {
    providers, authorize:protectedApprovalChannelAuthorizer(providers, approvalOptions, ledger),
  }}));
  return startPeriodicWorker(async () => {
    if (!pool) return;
    await Promise.all(tasks.map(async ({ledger, name, options}) => {
      if (options.recoverProjection) {
        await options.recoverProjection(pool).catch(() => console.error('Approval completion queue recovery unavailable.'));
      }
      try {
        await processChannels(pool, options, ledger, 10);
      } catch (error) {
        const code = /^[A-Z0-9]{5}$/.test(error?.code) ? error.code : 'UNAVAILABLE';
        console.error(`${name} channel processing unavailable.`, code);
      }
    }));
  });
}

export function startNotificationChannelWorkers(pool, server, providers, approvalOptions) {
  const digestOptions = {providers, authorize:informationalDigestMessage(providers, approvalOptions),
    assemble:assembleInformationalDigest};
  const completionOptions = {providers,
    authorize:protectedApprovalChannelAuthorizer(providers, approvalOptions, approvalCompletionChannelLedger),
    recoverProjection:processApprovalCompletionQueueRecovery};
  const workers = [
    startChannelWorker(pool, providers, approvalOptions, [protectedApprovalChannelLedger, 'Protected approval']),
    startChannelWorker(pool, providers, approvalOptions, [workPeriodChannelLedger, 'Work-period']),
    startChannelWorker(pool, providers, approvalOptions,
      [approvalStageChannelLedger, 'Approval-stage'], [commercialPromptChannelLedger, 'Commercial pre-submission'],
      [commercialRiskChannelLedger, 'Commercial risk'], [invoiceActionChannelLedger, 'Invoice remediation'],
      [approvalCompletionChannelLedger, 'Approval completion', completionOptions], [invoiceSuccessChannelLedger, 'Invoice completion'],
      [legacyChannelLedger, 'Legacy approval and allocation', {providers, authorize:legacyChannelAuthorizer(providers)}],
      [informationalDigestLedger, 'Informational digest', digestOptions]),
  ];
  const stop = () => Promise.all(workers.map(stopWorker => stopWorker()));
  server.once('close', stop);
  return stop;
}

export function processAssignmentNoticeChannels(pool, providers, approvalOptions) {
  const authorize = protectedApprovalChannelAuthorizer(providers, approvalOptions, assignmentNoticeChannelLedger);
  return processChannels(pool, {providers, authorize}, assignmentNoticeChannelLedger, 10);
}
