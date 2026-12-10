// Synthetic UI harness. No application/provider requests or real audit records.
import React from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter} from 'react-router-dom';
import {AuditTrail} from '../../src/pages/AuditTrail.tsx';
import {adminService} from '../../src/services/api.ts';
import {authService} from '../../src/services/authService.ts';
import {ApiClientError} from '../../src/services/apiClient.ts';
import '../../src/index.css';

const root = createRoot(document.getElementById('root'));
let allowed = true;
let actor = 'synthetic-reader';
let role = 'HR';
const deployment = new URLSearchParams(window.location.search).has('deployment');
let sequence = 0;
let writes = 0;
const pending = [];
authService.getCurrentUser = () => ({id: actor, employeeId: 'AUDIT-TEST', role, permissionRole: role, permissions: allowed ? ['audit.view', 'reports.export', ...(deployment ? ['audit.deployment.view'] : [])] : []});
adminService.getScopedAuditHistory = () => new Promise((resolve, reject) => pending.push({id: ++sequence, resolve, reject}));
adminService.getDeploymentAuditLogsForHistory = async () => [{id: 'deployment-evidence', timestamp: '2026-10-18T00:00:00Z', userId: 'system', userName: 'Synthetic Operator', userRole: 'HR', module: 'System', action: 'Update', entityId: 'deployment-evidence', details: 'Synthetic deployment evidence'}];
adminService.getDeploymentIntegrationEventsForHistory = async () => [];
adminService.logAction = async () => { writes += 1; };
adminService.exportScopedAuditHistory = async () => {
  writes += 1;
  return {
    fileName:'audit-logs-2026-10-18.csv',
    csv:'"timestamp","user","role","module","action","target","oldValue","newValue","details"\n"2026-10-18","Synthetic Reader","HR","Employee","Update","export-ready","N/A","Update","Synthetic evidence"',
  };
};
const render = () => root.render(React.createElement(BrowserRouter, null, React.createElement(AuditTrail)));
window.auditHarness = {
  pending,
  writes: () => writes,
  settle(id, rows, status) {
    const index = pending.findIndex(request => request.id === id);
    if (index < 0) throw new Error('Synthetic request not found');
    const [request] = pending.splice(index, 1);
    if (status === 'network') request.reject(new TypeError('private-password-token'));
    else if (status) request.reject(new ApiClientError('private-password-token', {status}));
    else request.resolve(rows);
  },
  scope(organizationId, legalEntityId) {
    if (organizationId) sessionStorage.setItem('workos_organization_scope', JSON.stringify({organizationId, legalEntityId}));
    else sessionStorage.removeItem('workos_organization_scope');
    window.dispatchEvent(new Event('workos:organization-scope-changed'));
  },
  permission(value) { allowed = value; render(); },
  actor(value) { actor = value; render(); },
  role(value) { role = value; render(); },
  hide() { root.render(null); },
  show: render,
};
render();
