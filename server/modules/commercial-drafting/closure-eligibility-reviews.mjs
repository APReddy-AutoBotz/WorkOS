const milestoneInstances = {
  table: 'milestone_billing_instances',
  prefix: 'milestone_billing',
  sourceKey: 'milestone_id',
  joins: '',
  scope: '',
  stageScope: '',
};

function tmInstances(workerScope, completeScope=false) {
  const join=completeScope?'left join':'join';
  return {
    table: 'tm_billing_eligibility_instances',
    prefix: 'tm_billing',
    reviewPrefix: 'tm_billing_eligibility',
    sourceKey: 'snapshot_id',
    joins: `${join} commercial_tm_valuations v on v.id=i.snapshot_id
        and v.organization_id=i.organization_id and v.legal_entity_id=i.legal_entity_id
        and v.engagement_id=i.engagement_id
      ${join} work_submission_evidence s on s.id=v.submission_id
        and s.organization_id=v.organization_id and s.legal_entity_id=v.legal_entity_id
      ${join} timesheets h on h.id=s.timesheet_id
        and h.organization_id=s.organization_id and h.legal_entity_id=s.legal_entity_id
      ${join} employees worker on worker.id=h.employee_id
        and worker.organization_id=h.organization_id and worker.legal_entity_id=h.legal_entity_id
      ${completeScope?`left join commercial_project_bindings binding on binding.id=v.source_evidence->>'bindingId'
        and binding.project_id=v.source_evidence->>'projectId' and binding.engagement_id=i.engagement_id
        and binding.organization_id=i.organization_id and binding.legal_entity_id=i.legal_entity_id`:''}`,
    scope: completeScope
      ? `and ($6::text is null or binding.project_id is null or binding.project_id=$6)`
      : `and ($6::text is null or v.source_evidence->>'projectId'=$6) and (${workerScope})`,
    witness: completeScope?'binding.id is not null and worker.id is not null':'true',
    stageScope: `and tm_billing_worker_visible($1,$2,i.snapshot_id,
      (stage.value->>'userId')::uuid,stage.value->>'role')`,
  };
}

function reviewCounts({table, prefix, reviewPrefix=prefix, sourceKey, joins, scope, stageScope, witness='true'},completeScope=false) {
  // Use the last request for the source before testing its state. A cancelled
  // or decided replacement must not expose the old request as outstanding.
  return `case when ${prefix}_actor_valid($1,$2,$3::uuid,$4,'viewer') then (
    with latest as materialized (
      select distinct on (i.${sourceKey}) i.id,(${witness}) as verified
      from ${table} i ${joins}
      where i.organization_id=$1 and i.legal_entity_id=$2 and i.engagement_id=any($5::text[])
        ${scope}
      order by i.${sourceKey},i.created_at desc,i.id desc
    ), outstanding as materialized (
      select (
        latest.verified and p.id is not null and ${prefix}_review_current(i)
        and ${prefix}_actor_valid($1,$2,(stage.value->>'userId')::uuid,stage.value->>'role','decider')
        ${stageScope}
      ) is true as current
      from latest
      join ${table} i on i.id=latest.id
      ${completeScope?'left join':'join'} ${reviewPrefix}_policies p on p.id=i.policy_id
        and p.organization_id=i.organization_id and p.legal_entity_id=i.legal_entity_id
        and p.engagement_id=i.engagement_id
      left join lateral (
        select t.sequence,t.decision from ${reviewPrefix}_transitions t
        where t.instance_id=i.id order by t.sequence desc limit 1
      ) last on true
      cross join lateral (select p.definition->'stages'->coalesce(last.sequence,0) as value) stage
      where (last.decision is null or last.decision='Approved')
        and (${completeScope?'p.id is null or ':''}coalesce(last.sequence,0)<jsonb_array_length(p.definition->'stages'))
        and not exists (select 1 from ${reviewPrefix}_invalidations cancelled where cancelled.instance_id=i.id)
    )
    select jsonb_build_object(
      'pending',count(*) filter(where current)::int,
      'needsRevalidation',count(*) filter(where not current)::int
    ) from outstanding
  ) end`;
}

export async function readBillingEligibilityReviews(client, req, engagementIds, projectId, buildEmployeeScopeWhere) {
  const {organizationId,legalEntityId} = req.organizationScope;
  const args = [organizationId,legalEntityId,req.user.sub,req.user.activeRole,engagementIds,projectId];
  const workerScope = buildEmployeeScopeWhere(req,args,'worker');
  const {rows:[counts]} = await client.query(`select
    ${reviewCounts(milestoneInstances)} as milestone,
    ${reviewCounts(tmInstances(workerScope))} as tm
  `,args);
  return counts;
}

export async function readClosureBillingEligibilityDependencies(client,req,engagementIds,projectId) {
  const {organizationId,legalEntityId}=req.organizationScope;
  const {rows:[counts]}=await client.query(`select
    ${reviewCounts(milestoneInstances,true)} as milestone,
    case when exists(select 1 from commercial_engagements where organization_id=$1 and legal_entity_id=$2
      and id=any($5::text[]) and model='time_and_materials') then ${reviewCounts(tmInstances(null,true),true)}
      else jsonb_build_object('pending',0,'needsRevalidation',0) end as tm`,
  [organizationId,legalEntityId,req.user.sub,req.user.activeRole,engagementIds,projectId]);
  return Object.fromEntries(Object.entries(counts).map(([kind,review])=>[kind,review===null?null:[
    ...(review.pending>0?['awaitingDecision']:[]),
    ...(review.needsRevalidation>0?['needsRevalidation']:[]),
  ]]));
}
