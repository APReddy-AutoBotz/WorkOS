// These fields identify protected records without exposing input references, reasons or amounts.
export const managedServiceAuditFields = {
  'Managed Service Evidence': ['engagementId','versionId','dimensionCode','serviceDate'],
  'Managed Service Review': ['status','evidenceId','decision'],
  'Managed Service Period Review': ['status','contractId','versionId','startsOn','endsOn','currency','decision'],
  'Service Valuation Policy': ['policyId','engagementId','effectiveFrom','profile','precision'],
  'Service Unit Valuation': ['evidenceId','reviewId','policyId','versionId','currency'],
  'Service Period Valuation': ['engagementId','reviewId','policyId','versionId','endsOn','currency'],
  'Service Period Margin': ['id','engagementId','monthStart','version'],
};

export async function appendManagedServiceAudit(client, req, audit, receipt, previous = receipt.oldValue) {
  // The transaction-local setting also selects the current receipt format in the deferred guard.
  const {rowCount} = await client.query(`
    select set_config('workos.managed_service_audit_correlation',$1,true)
    where to_regprocedure('public.managed_service_audit_matches(audit_logs,jsonb,jsonb,jsonb,jsonb)') is not null
  `,[req.correlationId]);
  if (!rowCount) return audit(client,req,receipt);
  const allowed = managedServiceAuditFields[receipt.entityType];
  const newValue = Object.fromEntries(allowed.filter(key=>Object.hasOwn(receipt.newValue,key))
    .map(key=>[key,receipt.newValue[key]]));
  return audit(client,req,{...receipt,oldValue:previous,newValue});
}
