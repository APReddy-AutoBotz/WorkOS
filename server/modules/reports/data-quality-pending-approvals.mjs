import {dataQualityTimesheetVisibility} from './data-quality-timesheet-visibility.mjs';

export const pendingApprovalIssueType = 'Submitted work awaiting approval';

export const dataQualityPendingApprovalIssues = (projectOnly, canReadReviewers) => `
  select 'Timesheet' as entity_type, sheet.id::text as entity_id,
    worker.name || ' (week ending ' || sheet.week_ending::text || ')' as entity,
    '${pendingApprovalIssueType}' as issue_type,
    case when ${canReadReviewers}::boolean and current_stage.stage is not null
      then coalesce(reviewers.names,'Approval administrator')
      else 'Timesheet approver'
    end as owner,
    case when ${canReadReviewers}::boolean and current_stage.stage is not null and reviewers.names is null
      then 'The current approval stage has no eligible reviewer.'
      else 'The submitted timesheet is awaiting a decision.'
    end as impact,
    case
      when ${canReadReviewers}::boolean and current_stage.stage is not null and reviewers.names is null
        then 'Inspect the current stage in the Approval Desk and restore or reassign its reviewer.'
      when instance.id is null
        then 'Find the submitted timesheet in the Approval Desk and confirm its approval routing.'
      else 'Open the submitted timesheet in the Approval Desk and follow up on the current stage.'
    end as suggested_action,
    jsonb_strip_nulls(jsonb_build_object(
      'severity','Warning',
      'submissionId',submission.id,
      'approvalInstanceId',case when ${canReadReviewers}::boolean then instance.id end,
      'approvalStage',case when ${canReadReviewers}::boolean then current_stage.stage + 1 end,
      'reviewStatus',case
        when instance.id is null then 'Legacy routing'
        when ${canReadReviewers}::boolean and reviewers.names is null then 'Reviewer unavailable'
        else 'Pending'
      end
    )) as evidence
  from scoped_employees worker
  join timesheets sheet on (sheet.organization_id,sheet.legal_entity_id,sheet.employee_id) =
    (worker.organization_id,worker.legal_entity_id,worker.id) and sheet.status='Submitted'
  left join lateral (
    select evidence.id,evidence.entries,evidence.sequence
    from work_submission_evidence evidence
    where (evidence.organization_id,evidence.legal_entity_id,evidence.timesheet_id) =
      (sheet.organization_id,sheet.legal_entity_id,sheet.id)
    order by evidence.sequence desc limit 1
  ) submission on true
  ${dataQualityTimesheetVisibility}
  left join work_approval_instances instance
    on (instance.organization_id,instance.legal_entity_id,instance.timesheet_id,instance.employee_id,
      instance.submission_id,instance.submission_sequence) =
      (sheet.organization_id,sheet.legal_entity_id,sheet.id,worker.id,submission.id,submission.sequence)
  left join work_approval_policy_versions policy on (policy.id,policy.organization_id,policy.legal_entity_id) =
    (instance.policy_id,instance.organization_id,instance.legal_entity_id)
  left join lateral (
    select transition.sequence,transition.decision
    from work_approval_transitions transition where transition.instance_id=instance.id
    order by transition.sequence desc limit 1
  ) latest on true
  left join work_approval_withdrawals withdrawal on withdrawal.instance_id=instance.id
  left join lateral (
    select coalesce(latest.sequence,0) stage,
      policy.definition->'stages'->coalesce(latest.sequence,0) stage_definition
    where instance.id is not null and withdrawal.instance_id is null
      and latest.decision is distinct from 'Rejected'
      and coalesce(latest.sequence,0)<jsonb_array_length(policy.definition->'stages')
  ) current_stage on true
  left join lateral (
    select coalesce((reassignment.receipt).reviewer_id,(current_stage.stage_definition->>'userId')::uuid) user_id,
      current_stage.stage_definition->>'role' reviewer_role
    from (select work_reassignment_at(instance.id,current_stage.stage,statement_timestamp()) as receipt) reassignment
    where ${canReadReviewers}::boolean and current_stage.stage is not null
  ) reviewer on true
  left join lateral (
    select string_agg(coalesce(nullif(btrim(person.name),''),account.username),', '
      order by account.id<>reviewer.user_id,account.id) names
    from unnest(canonical_stage_recipients('Work',instance.id,current_stage.stage,
      reviewer.user_id,statement_timestamp())) recipient(user_id)
    join users account on account.id=recipient.user_id
    left join employees person on (person.id,person.organization_id,person.legal_entity_id) =
      (account.employee_record_id,sheet.organization_id,sheet.legal_entity_id)
    where reviewer.user_id is not null
      and work_reassignment_reviewer_valid(instance.id,account.id,reviewer.reviewer_role)
  ) reviewers on true
  where coalesce(visibility.fully_visible,true)
    and (not ${projectOnly}::boolean or visibility.has_visible_project)
    and (instance.id is null or current_stage.stage is not null)
    and not exists(select from work_submission_decisions decision where decision.submission_id=submission.id)
`;
