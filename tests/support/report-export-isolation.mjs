import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {setTimeout as delay} from 'node:timers/promises';

export async function verifyReportExportIsolation(pool, request) {
  await pool.query(`insert into role_permissions(role_name,permission_key,enabled) values
    ('Admin','audit.view',true),('Admin','reports.export',true),('Admin','reports.data_quality',true)
    on conflict(role_name,permission_key) do update set enabled=true`);
  const blocker = await pool.connect();
  const commands = [
    {path: '/api/v1/audit-logs/export', body: {mode: 'traceability'}, action: 'Export Audit History', count: 'recordCount'},
    {path: '/api/reports/data-quality/export', body: {}, action: 'Export Data Quality', count: 'issueCount'},
  ];
  const readBudgetMs = 2000;
  let exports = Promise.resolve([]);
  let completedExports;
  let reads;
  let readResults;
  let readElapsedMs;
  let observedWaiters = 0;
  let timeout;
  try {
    await blocker.query('begin');
    // Hold the required audit writes open while allowing ordinary reads of the same tables.
    await blocker.query('lock table audit_logs in share mode');
    exports = Promise.allSettled(Array.from({length: 12}, (_, index) => {
      const command = commands[index % commands.length];
      return request(command.path, {method: 'POST', body: command.body}).then(result => ({command, result}));
    }));
    const waiters = async () => (await pool.query(`select count(*)::int as waiting from pg_locks
      where database = (select oid from pg_database where datname = current_database())
        and relation = 'audit_logs'::regclass and mode = 'RowExclusiveLock' and not granted`)).rows[0].waiting;
    const deadline = performance.now() + 5000;
    let unchangedSamples = 0;
    while (unchangedSamples < 8 && performance.now() < deadline) {
      const waiting = await waiters();
      unchangedSamples = waiting >= 2 && waiting === observedWaiters ? unchangedSamples + 1 : 0;
      observedWaiters = waiting;
      if (unchangedSamples < 8) await delay(125);
    }
    assert.ok(observedWaiters >= 2, 'At least two real export transactions must be waiting at the audit write');

    const started = performance.now();
    reads = Promise.all([request('/api/v1/timesheets/overview'), request('/api/auth/me')]);
    readResults = await Promise.race([reads, new Promise(resolve => {timeout = setTimeout(resolve, readBudgetMs, null);})]);
    readElapsedMs = Math.ceil(performance.now() - started);
  } finally {
    clearTimeout(timeout);
    await blocker.query('rollback').finally(() => blocker.release());
    completedExports = await exports;
    await reads;
  }
  assert.ok(readResults, `Interactive reads exceeded ${readBudgetMs} ms with ${observedWaiters} export transactions waiting`);
  assert.equal(observedWaiters, 2, 'The two export routes must share the bounded transaction capacity');
  for (const read of readResults) assert.equal(read.status, 200, JSON.stringify(read.body));
  assert.equal(readResults[0].body.latest_approved.length, 250);
  for (const item of completedExports) {
    if (item.status === 'rejected') throw item.reason;
    const {command, result} = item.value;
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.ok(result.body[command.count] >= 500);
    const operationId = result.response.headers.get('x-operation-id');
    const receipt = (await pool.query('select new_value from audit_logs where action=$1 and operation_id=$2',
      [command.action, operationId])).rows;
    assert.equal(receipt.length, 1);
    assert.equal(receipt[0].new_value.sha256, createHash('sha256').update(result.body.csv).digest('hex'));
  }
  console.log(`Report export isolation: 12 mixed exports, ${observedWaiters} audit-lock waiters, both interactive reads in ${readElapsedMs} ms, all receipts matched.`);
}
