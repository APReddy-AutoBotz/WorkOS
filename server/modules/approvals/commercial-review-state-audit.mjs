export async function commercialReviewStateAudit(client, references, {
  before = null, decision, status = 'Pending',
} = {}) {
  const { rows: [{ version }] } = await client.query(`
    select set_config('workos.commercial_review_state_audit', case when exists(
      select 1 from schema_migrations where id = '176_wos06_commercial_review_state_audits'
    ) then 'v1' else '' end, true) as version
  `);
  if (!version) return { newValue: references };

  const previousReferences = { ...references };
  delete previousReferences.approvalEventId;
  const batch = Object.hasOwn(references, 'batchId');
  const sequence = before ? before.sequence + 1 : 0;
  const oldValue = before ? {
    ...previousReferences, status: before.status, sequence: before.sequence, currentStage: before.currentStage,
    ...(batch ? { batchStatus: 'Under Review' } : {}),
  } : batch ? { batchId: references.batchId, batchStatus: 'Draft' } : null;
  const newValue = {
    ...references, status, sequence, currentStage: status === 'Pending' ? sequence : null,
    ...(decision ? { decision } : {}),
    ...(batch ? { batchStatus: status === 'Pending' ? 'Under Review' : status === 'Rejected' ? 'Draft' : 'Approved' } : {}),
  };
  return { oldValue, newValue };
}
