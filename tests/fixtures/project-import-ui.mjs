import React from 'react';
import '../../src/index.css';
import {createRoot} from 'react-dom/client';
import {BrowserRouter} from 'react-router-dom';
import {Header} from '../../src/components/Layout/Header.tsx';
import {ImportExport} from '../../src/pages/ImportExport.tsx';
import {ReportsCenter} from '../../src/pages/ReportsCenter.tsx';

import {OrganizationScopeGate} from '../../src/components/auth/OrganizationScopeGate.tsx';

const view = new URLSearchParams(window.location.search).get('view');
if (view === 'gate' && !sessionStorage.getItem('scopeFixtureStarted')) {
  sessionStorage.removeItem('workos_organization_scope');
  sessionStorage.setItem('scopeFixtureStarted', 'true');
}
const workspace = React.createElement(React.Fragment, null, React.createElement(Header),
  React.createElement(view === 'reports' || view === 'gate' ? ReportsCenter : ImportExport));

createRoot(document.getElementById('root')).render(
  React.createElement(BrowserRouter, null, view === 'gate' ? React.createElement(OrganizationScopeGate, null, workspace) : workspace),
);
