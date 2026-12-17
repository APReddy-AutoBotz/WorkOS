export async function commercialCancellationAudit(client, instanceId, cancellationId) {
  const {rows:[{available}]} = await client.query(`
    select to_regprocedure('public.commercial_review_cancellation_audit_matches(jsonb,jsonb,uuid,uuid,text)')
      is not null as available
  `);
  const receipt = {cancellationId, instanceId};
  if (!available) return {values:{newValue:receipt}};
  return {
    version: 'status-v1',
    values: {
      oldValue: {instanceId, status:'Pending'},
      newValue: {...receipt, status:'Cancelled'},
    },
  };
}
