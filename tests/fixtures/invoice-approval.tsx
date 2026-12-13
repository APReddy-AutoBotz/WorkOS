import React from 'react';
import '../../src/index.css';
import { createRoot } from 'react-dom/client';
import { InvoiceBatchApprovalWorkspace } from '../../src/components/InvoiceBatchApprovalWorkspace';
import { ReviewedInvoiceBatch } from '../../src/components/ReviewedInvoiceBatch';
import { CanonicalApprovalInbox } from '../../src/components/GovernedWorkApprovals';
import { CanonicalDelegations } from '../../src/components/CanonicalDelegations';
const q = new URLSearchParams(location.search);
const choices = [{ id: q.get('engagement')!, label: 'Synthetic engagement' }];
createRoot(document.getElementById('root')!).render(
  <>
    <InvoiceBatchApprovalWorkspace choices={choices} />
    <ReviewedInvoiceBatch choices={choices} />
    <CanonicalApprovalInbox />
    <CanonicalDelegations />
  </>,
);
