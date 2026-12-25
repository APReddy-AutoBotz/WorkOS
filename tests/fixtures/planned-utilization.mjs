// Synthetic full-page acceptance harness. No real API, provider or production data.
// The download transport stays in use. The synthetic server returns CSV bytes
// for the inspected worker selection, so the browser never assembles the file.
import React from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter} from 'react-router-dom';
import {PlannedUtilization} from '../../src/pages/PlannedUtilization.tsx';
import {adminService, utilizationReportService} from '../../src/services/api.ts';
import { ApiClientError, resetBackendCheck } from '../../src/services/apiClient.ts';
import {quoteCsvCell} from '../../shared/csv-cell.mjs';
import '../../src/index.css';

const root = createRoot(document.getElementById('root'));
const pending = [];
const calls = [];
const writes = [];
const legacyAuditCalls = [];
const healthReads = [];
const unexpectedFetches = [];
const captured = new Map();
const reports = new Map();
let refusedStatus = 0;
let holdNextExport = false;
let releaseExport;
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
utilizationReportService.getPlanned = (...args) => request('planned', args);
adminService.getCountryDirectors = (...args) => request('directors', args);
adminService.getSettings = (...args) => request('settings', args);
adminService.logAction = async (...args) => { legacyAuditCalls.push(copy(args)); };

// checkBackend is retained, but its sole synthetic health response never leaves
// this page. Any unanticipated fetch fails closed and is asserted by the test.
window.fetch = async (url, init = {}) => {
  if (url === '/api/health' && (!init.method || init.method === 'GET')) {
    healthReads.push({url, method: init.method || 'GET'});
    return new Response(JSON.stringify({database: 'connected'}), {status: 200});
  }
  if (url === '/api/reports/planned-utilization/export' && init.method === 'POST') {
    const body = JSON.parse(init.body);
    const headers = new Headers(init.headers);
    writes.push(copy({path:url, body, scope:{organizationId:headers.get('X-Organization-Id'),
      legalEntityId:headers.get('X-Legal-Entity-Id')}}));
    if (holdNextExport) {
      holdNextExport = false;
      await new Promise(resolve => { releaseExport = resolve; });
    }
    if (refusedStatus) {
      const status = refusedStatus;
      refusedStatus = 0;
      return Response.json({error:'Synthetic internal details withheld'},{status});
    }
    const report = reports.get(body.expectedToken);
    const rows = new Map(report.rows.map(row => [row.id, row]));
    const columns = ['employeeId','name','department','country','countryDirector','plannedUtilization','actualUtilization',
      'activeProjectCount','status','utilizationEligible','sourceDate','latestApprovedWeek','expectedWeeklyHours'];
    const selected = body.workerIds.map(id => {
      const row = rows.get(id);
      return [row.employeeId,row.name,row.department,row.country,
        row.primaryCountryDirectorId === 'synthetic-director-a' ? 'Synthetic Lead A' : 'Synthetic Lead B',
        row.plannedUtilization,row.actualUtilization,row.activeProjectCount,row.status,'Yes',report.sourceDate,
        row.latestApprovedWeek,report.expectedWeeklyHours];
    });
    const csv = [columns,...selected].map(row => row.map(quoteCsvCell).join(',')).join('\n');
    return Response.json({fileName:'planned-utilization-export.csv',formatVersion:'workos.planned-utilization/1',
      sourceDate:report.sourceDate,generatedAt:'2026-10-20T00:00:00.000Z',recordCount:selected.length,
      sha256:Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(csv))),
        byte => byte.toString(16).padStart(2,'0')).join(''),csv});
  }
  unexpectedFetches.push({url: String(url), method: init.method || 'GET'});
  throw new Error('Unexpected network request in synthetic planned fixture');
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
const render = () => root.render(React.createElement(BrowserRouter, null, React.createElement(PlannedUtilization)));
window.plannedHarness = {
  pending,
  calls,
  writes,
  legacyAuditCalls,
  healthReads,
  unexpectedFetches,
  scope,
  settle(id, result, status) {
    const index = pending.findIndex(item => item.id === id);
    if (index < 0) throw new Error('Synthetic planned request not found');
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
      if (item.reader === 'planned') reports.set(result.exportToken, result);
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
    buttonHandler('Refresh planned utilization')();
    this.invoke(labels);
  },
  refuseExport(status = 409) { refusedStatus = status; },
  holdExport() { holdNextExport = true; },
  finishExport() { releaseExport(); releaseExport = undefined; },
  hide() { root.render(null); },
  show: render,
};
render();
