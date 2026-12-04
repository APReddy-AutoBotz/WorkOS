// Only preloaded in the disposable API child. No request leaves the process.
import pg from 'pg';

let protectedMailRefused = false;
let digestMailRefused = false;
let manualActionRefused = false;
const manualDb = process.env.WORKOS_FIXTURE_MANUAL_TEAMS === 'true' ? new pg.Pool({connectionString:process.env.DATABASE_URL}) : null;
globalThis.fetch = async (url, options) => {
  const target = new URL(url);
  if (options.method === 'POST' && target.origin === 'https://login.microsoftonline.com' &&
      target.pathname === '/tenant-fixture/oauth2/v2.0/token')
    return Response.json({access_token:crypto.randomUUID(),expires_in:3600});
  if (options.method === 'POST' && target.origin === 'https://graph.microsoft.com' &&
      target.pathname.endsWith('/teamwork/sendActivityNotification')) {
    const digest = JSON.parse(options.body);
    if (manualDb) {
      const title = digest.topic.value;
      const attemptId = options.headers['client-request-id'] ?? null;
      const deferred = title === 'Synthetic deferred Teams action';
      const retryable = title === 'Synthetic retryable Teams action' && !manualActionRefused;
      const refused = deferred || retryable;
      if (retryable) manualActionRefused = true;
      await manualDb.query(`insert into synthetic_teams_provider_calls(title,attempt_id,reservation_visible,result)
        select $1,$2,exists(select from teams_action_send_attempts attempt join audit_logs audit
          on audit.operation_id=attempt.operation_id and audit.action='Reserve Teams Action Notification'
          where attempt.id::text=$2 and attempt.finished_at is null),$3`, [title,attemptId,refused?'Refused':'Accepted']);
      if (refused) return new Response('Synthetic Teams rate limit',{status:429,headers:{'Retry-After':deferred?'60':'0'}});
      if (title === 'Synthetic uncertain Teams action') throw new Error('Synthetic lost Teams response');
      return new Response(null,{status:204});
    }
    if (digest.topic.value === 'Synthetic digest approval ready' &&
        digest.previewText.content === '• Synthetic digest approval ready\n/notifications' &&
        options.headers['client-request-id']) {
      throw new Error('Synthetic unconfirmed digest activity');
    }
    if (JSON.parse(options.body).topic.value === 'Synthetic protected Teams timeout' && options.headers['client-request-id']) {
      throw new Error('Synthetic private collaboration timeout');
    }
    if (JSON.parse(options.body).topic.value === 'Synthetic rejected Teams activity') {
      return new Response('synthetic-private-collaboration-provider-detail',{status:503});
    }
    return new Response(null,{status:204});
  }
  if (options.method === 'POST' && target.origin === 'https://graph.microsoft.com' &&
      target.pathname === '/v1.0/users/sender%40example.invalid/sendMail') {
    const payload = JSON.parse(options.body);
    if (payload.message.subject.endsWith(' (+1)') &&
        payload.message.body.content.includes('Synthetic digest approval ready')) {
      const lines = payload.message.body.content.split('\n');
      if (!options.headers['client-request-id'] || lines.length !== 3 ||
          !lines.includes('• Synthetic digest approval ready') || !lines.includes('• Invoice result available') ||
          lines[2] !== '/notifications' ||
          payload.message.toRecipients[0].emailAddress.address !== 'synthetic-invoice-success@example.test') {
        throw new Error('Unexpected digest mail content or recipient.');
      }
      if (!digestMailRefused) {
        digestMailRefused = true;
        return new Response('Synthetic retryable digest refusal',{status:429});
      }
    }
    if (payload.message.subject === 'Synthetic protected approval email') {
      if (!options.headers['client-request-id'] ||
          payload.message.body.content !== 'Open the signed-in workspace to review your approval notification.' ||
          payload.message.toRecipients[0].emailAddress.address !== 'synthetic-staged-correction@example.test') {
        throw new Error('Unexpected protected email content or recipient.');
      }
      if (!protectedMailRefused) {
        protectedMailRefused = true;
        return new Response('synthetic-private-rejection-detail', {status:429});
      }
    }
    if (payload.message.subject === 'Synthetic rejected mail') {
      return new Response('synthetic-private-mail-provider-detail',{status:503});
    }
    return new Response(null,{status:202});
  }
  throw new Error('Unexpected fixture request');
};
