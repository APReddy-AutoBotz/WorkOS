import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {actualWorklogSelection} from '../../shared/actual-worklog-report.mjs';
import {forecastExportSelection} from '../../shared/forecast-utilization.mjs';
import {timesheetApprovalCsvHeader,timesheetApprovalObservation} from '../../shared/timesheet-approval-csv.mjs';
import {operationalRegisters,operationalRegisterTokenInput} from '../../shared/operational-registers.mjs';
import {performance} from 'node:perf_hooks';
import {setTimeout as delay} from 'node:timers/promises';

export async function verifyReportExportIsolation(pool, request) {
  await pool.query(`insert into role_permissions(role_name,permission_key,enabled) values
    ('Admin','audit.view',true),('Admin','reports.export',true),('Admin','reports.data_quality',true)
    on conflict(role_name,permission_key) do update set enabled=true`);
  const project = '/api/v1/project-contribution/projects/profile-project-1';
  const period = {startsOn: '2024-01-01', endsOn: '2024-02-25'};
  const observation = await request(project + '/period?' + new URLSearchParams(period));
  assert.equal(observation.status, 200, JSON.stringify(observation.body));
  assert.equal(observation.body.result.workerCount, 5);
  assert.equal(observation.body.result.controls.approvedEntryCount, 200);
  const retain = () => ({...period, expectedSourceToken: observation.body.result.sourceToken,
    requestId: randomUUID(), reason: 'Synthetic export isolation'});
  const retained = await request(project + '/evidence', {method: 'POST', body: retain()});
  assert.equal(retained.status, 201, JSON.stringify(retained.body));
  const planned=await request('/api/reports/planned-utilization?date=2024-02-01');
  assert.equal(planned.status,200,JSON.stringify(planned.body));
  const plannedWorker=planned.body.rows.find(row=>row.planned_utilization!==null);
  assert.ok(plannedWorker);
  const weekly=await request('/api/reports/actual-utilization?date=2024-02-01');
  assert.equal(weekly.status,200,JSON.stringify(weekly.body));
  assert.match(weekly.body.exportToken,/^[a-f0-9]{64}$/);
  const actualFilters={sourceDate:planned.body.sourceDate,month:'2099-12',status:'Consolidated',mode:'global'};
  const actualEmpty=actualWorklogSelection([],actualFilters,planned.body.expectedWeeklyHours);
  const forecastFilters={sourceDate:planned.body.sourceDate,horizonMonths:3,department:null,search:'Synthetic unmatched forecast export'};
  const forecastEmpty=forecastExportSelection([],forecastFilters,{
    utilizationThresholdHigh:planned.body.thresholds.high,utilizationThresholdLow:planned.body.thresholds.low,
  });
  const approvalFilters={status:'Submitted',week:null,workerSearch:'Synthetic unmatched approval',projectSearch:'',timesheetIds:[]};
  const approvalDigest=createHash('sha256').update(timesheetApprovalObservation(approvalFilters,
    createHash('sha256').update(timesheetApprovalCsvHeader).digest('hex'))).digest('hex');
  const registerDate=planned.body.sourceDate;
  const registerSearch='Synthetic unmatched operational register';
  const operationalFilters={
    'employee-master':{search:registerSearch,department:null,country:null,status:null,director:null,assignment:'Any',utilization:'Any'},
    'project-registry':{search:registerSearch,client:null,status:null,director:null,billing:'Any'},
    'allocation-control':{search:registerSearch,department:null,director:null,utilization:'Any'},
  };
  const emptyChecksum=createHash('sha256').update('').digest('hex');
  const commands = [
    {path: project + '/evidence', method: 'POST', body: retain, action: 'Retain Project Contribution Evidence',
      status: 201, digestField: 'artifactSha256'},
    {path: project + '/evidence/' + retained.body.evidence.id + '/artifact', method: 'GET', action: 'Retrieve Project Contribution Artifact',
      status: 200, digestField: 'artifactSha256'},
    {path: '/api/v1/audit-logs/export', method: 'POST', body: () => ({mode: 'traceability'}), action: 'Export Audit History',
      status: 200, count: 'recordCount', digestField: 'sha256'},
    {path: '/api/reports/data-quality/export', method: 'POST', body: () => ({}), action: 'Export Data Quality',
      status: 200, count: 'issueCount', digestField: 'sha256'},
    {path: '/api/reports/worklog-audit/export', method: 'POST', body: () => ({}),
      action: 'Export Worklog Audit', status: 200, digestField: 'sha256'},
    {path: '/api/reports/client-master/export', method: 'POST', body: () => ({}),
      action: 'Export Client Master', status: 200, digestField: 'sha256'},
    ...[['employee-directory','Employee Master'],['project-master','Project Master'],['allocation-matrix','Allocation Matrix']]
      .map(([resource,channel])=>({path:'/api/reports/'+resource+'/export',method:'POST',body:()=>({}),
        action:'Export '+channel,status:200,digestField:'sha256',minCount:1})),
    {path: '/api/reports/utilization-analysis/export', method: 'POST',
      body: () => ({date:weekly.body.sourceDate,expectedWeeklyToken:weekly.body.exportToken}),
      action: 'Export Utilization Analysis', status: 200, digestField: 'sha256', minCount: weekly.body.summary.rows},
    {path: '/api/reports/utilization-analysis/export', method: 'POST', body: () => ({date:'2024-02-01'}), action: 'Export Utilization Analysis',
      status: 200, digestField: 'sha256'},
    {path: '/api/reports/planned-utilization/export', method: 'POST',
      body: () => ({date:planned.body.sourceDate,expectedToken:planned.body.exportToken,workerIds:[plannedWorker.id]}),
      action: 'Export Planned Utilization', status: 200, digestField: 'sha256'},
    {path: '/api/reports/actual-utilization/export',method:'POST',
      body: () => ({...actualFilters,expectedDigest:createHash('sha256').update(actualEmpty.observation).digest('hex')}),
      action:'Export Actual Utilization',status:200,digestField:'sha256'},
    {path:'/api/reports/forecast-utilization/export',method:'POST',
      body: () => ({...forecastFilters,expectedDigest:createHash('sha256').update(forecastEmpty.observation).digest('hex')}),
      action:'Export Forecast Utilization',status:200,digestField:'sha256'},
    {path:'/api/v1/timesheets/approval-desk/export',method:'POST',body:() => ({...approvalFilters,expectedDigest:approvalDigest}),
      action:'Export Timesheet Approval',status:200,digestField:'sha256'},
    ...Object.entries(operationalFilters).map(([register,filters])=>({
      path:'/api/reports/'+register+'/export',method:'POST',action:'Export '+operationalRegisters[register],
      body:()=>({date:registerDate,filters,rowIds:[],expectedDigest:createHash('sha256')
        .update(operationalRegisterTokenInput(register,registerDate,filters,[],emptyChecksum)).digest('hex')}),
      status:200,digestField:'sha256',
    })),
  ];
  const blocker = await pool.connect();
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
    const startExport = command => request(command.path, {method: command.method, body: command.body?.()})
      .then(result => ({command, result}));
    const active = commands.slice(2,4).map(startExport);
    exports = Promise.allSettled(active);
    const waiters = async () => (await pool.query(`select count(*)::int as waiting from pg_locks
      where database = (select oid from pg_database where datname = current_database())
        and relation = 'audit_logs'::regclass and mode = 'RowExclusiveLock' and not granted`)).rows[0].waiting;
    // Occupy the two export slots before adding the new contribution operations.
    const deadline = performance.now() + 5000;
    do {
      observedWaiters = await waiters();
      if (observedWaiters >= 2) break;
      await delay(125);
    } while (performance.now() < deadline);
    assert.equal(observedWaiters, 2, 'Audit and data quality must occupy both export slots');
    active.push(...commands.map(startExport));
    exports = Promise.allSettled(active);
    for (let sample = 0; sample < 8; sample++) {
      await delay(125);
      observedWaiters = Math.max(observedWaiters, await waiters());
    }

    const started = performance.now();
    reads = Promise.all([request('/api/v1/timesheets/overview'), request('/api/auth/me'),
      request(project + '/period?' + new URLSearchParams(period))]);
    readResults = await Promise.race([reads, new Promise(resolve => {timeout = setTimeout(resolve, readBudgetMs, null);})]);
    readElapsedMs = Math.ceil(performance.now() - started);
  } finally {
    clearTimeout(timeout);
    await blocker.query('rollback').finally(() => blocker.release());
    completedExports = await exports;
    await reads;
  }
  assert.ok(readResults, `Interactive reads exceeded ${readBudgetMs} ms with ${observedWaiters} export transactions waiting`);
  assert.equal(observedWaiters, 2, 'All export routes must share the bounded transaction capacity');
  for (const read of readResults) assert.equal(read.status, 200, JSON.stringify(read.body));
  assert.equal(readResults[0].body.latest_approved.length, 250);
  assert.equal(readResults[2].body.result.controls.approvedEntryCount, 200);
  for (const item of completedExports) {
    if (item.status === 'rejected') throw item.reason;
    const {command, result} = item.value;
    assert.equal(result.status, command.status, JSON.stringify(result.body));
    if (command.count) assert.ok(result.body[command.count] >= 500);
    if (command.minCount) assert.ok(result.body.recordCount >= command.minCount);
    const correlationId = result.response.headers.get('x-correlation-id');
    assert.ok(correlationId);
    const receipt = (await pool.query('select new_value from audit_logs where action=$1 and correlation_id=$2',
      [command.action, correlationId])).rows;
    assert.equal(receipt.length, 1);
    assert.equal(receipt[0].new_value[command.digestField], createHash('sha256').update(result.body.csv).digest('hex'));
    if (command.method === 'GET') assert.equal(result.body.csv, retained.body.csv);
  }
  console.log(`Report export isolation: ${commands.length} export configurations, ${observedWaiters} audit-lock waiters, three interactive reads in ${readElapsedMs} ms, all receipts matched.`);
}
