import assert from 'node:assert/strict';
import { randomUUID, createHash, webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
process.env.APP_MODE = 'production';
process.env.VITE_APP_MODE = 'production';
process.env.ALLOW_TEST_FALLBACK = 'false';
process.env.VITE_ALLOW_TEST_FALLBACK = 'false';
const store = new Map(),
  calls = [];
globalThis.sessionStorage = {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
globalThis.localStorage = Object.fromEntries(
  ['getItem', 'setItem', 'removeItem', 'clear'].map((k) => [
    k,
    () => {
      throw Error('No fallback');
    },
  ]),
);
globalThis.window = {
  localStorage,
  location: { pathname: '/commercial-drafting', href: '/commercial-drafting' },
  dispatchEvent: () => true,
};
const actor = randomUUID(),
  scope = { organizationId: 'synthetic-org', legalEntityId: 'synthetic-legal' },
  user = {
    id: actor,
    employeeId: 'SYN-ACTOR',
    userName: 'synthetic-actor',
    role: 'Admin',
    permissionRole: 'Admin',
    permissions: [
      'commercial.contracts.view',
      'commercial.tm_billing.view',
      'commercial.invoice_drafts.view',
      'commercial.invoice_export.view',
      'commercial.invoice_batch.confirm',
      'employees.view',
      'notifications.view',
    ],
  },
  reset = () => {
    store.set('workos_session', JSON.stringify(user));
    store.set('workos_organization_scope', JSON.stringify(scope));
    store.set('workos_api_token', 'synthetic-token');
  };
reset();
const { invoiceCsv: s, captureRateContext: capture } = await import('../src/services/invoiceCsv.ts');
const ownerKey = createHash('sha256')
    .update(JSON.stringify([user.userName, user.id, user.role, scope.organizationId, scope.legalEntityId]))
    .digest('hex'),
  base = { ...scope, ownerKey, actorUserId: actor, activeRole: 'Admin', serverDate: '2026-10-28' },
  batchId = randomUUID(),
  artifactId = randomUUID(),
  requestId = randomUUID(),
  source = {
    batchId,
    state: 'Exported',
    artifactId,
    artifactVersion: 1,
    artifactSha256: 'a'.repeat(64),
    currency: 'USD',
    total: '125.15',
  },
  op = {
    requestId,
    batchId,
    artifactId,
    artifactVersion: 1,
    artifactSha256: source.artifactSha256,
    currency: 'USD',
    total: '125.15',
    reference: 'SYNTHETIC-REFERENCE',
    reason: 'Synthetic manual attestation',
  },
  confirmation = {
    id: randomUUID(),
    ...op,
    method: 'MANUAL_ATTESTATION',
    actorId: actor,
    activeRole: 'Admin',
    operationId: 'synthetic-operation',
    confirmedAt: '2026-10-28T00:00:00Z',
  };
let raw = { ...base, source, confirmation: null },
  mutate = () => {};
globalThis.fetch = async (url, init) => {
  calls.push({ url, init });
  mutate();
  return new Response(JSON.stringify(raw), { status: 200, headers: { 'Content-Type': 'application/json' } });
};
assert.equal((await s.confirmationSource(batchId, capture())).source.artifactId, artifactId);
raw = { ...base, source: { ...source, state: 'Billed/Confirmed' }, confirmation };
assert.equal((await s.confirmationSource(batchId, capture())).confirmation.id, confirmation.id);
for (const bad of [
  { ...raw, source: { ...source, state: 'Billed/Confirmed' }, confirmation: null },
  { ...raw, confirmation: { ...confirmation, artifactSha256: 'b'.repeat(64) } },
  { ...raw, confirmation: { ...confirmation, reference: 'bad\nreference' } },
  { ...raw, source: { ...raw.source, total: '0' } },
  { ...raw, legalEntityId: 'foreign' },
]) {
  raw = bad;
  await assert.rejects(s.confirmationSource(batchId, capture()), { status: 503 });
}
const beforeReads = calls.length;
const confirmedSource = { ...source, state: 'Billed/Confirmed' };
raw = { ...base, source, confirmation: null };
assert.deepEqual(await s.reconcileConfirmation(op, capture()), {state:'pending'});
raw = { ...base, source: {...source,artifactId:randomUUID()}, confirmation:null };
await assert.rejects(s.reconcileConfirmation(op,capture()), {status:503});
raw = { ...base, source:confirmedSource, confirmation };
assert.deepEqual(await s.reconcileConfirmation(op,capture()), {state:'matched',receipt:confirmation});
const other = {...confirmation, requestId:randomUUID(), actorId:randomUUID()};
raw = { ...base, source:confirmedSource, confirmation:other };
assert.deepEqual(await s.reconcileConfirmation(op,capture()),{state:'different',receipt:other});
for(const patch of [{actorId:randomUUID()}, {activeRole:'Employee'}, {reason:'Unrelated reason'}, {reference:'Other reference'}]) {
  raw = { ...base, source:confirmedSource, confirmation:{...confirmation,...patch} };
  await assert.rejects(s.reconcileConfirmation(op,capture()), {status:503});
}
raw = { ...base, source:confirmedSource, confirmation };
for(const patch of [{total:'13'}, {currency:'EUR'}, {artifactSha256:'b'.repeat(64)}, {sourceType:'FULL_LINE_REVERSAL'}]) {
  await assert.rejects(s.reconcileConfirmation({...op,...patch},capture()),{status:503});
}
const status = {requestId,batchId,eventId:randomUUID(),eventKey:'invoice_batch.exported_or_billed_confirmed',
  state:'Recorded',alertOutbox:null};
for (const accepted of [status,{...status,state:'DeliveryIncomplete'},
    {...status,state:'EventUnavailable',eventId:null,eventKey:null}]) {
  raw = {...base,status:accepted};
  assert.deepEqual(await s.confirmationNotificationStatus(confirmation,capture()),accepted);
}
for (const patch of [{batchId:randomUUID()},{requestId:randomUUID()},{eventKey:null},{eventId:null},
    {eventKey:null,eventId:null},{state:'DeliveryIncomplete',eventKey:null},{state:'EventUnavailable'}]) {
  raw = {...base,status:{...status,...patch}};
  await assert.rejects(s.confirmationNotificationStatus(confirmation,capture()),{status:503});
}
raw = {...base,status};
for (const patch of [{actorId:randomUUID()},{activeRole:'Employee'}]) {
  await assert.rejects(s.confirmationNotificationStatus({...confirmation,...patch},capture()),{status:503});
}
mutate = () => store.set('workos_api_token','changed');
raw = { ...base, source:confirmedSource, confirmation };
await assert.rejects(s.reconcileConfirmation(op,capture()),{status:403});
reset();
mutate = () => {};
for(const {url,init} of calls.slice(beforeReads)) {
  assert.equal(init.method,'GET');
  assert.ok(['/api/v1/invoice-csv/confirmation-sources/'+batchId,
    '/api/v1/invoice-csv/confirmation-notification-status/'+requestId].includes(url));
}
console.log('Read-only billing reconciliation and receipt-bound notification checks passed.');
raw = { ...base, confirmation, replayed: false };
assert.equal((await s.confirm(op, capture())).id, confirmation.id);
raw = { ...base, confirmation: { ...confirmation, method: 'PROVIDER_VERIFIED' }, replayed: false };
await assert.rejects(s.confirm(op, capture()), { status: 503 });
raw = { ...base, confirmation, replayed: false };
reset();
const c = capture();
mutate = () => store.set('workos_api_token', 'other');
await assert.rejects(s.confirm(op, c), { status: 403 });
const n = calls.length;
await assert.rejects(s.confirm(op, c), { status: 403 });
assert.equal(calls.length, n);
reset();
mutate = () => {};
globalThis.fetch = async () => {
  calls.push({});
  throw Error('Synthetic uncertainty');
};
const before = calls.length;
await assert.rejects(s.confirm(op, capture()));
assert.equal(calls.length, before + 1);
console.log('Manual confirmation client validates source, identity, receipts and no automatic write retry.');
