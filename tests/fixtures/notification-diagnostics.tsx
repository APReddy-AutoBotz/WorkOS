import {createRoot} from 'react-dom/client';
import {BrowserRouter} from 'react-router-dom';
import {NotificationCenter} from '../../src/pages/NotificationCenter';
import {TeamsIntegration} from '../../src/pages/IntegrationsWorkspace';
import {OrganizationScopeGate} from '../../src/components/auth/OrganizationScopeGate';
import '../../src/index.css';
// Synthetic session/mount only; production page, transport and API remain real.
const page = location.search === '?teams' ? <TeamsIntegration/>
  : location.search === '?scope' ? <OrganizationScopeGate><NotificationCenter/></OrganizationScopeGate> : <NotificationCenter/>;
createRoot(document.getElementById('root')!).render(<BrowserRouter>{page}</BrowserRouter>);
