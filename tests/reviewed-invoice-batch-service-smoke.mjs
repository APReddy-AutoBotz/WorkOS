import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
process.env.APP_MODE = 'production';
process.env.VITE_APP_MODE = 'production';
process.env.ALLOW_TEST_FALLBACK = 'false';
process.env.VITE_ALLOW_TEST_FALLBACK = 'false';
const store = new Map();
globalThis.sessionStorage = {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
globalThis.localStorage = { getItem: () => null };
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
      'commercial.milestone_billing.view',
      'commercial.fixed_fee_eligibility.issue',
      'commercial.retainer_eligibility.issue',
      'commercial.service_units.issue',
      'commercial.service_periods.issue',
      'commercial.invoice_drafts.view',
      'commercial.invoice_approval.decide',
      'approvals.view',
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
const { invoiceBatchApprovals, captureRateContext } = await import(
  '../src/services/invoiceBatchApprovals.ts'
);
const { reviewInvoiceDecision, executeReviewedInvoices, reconcileReviewedInvoice } = await import(
  '../src/services/reviewedInvoiceBatch.ts'
);
const { ApiClientError } = await import('../src/services/apiClient.ts');
const ownerKey = createHash('sha256')
  .update(JSON.stringify([user.userName, user.id, user.role, scope.organizationId, scope.legalEntityId]))
  .digest('hex');
const sample = () => {
  const id = randomUUID(),
    batchId = randomUUID();
  return {
    ownerKey,
    actorUserId: actor,
    activeRole: 'Admin',
    batch: {
      id: batchId,
      engagementId: 'synthetic-engagement',
      current: true,
      state: 'Under Review',
      lineageHash: 'a'.repeat(64),
      lineCount: 1,
      currency: 'USD',
      total: '100.00',
      lines: [{ snapshotId: randomUUID() }],
    },
    approval: {
      id,
      batchId,
      current: true,
      state: { status: 'Pending', sequence: 0, currentStage: 0 },
      lineageHash: 'a'.repeat(64),
      lineCount: 1,
      currency: 'USD',
      total: '100',
      policy: {id:randomUUID(),engagementId:'synthetic-engagement'},
    },
  };
};
const p = sample(),
  first = reviewInvoiceDecision(p, 'Approved', 'Synthetic reviewed decision'),
  second = reviewInvoiceDecision(sample(), 'Rejected', 'Synthetic reviewed rejection'),
  third = reviewInvoiceDecision(sample(), 'Approved', 'Synthetic third decision');
assert(Object.isFrozen(first) && Object.isFrozen(first.operation.data));
assert.throws(() =>
  reviewInvoiceDecision({ ...p, batch: { ...p.batch, total: '101' } }, 'Approved', 'Synthetic reason'),
);
assert.throws(() =>
  reviewInvoiceDecision(
    { ...p, approval: { ...p.approval, current: false } },
    'Approved',
    'Synthetic reason',
  ),
);
assert.throws(() => reviewInvoiceDecision(p, 'Approved', '  '));
const m = sample();
m.batch.sourceType = 'MILESTONE_ACCEPTANCE';
m.batch.lines = [{ sourceType: 'MILESTONE_ACCEPTANCE', snapshotId: null }];
const milestone = reviewInvoiceDecision(m, 'Approved', 'Synthetic milestone decision');
assert.equal(milestone.batch.sourceType, 'MILESTONE_ACCEPTANCE');
assert.throws(() =>
  reviewInvoiceDecision(
    { ...m, batch: { ...m.batch, lines: [{ snapshotId: randomUUID() }] } },
    'Approved',
    'Synthetic reason',
  ),
);
const modelPermissions = {
  TM_SNAPSHOT:'commercial.tm_billing.view',
  MILESTONE_ACCEPTANCE:'commercial.milestone_billing.view',
  FIXED_FEE_INSTALLMENT:'commercial.fixed_fee_eligibility.issue',
  RETAINER_PERIOD:'commercial.retainer_eligibility.issue',
  MANAGED_SERVICE_UNIT:'commercial.service_units.issue',
  MANAGED_SERVICE_PERIOD:'commercial.service_periods.issue',
};
const credit = (originalSourceType) => {
  const page=sample();
  page.batch.sourceType='FULL_LINE_REVERSAL';
  page.batch.total='-125.1500';
  page.batch.lines=[{sourceType:'FULL_LINE_REVERSAL',snapshotId:null,evidence:{originalSourceType}}];
  page.approval.sourceType='FULL_LINE_REVERSAL';
  page.approval.total='-125.15';
  return page;
};
for (const [kind,permission] of Object.entries(modelPermissions)) {
  const positive=sample();
  if (kind!=='TM_SNAPSHOT') {
    positive.batch.sourceType=kind;
    positive.batch.lines=[{sourceType:kind,snapshotId:null}];
  }
  const negative=credit(kind);
  assert.equal(reviewInvoiceDecision(positive,'Approved','Synthetic governed invoice').batch.sourceType,positive.batch.sourceType);
  assert.equal(reviewInvoiceDecision(negative,'Approved','Synthetic reviewed credit').batch.total,'-125.1500');
  store.set('workos_session',JSON.stringify({...user,permissions:user.permissions.filter(key=>key!==permission)}));
  try {
    assert.throws(()=>reviewInvoiceDecision(positive,'Approved','Synthetic unscoped invoice'));
    assert.throws(()=>reviewInvoiceDecision(negative,'Approved','Synthetic unscoped credit'));
  } finally {reset();}
}
const wrongSign=credit('RETAINER_PERIOD');
wrongSign.approval.total='125.15';
assert.throws(()=>reviewInvoiceDecision(wrongSign,'Approved','Synthetic wrong signed total'));
const wrongKind=credit('MANAGED_SERVICE_UNIT');
delete wrongKind.approval.sourceType;
assert.throws(()=>reviewInvoiceDecision(wrongKind,'Approved','Synthetic missing source marker'));
const signed=reviewInvoiceDecision(credit('FIXED_FEE_INSTALLMENT'),'Approved','Synthetic signed reviewed amount');
const receipt = item => ({
  ...item.approval,
  transitions:[{requestId:item.operation.data.requestId,actorId:item.actorId,activeRole:item.activeRole,stage:item.approval.state.currentStage}],
});
const original = invoiceBatchApprovals.run;
let calls = [],
  out = [];
invoiceBatchApprovals.run = async (op) => {
  calls.push(op.data.requestId);
  if (op.id === second.approval.id) throw new ApiClientError('stale', { status: 409 });
  return receipt([first, third].find((x) => x.approval.id === op.id));
};
await executeReviewedInvoices(
  [first, second, third],
  captureRateContext(),
  () => true,
  (r) => out.push(r),
);
assert.deepEqual(
  out.map((x) => x.status),
  ['Confirmed', 'Denied', 'Confirmed'],
);
assert.deepEqual(calls, [
  first.operation.data.requestId,
  second.operation.data.requestId,
  third.operation.data.requestId,
]);
calls = [];
out = [];
invoiceBatchApprovals.run = async (op) => {
  calls.push(op.data.requestId);
  return receipt([first, milestone].find((x) => x.approval.id === op.id));
};
await executeReviewedInvoices(
  [first, milestone],
  captureRateContext(),
  () => true,
  (r) => out.push(r),
);
assert.deepEqual(
  out.map((x) => x.status),
  ['Confirmed', 'Confirmed'],
);
assert.equal(calls.length, 2);
// Both source families must retain individual results when only one goes stale.
calls = [];
out = [];
invoiceBatchApprovals.run = async (op) => {
  calls.push(op.data.requestId);
  if (op.id === milestone.approval.id) throw new ApiClientError('stale milestone', { status: 409 });
  return receipt(first);
};
await executeReviewedInvoices(
  [first, milestone],
  captureRateContext(),
  () => true,
  (r) => out.push(r),
);
assert.deepEqual(
  out.map((x) => x.status),
  ['Confirmed', 'Denied'],
);
assert.deepEqual(calls, [first.operation.data.requestId, milestone.operation.data.requestId]);
calls = [];
out = [];
invoiceBatchApprovals.run = async (op) => {
  calls.push(op.data.requestId);
  return { ...receipt(milestone), batchId: randomUUID() };
};
await executeReviewedInvoices(
  [milestone, third],
  captureRateContext(),
  () => true,
  (r) => out.push(r),
);
assert.deepEqual(
  out.map((x) => x.status),
  ['Uncertain', 'NotAttempted'],
);
assert.equal(calls.length, 1);
calls = [];
out = [];
invoiceBatchApprovals.run = async (op) => {
  calls.push(op.data.requestId);
  throw Error('Synthetic lost response');
};
await executeReviewedInvoices(
  [first, second],
  captureRateContext(),
  () => true,
  (r) => out.push(r),
);
assert.deepEqual(
  out.map((x) => x.status),
  ['Uncertain', 'NotAttempted'],
);
assert.deepEqual(calls, [first.operation.data.requestId]);
reset();
calls = [];
out = [];
invoiceBatchApprovals.run = async (op) => {
  calls.push(op.data.requestId);
  store.set('workos_organization_scope', JSON.stringify({ ...scope, legalEntityId: 'foreign' }));
  return receipt(first);
};
await executeReviewedInvoices(
  [first, second],
  captureRateContext(),
  () => true,
  (r) => out.push(r),
);
assert.deepEqual(
  out.map((x) => x.status),
  ['Uncertain', 'NotAttempted'],
);
assert.equal(calls.length, 1);
await assert.rejects(reconcileReviewedInvoice(first, captureRateContext()));
reset();
calls = [];
invoiceBatchApprovals.run = async (op, engagement, ctx, readOnly) => {
  calls.push({ requestId: op.data.requestId, receipt:readOnly });
  return receipt(first);
};
await reconcileReviewedInvoice(first, captureRateContext());
assert.deepEqual(calls, [{ requestId: first.operation.data.requestId, receipt: true }]);
invoiceBatchApprovals.run = async () => receipt(signed);
assert.equal((await reconcileReviewedInvoice(signed,captureRateContext())).total,'-125.15');
const mismatchedActor=receipt(signed);
mismatchedActor.transitions[0].actorId=randomUUID();
invoiceBatchApprovals.run = async () => mismatchedActor;
await assert.rejects(reconcileReviewedInvoice(signed,captureRateContext()));
invoiceBatchApprovals.run = original;
console.log(
  'Reviewed invoice queue preserves per-item outcomes, context fences, uncertain writes and read-only receipt recovery.',
);
