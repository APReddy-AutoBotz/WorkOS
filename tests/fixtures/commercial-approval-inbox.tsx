import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { CanonicalApprovalInbox } from '../../src/components/GovernedWorkApprovals';
import { CanonicalDelegations } from '../../src/components/CanonicalDelegations';
import { CommercialApprovalRecords } from '../../src/components/CommercialApprovalRecords';
import '../../src/index.css';
createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <CanonicalApprovalInbox />
    <CanonicalDelegations />
    <CommercialApprovalRecords />
  </BrowserRouter>,
);
