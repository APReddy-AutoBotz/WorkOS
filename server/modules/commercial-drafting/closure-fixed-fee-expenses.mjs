import {fixedFeeCostReadPermissions,fixedFeeCostRestrictedRoles} from './fixed-fee-elapsed.mjs';
import {decideCostGrant} from './project-costs.mjs';

const readPermissions=['commercial.contracts.view','commercial.fixed_fee_margin.view',...fixedFeeCostReadPermissions];

export async function readClosureFixedFeeExpenses(client,req,{engagementIds,projectId,checkedOn}) {
  const {organizationId,legalEntityId}=req.organizationScope;
  const {sub,activeRole}=req.user;
  const scope=[organizationId,legalEntityId];
  const {rows:[access]}=await client.query(`select
    exists(select from commercial_engagements where (organization_id,legal_entity_id,model)=($1,$2,'fixed_fee')
      and id=any($3::text[])) as applicable,
    budget_approval_actor_valid($1,$2,$4::uuid,$5,$6::text[]) as "readAllowed",
    budget_approval_actor_valid($1,$2,$4::uuid,$5,array[$7::text]) as "reviewAllowed"`,
  [...scope,engagementIds,sub,activeRole,readPermissions,decideCostGrant]);
  if (!access.applicable) return {approvalBlockers:[],budgetFindings:[]};
  if (!access.readAllowed || fixedFeeCostRestrictedRoles.includes(activeRole)) return {approvalBlockers:null,budgetFindings:null};

  const {rows:[outcome]}=await client.query(`with engagements as materialized (
    select e.id,e.currency from commercial_engagements e
    where (e.organization_id,e.legal_entity_id,e.model)=($1,$2,'fixed_fee') and e.id=any($3::text[])
  ), projects as materialized (
    select binding.id,binding.project_id,binding.engagement_id,binding.currency
    from commercial_project_bindings binding join engagements e on e.id=binding.engagement_id
    where (binding.organization_id,binding.legal_entity_id,binding.model)=($1,$2,'fixed_fee')
      and ($4::text is null or binding.project_id=$4)
  ), costs as materialized (
    select entry.*,project.project_id,project.engagement_id
    from commercial_project_cost_entries entry join projects project on project.id=entry.binding_id
    where (entry.organization_id,entry.legal_entity_id)=($1,$2)
  ), selected as (
    select 'Project' as kind,project_id as id,currency from projects
    union all select 'Engagement',id,currency from engagements where $4::text is null
  ), budgets as (
    select selected.*,terms.budget from selected left join lateral (
      select (a.after_value->'terms'->>'expenseBudget')::numeric as budget
      from commercial_amendments a where (a.organization_id,a.legal_entity_id,a.entity_type,a.entity_id)=($1,$2,selected.kind,selected.id)
        and a.effective_on<=$5::date order by a.sequence desc limit 1
    ) terms on true
  ), balances as (
    select budget.kind,budget.budget,coalesce(sum(cost.amount),0) as spent,
      coalesce(bool_or(cost.id is not null and (cost.currency is distinct from budget.currency or cost.incurred_on>$5::date)),false) as unverified
    from budgets budget left join costs cost on cost.decision='Approved'
      and (case budget.kind when 'Project' then cost.project_id else cost.engagement_id end)=budget.id
    group by budget.kind,budget.id,budget.budget
  ), budget_findings as (
    select case when unverified then 'expenseBalancesNeedReconciliation'
      when budget is null and spent>0 then 'approvedExpenseWithoutBudget'
      when spent>budget then 'expenseBudgetExceeded'
      when spent<budget then 'unusedExpenseBudget'
    end as finding from balances
  ), approvals as (
    select case when entry.incurred_on>$5::date or not exists (
      select from users preparer where preparer.id=entry.prepared_by and preparer.employee_record_id=entry.preparer_worker
    ) then 'projectCostsNeedRevalidation' else 'projectCostsAwaitingDecision' end as finding
    from costs entry where $6::boolean and entry.decision is null
  ) select array(select distinct finding from budget_findings where finding is not null order by finding) as "budgetFindings",
    case when $6::boolean then array(select distinct finding from approvals order by finding) end as "approvalBlockers"`,
  [...scope,engagementIds,projectId,checkedOn,access.reviewAllowed]);
  return outcome;
}
