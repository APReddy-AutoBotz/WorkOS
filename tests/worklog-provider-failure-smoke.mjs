import assert from 'node:assert/strict';
import {once} from 'node:events';
import express from 'express';
import {z} from 'zod';
import {createOperationalImportRouter} from '../server/modules/imports/operational-import-router.mjs';
import {createCsvWorklogProvider} from '../server/modules/imports/worklog-provider.mjs';

let providerOffline = true;
let reads = 0;
let connections = 0;
const diagnostics = [];
const pass = (_req, _res, next) => next();
const unused = () => { throw new Error('Unexpected work mutation'); };
const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  req.apiVersion = 'v1';
  req.user = {sub:'synthetic-importer'};
  req.organizationScope = {organizationId:'org-a', legalEntityId:'entity-a'};
  next();
});
app.use(createOperationalImportRouter({
  pool: {connect: async () => { connections++; throw new Error('Synthetic unavailable database'); }},
  requireDatabase: pass, requireAuth: pass,
  requirePermission: permission => {
    assert.equal(permission, 'imports.manage');
    return (req, res, next) => req.get('x-test-permitted') === 'yes' ? next() : res.sendStatus(403);
  },
  strictIsoDateSchema: z.string(), importErrorRowSchema: z.object({}),
  createWorklogProvider: options => {
    const csv = createCsvWorklogProvider(options);
    return {
      parse(input, versioned) {
        reads++;
        if (providerOffline) throw new Error('Synthetic private source detail');
        return csv.parse(input, versioned);
      },
      isAvailable: () => true,
    };
  },
  resolveImportApplyRowNumbers: () => ({rowNumbers:[2], mappingIsReliable:true}),
  collectDuplicateImportRows: () => ({errors:[], duplicateRowNumbers:new Set()}),
  audit:unused, parseBoolean:unused, attachImportErrorSourceIdentifiers:unused,
  isAfterToday:unused, isWorkDateInsideWeek:unused, toIsoDate:unused, round1:unused,
  getSetting:unused, assertReportingPeriodAllows:unused, REPORTING_PERIOD_OPERATIONS:{},
  ReportingPeriodError:Error, sendReportingPeriodError:() => false, logError:error => diagnostics.push(error.message),
}));
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const endpoint = `http://127.0.0.1:${server.address().port}/imports/timesheets/apply`;
const request = (permitted, rows) => fetch(endpoint, {
  method:'POST',
  headers:{'content-type':'application/json', 'idempotency-key':'synthetic-retry', 'x-test-permitted':permitted},
  body:JSON.stringify({schemaVersion:'timesheet-import/1', fileName:'synthetic.csv', rows}),
});
try {
  const rows = [{employeeId:'synthetic-worker', weekEnding:'2026-01-09', date:'2026-01-08', workType:'Non-client Work', hours:1}];
  assert.equal((await request('no', rows)).status, 403);
  assert.equal(reads, 0);
  const failed = await request('yes', rows);
  assert.equal(failed.status, 503);
  assert.deepEqual(await failed.json(), {error:{code:'WORKLOG_PROVIDER_UNAVAILABLE', message:'Worklog intake is unavailable.'}});
  assert.deepEqual(diagnostics, ['Worklog provider could not read the input.']);
  assert.equal(connections, 0);
  providerOffline = false;
  assert.equal((await request('yes', [])).status, 400);
  assert.equal(connections, 0);
  const unavailable = await request('yes', rows);
  assert.equal(unavailable.status, 500);
  assert.deepEqual(await unavailable.json(), {error:{code:'TIMESHEET_IMPORT_FAILED', message:'The timesheet import could not be completed.'}});
  assert.equal(connections, 1);
  console.log('Worklog provider permission, sanitized failure, retry validation and database unavailability passed.');
} finally {
  await new Promise(resolve => server.close(resolve));
}
