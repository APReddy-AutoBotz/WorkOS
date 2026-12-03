import {readOutstandingInstallments} from './closure-installments.mjs';
import {readUnregisteredApprovedRetainerPeriods} from './closure-retainer-periods.mjs';
import {readUnregisteredApprovedServicePeriods} from './closure-service-periods.mjs';
import {readUnregisteredServiceUnitCharges} from './closure-service-units.mjs';

export async function readClosureContractRegistrationDependencies(client,req,
  {contractId,model,engagementIds,checkedOn},buildEmployeeScopeWhere) {
  const blockers=[], unresolvedChecks=[];
  if (!contractId) return {blockers,unresolvedChecks};

  // A contract includes its retained terms even if an engagement has yet to be
  // adopted. An engagement or project uses the model from its own binding.
  const {organizationId,legalEntityId}=req.organizationScope;
  const models=model?[model]:(await client.query(`select distinct model from commercial_contract_versions
    where organization_id=$1 and legal_entity_id=$2 and contract_id=$3`,[organizationId,legalEntityId,contractId])).rows.map(row=>row.model);

  if (models.includes('fixed_fee')) {
    const schedule=await readOutstandingInstallments(client,req,contractId,checkedOn);
    if (!schedule) unresolvedChecks.push('fixedFeeInstallmentSchedule');
    else {
      if (schedule.dueCount>0) blockers.push('dueInstallmentsAwaitingRegistration');
      if (schedule.futureCount>0) blockers.push('futureInstallmentsAwaitingRegistration');
    }
  }

  if (models.includes('retainer')) {
    const periods=await readUnregisteredApprovedRetainerPeriods(client,req,contractId,buildEmployeeScopeWhere);
    if (!periods) unresolvedChecks.push('approvedRetainerRegistration');
    else {
      if (periods.totals?.length) blockers.push('retainerPeriodsAwaitingRegistration');
      if (periods.overlappingPeriods || periods.exceptions.length) blockers.push('retainerRegistrationNeedsReconciliation');
    }
  }

  if (models.includes('managed_service')) {
    const periods=await readUnregisteredApprovedServicePeriods(client,req,contractId);
    if (!periods) unresolvedChecks.push('approvedServicePeriodRegistration');
    else {
      if (periods.totals.length) blockers.push('servicePeriodsAwaitingRegistration');
      if (periods.exceptions.length) blockers.push('servicePeriodRegistrationNeedsReconciliation');
    }
    const units=await readUnregisteredServiceUnitCharges(client,req,contractId,engagementIds);
    if (units===null) unresolvedChecks.push('acceptedServiceUnitRegistration');
    else if (units.length) blockers.push('serviceUnitsAwaitingRegistration');
  }

  return {blockers,unresolvedChecks};
}
