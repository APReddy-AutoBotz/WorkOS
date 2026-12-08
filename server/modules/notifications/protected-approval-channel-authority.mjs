import {workApprovalInboxRows} from '../approvals/work-approval-inbox.mjs';
import {timedWorkInboxRows} from '../approvals/overdue-work.mjs';
import {assignmentApprovalInboxRows} from '../approvals/assignment-approval-service.mjs';
import {leaveApprovalInboxRows} from '../approvals/leave-approval-service.mjs';
import {commercialActiveDraftSql,commercialWithdrawalAvailable} from '../commercial-drafting/commercial-review-withdrawal.mjs';
import {budgetApprovalInboxRows} from '../commercial-drafting/budget-approval-inbox.mjs';
import {commercialApprovalInboxRows} from '../commercial-rates/approval-inbox.mjs';
import {invoiceBatchInboxRows} from '../invoice-approval/inbox.mjs';
import {invoiceActionInboxRows} from '../invoice-action/inbox.mjs';
import {invoiceExportSuccessReceiptRows} from '../invoice-export/notice-inbox.mjs';
import {reversalDecisionInboxRows} from '../invoice-export/reversal-decision-inbox.mjs';
import {INVOICE_ACTION_REQUIRED} from '../../../shared/invoice-action-required.mjs';
import {milestoneBillingInboxRows} from '../milestone-billing/inbox.mjs';
import {tmBillingInboxRows} from '../tm-billing/inbox.mjs';
import {effectiveReleases} from '../module-releases.mjs';
import {lockCurrentNotificationScope} from '../integrations/integration-alert-service.mjs';
import {periodNoticeInboxRows} from './work-period-notice-service.mjs';
import {assignmentEffectiveInboxRows} from './assignment-effective-inbox.mjs';
import {commercialApprovalPromptInboxRows} from '../commercial-rates/pre-submission-prompts.mjs';
import {commercialPromptActionStillRequired} from './commercial-prompt-authority.mjs';
import {fixedFeeRiskInboxRows} from '../commercial-drafting/fixed-fee-risk-inbox.mjs';
import {purchaseOrderRiskInboxRows} from '../commercial-drafting/purchase-order-risk-inbox.mjs';
import {retainerRiskInboxRows} from '../commercial-drafting/retainer-risk-inbox.mjs';
import {approvalCompletionKey, approvalStageActionKey, approvalStageOverdueKey, commercialPromptKey, commercialRiskKey, invoiceExportSuccessKey, protectedApprovalChannelLedger, protectedApprovalCorrectionKey} from './protected-approval-channel-queue.mjs';

const inboxReaders = {
  Work:workApprovalInboxRows,
  Assignment:assignmentApprovalInboxRows,
  Leave:leaveApprovalInboxRows,
  CommercialCandidate:(c, req, _options, filter) => commercialApprovalInboxRows(c, req, filter),
  InvoiceBatch:(c, req, _options, filter) => invoiceBatchInboxRows(c, req, filter),
  InvoiceAction:(c, req, _options, filter) => invoiceActionInboxRows(c, req, filter),
  InvoiceExportSuccess:(c, req, _options, filter) => invoiceExportSuccessReceiptRows(c, req, filter),
  InvoiceReversal:(c, req, _options, filter) => reversalDecisionInboxRows(c, req, filter),
  Milestone:(c, req, _options, filter) => milestoneBillingInboxRows(c, req, filter),
  TmBilling:(c, req, _options, filter) => tmBillingInboxRows(c, req, filter),
  WorkPeriod:periodNoticeInboxRows,
  AssignmentEffective:assignmentEffectiveInboxRows,
  CommercialPrompt:(c, req, _options, filter) => commercialApprovalPromptInboxRows(c, req, filter),
  FixedFeeRisk:(c, req, _options, filter) => fixedFeeRiskInboxRows(c, req, filter),
  ServiceMarginRisk:(c, req, _options, filter) => fixedFeeRiskInboxRows(c, req, filter, true),
  PurchaseOrderRisk:(c, req, _options, filter) => purchaseOrderRiskInboxRows(c, req, filter),
  RetainerRisk:(c, req, _options, filter) => retainerRiskInboxRows(c, req, filter),
};
const commercialReviewKinds = {
  Budget:'budget-approval', PurchaseOrder:'purchase-order-review',
  ContractTerms:'contract-term-review', TmValuationPolicy:'tm-valuation-policy-review',
};

const stagedSources = {
  Work:{
    instances:'work_approval_instances', policies:'work_approval_policy_versions', transitions:'work_approval_transitions',
    delegate:"canonical_stage_actor('Work',i.id,$2,(picked.stage->>'userId')::uuid,$3,$4)",
    current:`exists (
      select from timesheets t where t.id=i.timesheet_id and t.status='Submitted'
        and i.submission_id=(select id from work_submission_evidence where timesheet_id=t.id order by sequence desc limit 1))`,
  },
  Assignment:{
    instances:'assignment_approval_instances', policies:'assignment_approval_policies', transitions:'assignment_approval_transitions',
    delegate:`canonical_stage_actor(case when i.operation_kind='Creation' then 'Creation' else 'Material' end,
      i.id,$2,(picked.stage->>'userId')::uuid,$3,$4)`,
    current:`not exists (select from approval_records r where r.entity_type='AssignmentProposal'
      and r.entity_id=i.id::text and r.status='Cancelled')
      and case when i.operation_kind='Creation'
      then not exists (select from project_allocations a where a.id=i.assignment_id)
        and not exists (select from assignment_versions v where v.assignment_id=i.assignment_id)
      else exists (select from project_allocations a where a.id=i.assignment_id
        and (a.organization_id,a.legal_entity_id)=(i.organization_id,i.legal_entity_id)
        and resource_assignment_revision(a)=i.source_revision) end`,
  },
  Leave:{
    instances:'leave_approval_instances', policies:'leave_approval_policies', transitions:'leave_approval_transitions',
    delegate:"canonical_stage_actor('Leave',i.id,$2,(picked.stage->>'userId')::uuid,$3,$4)",
    current:`leave_approval_current(i.id)
      and not exists (select from leave_approval_cancellations where instance_id=i.id)`,
  },
  CommercialCandidate:{
    instances:'commercial_candidate_approval_instances', policies:'commercial_candidate_approval_policies',
    transitions:'commercial_candidate_approval_transitions',
    delegate:'$3=commercial_delegated_stage_actor(i.id,$2,statement_timestamp())',
    current:'commercial_candidate_approval_is_current(i)',
  },
  InvoiceBatch:{
    instances:'invoice_batch_approval_instances', policies:'invoice_batch_approval_policies',
    transitions:'invoice_batch_approval_transitions', delegate:'$3=invoice_stage_notice_delegate(i.id,$2)',
    current:'invoice_batch_approval_review_current(i)',
  },
  Milestone:{
    instances:'milestone_billing_instances', policies:'milestone_billing_policies', transitions:'milestone_billing_transitions',
    current:'milestone_billing_review_current(i)',
  },
  TmBilling:{
    instances:'tm_billing_eligibility_instances', policies:'tm_billing_eligibility_policies',
    transitions:'tm_billing_eligibility_transitions', current:'tm_billing_review_current(i)',
  },
};

async function openingRemainsCurrent(client, row, kind, commercialKind, accountId, role) {
  if (commercialKind) {
    const active=commercialActiveDraftSql(await commercialWithdrawalAvailable(client),'d');
    const {rows:[check]} = await client.query(`
      select 1 from budget_approval_drafts d join budget_approval_policies p on p.id=d.policy_id
      where d.id=$1 and ${active} and p.id=budget_approval_current_policy(p.organization_id,p.legal_entity_id,p.entity_type,p.entity_id)
        and (select max(sequence) from budget_approval_transitions where draft_id=d.id)=$2
        and commercial_review_action_visible(d.id,$2,$3,$4)
    `, [row.draftId, row.transitionSequence, accountId, role]);
    return Boolean(check);
  }
  const source = stagedSources[kind];
  if (!source) return false;
  const {rows:[check]} = await client.query(`
    select 1 from ${source.instances} i join ${source.policies} p on p.id=i.policy_id
    cross join lateral (select p.definition->'stages'->($2::int) as stage) picked
    where i.id=$1 and picked.stage->>'role'=$4
      and ((picked.stage->>'userId')::uuid=$3 ${source.delegate ? `or ${source.delegate}` : ''})
      and not exists (select from ${source.transitions} where instance_id=i.id and sequence > $2)
      and (${source.current})
  `, [row.instanceId, row.transitionSequence, accountId, role]);
  return Boolean(check);
}

async function canReadRetainedReceipt(client, account, intent, options) {
  const organizationScope = {organizationId:intent.organization_id, legalEntityId:intent.legal_entity_id};
  const eventKey = intent.event_key ?? protectedApprovalCorrectionKey;
  const completion = eventKey === approvalCompletionKey;
  const informational = completion || eventKey === invoiceExportSuccessKey;
  const filter = {id:intent.in_app_recipient_id, completionReceipt:completion};
  const commercialKind = commercialReviewKinds[intent.source_kind];
  const lookup = intent.source_kind === 'Work' && eventKey === approvalStageOverdueKey
    ? timedWorkInboxRows : inboxReaders[intent.source_kind];
  if (!commercialKind && !lookup) return false;
  let roles = account.roles;
  if (intent.source_kind === 'WorkPeriod' && intent.recipient_reasons.includes('configured_escalation_owner')) {
    const {rows:[escalation]} = await client.query(`
      select p.definition->'escalationOwner'->>'role' as role
      from work_period_notice_events e join work_period_notice_runs r on r.id = e.run_id
      join work_period_notice_policies p on p.id = r.policy_id
      where e.id = $1 and (r.organization_id, r.legal_entity_id) = ($2, $3)
        and p.definition->'escalationOwner'->>'userId' = $4
    `, [intent.event_id, intent.organization_id, intent.legal_entity_id, account.id]);
    roles = roles.filter(role => role === escalation?.role);
  }
  const commercialNotice = eventKey === commercialPromptKey || eventKey === commercialRiskKey ||
    (completion && Boolean(commercialKind));
  for (const activeRole of roles) {
    const permissions = await options.getEffectivePermissionsForUser(client, account.id, activeRole);
    if (!permissions.includes('notifications.view') || (!commercialNotice && !permissions.includes('employees.view')) ||
        (intent.source_kind === 'WorkPeriod' && !permissions.includes('timesheets.submit'))) continue;
    const req = {organizationScope, user:{
      sub:account.id, activeRole, permissions, employeeId:account.employee_id,
      employeeRecordId:account.employee_record_id, countryDirectorId:account.country_director_id,
    }};
    const rows = commercialKind
      ? await budgetApprovalInboxRows(client, req, filter)
      : await lookup(client, req, options, filter);
    const receiptMatches = row => {
      const templateId = commercialKind || intent.source_kind === 'CommercialPrompt'
        ? `${intent.source_kind}/${row.eventKey}/${row.templateVersion}`
        : row.templateId;
      return row.id === intent.in_app_recipient_id && row.eventId === intent.event_id &&
        row.operationId === intent.operation_id && row.eventKey === eventKey &&
        (informational ? row.policyClass === 'INFORMATIONAL' : row.channelDecision === 'Required') &&
        (!commercialKind || row.kind === commercialKind) &&
        templateId === intent.canonical_template_id && row.locale === intent.canonical_locale &&
        (informational ? [...row.reasons].sort() : row.reasons).join('\n') ===
          (informational ? [...intent.recipient_reasons].sort() : intent.recipient_reasons).join('\n');
    };
    const receipt = rows.find(receiptMatches);
    if (receipt && (eventKey !== approvalStageActionKey ||
      (!receipt.reminder && await openingRemainsCurrent(client, receipt, intent.source_kind, commercialKind, account.id, activeRole)))) return true;
  }
  return false;
}

async function currentRouting(client, intent, providers, ledger) {
  const scope = [intent.organization_id, intent.legal_entity_id];
  const releases = await effectiveReleases(client, intent.organization_id);
  const channelEnabled = releases.notifications && (intent.channel === 'Email' || releases.teams) &&
    (intent.provider !== 'mock' || process.env.APP_MODE !== 'production');
  const policyScope = [...scope, intent.channel];
  if (ledger.eventKeys) policyScope.push(intent.event_key);
  const {rows:[policy]} = await client.query(`
    select id from ${ledger.policies}
    where (organization_id, legal_entity_id, channel) = ($1, $2, $3) and effective_at <= clock_timestamp()
    ${ledger.eventKeys ? 'and event_key = $4' : ''}
    order by revision desc limit 1
  `, policyScope);
  if (!channelEnabled || policy?.id !== intent.policy_id) return {code:'CHANNEL_DISABLED'};

  const {rows:[employee]} = await client.query(`
    select e.email, digest(jsonb_build_array('Email', e.email)::text, 'sha256') as fingerprint
    from users u join employees e on e.id = u.employee_record_id
    join user_organization_scopes s on s.user_id = u.id and (s.organization_id, s.legal_entity_id) = ($1, $2)
    where (e.organization_id, e.legal_entity_id) = ($1, $2) and u.id = $3 and e.id = $4
      and u.status = 'Active' and e.status = 'Active' and s.active
      and $5 = coalesce((select max(generation) from invoice_reviewer_link_changes where account_id = u.id), 0)
    for share of u, e, s
  `, [...scope, intent.account_id, intent.employee_id, intent.link_generation]);
  if (!employee) return {code:'RECIPIENT_NOT_AUTHORIZED'};

  if (intent.channel_decision === 'Enabled') {
    const {rows:[preference]} = await client.query(`
      select p.email, p.teams, to_jsonb(p)->>'email_frequency' as email_frequency,
        to_jsonb(p)->>'teams_frequency' as teams_frequency from notification_preferences p
      where employee_id = $1 and event_type = $2 for share
    `, [intent.employee_id, intent.event_key ?? protectedApprovalCorrectionKey]);
    const channel = intent.channel.toLowerCase();
    if (!preference?.[channel] || (preference[channel + '_frequency'] === 'Daily') !== Boolean(intent.digest_due_at)) {
      return {code:'PREFERENCE_WITHDRAWN'};
    }
  }

  if (intent.channel === 'Email') {
    return intent.destination_fingerprint?.equals(employee.fingerprint)
      ? {email:employee.email} : {code:'DESTINATION_CHANGED'};
  }
  const {rows:[link]} = await client.query(`
    select teams_user_id, digest(jsonb_build_array('Teams', provenance_reference, teams_user_id, teams_tenant_id)::text, 'sha256') as fingerprint
    from teams_user_links where employee_id = $1 and status = 'Linked'
      and ($2 <> 'graph' or lower(teams_tenant_id) = lower($3)) for share
  `, [intent.employee_id, intent.provider, providers.teamsTenantId ?? null]);
  return link && intent.destination_fingerprint?.equals(link.fingerprint)
    ? {teamsUser:link.teams_user_id} : {code:'DESTINATION_CHANGED'};
}

export function protectedApprovalChannelAuthorizer(providers, options, ledger = protectedApprovalChannelLedger) {
  return async (client, intent) => {
    const scope = {organizationId:intent.organization_id, legalEntityId:intent.legal_entity_id};
    if (!await lockCurrentNotificationScope(client, scope)) return {code:'RECIPIENT_NOT_AUTHORIZED'};
    if (intent.event_key === commercialPromptKey && !await commercialPromptActionStillRequired(client, intent)) {
      return {code:'RECIPIENT_NOT_AUTHORIZED'};
    }
    if (intent.event_key === INVOICE_ACTION_REQUIRED) {
      const {rows:[source]} = await client.query('select invoice_action_channel_current($1,$2,$3,$4) as current',
        [intent.event_id, intent.organization_id, intent.legal_entity_id, intent.account_id]);
      if (!source.current) return {code:'RECIPIENT_NOT_AUTHORIZED'};
    }
    const routing = await currentRouting(client, intent, providers, ledger);
    if ('code' in routing) return routing;
    const account = await options.fetchUserAuthRowByWhere(client, 'where u.id = $1', [intent.account_id]);
    if (!account || !await canReadRetainedReceipt(client, account, intent, options)) {
      return {code:'RECIPIENT_NOT_AUTHORIZED'};
    }
    return routing;
  };
}
