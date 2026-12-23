import { assertCommercialAuthority } from '../commercial-drafting/service.mjs';

// The caller has scoped the batch and verified its engagement model. Even an
// empty milestone draft needs authority. Never reuse this check across reads.
export const assertDraftSourceAccess = async (client, request, batchId, isMilestone, checkWorker) => {
  const checkMilestone = () => assertCommercialAuthority(client, request, 'commercial.milestone_billing.view');
  if (isMilestone) await checkMilestone();
  const { rows } = await client.query(
    'select snapshot_id from invoice_draft_lines where batch_id=$1 order by sequence',
    [batchId],
  );
  for (const { snapshot_id: snapshotId } of rows) {
    if (snapshotId !== null) await checkWorker(snapshotId);
    else if (!isMilestone) await checkMilestone();
  }
};
