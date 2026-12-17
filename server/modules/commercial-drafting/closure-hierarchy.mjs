export async function readClosureDescendantLifecycle(client,scope,{type,engagementIds,projectIds}) {
  if (type==='Project') return [];
  const {organizationId,legalEntityId}=scope;
  const {rows:[{blockers}]}=await client.query(`
    with engagement_states as (
      select engagement.origin,latest.state
      from commercial_engagements engagement
      left join lateral (
        select state from commercial_lifecycle_events event
        where (event.organization_id,event.legal_entity_id,event.entity_type,event.entity_id)=($1,$2,'Engagement',engagement.id)
        order by sequence desc limit 1
      ) latest on true
      where $3='Contract' and (engagement.organization_id,engagement.legal_entity_id)=($1,$2)
        and engagement.id=any($4::text[])
    ), project_states as (
      select latest.state,project.id as project_id
      from commercial_project_bindings binding
      left join projects project on (project.organization_id,project.legal_entity_id,project.id)=($1,$2,binding.project_id)
      left join lateral (
        select state from commercial_lifecycle_events event
        where (event.organization_id,event.legal_entity_id,event.entity_type,event.entity_id)=($1,$2,'Project',binding.project_id)
        order by sequence desc limit 1
      ) latest on true
      where (binding.organization_id,binding.legal_entity_id)=($1,$2) and binding.project_id=any($5::text[])
    )
    select array_remove(array[
      case when exists (select from engagement_states where origin='manual' and state is null)
        then 'engagementDraftsAwaitingDisposition' end,
      case when exists (select from engagement_states where state in ('Active','On Hold'))
        then 'engagementsAwaitingClosure' end,
      case when exists (select from project_states where state in ('Active','On Hold'))
        then 'projectsAwaitingClosure' end,
      case when exists (select from engagement_states where origin<>'manual')
        or exists (select from project_states where state is null or project_id is null)
        then 'descendantLifecycleNeedsReconciliation' end
    ],null) as blockers`,[organizationId,legalEntityId,type,engagementIds,projectIds]);
  return blockers;
}
