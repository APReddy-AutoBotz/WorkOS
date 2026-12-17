// Synthetic full-page acceptance harness. No real API, provider or production data.
// The report reads are controlled. The mocked export returns authoritative bytes
// so the real download code can exercise both scoped CSV controls.
import React from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter} from 'react-router-dom';
import {ActualUtilization} from '../../src/pages/ActualUtilization.tsx';
import {adminService, timesheetService, utilizationReportService} from '../../src/services/api.ts';
import { ApiClientError, resetBackendCheck } from '../../src/services/apiClient.ts';
import {actualWorklogFilename, actualWorklogSelection} from '../../shared/actual-worklog-report.mjs';
import '../../src/index.css';

const root = createRoot(document.getElementById('root'));
const pending = [];
const calls = [];
const writes = [];
const legacyAuditCalls = [];
const healthReads = [];
const unexpectedFetches = [];
const captured = new Map();
let lastSheets = [];
let lastWeeklyHours = 40;
let refuseNextExport = false;
let holdNextExport = false;
let releaseExport;
const digest = async data => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
  new TextEncoder().encode(data)))).map(byte => byte.toString(16).padStart(2,'0')).join('');
const scope = {organizationId: 'synthetic-organization', legalEntityId: 'synthetic-legal-entity'};
let sequence = 0;
sessionStorage.setItem('workos_organization_scope', JSON.stringify(scope));
sessionStorage.setItem('workos_session', JSON.stringify({id:'synthetic-export-actor', userName:'synthetic-exporter',
  role:'Admin', permissionRole:'Admin', permissions:['reports.view_utilization','reports.export']}));
const copy = value => JSON.parse(JSON.stringify(value));
const request = (reader, args) => new Promise((resolve, reject) => {
  const id = ++sequence;
  calls.push({id, reader, args});
  pending.push({id, reader, resolve, reject});
});
utilizationReportService.getActual = (...args) => request('actual', args);
timesheetService.getAll = (...args) => request('timesheets', args);
adminService.getSettings = (...args) => request('settings', args);
adminService.logAction = async (...args) => { legacyAuditCalls.push(copy(args)); };

// checkBackend is retained, but its sole synthetic health response never leaves
// this page. Any unanticipated fetch fails closed and is asserted by the test.
window.fetch = async (url, init = {}) => {
  if (url === '/api/health' && (!init.method || init.method === 'GET')) {
    healthReads.push({url, method: init.method || 'GET'});
    return new Response(JSON.stringify({database: 'connected'}), {status: 200});
  }
  if (url === '/api/reports/actual-utilization/export' && init.method === 'POST') {
    const body = JSON.parse(init.body);
    const headers = new Headers(init.headers);
    writes.push(copy({path:url, body, scope:{organizationId:headers.get('X-Organization-Id'),
      legalEntityId:headers.get('X-Legal-Entity-Id')}}));
    const selection = actualWorklogSelection(lastSheets, body, lastWeeklyHours);
    if (holdNextExport) {
      holdNextExport = false;
      await new Promise(resolve => { releaseExport = resolve; });
    }
    if (refuseNextExport || await digest(selection.observation) !== body.expectedDigest) {
      refuseNextExport = false;
      return Response.json({error:'Synthetic internal details withheld'},{status:409});
    }
    return Response.json({fileName:actualWorklogFilename(body.mode),formatVersion:'workos.actual-utilization/1',
      sourceDate:body.sourceDate,generatedAt:'2026-10-20T00:00:00Z',recordCount:selection.rows.length,
      sha256:await digest(selection.csv),csv:selection.csv});
  }
  unexpectedFetches.push({url: String(url), method: init.method || 'GET'});
  throw new Error('Unexpected network request in synthetic actual fixture');
};
resetBackendCheck();

const buttonHandler = name => {
  const button = [...document.querySelectorAll('button')].find(element =>
    element.getAttribute('aria-label') === name || element.textContent.trim().replace(/\s+/g, ' ') === name);
  if (!button) throw new Error(`Synthetic button not found: ${name}`);
  const propsKey = Object.keys(button).find(key => key.startsWith('__reactProps$'));
  const handler = propsKey && button[propsKey].onClick;
  if (typeof handler !== 'function') throw new Error(`Synthetic button has no React click handler: ${name}`);
  return handler;
};
const render = () => root.render(React.createElement(BrowserRouter, null, React.createElement(ActualUtilization)));
window.actualHarness = {
  pending,
  calls,
  writes,
  legacyAuditCalls,
  healthReads,
  unexpectedFetches,
  scope,
  settle(id, result, status) {
    const index = pending.findIndex(item => item.id === id);
    if (index < 0) throw new Error('Synthetic actual request not found');
    const [item] = pending.splice(index, 1);
    const privateMessage = 'synthetic-private-password-token /internal/provider?credential=synthetic-secret';
    if (status === 'network') item.reject(new TypeError(privateMessage));
    else if (status) item.reject(new ApiClientError(privateMessage, {
      status,
      code: 'SYNTHETIC_PRIVATE_ERROR_CODE',
      correlationId: 'synthetic-private-correlation',
      operationId: 'synthetic-private-operation',
    }));
    else {
      if (item.reader === 'timesheets') lastSheets = result;
      if (item.reader === 'settings') lastWeeklyHours = result.expectedWeeklyHours;
      item.resolve(result);
    }
  },
  capture(name, label) { captured.set(label, buttonHandler(name)); },
  invoke(labels) {
    for (const label of labels) {
      if (!captured.has(label)) throw new Error('Synthetic captured callback not found');
      captured.get(label)();
    }
  },
  refreshAndInvoke(labels) {
    // Run the actual refresh callback and old export callbacks in the same turn,
    // before React can disable/remove the buttons. DOM disablement alone cannot
    // satisfy this generation-invalidated evidence check.
    buttonHandler('Refresh actual utilization')();
    this.invoke(labels);
  },
  refuseExport() { refuseNextExport = true; },
  holdExport() { holdNextExport = true; },
  finishExport() { releaseExport(); releaseExport = undefined; },
  hide() { root.render(null); },
  show: render,
};
render();
