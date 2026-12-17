import assert from 'node:assert/strict';
import { randomUUID, createHash, webcrypto } from 'node:crypto';
import { invoiceCsvArtifact } from '../server/modules/invoice-export/csv.mjs';
process.env.APP_MODE = 'production';
process.env.VITE_APP_MODE = 'production';
process.env.ALLOW_TEST_FALLBACK = 'false';
process.env.VITE_ALLOW_TEST_FALLBACK = 'false';
globalThis.crypto ??= webcrypto;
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
      'commercial.invoice_export.create',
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
const { invoiceCsv, captureRateContext: capture } = await import('../src/services/invoiceCsv.ts');
const ownerKey = createHash('sha256')
    .update(JSON.stringify([user.userName, user.id, user.role, scope.organizationId, scope.legalEntityId]))
    .digest('hex'),
  base = { ...scope, ownerKey, actorUserId: actor, activeRole: 'Admin', serverDate: '2026-10-28' },
  batchId = randomUUID(),
  approvalId = randomUUID(),
  finalTransitionId = randomUUID(),
  requestId = randomUUID(),
  artifactId = randomUUID(),
  snapshotId = randomUUID(),
  refs = ['Project', 'Engagement', 'Contract'].map((entityType) => ({
    entityType,
    entityId:
      entityType === 'Project'
        ? 'synthetic-project'
        : entityType === 'Engagement'
          ? 'synthetic-engagement'
          : 'synthetic-contract',
    lifecycleEventId: 'synthetic-lifecycle',
    contractVersionId: 'synthetic-version',
  })),
  evidence = {
    snapshotId,
    engagementId: 'synthetic-engagement',
    policyId: randomUUID(),
    submissionId: 'synthetic-submission',
    decisionId: 'synthetic-decision',
    entryId: randomUUID(),
    billingAdoptionId: randomUUID(),
    projectId: 'synthetic-project',
    bindingId: 'synthetic-binding',
    workDate: '2026-10-28',
    references: refs,
    currency: 'USD',
    amount: '125.15',
  },
  line = {
    lineId: randomUUID(),
    sequence: 1,
    itemId: randomUUID(),
    itemVersion: 1,
    eventId: randomUUID(),
    snapshotId,
    currency: 'USD',
    amount: '125.15',
    workDate: '2026-10-28',
    eligibleDate: '2026-10-28',
    evidenceJson: JSON.stringify(evidence),
  },
  source = {
    batchId,
    clientId: 'synthetic-client',
    contractId: 'synthetic-contract',
    engagementId: 'synthetic-engagement',
    currency: 'USD',
    periodStart: '2026-10-28',
    periodEnd: '2026-10-28',
    periodBasis: 'WORK_DATE',
    lines: [line],
  },
  rendered = invoiceCsvArtifact(source),
  artifact = {
    id: artifactId,
    batchId,
    approvalId,
    finalTransitionId,
    lineageHash: 'a'.repeat(64),
    schemaVersion: rendered.schemaVersion,
    version: 1,
    sha256: rendered.sha256,
    lineCount: 1,
    currency: 'USD',
    total: rendered.total,
    actorId: actor,
    activeRole: 'Admin',
    requestId,
    reason: 'Synthetic export',
    operationId: 'synthetic-operation',
    generatedAt: '2026-10-28T00:00:00Z',
    payloadBase64: rendered.bytes.toString('base64'),
  };
let raw = { ...base, artifact },
  mutate = () => {};
globalThis.fetch = async (url, init) => {
  calls.push({ url, init });
  mutate();
  return new Response(JSON.stringify(raw), { status: 200, headers: { 'Content-Type': 'application/json' } });
};
assert.deepEqual(Buffer.from((await invoiceCsv.artifact(artifactId, capture())).bytes), rendered.bytes);
for (const a of [
  { ...artifact, sha256: 'b'.repeat(64) },
  { ...artifact, total: '125.16' },
  { ...artifact, lineCount: 2 },
  { ...artifact, batchId: randomUUID() },
]) {
  raw = { ...base, artifact: a };
  await assert.rejects(invoiceCsv.artifact(artifactId, capture()), { status: 503 });
}
const secondSnapshot = randomUUID(),
  secondLine = {
    ...line,
    lineId: randomUUID(),
    sequence: 2,
    itemId: randomUUID(),
    eventId: randomUUID(),
    snapshotId: secondSnapshot,
    evidenceJson: JSON.stringify({ ...evidence, snapshotId: secondSnapshot }),
  },
  two = invoiceCsvArtifact({ ...source, lines: [line, secondLine] }),
  rows = two.bytes.toString('utf8').split('\r\n'),
  columns = rows[2].split(',');
async function readTwoRows(cells) {
  const bytes = Buffer.from([rows[0], rows[1], cells.join(','), ''].join('\r\n'));
  raw = { ...base, artifact: { ...artifact, lineCount: 2, total: two.total,
    payloadBase64: bytes.toString('base64'), sha256: createHash('sha256').update(bytes).digest('hex') } };
  return invoiceCsv.artifact(artifactId, capture());
}
assert.deepEqual(Buffer.from((await readTwoRows(columns)).bytes), two.bytes);
const changedClient = [...columns];
changedClient[9] = 'b64:' + Buffer.from('other-client').toString('base64');
await assert.rejects(readTwoRows(changedClient), { status: 503 });

for (const [field, column] of [['lineId', 2], ['itemId', 4], ['eventId', 6], ['snapshotId', 7]]) {
  const duplicate = line[field].toUpperCase();
  const repeated = {...secondLine, [field]: duplicate};
  const changed = [...columns];
  changed[column] = duplicate;
  if (field === 'snapshotId') {
    repeated.evidenceJson = JSON.stringify({...evidence, snapshotId: duplicate});
    changed[8] = 'b64:' + Buffer.from(repeated.evidenceJson).toString('base64');
  }
  assert.throws(() => invoiceCsvArtifact({...source, lines: [line, repeated]}), undefined, field);
  await assert.rejects(readTwoRows(changed), {status: 503}, field);
}
raw = { ...base, artifact };
for (const change of [
  () => store.set('workos_api_token', 'other'),
  () => store.set('workos_organization_scope', JSON.stringify({ ...scope, legalEntityId: 'foreign' })),
]) {
  reset();
  const c = capture();
  mutate = change;
  await assert.rejects(invoiceCsv.artifact(artifactId, c), { status: 403 });
  const n = calls.length;
  await assert.rejects(invoiceCsv.artifact(artifactId, c), { status: 403 });
  assert.equal(calls.length, n);
}
reset();
mutate = () => {};
const {evidenceJson, ...inspectedLine} = line;
const {batchId: inspectedId, ...fields} = source;
const reservation = {
  ...fields, id:inspectedId, lines:[inspectedLine], state:'Approved',
  approvalId, finalTransitionId, lineageHash:artifact.lineageHash, sourceCurrent:true,
  providerReserved:true, provider:{exportId:requestId, available:true, status:null}, artifactId:null,
  control:{lineCount:1, currency:'USD', total:rendered.total},
};
const attemptCount = calls.length;
await assert.rejects(invoiceCsv.deliverProvider(reservation, capture()));
user.permissions.push('commercial.invoice_export.deliver');
reset();
for (const patch of [
  {state:'Under Review'}, {state:'Cancelled'}, {state:'Exported',artifactId}, {state:'Billed/Confirmed',artifactId},
  {providerReserved:undefined}, {provider:{...reservation.provider,available:false}},
  {provider:{...reservation.provider,status:'accepted'}}, {provider:{...reservation.provider,status:'permanently_rejected'}},
  {provider:{...reservation.provider,exportId:null}}, {control:null}, {approvalId:null}, {finalTransitionId:null},
  {lineageHash:null}, {control:{...reservation.control,total:'999'}}, {control:{...reservation.control,lineCount:2}},
]) await assert.rejects(invoiceCsv.deliverProvider({...reservation,...patch},capture()));
assert.equal(calls.length,attemptCount,'A missing permission or invalid reservation cannot initiate provider contact');
raw={...base,exportId:requestId,deliveryStatus:'unconfirmed'};
assert.equal((await invoiceCsv.deliverProvider(reservation,capture())).status,'unconfirmed');
const retry = {...reservation,sourceCurrent:false,provider:{...reservation.provider,status:'unconfirmed'}};
raw={...base,artifact:{...artifact,requestId:randomUUID()}};
await assert.rejects(invoiceCsv.deliverProvider(retry,capture()),{status:503});
raw={...base,artifact};
const recovered=await invoiceCsv.deliverProvider(retry,capture());
assert.equal(recovered.status,'accepted');
assert.deepEqual(Buffer.from(recovered.verified.bytes),rendered.bytes);
for (const {url,init} of calls.slice(attemptCount)) {
  assert.equal(url,'/api/v1/invoice-csv/provider-exports/'+requestId+'/deliver');
  assert.equal(init.method,'POST');
  assert.deepEqual(JSON.parse(init.body),{expectedOwnerKey:ownerKey});
}
const staleOwner=capture();
store.set('workos_api_token',randomUUID());
const beforeStale=calls.length;
await assert.rejects(invoiceCsv.deliverProvider(retry,staleOwner),{status:403});
assert.equal(calls.length,beforeStale);
reset();
mutate=()=>store.set('workos_api_token',randomUUID());
await assert.rejects(invoiceCsv.deliverProvider(retry,capture()),{status:403});
assert.equal(calls.length,beforeStale+1);
mutate=()=>{};
reset();
console.log('Provider review rejects incomplete or terminal reservations, retains the original operation for recovery and discards stale responses.');
const exported={...reservation,state:'Exported',artifactId,provider:{...reservation.provider,status:'accepted'}};
const retained=(patch={})=>invoiceCsv.retainedArtifact({...exported,...patch},capture());
raw={...base,artifact};
const beforeReads=calls.length;
for(const patch of [{},{state:'Billed/Confirmed'}, {sourceCurrent:false,control:null},
  {control:{...reservation.control,total:'125.150'}}, {provider:undefined,providerReserved:undefined}]) {
  assert.deepEqual(Buffer.from((await retained(patch)).bytes),rendered.bytes);
}
for(const patch of [
  {id:randomUUID()},{approvalId:randomUUID()},{finalTransitionId:randomUUID()},{lineageHash:'f'.repeat(64)},
  {sourceType:'MILESTONE_ACCEPTANCE'},{lines:[]},{control:null},{currency:'EUR'},
  {control:{...reservation.control,total:'125.16'}},{control:{...reservation.control,lineCount:2}},
  {provider:{...exported.provider,exportId:randomUUID()}}
]) await assert.rejects(retained(patch),{status:503},JSON.stringify(patch));
for(const {url,init} of calls.slice(beforeReads)){
  assert.equal(init.method,'GET');
  assert.equal(url,'/api/v1/invoice-csv/artifacts/'+artifactId);
}
const beforeInvalid=calls.length;
for(const patch of [{state:'Approved'},{state:'Cancelled'},{artifactId:null}]) await assert.rejects(retained(patch),{status:503});
assert.equal(calls.length,beforeInvalid);
console.log('Retained downloads require the inspected approval, controls and reservation and preserve historical retrieval.');
const checkStart=calls.length;
const {providerReserved:reserved, ...initial}=reservation;
raw={...base,batch:{...initial,provider:{exportId:null,available:true,status:null}}};
const inspected=await invoiceCsv.source(batchId,capture());
const check=(id)=>invoiceCsv.providerReservation(inspected,capture(),id);
raw={...base,batch:reservation};
assert.deepEqual(await check(requestId),reservation);
await assert.rejects(check(randomUUID()),{status:503});
for(const patch of [
  {id:randomUUID()}, {approvalId:randomUUID()}, {finalTransitionId:randomUUID()}, {lineageHash:'b'.repeat(64)},
  {clientId:'another-client'}, {contractId:'another-contract'}, {engagementId:'another-engagement'},
  {periodStart:'2026-10-27'}, {periodEnd:'2026-10-29'}, {periodBasis:'ELIGIBLE_DATE'},
  {lines:[{...inspectedLine,itemId:randomUUID()}]}, {providerReserved:undefined},
  {provider:undefined}, {provider:{...reservation.provider,exportId:null}},
  {control:{...reservation.control,total:'125.16'},lines:[{...inspectedLine,amount:'125.16'}]},
  {currency:'EUR',control:{...reservation.control,currency:'EUR'},lines:[{...inspectedLine,currency:'EUR'}]},
]) {
  raw={...base,batch:{...reservation,...patch}};
  await assert.rejects(check(),{status:503},JSON.stringify(patch));
}
for(const patch of [
  {provider:{...reservation.provider,available:false}}, {provider:{...reservation.provider,status:'permanently_rejected'}},
  {state:'Exported',artifactId,provider:{...reservation.provider,status:'accepted'}},
  {sourceCurrent:false,provider:{...reservation.provider,status:'unconfirmed'}},
]) {
  raw={...base,batch:{...reservation,...patch}};
  assert.deepEqual(await check(),raw.batch);
}
mutate=()=>store.set('workos_api_token',randomUUID());
await assert.rejects(check(requestId),{status:403});
mutate=()=>{};
reset();
for(const {url,init} of calls.slice(checkStart)){
  assert.equal(init.method,'GET');
  assert.equal(url,'/api/v1/invoice-csv/batches/'+batchId);
}
console.log('Reservation verification checks the original approved batch and line evidence, preserving the server disposition with scoped reads only.');
const beforeLookup = calls.length;
const lookup = () => invoiceCsv.recoveryReceipt(batchId, requestId, capture());
await assert.rejects(lookup(), { status: 403 });
user.permissions.push('commercial.invoice_export.recover_notices');
reset();
await assert.rejects(invoiceCsv.recoveryReceipt(batchId, 'invalid', capture()));
assert.equal(calls.length, beforeLookup);
const notice = {
  requestId, batchId, policyId: randomUUID(), eventId: null, producerFailureId: randomUUID(),
  reason: 'Recover a missing credit export notice',
};
const receipt = {
  ...notice, id: randomUUID(), actorId: actor, activeRole: 'Admin',
  operationId: 'synthetic-notice', createdAt: '2026-10-28T00:00:00Z',
};
raw = { ...base, recovery: receipt };
assert.deepEqual(await lookup(), receipt);
assert.deepEqual(await invoiceCsv.recover(notice, capture(), true), receipt);
for (const patch of [
  { requestId: randomUUID() }, { batchId: randomUUID() }, { actorId: randomUUID() },
  { activeRole: 'Manager' }, { producerFailureId: null }, { eventId: randomUUID() },
]) {
  raw = { ...base, recovery: { ...receipt, ...patch } };
  await assert.rejects(lookup(), { status: 503 });
}
for (const patch of [
  { policyId: randomUUID() }, { producerFailureId: randomUUID() }, { reason: 'Different notice' },
]) {
  raw = { ...base, recovery: { ...receipt, ...patch } };
  await assert.rejects(invoiceCsv.recover(notice, capture(), true), { status: 503 });
}
raw = { ...base, recovery: receipt };
mutate = () => store.set('workos_api_token', randomUUID());
await assert.rejects(lookup(), { status: 403 });
mutate = () => {};
reset();
for (const { url, init } of calls.slice(beforeLookup)) {
  assert.equal(url, '/api/v1/invoice-csv/notice-recovery-receipts/' + requestId);
  assert.equal(init.method, 'GET');
}
console.log('Notice recovery checks use scoped read-only receipts and reject mismatched attempts.');

const targetStart = calls.length;
const targets = Array.from({ length: 21 }, (_, i) => ({
  id: '00000000-0000-4000-8000-' + String(i + 1).padStart(12, '0'),
  kind: i % 2 ? 'event' : 'producer', policyId: notice.policyId, createdAt: receipt.createdAt,
}));
const readTargets = after => invoiceCsv.recoveryTargets(batchId, capture(), after);
const cursor = targets[19].id;
const firstPage = { ...base, batchId, after: null, targets: targets.slice(0, 20), nextAfter: cursor };
const lastPage = { ...base, batchId, after: cursor, targets: targets.slice(20), nextAfter: null };
raw = { ...base, targets: [targets[0]], nextAfter: null };
await assert.rejects(readTargets(), { status: 503 }, 'An unbound recovery page must not be actionable');
raw = firstPage;
assert.deepEqual(await readTargets(), { targets: firstPage.targets, nextAfter: cursor });
raw = lastPage;
assert.deepEqual(await readTargets(cursor), { targets: lastPage.targets, nextAfter: null });
raw = { ...lastPage, targets: [] };
assert.deepEqual(await readTargets(cursor), { targets: [], nextAfter: null });
for (const patch of [
  { batchId: randomUUID() }, { after: cursor }, { targets }, { nextAfter: targets[18].id },
  { targets: targets.slice(0, 19) }, { targets: [], nextAfter: cursor },
  { targets: [targets[0], targets[0]], nextAfter: null },
  { targets: [targets[1], targets[0]], nextAfter: null },
]) {
  raw = { ...firstPage, ...patch };
  await assert.rejects(readTargets(), { status: 503 });
}
for (const patch of [
  { after: null }, { after: targets[18].id }, { targets: [targets[19]] }, { targets: [targets[0]] },
]) {
  raw = { ...lastPage, ...patch };
  await assert.rejects(readTargets(cursor), { status: 503 });
}
assert.ok(calls.slice(targetStart).every(call => call.init.method === 'GET'));
console.log('Recovery target reads require the selected batch, requested cursor, strict order and a complete continuation page.');

// A replay can return the original review after another user replaced it.
user.permissions.push('commercial.invoice_drafts.prepare');
reset();
const reversal = {
  id: randomUUID(), lineId: line.lineId, artifactId, confirmationId: randomUUID(),
  reason: 'Duplicate charge', actorId: actor, activeRole: user.role, createdAt: artifact.generatedAt,
};
const routing = {
  policyId: randomUUID(), inspectedState: 'Billed/Confirmed',
  firstReviewer: {userId: randomUUID(), role: 'Manager'},
};
const originalReview = {
  id: randomUUID(), requestId: reversal.id, policyId: routing.policyId,
  reviewerId: routing.firstReviewer.userId, reviewerRole: routing.firstReviewer.role,
  createdAt: artifact.generatedAt, confirmationId: reversal.confirmationId, state: 'Pending',
};
const submitReview = (request = reversal) => invoiceCsv.submittedReversal(batchId, request, capture(), routing);
raw = {...base, requestId: reversal.id, review: originalReview, replayed: false};
assert.deepEqual((await submitReview()).review, originalReview);
for (const change of [
  {state: 'Superseded'}, {confirmationId: randomUUID()}, {reviewerId: randomUUID()}, {policyId: randomUUID()},
  {replacement: {supersedesId: randomUUID(), replacementRequestId: randomUUID(), sequence: 0, reason: 'New route'}},
]) {
  raw = {...base, requestId: reversal.id, review: {...originalReview, ...change}, replayed: true};
  const before = calls.length;
  await assert.rejects(submitReview(), {status:503});
  assert.equal(calls.length, before + 1, 'Never repeat a disputed submission');
}
// A previously exported request can acquire its first confirmation before submission.
raw = {...base, requestId: reversal.id, review: originalReview, replayed: true};
assert.deepEqual((await submitReview({...reversal, confirmationId:null})).review, originalReview);
const readReview = (request = reversal) => invoiceCsv.submittedReversal(batchId, request, capture());
const readStart = calls.length;
const current = {...originalReview, sequence:0};
const snapshot = {...base, requestId:reversal.id, review:current, canSubmit:true,
  recovery:{confirmationId:reversal.confirmationId}};
raw = snapshot;
assert.deepEqual((await readReview()).review, current);
for (const confirmationId of [null, randomUUID()]) {
  raw = {...snapshot, review:{...current, confirmationId}};
  await assert.rejects(readReview(), {status:503});
  raw = {...snapshot, recovery:{confirmationId}};
  await assert.rejects(readReview(), {status:503});
}
// Billing may also occur after an exported line was submitted for review.
raw = {...snapshot, review:{...current, confirmationId:null}};
assert.deepEqual((await readReview({...reversal, confirmationId:null})).recovery, snapshot.recovery);
assert.deepEqual(calls.slice(readStart).map(call=>call.init.method), Array(6).fill('GET'));
const readRequest = () => invoiceCsv.lineReversal(batchId, line.lineId, artifactId, capture());
for (const change of [{amount:'0.01'}, {kind:'Discount'}, {kind:'Discount', amount:'0.01'}]) {
  raw = {...base, request:{...reversal, ...change}};
  await assert.rejects(readRequest(), {status:503}, 'A full reversal must not carry an adjustment amount or kind');
}
console.log('Initial correction routing verifies the exact review, billing evidence and charge type.');

const op = {
  requestId,
  batchId,
  approvalId,
  finalTransitionId,
  lineageHash: 'a'.repeat(64),
  schemaVersion: 'workos.invoice-tm-csv/1',
  expectedLineCount: 1,
  expectedTotal: '125.15',
  reason: 'Synthetic export',
};
globalThis.fetch = async () => {
  calls.push({});
  throw Error('Synthetic uncertain transport');
};
const n = calls.length;
await assert.rejects(invoiceCsv.run(op, capture()));
assert.equal(calls.length, n + 1, 'Uncertain export writes are never retried automatically');
console.log('Invoice CSV client verifies retained bytes, totals, source context and uncertainty.');
