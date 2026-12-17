const approvalTypes=[
  'Timesheet','LeaveRequest','AssignmentProposal','CommercialCandidateApproval',
  'MilestoneBillingEligibilityApproval','TmBillingEligibilityApproval','InvoiceBatchApproval',
];

export async function readOtherClosureDependencies(client,scope,{type,id,engagementIds,projectIds,contractId,checkedOn,model}) {
  const {organizationId,legalEntityId}=scope;
  const {rows:[result]}=await client.query(`
    with projects as materialized (
      select project_id from commercial_project_bindings where organization_id=$1 and legal_entity_id=$2
        and project_id=any($5::text[])
    ), workers as (
      select allocation.employee_id from project_allocations allocation join projects p on p.project_id=allocation.project_id
      where (allocation.organization_id,allocation.legal_entity_id)=($1,$2)
      union
      select sheet.employee_id from timesheet_entries entry join projects p on p.project_id=entry.project_id
      join timesheets sheet on sheet.id=entry.timesheet_id
      where (sheet.organization_id,sheet.legal_entity_id)=($1,$2)
    ), current_terms as (
      select version.model,version.retainer_periods,version.service_period_charges,
        coalesce(amendment.starts_on,version.starts_on) as starts_on,
        coalesce(amendment.ends_on,version.ends_on) as ends_on,version.effective_from
      from commercial_lifecycle_events activation
      left join lateral (
        select contract_version_id,starts_on,ends_on from commercial_amendments
        where (organization_id,legal_entity_id,entity_type,entity_id)=($1,$2,'Contract',$7)
          and effective_on<=$8::date order by sequence desc limit 1
      ) amendment on true
      join commercial_contract_versions version on (version.organization_id,version.legal_entity_id,version.contract_id,version.id)
        =($1,$2,$7,coalesce(amendment.contract_version_id,activation.contract_version_id))
      where (activation.organization_id,activation.legal_entity_id,activation.entity_type,activation.entity_id,activation.sequence)
        =($1,$2,'Contract',$7,1)
        and version.model in ('retainer','managed_service') and ($9::text is null or version.model=$9)
    )
    select exists (
      select from approval_records approval where approval.status='Pending' and approval.entity_type<>all($10::text[])
        and (approval.entity_id=$4 or approval.entity_id=any($5::text[]) or approval.entity_id=any($6::text[])
          or approval.subject_employee_id in (select employee_id from workers))
    ) as "unknownApprovals", exists (
      select from commercial_amendments pending
      where (pending.organization_id,pending.legal_entity_id)=($1,$2) and pending.effective_on>$8::date
        and ((pending.entity_type=$3 and pending.entity_id=$4)
          or (pending.entity_type='Project' and pending.entity_id=any($5::text[]))
          or (pending.entity_type='Engagement' and pending.entity_id=any($6::text[]))
          or (pending.entity_type='Contract' and pending.entity_id=$7))
    ) as "futureAmendments", exists (
      select from current_terms terms cross join lateral jsonb_to_recordset(
        case terms.model when 'retainer' then terms.retainer_periods else terms.service_period_charges end
      ) period("startsOn" date,"endsOn" date,"baseFee" numeric,"includedHours" numeric,amount numeric)
      where period."endsOn">=$8::date and period."endsOn">=terms.starts_on and period."startsOn"<=terms.ends_on
        and period."endsOn">=terms.effective_from
        and (coalesce(period.amount,period."baseFee",0)>0 or period."includedHours">0)
    ) as "openServicePeriods"`,[organizationId,legalEntityId,type,id,projectIds,engagementIds,contractId,checkedOn,model,approvalTypes]);
  return result;
}

export function closureDecision(evidence,source) {
  const {purchaseOrderDependencies,retainerCapacityFindings,fixedFeeExpenses,unresolvedChecks}=evidence;
  const detail=[
    evidence.descendantLifecycleBlockers,evidence.workforceBlockers,evidence.billingRegisterBlockers,
    evidence.approvedTmWorkBlockers,evidence.contractRegistrationBlockers,evidence.milestoneBlockers,
    evidence.approvedCreditBlockers,purchaseOrderDependencies?.blockers,evidence.ownershipBlockers,
    evidence.financeApprovalBlockers,...Object.values(evidence.billingEligibilityApprovalBlockers),
    ...Object.values(evidence.commercialChangeApprovalBlockers),evidence.rateApprovalBlockers,
    ...Object.values(evidence.serviceDecisionBlockers),fixedFeeExpenses.approvalBlockers,
    fixedFeeExpenses.budgetFindings?.filter(finding=>finding!=='unusedExpenseBudget'),
    retainerCapacityFindings?.filter(finding=>!['expiredCapacity','waivedOverage','hourlyOverage'].includes(finding)),
  ];
  const blockers=[...new Set(detail.flatMap(findings=>findings??[]))];
  if (purchaseOrderDependencies?.hasUnusedAuthority) blockers.push('unusedPurchaseOrderAuthority');
  if (source.unknownApprovals) blockers.push('unverifiedScopedApproval');
  if (source.futureAmendments) blockers.push('futureCommercialAmendment');
  if (source.openServicePeriods) blockers.push('openContractServicePeriod');
  return {blockers,ready:blockers.length===0 && unresolvedChecks.length===0};
}
