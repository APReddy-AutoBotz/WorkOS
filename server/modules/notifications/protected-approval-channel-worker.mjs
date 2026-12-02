import {startPeriodicWorker} from '../../runtime-lifecycle.mjs';
import {protectedApprovalChannelAuthorizer} from './protected-approval-channel-authority.mjs';
import {graphTransportFailureCode} from './notification-providers.mjs';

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

async function claim(pool, providers) {
  return transact(pool, async client => {
    const {rows:[delivery]} = await client.query(`
      select id, channel, attempt_count from protected_approval_channel_deliveries
      where status = 'Pending' and next_attempt_at <= clock_timestamp()
      order by next_attempt_at, id limit 1 for update skip locked
    `);
    if (!delivery) return null;
    const attempt = delivery.attempt_count + 1;
    await client.query(`
      update protected_approval_channel_deliveries
      set status = 'Sending', next_attempt_at = null, attempt_count = $2 where id = $1
    `, [delivery.id, attempt]);
    const provider = providers.modeFor(delivery.channel);
    const {rows:[receipt]} = await client.query(`
      insert into protected_approval_channel_attempts (delivery_id, attempt, provider)
      values ($1, $2, $3) returning id
    `, [delivery.id, attempt, provider]);
    return {deliveryId:delivery.id, attemptId:receipt.id};
  });
}

async function settle(client, attempt, {
  outcome, code = null, statusCode = null, retryAfterSeconds = 0, graphFailureObserved = false,
}) {
  await client.query(`
    update protected_approval_channel_attempts
    set outcome = $2, code = $3, status_code = $4, graph_failure_observed = $5, settled_at = clock_timestamp()
    where id = $1
  `, [attempt.attempt_id, outcome, code, statusCode, graphFailureObserved]);
  const retry = outcome === 'NotDelivered' && attempt.attempt_count < maxAttempts;
  const status = retry ? 'Pending' : outcome === 'NotDelivered' ? 'Failed' : outcome;
  const retrySeconds = retry ? Math.max(60 * 2 ** (attempt.attempt_count - 1), retryAfterSeconds) : null;
  await client.query(`
    update protected_approval_channel_deliveries set status = $2,
      next_attempt_at = clock_timestamp() + make_interval(secs => $3::double precision)
    where id = $1
  `, [attempt.id, status, retrySeconds]);
}

async function recoverExpiredAttempt(pool) {
  return transact(pool, async client => {
    const {rows:[expired]} = await client.query(`
      select d.id, d.attempt_count, a.id as attempt_id
      from protected_approval_channel_attempts a
      join protected_approval_channel_deliveries d on (d.id, d.attempt_count) = (a.delivery_id, a.attempt)
      where a.outcome is null and d.status = 'Sending'
        and a.started_at <= clock_timestamp() - make_interval(secs => $1)
      order by a.started_at, a.id limit 1 for update of d, a skip locked
    `, [leaseSeconds]);
    if (!expired) return false;
    // A crash can occur after the provider accepts the send and before its
    // receipt commits. Expired claims require reconciliation instead of replay.
    await settle(client, expired, {outcome:'Unconfirmed', code:'ATTEMPT_EXPIRED'});
    return true;
  });
}

async function dispatch(pool, receipt, {providers, authorize}) {
  return transact(pool, async client => {
    const {rows:[attempt]} = await client.query(`
      select d.*, a.id as attempt_id, a.provider, p.subject, p.body
      from protected_approval_channel_deliveries d
      join protected_approval_channel_attempts a on (a.delivery_id, a.attempt) = (d.id, d.attempt_count)
      join protected_approval_channel_policies p on p.id = d.policy_id
      where d.id = $1 and a.id = $2 and d.status = 'Sending' and a.outcome is null
      for update of d, a
    `, [receipt.deliveryId, receipt.attemptId]);
    if (!attempt) return;
    if (providers.modeFor(attempt.channel) !== attempt.provider) {
      await settle(client, attempt, {outcome:'Suppressed', code:'CHANNEL_DISABLED'});
      return;
    }
    const identity = await authorize(client, attempt);
    if ('code' in identity) {
      await settle(client, attempt, {outcome:'Suppressed', code:identity.code});
      return;
    }
    const message = {subject:attempt.subject, body:attempt.body, requestId:attempt.attempt_id};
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
    await settle(client, attempt, outcome);
  });
}

export async function processProtectedApprovalChannels(pool, options, limit = 10) {
  if (!await pool.query("select to_regclass('public.protected_approval_channel_deliveries') as ready").then(result => result.rows[0]?.ready))
    return;
  for (let count = 0; count < limit; count++) {
    if (await recoverExpiredAttempt(pool)) continue;
    const receipt = await claim(pool, options.providers);
    if (!receipt) break;
    await dispatch(pool, receipt, options);
  }
}

export function startProtectedApprovalChannelWorker(pool, server, providers, approvalOptions) {
  const authorize = protectedApprovalChannelAuthorizer(providers, approvalOptions);
  const stop = startPeriodicWorker(async () => {
    try {
      if (pool) await processProtectedApprovalChannels(pool, {providers, authorize});
    } catch (error) {
      const code = /^[A-Z0-9]{5}$/.test(error?.code) ? error.code : 'UNAVAILABLE';
      console.error('Protected approval channel processing unavailable.', code);
    }
  });
  server.once('close', stop);
  return stop;
}
