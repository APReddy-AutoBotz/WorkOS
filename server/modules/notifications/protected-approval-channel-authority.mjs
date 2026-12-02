import {workApprovalInboxRows} from '../approvals/work-approval-inbox.mjs';
import {assignmentApprovalInboxRows} from '../approvals/assignment-approval-service.mjs';
import {leaveApprovalInboxRows} from '../approvals/leave-approval-service.mjs';
import {budgetApprovalInboxRows} from '../commercial-drafting/budget-approval-inbox.mjs';
import {commercialApprovalInboxRows} from '../commercial-rates/approval-inbox.mjs';
import {invoiceBatchInboxRows} from '../invoice-approval/inbox.mjs';
import {milestoneBillingInboxRows} from '../milestone-billing/inbox.mjs';
import {tmBillingInboxRows} from '../tm-billing/inbox.mjs';
import {effectiveReleases} from '../module-releases.mjs';
import {periodNoticeInboxRows} from './work-period-notice-service.mjs';
import {protectedApprovalChannelLedger, protectedApprovalCorrectionKey, workPeriodChannelLedger} from './protected-approval-channel-queue.mjs';

const inboxReaders = {
  Work:workApprovalInboxRows,
  Assignment:assignmentApprovalInboxRows,
  Leave:leaveApprovalInboxRows,
  CommercialCandidate:(c, req, _options, filter) => commercialApprovalInboxRows(c, req, filter),
  InvoiceBatch:(c, req, _options, filter) => invoiceBatchInboxRows(c, req, filter),
  Milestone:(c, req, _options, filter) => milestoneBillingInboxRows(c, req, filter),
  TmBilling:(c, req, _options, filter) => tmBillingInboxRows(c, req, filter),
  WorkPeriod:periodNoticeInboxRows,
};
const commercialReviewKinds = {
  Budget:'budget-approval', PurchaseOrder:'purchase-order-review',
  ContractTerms:'contract-term-review', TmValuationPolicy:'tm-valuation-policy-review',
};

async function canReadRetainedReceipt(client, account, intent, options) {
  const organizationScope = {organizationId:intent.organization_id, legalEntityId:intent.legal_entity_id};
  const filter = {id:intent.in_app_recipient_id};
  const commercialKind = commercialReviewKinds[intent.source_kind];
  const lookup = inboxReaders[intent.source_kind];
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
  const eventKey = intent.event_key ?? protectedApprovalCorrectionKey;
  for (const activeRole of roles) {
    const permissions = await options.getEffectivePermissionsForUser(client, account.id, activeRole);
    if (!permissions.includes('notifications.view') || !permissions.includes('employees.view') ||
        (intent.source_kind === 'WorkPeriod' && !permissions.includes('timesheets.submit'))) continue;
    const req = {organizationScope, user:{
      sub:account.id, activeRole, permissions, employeeId:account.employee_id,
      employeeRecordId:account.employee_record_id, countryDirectorId:account.country_director_id,
    }};
    const rows = commercialKind
      ? await budgetApprovalInboxRows(client, req, filter)
      : await lookup(client, req, options, filter);
    const receiptMatches = row => {
      const templateId = commercialKind
        ? `${intent.source_kind}/${row.eventKey}/${row.templateVersion}`
        : row.templateId;
      return row.id === intent.in_app_recipient_id && row.eventId === intent.event_id &&
        row.operationId === intent.operation_id && row.eventKey === eventKey &&
        row.channelDecision === 'Required' && (!commercialKind || row.kind === commercialKind) &&
        templateId === intent.canonical_template_id && row.locale === intent.canonical_locale &&
        row.reasons.join('\n') === intent.recipient_reasons.join('\n');
    };
    if (rows.some(receiptMatches)) return true;
  }
  return false;
}

async function currentRouting(client, intent, providers, ledger) {
  const scope = [intent.organization_id, intent.legal_entity_id];
  const releases = await effectiveReleases(client, intent.organization_id);
  const channelEnabled = releases.notifications && (intent.channel === 'Email' || releases.teams) &&
    (intent.provider !== 'mock' || process.env.APP_MODE !== 'production');
  const periodRouting = ledger === workPeriodChannelLedger;
  const policyScope = [...scope, intent.channel];
  if (periodRouting) policyScope.push(intent.event_key);
  const {rows:[policy]} = await client.query(`
    select id from ${ledger.policies}
    where (organization_id, legal_entity_id, channel) = ($1, $2, $3) and effective_at <= clock_timestamp()
    ${periodRouting ? 'and event_key = $4' : ''}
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
      select email, teams from notification_preferences
      where employee_id = $1 and event_type = $2 for share
    `, [intent.employee_id, intent.event_key ?? protectedApprovalCorrectionKey]);
    if (!preference?.[intent.channel.toLowerCase()]) return {code:'PREFERENCE_WITHDRAWN'};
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
    const routing = await currentRouting(client, intent, providers, ledger);
    if ('code' in routing) return routing;
    const account = await options.fetchUserAuthRowByWhere(client, 'where u.id = $1', [intent.account_id]);
    if (!account || !await canReadRetainedReceipt(client, account, intent, options)) {
      return {code:'RECIPIENT_NOT_AUTHORIZED'};
    }
    return routing;
  };
}
