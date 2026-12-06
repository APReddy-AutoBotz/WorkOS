import assert from 'node:assert/strict';

const store = new Map();

globalThis.localStorage = {
  getItem: (key) => (store.has(key) ? store.get(key) : null),
  setItem: (key, value) => store.set(key, String(value)),
  removeItem: (key) => store.delete(key),
  clear: () => store.clear(),
};

globalThis.sessionStorage = {
  getItem: (key) => (store.has(`session:${key}`) ? store.get(`session:${key}`) : null),
  setItem: (key, value) => store.set(`session:${key}`, String(value)),
  removeItem: (key) => store.delete(`session:${key}`),
  clear: () => {
    for (const key of [...store.keys()]) {
      if (key.startsWith('session:')) store.delete(key);
    }
  },
};

const { DataStorage, STORAGE_KEYS } = await import('../src/services/storage.ts');
const { authService } = await import('../src/services/authService.ts');
const { employeeService, leaveService, approvalService, notificationService } = await import('../src/services/api.ts');

DataStorage.resetDemoData();
await authService.login('admin-1', 'workos-test-only');

const employee = (await employeeService.getAll()).find((item) =>
  item.status === 'Active' &&
  !item.employeeId.startsWith('ADMIN-') &&
  !item.employeeId.startsWith('HR-') &&
  !item.employeeId.startsWith('CD-')
);
const leaveType = (await leaveService.getTypes())[0];

const request = await leaveService.submitRequest({
  id: '',
  employeeId: employee.id,
  leaveTypeId: leaveType.id,
  startDate: '2026-07-01',
  endDate: '2026-07-02',
  totalDays: 0,
  status: 'Submitted',
  reason: 'Notification smoke',
});

let notifications = await notificationService.getAll();
assert.ok(notifications.some((event) => event.eventType === 'ApprovalRequested' && event.entityId === request.id), 'approval request should create notification event');

const approval = (await approvalService.getAll()).find((record) => record.entityType === 'LeaveRequest' && record.entityId === request.id);
await approvalService.decide(approval.id, 'Approved');

notifications = await notificationService.getAll();
assert.ok(notifications.some((event) => event.eventType === 'ApprovalDecided' && event.entityId === request.id), 'approval decision should create notification event');

const unread = notifications.find((event) => !event.readAt);
await notificationService.markRead(unread.id);
assert.ok((await notificationService.getAll()).find((event) => event.id === unread.id).readAt, 'notification read API should mark event as read');

const templates = await notificationService.getTemplates();
assert.ok(templates.length >= 2, 'notification templates should be seeded');
await notificationService.saveTemplate({ ...templates[0], active: !templates[0].active });
assert.equal((await notificationService.getTemplates()).find((template) => template.id === templates[0].id).active, !templates[0].active, 'notification templates should be editable');

await notificationService.savePreference({
  id: 'notification-smoke-preference',
  employeeId: employee.id,
  employeeName: employee.name,
  eventType: 'ApprovalRequested',
  inApp: true,
  email: true,
  teams: true,
});
const preference = (await notificationService.getPreferences()).find((item) =>
  item.employeeId === employee.id &&
  item.eventType === 'ApprovalRequested'
);
assert.equal(preference?.email, true, 'notification preferences should save email channel choices');
assert.equal(preference?.teams, true, 'notification preferences should save Teams channel choices');

for (const eventType of ['invoice_batch.export_failed', 'integration.delivery_failed_or_degraded']) {
  const historical = {...preference, id:eventType, eventType, inApp:false};
  const saved = DataStorage.get(STORAGE_KEYS.NOTIFICATION_PREFERENCES, []);
  DataStorage.set(STORAGE_KEYS.NOTIFICATION_PREFERENCES, [...saved, historical]);
  assert.equal((await notificationService.getPreferences()).find(row => row.id === historical.id).inApp, true);
  await assert.rejects(notificationService.savePreference(historical), /configured alert route/);
  assert.deepEqual(DataStorage.get(STORAGE_KEYS.NOTIFICATION_PREFERENCES, []).at(-1), historical);
}

for (const eventType of ['ApprovalRequested','ApprovalDecided','AllocationChangeApproved','work_period.submission_overdue']) {
  const historical = {...preference, id:'old-'+eventType, eventType, inApp:false, email:false, teams:true};
  const saved = DataStorage.get(STORAGE_KEYS.NOTIFICATION_PREFERENCES, []);
  DataStorage.set(STORAGE_KEYS.NOTIFICATION_PREFERENCES, [...saved, historical]);
  const visible = (await notificationService.getPreferences()).find(row => row.id === historical.id);
  assert.deepEqual(visible, {...historical,inApp:true}, eventType);
  assert.deepEqual(DataStorage.get(STORAGE_KEYS.NOTIFICATION_PREFERENCES, []).at(-1), historical);
  await notificationService.savePreference({...historical,email:true,teams:false});
  assert.deepEqual(DataStorage.get(STORAGE_KEYS.NOTIFICATION_PREFERENCES, []).at(-1),
    {...historical,inApp:true,email:true,teams:false});
}
const optional = {...preference,id:'optional-completion',eventType:'approval.completed',inApp:false};
await notificationService.savePreference(optional);
assert.equal((await notificationService.getPreferences()).find(row=>row.id===optional.id).inApp,false);

const attempts = await notificationService.getDeliveryAttempts();
assert.ok(attempts.length >= 2, 'notification sends should write delivery attempts');
assert.ok(attempts.every((attempt) => attempt.provider === 'mock'), 'local notification delivery should use mock provider');
const testReceipt = await notificationService.sendTestDelivery('synthetic-test-recipient', ['InApp','Email','Teams']);
assert.deepEqual(testReceipt, [
  {channel:'InApp',provider:'internal',status:'Delivered'},
  {channel:'Email',provider:'mock',status:'Delivered'},
  {channel:'Teams',provider:'mock',status:'Delivered'},
]);

console.log(JSON.stringify({
  status: 'passed',
  notifications: notifications.length,
  templates: templates.length,
  preferences: preference ? 1 : 0,
  deliveryAttempts: attempts.length,
}, null, 2));
