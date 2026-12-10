// Synthetic full-page acceptance harness. No real API, provider or production data.
// Report reads are controlled. The scoped export boundary returns server-style
// receipts and CSV bytes so the actual transport and browser download run.
import React from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter} from 'react-router-dom';
import {ForecastUtilization} from '../../src/pages/ForecastUtilization.tsx';
import {employeeService, projectService, allocationService, adminService, utilizationReportService} from '../../src/services/api.ts';
import {ApiClientError, resetBackendCheck} from '../../src/services/apiClient.ts';
import {
  forecastCheckpoints, forecastCurrentPlans, forecastExportSelection, forecastLedgerRows, forecastUtilizationFilename,
} from '../../shared/forecast-utilization.mjs';
import '../../src/index.css';

const root = createRoot(document.getElementById('root'));
const pending = [];
const calls = [];
const writes = [];
const legacyAuditCalls = [];
const healthReads = [];
const unexpectedFetches = [];
const captured = new Map();
const scope = {organizationId: 'synthetic-organization', legalEntityId: 'synthetic-legal-entity'};
let sequence = 0;
let latestObservation;
const observations = new Map();
let refuseNextExport = false;
let holdNextExport = false;
let releaseExport;
const digest = async data => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
  new TextEncoder().encode(data)))).map(byte => byte.toString(16).padStart(2,'0')).join('');
sessionStorage.setItem('workos_organization_scope', JSON.stringify(scope));
sessionStorage.setItem('workos_session', JSON.stringify({id:'synthetic-export-actor', userName:'synthetic-exporter',
  role:'Admin', permissionRole:'Admin', permissions:['reports.view_utilization','reports.export']}));
const copy = value => JSON.parse(JSON.stringify(value));
const request = (reader, args) => new Promise((resolve, reject) => {
  const id = ++sequence;
  calls.push({id, reader, args});
  pending.push({id, reader, args, resolve, reject});
});
employeeService.getAll = (...args) => request('employees', args);
projectService.getAll = (...args) => request('projects', args);
allocationService.getAll = (...args) => request('allocations', args);
utilizationReportService.getForecast = (...args) => request('forecast', args);
adminService.getSettings = (...args) => request('settings', args);
adminService.logAction = async (...args) => { legacyAuditCalls.push(copy(args)); };

window.fetch = async (url, init = {}) => {
  if (url === '/api/health' && (!init.method || init.method === 'GET')) {
    healthReads.push({url, method:init.method || 'GET'});
    return Response.json({database:'connected'});
  }
  if (url === '/api/reports/forecast-utilization/export' && init.method === 'POST') {
    const body = JSON.parse(init.body);
    const headers = new Headers(init.headers);
    writes.push(copy({path:url, body, scope:{organizationId:headers.get('X-Organization-Id'),
      legalEntityId:headers.get('X-Legal-Entity-Id')}}));
    const {employees, projects, allocations, settings, forecast} = latestObservation.data;
    const unavailable = new Set(forecast.unavailablePlans?.map(worker => worker.id));
    const workers = employees.filter(worker => !unavailable.has(worker.id));
    const assigned = allocations.filter(allocation => !unavailable.has(allocation.employeeId));
    const rows = forecastLedgerRows(forecastCurrentPlans(workers, assigned, projects, forecast.sourceDate),
      assigned, projects, forecastCheckpoints(forecast.sourceDate, forecast.forecastMonths), settings, forecast.rows);
    const selection = forecastExportSelection(rows, body, settings);
    if (holdNextExport) {
      holdNextExport = false;
      await new Promise(resolve => { releaseExport = resolve; });
    }
    if (refuseNextExport || await digest(selection.observation) !== body.expectedDigest) {
      refuseNextExport = false;
      return Response.json({error:'Synthetic internal details withheld'},{status:409});
    }
    return Response.json({fileName:forecastUtilizationFilename,formatVersion:'workos.forecast-utilization/1',
      sourceDate:body.sourceDate,generatedAt:'2026-10-20T00:00:00Z',recordCount:selection.ids.length,
      sha256:await digest(selection.csv),csv:selection.csv});
  }
  unexpectedFetches.push({url:String(url), method:init.method || 'GET'});
  throw new Error('Unexpected network request in synthetic forecast fixture');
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
const render = () => root.render(React.createElement(BrowserRouter, null, React.createElement(ForecastUtilization)));
window.forecastHarness = {
  pending,
  calls,
  writes,
  legacyAuditCalls,
  healthReads,
  unexpectedFetches,
  scope,
  settle(id, result, status) {
    const index = pending.findIndex(item => item.id === id);
    if (index < 0) throw new Error('Synthetic forecast request not found');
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
      const group = Math.floor((id - 1) / 5);
      const data = observations.get(group) ?? {};
      data[item.reader] = result;
      observations.set(group, data);
      if (Object.keys(data).length === 5 && (!latestObservation || group > latestObservation.group))
        latestObservation = {group,data};
      item.resolve(result);
    }
  },
  refuseExport() { refuseNextExport = true; },
  holdExport() { holdNextExport = true; },
  finishExport() { releaseExport(); },
  capture(name, label) { captured.set(label, buttonHandler(name)); },
  invoke(labels) {
    for (const label of labels) {
      if (!captured.has(label)) throw new Error('Synthetic captured callback not found');
      captured.get(label)();
    }
  },
  horizonAndInvoke(name, labels) {
    // Invoke the actual selection callback and retained exports in one JS turn,
    // before React can rerender or start the selected-horizon effect.
    buttonHandler(name)();
    this.invoke(labels);
  },
  refreshAndInvoke(labels) {
    // Run the actual refresh callback and old export callbacks in the same turn,
    // before React can disable/remove the buttons. DOM disablement alone cannot
    // satisfy this generation-invalidated evidence check.
    buttonHandler('Refresh forecast utilization')();
    this.invoke(labels);
  },
  hide() { root.render(null); },
  show: render,
};
render();
