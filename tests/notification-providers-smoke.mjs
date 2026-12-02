import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createNotificationProviders} from '../server/modules/notifications/notification-providers.mjs';

let unintendedRequests = 0;
const noNetwork = () => { unintendedRequests++; throw new Error('Unexpected network request'); };
const mock = createNotificationProviders({env: {}, fetchImpl: noNetwork});
assert.equal(mock.modeFor('InApp'), 'internal');
for (const [channel, send] of [['Email', mock.sendEmail], ['Teams', mock.sendTeams]]) {
  assert.equal(mock.modeFor(channel), 'mock');
  assert.deepEqual(await send('mock', {}), {});
}
assert.equal(mock.health.emailCredentialReady, true);
assert.equal(mock.health.teamsCredentialReady, true);
assert.equal(mock.health.graphCredentialReady, false);

const clientSecret = randomUUID();
const serviceToken = randomUUID();
const privateDetail = randomUUID();
const deliveryRequestId = randomUUID();
const env = {
  EMAIL_PROVIDER: 'graph', TEAMS_PROVIDER: 'graph',
  GRAPH_TENANT_ID: 'synthetic-tenant', GRAPH_CLIENT_ID: 'synthetic-client', GRAPH_CLIENT_SECRET: clientSecret,
  SMTP_FROM: 'synthetic-mailbox@example.invalid', TEAMS_APP_ID: 'synthetic-app', TEAMS_ACTIVITY_TYPE: 'syntheticActivity',
};
const incomplete = createNotificationProviders({env:{...env, GRAPH_CLIENT_SECRET: undefined}, fetchImpl:noNetwork});
assert.equal(incomplete.health.emailCredentialReady, false);
assert.equal(incomplete.health.teamsCredentialReady, false);
await assert.rejects(incomplete.sendEmail('graph', {recipient:{email:'recipient@example.invalid'}}), /credentials are not configured/);
const unsupported = createNotificationProviders({env:{...env, EMAIL_PROVIDER: privateDetail, TEAMS_PROVIDER: 'internal'}, fetchImpl:noNetwork});
assert.equal(unsupported.modeFor('Email'), 'unknown');
assert.equal(unsupported.modeFor('Teams'), 'unknown');
assert.equal(unsupported.health.emailCredentialReady, false);
assert.equal(unsupported.health.teamsCredentialReady, false);
assert.equal(JSON.stringify(unsupported.health).includes(privateDetail), false);
await assert.rejects(unsupported.sendEmail(unsupported.modeFor('Email'), {}), /provider is not supported/);
await assert.rejects(unsupported.sendTeams(unsupported.modeFor('Teams'), {}), /provider is not supported/);
assert.equal(unintendedRequests, 0);

let tokenRequests = 0;
let outcome = 'accepted';
const payloads = [];
const graph = createNotificationProviders({env, async fetchImpl(url, options) {
  assert.equal(options.method, 'POST');
  assert.equal(options.redirect, 'error');
  assert.ok(options.signal instanceof AbortSignal);
  const target = new URL(url);
  if (target.origin === 'https://login.microsoftonline.com') {
    assert.equal(target.pathname, '/synthetic-tenant/oauth2/v2.0/token');
    assert.equal(options.body.get('client_id'), 'synthetic-client');
    assert.equal(options.body.get('scope'), 'https://graph.microsoft.com/.default');
    assert.equal(options.body.get('client_secret'), clientSecret);
    tokenRequests++;
    return Response.json({access_token:serviceToken, expires_in:3600});
  }
  assert.equal(target.origin, 'https://graph.microsoft.com');
  assert.equal(options.headers.Authorization, `Bearer ${serviceToken}`);
  payloads.push({path:target.pathname, body:JSON.parse(options.body)});
  if (outcome === 'unconfirmed') throw new Error(privateDetail);
  if (outcome === 'refused') {
    assert.equal(options.headers['client-request-id'], deliveryRequestId);
    return new Response(privateDetail, {status:429, headers:{'Retry-After':'75'}});
  }
  if (outcome === 'indeterminate') return new Response(privateDetail, {status:503});
  return new Response(null, {status:target.pathname.endsWith('sendMail') ? 202 : 204});
}});
assert.equal(graph.health.emailCredentialReady, true);
assert.equal(graph.health.teamsCredentialReady, true);
for (const value of [clientSecret, serviceToken, env.SMTP_FROM]) {
  assert.equal(JSON.stringify(graph.health).includes(value), false);
}
const email = {recipient:{email:'recipient@example.invalid'}, subject:'Synthetic notification', body:'Synthetic body'};
assert.deepEqual(await graph.sendEmail('graph', email), {statusCode:202});
assert.deepEqual(await graph.sendEmail('graph', email), {statusCode:202});
assert.equal(tokenRequests, 1);
assert.deepEqual(payloads[0], {
  path:'/v1.0/users/synthetic-mailbox%40example.invalid/sendMail',
  body:{message:{subject:email.subject, body:{contentType:'Text',content:email.body},
    toRecipients:[{emailAddress:{address:email.recipient.email}}]}, saveToSentItems:false},
});
const teams = {teamsUser:'synthetic/linked-user', subject:email.subject, body:email.body};
assert.deepEqual(await graph.sendTeams('graph', {...teams, actionUrl:'https://workos.example.invalid/'}), {statusCode:204});
assert.deepEqual(await graph.sendTeams('graph', {...teams, actionUrl:'https://teams.microsoft.com/l/task/synthetic'}), {statusCode:204});
assert.equal(tokenRequests, 2);
assert.equal(payloads[2].path, '/v1.0/users/synthetic%2Flinked-user/teamwork/sendActivityNotification');
assert.equal(payloads[2].body.topic.webUrl, 'https://teams.microsoft.com/l/app/synthetic-app');
assert.equal(payloads[2].body.activityType, 'syntheticActivity');
assert.equal(payloads[3].body.topic.webUrl, 'https://teams.microsoft.com/l/task/synthetic');

outcome = 'refused';
await assert.rejects(graph.sendEmail('graph', {...email, requestId:deliveryRequestId}), {
  message:'Graph delivery was refused', deliveryOutcome:'NotDelivered', statusCode:429, retryAfterSeconds:75,
});
outcome = 'indeterminate';
await assert.rejects(graph.sendEmail('graph', email), {
  message:'Graph delivery could not be confirmed', deliveryOutcome:'Unconfirmed',
});
outcome = 'unconfirmed';
await assert.rejects(graph.sendTeams('graph', teams), {
  message:'Graph request could not be confirmed', deliveryOutcome:'Unconfirmed',
});
assert.equal(payloads.length, 7, 'delivery failures must not automatically repeat a send');

let oversizedRequests = 0;
const oversizedToken = serviceToken.padEnd(65_536, serviceToken);
const oversized = createNotificationProviders({env, async fetchImpl() {
  oversizedRequests++;
  return Response.json({access_token:oversizedToken});
}});
await assert.rejects(oversized.sendEmail('graph', email), {
  message:'Graph token response was invalid', deliveryOutcome:'NotDelivered',
});
assert.equal(oversizedRequests, 1, 'an invalid token must prevent delivery');
console.log('Notification Graph and mock adapters, bounded transport, credential readiness and safe failure receipts passed.');
