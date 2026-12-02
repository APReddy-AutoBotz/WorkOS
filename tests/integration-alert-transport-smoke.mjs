import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createOperationalAlertRoute} from '../server/modules/integrations/operational-alert-route.mjs';

const token = randomUUID();
const endpoint = 'https://operations.example.invalid/alerts';
const withUserInfo = new URL(endpoint);
withUserInfo.username = 'synthetic';
assert.equal(createOperationalAlertRoute({}), null);
for (const candidate of ['http://operations.example.invalid/alerts', endpoint + '?query=example',
  withUserInfo.href, endpoint + '#fragment']) {
  assert.throws(() => createOperationalAlertRoute({endpoint:candidate, token}), /Invalid operational alert route configuration/);
}
assert.throws(() => createOperationalAlertRoute({endpoint}), /Invalid operational alert route configuration/);

const message = {operationId:`integration-alert/${randomUUID()}`, eventKey:'integration.delivery_failed_or_degraded'};
const verify = async (response, accepted) => {
  let calls = 0;
  const route = createOperationalAlertRoute({endpoint, token, async fetchImpl(target, options) {
    calls++;
    assert.equal(target.href, endpoint);
    assert.equal(options.headers.authorization, `Bearer ${token}`);
    assert.equal(options.headers['idempotency-key'], message.operationId);
    assert.deepEqual(JSON.parse(options.body), message);
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    return response;
  }});
  assert.equal(await route.deliver(message), accepted);
  assert.equal(calls, 1, 'an uncertain delivery waits for the durable retry worker');
};
await verify(Response.json({status:'accepted', operationId:message.operationId}), true);
await verify(Response.json({status:'accepted', operationId:randomUUID()}), false);
await verify(Response.json({status:'accepted', operationId:message.operationId}, {status:503}), false);
await verify(Response.json({status:'accepted', operationId:message.operationId, oversized:'x'.repeat(17_000)}), false);
console.log('Operational alert route rejected unsafe configuration and checked a bounded, exact idempotency receipt.');
