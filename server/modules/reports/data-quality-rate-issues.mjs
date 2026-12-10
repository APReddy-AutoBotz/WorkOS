import {adoptedRateMatches, adoptedRateResult, rateSourceReadPermissions} from '../commercial-rates/adopted-rate-source.mjs';
import {approvedTmWorkSources, retainedTmLineMatches, currentTmValuationMatches, latestApprovedTmSubmission} from '../commercial-tm/approved-work.mjs';

const matches = adoptedRateMatches({
  organizationId:'keys.organization_id', legalEntityId:'keys.legal_entity_id', rateKind:'keys.kind',
  workDate:'keys.work_date', currency:'keys.currency', unit:"'HOUR'", subjectId:'keys.subject_id', contractId:'keys.contract_id',
});

export function dataQualityRateIssues(req, params) {
  const permissionsFor = kind => ['reports.data_quality', ...rateSourceReadPermissions(kind)];
  const kinds = ['billing','cost'].filter(kind => permissionsFor(kind).every(permission => req.user.permissions.includes(permission)));
  if (!kinds.length) return '';
  const {organizationId, legalEntityId} = req.organizationScope;
  const org = '$' + params.push(organizationId), legal = '$' + params.push(legalEntityId);
  const actor = '$' + params.push(req.user.sub), role = '$' + params.push(req.user.activeRole);
  const values = kinds.map(kind => "('" + kind + "',$" + params.push(permissionsFor(kind)) + '::text[])');

  return `
    union all
    select * from (
      with authorized_kinds as materialized (
        select access.kind from (values ${values.join(',')}) access(kind,permissions)
        where not exists (
          select from unnest(access.permissions) required(permission)
          where invoice_notice_actor_has(${org},${legal},${actor}::uuid,${role},required.permission) is not true
        )
      ), work as materialized (
        select s.organization_id,s.legal_entity_id,s.id submission_id,d.id decision_id,
          entry.id entry_id,entry.work_date,project.name project_name,
          b.id binding_id,eng.id engagement_id,eng.currency,k.kind,
          case when k.kind='billing' then eng.id else worker.id end subject_id,
          case when k.kind='billing' then eng.contract_id else '' end contract_id,
          case when k.kind='billing' then coalesce(owner.name,'Commercial rate owner') else 'Finance rate owner' end owner
        ${approvedTmWorkSources}
        join scoped_employees visible_worker on (visible_worker.id,visible_worker.organization_id,visible_worker.legal_entity_id)=
          (worker.id,s.organization_id,s.legal_entity_id)
        join scoped_projects project on (project.id,project.organization_id,project.legal_entity_id)=
          (entry.project_id,s.organization_id,s.legal_entity_id)
        join commercial_engagements eng on (eng.id,eng.organization_id,eng.legal_entity_id)=
          (b.engagement_id,s.organization_id,s.legal_entity_id) and eng.origin='manual' and eng.model='time_and_materials'
        left join scoped_employees owner on (owner.id,owner.organization_id,owner.legal_entity_id)=
          (eng.owner_id,s.organization_id,s.legal_entity_id)
        cross join authorized_kinds k
        where (s.organization_id,s.legal_entity_id)=(${org},${legal})
          and b.billable and worker.status<>'Exited' and b.contract_id=eng.contract_id and b.currency=eng.currency
          and (${retainedTmLineMatches}) and (${latestApprovedTmSubmission})
          and (v.id is null or (${currentTmValuationMatches}) is not true)
          and commercial_tm_terms_match(b,eng,retained.x->'references',entry.work_date)
      ), resolutions as materialized (
        select keys.*, resolved.status
        from (select distinct organization_id,legal_entity_id,kind,work_date,currency,subject_id,contract_id from work) keys
        cross join lateral (select ${adoptedRateResult} status from (${matches}) rate) resolved
        where resolved.status in ('missing','conflict')
      )
      select 'Work entry' as entity_type, w.entry_id::text as entity_id,
        w.project_name || ' (' || w.work_date::text || ')' as entity,
        case r.status when 'missing' then 'Missing ' || w.kind || ' rate'
          else 'Conflicting ' || w.kind || ' rates' end as issue_type,
        w.owner,
        case r.status when 'missing' then 'Approved work has no adopted ' || w.kind || ' rate for its work date.'
          else 'Highest-priority adopted ' || w.kind || ' rates tie for this work date.' end as impact,
        case r.status when 'missing' then 'Review and adopt an applicable hourly ' || w.kind || ' rate.'
          else 'Ask the rate owner to resolve the overlapping ' || w.kind || ' rates before valuation.' end as suggested_action,
        jsonb_build_object('severity','High','workDate',w.work_date::text,'rateKind',w.kind,
          'submissionId',w.submission_id,'decisionId',w.decision_id,'projectBindingId',w.binding_id,
          'engagementId',w.engagement_id) as evidence
      from work w
      join resolutions r using(organization_id,legal_entity_id,kind,work_date,currency,subject_id,contract_id)
    ) rate_issues`;
}
