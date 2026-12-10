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
const { employeeService, leaveService } = await import('../src/services/api.ts');

DataStorage.resetDemoData();

const employees = await employeeService.getAll();
const employee = employees.find((item) =>
  item.status === 'Active' &&
  !item.employeeId.startsWith('ADMIN-') &&
  !item.employeeId.startsWith('HR-') &&
  !item.employeeId.startsWith('CD-')
) || employees[0];
const leaveTypes = await leaveService.getTypes();
const annualLeave = leaveTypes.find((type) => type.code === 'ANNUAL') || leaveTypes[0];

assert.ok(leaveTypes.length >= 3, 'leave readiness should seed leave types');
assert.ok((await leaveService.getPolicies()).length >= 1, 'leave readiness should seed policies');
assert.ok((await leaveService.getHolidayCalendars()).length >= 1, 'leave readiness should seed holiday calendars');

const initialBalances = await leaveService.getBalances();
const initialBalance = initialBalances.find((balance) => balance.employeeId === employee.id && balance.leaveTypeId === annualLeave.id);
assert.ok(initialBalance, 'employee should have an annual leave balance');

const request = await leaveService.submitRequest({
  id: '',
  employeeId: employee.id,
  leaveTypeId: annualLeave.id,
  startDate: '2026-06-01',
  endDate: '2026-06-05',
  totalDays: 0,
  status: 'Submitted',
  reason: 'Planned annual leave',
});

assert.equal(request.status, 'Submitted', 'new leave requests should be submitted');
assert.equal(request.totalDays, 5, 'leave requests should count business days');

const editedRequest = await leaveService.updateRequest(request.id, {
  leaveTypeId: annualLeave.id,
  startDate: '2026-06-01',
  endDate: '2026-06-04',
  reason: 'Updated annual leave dates',
});

assert.equal(editedRequest.totalDays, 4, 'submitted leave requests should be editable before approval');

const pendingBalance = (await leaveService.getBalances()).find((balance) => balance.id === initialBalance.id);
assert.equal(pendingBalance.pendingDays, 4, 'submitted leave should reduce pending balance');

const allBalances = DataStorage.get(STORAGE_KEYS.LEAVE_BALANCES, []);
const sick = leaveTypes.find(type => type.code === 'SICK');
assert.ok(sick?.paid);
const edit = (type, date) => leaveService.updateRequest(request.id, {
  leaveTypeId: type.id, startDate: date, endDate: date, reason: 'Synthetic amended leave'
});
const checkExhaustedBalance = async (type, year, date) => {
  const target = {...pendingBalance, id: 'synthetic-target', leaveTypeId: type.id, year, adjustedDays: -1000};
  DataStorage.set(STORAGE_KEYS.LEAVE_BALANCES, [
    ...allBalances.filter(row => row.employeeId !== employee.id || row.leaveTypeId !== type.id || row.year !== year), target
  ]);
  const before = new Map(store);
  await assert.rejects(() => edit(type, date), /insufficient leave balance/i);
  assert.deepEqual(store, before, 'a denied amendment preserves stored leave balances and evidence');
};
await checkExhaustedBalance(annualLeave, 2027, '2027-06-07');
await checkExhaustedBalance(sick, 2026, '2026-06-01');
await checkExhaustedBalance(annualLeave, 2026, '2026-06-01');
DataStorage.set(STORAGE_KEYS.LEAVE_BALANCES, allBalances);

await leaveService.updateRequestStatus(request.id, 'Approved');
const approvedRequest = (await leaveService.getRequests()).find((item) => item.id === request.id);
assert.equal(approvedRequest.status, 'Approved', 'approval should update leave request status');

const approvedBalance = (await leaveService.getBalances()).find((balance) => balance.id === initialBalance.id);
assert.equal(approvedBalance.usedDays, 4, 'approved leave should move to used balance');
assert.equal(approvedBalance.pendingDays, 0, 'approved leave should clear pending balance');
assert.ok(approvedBalance.availableDays < initialBalance.availableDays, 'approved leave should reduce availability');

await assert.rejects(
  () => leaveService.submitRequest({
    id: '',
    employeeId: employee.id,
    leaveTypeId: annualLeave.id,
    startDate: '2026-06-04',
    endDate: '2026-06-08',
    totalDays: 0,
    status: 'Submitted',
    reason: 'Overlapping leave should fail',
  }),
  /overlaps/i,
  'leave service should reject overlapping active leave requests'
);

await assert.rejects(
  () => leaveService.submitRequest({
    id: '',
    employeeId: employee.id,
    leaveTypeId: annualLeave.id,
    startDate: '2026-07-01',
    endDate: '2026-12-31',
    totalDays: 0,
    status: 'Submitted',
    reason: 'Overdraw leave should fail',
  }),
  /Insufficient leave balance/i,
  'leave service should reject requests above available balance'
);

const availability = await leaveService.getAvailability();
const employeeAvailability = availability.find((row) => row.employeeId === employee.id);
assert.ok(employeeAvailability.approvedLeaveDays >= 4, 'availability report should include approved leave');
assert.ok(employeeAvailability.availabilityHours > 0, 'availability report should calculate annual hours');

await leaveService.updateRequestStatus(request.id, 'Cancelled', 'Cancelled after approval');
const cancelledRequest = (await leaveService.getRequests()).find((item) => item.id === request.id);
assert.equal(cancelledRequest.status, 'Cancelled', 'approved leave should be cancellable');

const cancelledBalance = (await leaveService.getBalances()).find((balance) => balance.id === initialBalance.id);
assert.equal(cancelledBalance.usedDays, 0, 'cancelled approved leave should release used balance');

const auditLogs = DataStorage.get(STORAGE_KEYS.AUDIT_LOGS, []);
assert.ok(auditLogs.some((log) => log.entityType === 'LeaveRequest' && log.action === 'Submit Leave'), 'leave submission should be audited');
assert.ok(auditLogs.some((log) => log.entityType === 'LeaveRequest' && log.action === 'Update Leave'), 'leave edit should be audited');
assert.ok(auditLogs.some((log) => log.entityType === 'LeaveRequest' && log.action === 'Approved Leave'), 'leave approval should be audited');
assert.ok(auditLogs.some((log) => log.entityType === 'LeaveRequest' && log.action === 'Cancelled Leave'), 'leave cancellation should be audited');

console.log(JSON.stringify({
  status: 'passed',
  employee: employee.employeeId,
  leaveType: annualLeave.code,
  approvedDays: employeeAvailability.approvedLeaveDays,
  availableDays: cancelledBalance.availableDays,
}, null, 2));
