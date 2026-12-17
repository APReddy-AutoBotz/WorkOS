export async function readClosureOwnershipDependencies(client,req,{contractId,engagementIds,projectIds,checkedOn}) {
  const {organizationId,legalEntityId}=req.organizationScope;
  const {rows}=await client.query(`
    with engagements as materialized (
      select e.*,coalesce(adopted.starts_on,e.starts_on) as covered_start,
        coalesce(adopted.ends_on,e.ends_on) as covered_end
      from commercial_engagements e
      left join lateral (
        select a.starts_on,a.ends_on from commercial_amendments a
        where a.organization_id=$1 and a.legal_entity_id=$2 and a.entity_type='Engagement' and a.entity_id=e.id
          and a.effective_on<=$6::date order by a.sequence desc limit 1
      ) adopted on true
      where e.organization_id=$1 and e.legal_entity_id=$2 and e.id=any($4::text[])
    ), projects_in_scope as materialized (
      select b.*,project.manager_id as recorded_manager,project.client_id as recorded_client,
        coalesce(adopted.starts_on,b.starts_on) as covered_start,coalesce(adopted.ends_on,b.ends_on) as covered_end
      from commercial_project_bindings b
      left join projects project on project.id=b.project_id and project.organization_id=$1 and project.legal_entity_id=$2
      left join lateral (
        select a.starts_on,a.ends_on from commercial_amendments a
        where a.organization_id=$1 and a.legal_entity_id=$2 and a.entity_type='Project' and a.entity_id=b.project_id
          and a.effective_on<=$6::date order by a.sequence desc limit 1
      ) adopted on true
      where b.organization_id=$1 and b.legal_entity_id=$2 and b.project_id=any($5::text[])
    )
    select array_remove(array[
      case when $3::text is not null and not exists (
        select 1 from commercial_contracts c join clients customer on customer.id=c.client_id
          and customer.organization_id=$1 and customer.legal_entity_id=$2
        where c.organization_id=$1 and c.legal_entity_id=$2 and c.id=$3
      ) then 'unverifiedContractCustomer' end,
      case when exists (
        select 1 from engagements e where e.contract_id is distinct from $3 or (e.contract_id is not null and not exists (
          select 1 from commercial_contracts c where c.organization_id=$1 and c.legal_entity_id=$2
            and c.id=e.contract_id and c.client_id=e.client_id
        ))
      ) or exists (
        select 1 from projects_in_scope b left join engagements e on e.id=b.engagement_id
        where e.id is null or b.contract_id is distinct from e.contract_id or b.model is distinct from e.model
          or b.attribution_id is distinct from e.attribution_id or b.recorded_client is distinct from e.client_id
          or b.recorded_manager is distinct from b.manager_id
      ) then 'unverifiedCommercialHierarchy' end,
      case when exists (
        select 1 from engagements e where not exists (
          select 1 from employees owner where owner.id=e.owner_id and owner.organization_id=$1 and owner.legal_entity_id=$2
            and owner.status='Active' and (owner.joining_date is null or owner.joining_date<=e.covered_start)
            and (owner.exit_date is null or owner.exit_date>=e.covered_end)
        )
      ) then 'engagementOwnerUnavailable' end,
      case when exists (
        select 1 from projects_in_scope b where not exists (
          select 1 from employees manager where manager.id=b.manager_id and manager.organization_id=$1 and manager.legal_entity_id=$2
            and manager.status='Active' and (manager.joining_date is null or manager.joining_date<=b.covered_start)
            and (manager.exit_date is null or manager.exit_date>=b.covered_end)
        )
      ) then 'projectManagerUnavailable' end,
      case when exists (
        select 1 from engagements e where e.model in ('internal','pre_sales') and not exists (
          select 1 from organization_catalog_items a where a.id=e.attribution_id and a.organization_id=$1
            and (a.legal_entity_id=$2 or a.legal_entity_id is null) and a.catalog_type in ('business_unit','cost_centre') and a.active
            and a.effective_from<=e.covered_start and (a.effective_to is null or a.effective_to>=e.covered_end)
        )
      ) then 'internalAttributionUnavailable' end
    ],null) as blockers`,[organizationId,legalEntityId,contractId,engagementIds,projectIds,checkedOn]);
  return rows[0].blockers;
}
