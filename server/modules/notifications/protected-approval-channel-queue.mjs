import {PERIOD_NOTICE_KEYS} from '../../../shared/work-period-notices.mjs';
import {assignmentEffectiveNoticeKey} from '../../../shared/assignment-effective-notice.mjs';
import {INVOICE_ACTION_REQUIRED} from '../../../shared/invoice-action-required.mjs';
import {protectedApprovalCorrectionKey, approvalStageActionKey, approvalStageOverdueKey,
  commercialPromptKey, commercialRiskKey} from '../../../shared/notification-preferences.mjs';

export {protectedApprovalCorrectionKey, approvalStageActionKey, approvalStageOverdueKey, commercialPromptKey, commercialRiskKey};
export const approvalCompletionKey = 'approval.completed';
export const invoiceExportSuccessKey = 'invoice_batch.exported_or_billed_confirmed';

export const protectedApprovalChannelLedger = Object.freeze({
  policies: 'protected_approval_channel_policies',
  deliveries: 'protected_approval_channel_deliveries',
  attempts: 'protected_approval_channel_attempts',
});

export const workPeriodChannelLedger = Object.freeze({
  policies: 'work_period_channel_policies',
  deliveries: 'work_period_channel_deliveries',
  attempts: 'work_period_channel_attempts',
  eventKeys: PERIOD_NOTICE_KEYS,
});

export const approvalStageChannelLedger = Object.freeze({
  policies: 'approval_stage_channel_policies',
  deliveries: 'approval_stage_channel_deliveries',
  attempts: 'approval_stage_channel_attempts',
  eventKeys: Object.freeze([approvalStageActionKey, approvalStageOverdueKey]),
});

export const assignmentNoticeChannelLedger = Object.freeze({
  policies:'assignment_notice_channel_policies',
  deliveries:'assignment_notice_channel_deliveries',
  attempts:'assignment_notice_channel_attempts',
  eventKeys:Object.freeze([assignmentEffectiveNoticeKey]),
});

export const commercialPromptChannelLedger = Object.freeze({
  policies:'commercial_prompt_channel_policies',
  deliveries:'commercial_prompt_channel_deliveries',
  attempts:'commercial_prompt_channel_attempts',
  eventKeys:Object.freeze([commercialPromptKey]),
});

export const commercialRiskChannelLedger = Object.freeze({
  policies:'commercial_risk_channel_policies',
  deliveries:'commercial_risk_channel_deliveries',
  attempts:'commercial_risk_channel_attempts',
  eventKeys:Object.freeze([commercialRiskKey]),
});

export const invoiceActionChannelLedger = Object.freeze({
  policies:'invoice_action_channel_policies',
  deliveries:'invoice_action_channel_deliveries',
  attempts:'invoice_action_channel_attempts',
  eventKeys:Object.freeze([INVOICE_ACTION_REQUIRED]),
});

export const approvalCompletionChannelLedger = Object.freeze({
  policies:'approval_completion_channel_policies',
  deliveries:'approval_completion_channel_deliveries',
  attempts:'approval_completion_channel_attempts',
  sources:'approval_completion_channel_sources',
  enqueueFailures:'approval_completion_channel_enqueue_failures',
  digestSource:'ApprovalCompletion',
  eventKeys:Object.freeze([approvalCompletionKey]),
});

export const invoiceSuccessChannelLedger = Object.freeze({
  policies:'invoice_success_channel_policies',
  deliveries:'invoice_success_channel_deliveries',
  attempts:'invoice_success_channel_attempts',
  sources:'invoice_success_channel_sources',
  enqueueFailures:'invoice_success_channel_enqueue_failures',
  digestSource:'InvoiceSuccess',
  eventKeys:Object.freeze([invoiceExportSuccessKey]),
});

export function enqueueApprovalNoticeChannels(client, req, notice) {
  if (notice.eventKey === protectedApprovalCorrectionKey)
    return enqueue(client, req, notice, notice.eventKey, protectedApprovalChannelLedger);
  if (approvalStageChannelLedger.eventKeys.includes(notice.eventKey))
    return enqueue(client, req, notice, notice.eventKey, approvalStageChannelLedger);
  if (notice.eventKey === commercialPromptKey)
    return enqueue(client, req, notice, notice.eventKey, commercialPromptChannelLedger);
  if (notice.eventKey === approvalCompletionKey)
    return enqueueApprovalCompletionChannels(client, req, {
      kind:notice.sourceKind, recipientId:notice.recipientId, operationId:notice.operationId,
      sourceId:notice.sourceKind === 'Work' ? notice.workInstanceId : null,
    });
}

export function enqueueApprovalCompletionChannels(client, req, notice) {
  return enqueueOptionalNotice(client, req, notice, approvalCompletionChannelLedger);
}

export function enqueueInvoiceSuccessChannels(client, req, eventId, operationId) {
  return enqueueOptionalNotice(client, req, {
    kind:'InvoiceExportSuccess', sourceId:eventId, operationId, requireSource:true,
  }, invoiceSuccessChannelLedger);
}

async function enqueueOptionalNotice(client, req, notice, ledger) {
  const {rows:[schema]} = await client.query('select to_regclass($1) as ready', [`public.${ledger.sources}`]);
  if (!schema.ready) return;
  const {organizationId, legalEntityId} = req.organizationScope;
  await client.query('savepoint optional_notice_channel_projection');
  try {
    await projectOptionalNotice(client, req, notice, ledger);
  } catch {
    await client.query('rollback to savepoint optional_notice_channel_projection');
    await client.query(`insert into ${ledger.enqueueFailures}
      (organization_id,legal_entity_id,source_kind,operation_id,code)
      values($1,$2,$3,$4,'COMPLETION_CHANNEL_ENQUEUE_UNAVAILABLE') on conflict do nothing`,
    [organizationId,legalEntityId,notice.kind,notice.operationId]);
  }
  await client.query('release savepoint optional_notice_channel_projection');
}

async function projectOptionalNotice(client, req, {
  kind, recipientId = null, sourceId = null, operationId, requireSource = Boolean(recipientId), operationRecovery = false,
}, ledger) {
  const {organizationId,legalEntityId} = req.organizationScope;
  // Work completions know both keys. Bind the instance before joining its
  // transitions and still require the exact recipient. Recovery replays the
  // original scoped operation, which may cover several recipients.
  const {rows} = await client.query(`select recipient_id,user_id,event_id,operation_id,template_id,locale,reasons,
      created_at::text as policy_as_of from ${ledger.sources}
    where (organization_id,legal_entity_id,source_kind,operation_id)=($1,$2,$3,$4)
      and ($7::boolean or case when $3 = 'Work'
        then recipient_id=$5::uuid and source_id=$6::uuid
        else ($5::uuid is not null and recipient_id=$5) or ($6::uuid is not null and source_id=$6)
      end)
    order by recipient_id`, [organizationId,legalEntityId,kind,operationId,recipientId,sourceId,operationRecovery]);
  if (!rows.length && (requireSource || kind === 'Work')) throw new Error('Completion receipt unavailable.');
  for (const row of rows) {
    await enqueue(client, req, {
      sourceKind:kind, eventId:row.event_id, recipientId:row.recipient_id, accountId:row.user_id,
      operationId:row.operation_id, templateId:row.template_id, locale:row.locale, reasons:row.reasons,
      policyAsOf:row.policy_as_of,
    }, ledger.eventKeys[0], ledger);
  }
}

export function restoreApprovalCompletionProjection(client, failure) {
  return projectOptionalNotice(client, {organizationScope:{
    organizationId:failure.organization_id,legalEntityId:failure.legal_entity_id,
  }}, {
    kind:failure.source_kind,operationId:failure.operation_id,requireSource:true,operationRecovery:true,
  }, approvalCompletionChannelLedger);
}

export async function enqueueCandidatePromptChannels(client, req, promptId) {
  const {rows:[schema]} = await client.query("select to_regclass('public.commercial_pre_submission_channel_sources') as ready");
  if (!schema.ready) return;
  const scope = req.organizationScope;
  const {rows} = await client.query(`select *, created_at::text as policy_as_of from commercial_pre_submission_channel_sources
    where (organization_id, legal_entity_id, source_kind, source_id) = ($1,$2,'CommercialPrompt',$3)`,
    [scope.organizationId, scope.legalEntityId, promptId]);
  for (const row of rows) await enqueueApprovalNoticeChannels(client, req, {
    eventKey:commercialPromptKey, sourceKind:row.source_kind, eventId:row.event_id, recipientId:row.recipient_id,
    accountId:row.user_id, operationId:row.operation_id, templateId:row.template_id, locale:row.locale, reasons:row.reasons,
    policyAsOf:row.policy_as_of,
  });
}

export async function enqueueCommercialRiskChannels(client, sourceKind, event) {
  const {rows:[schema]} = await client.query("select to_regclass('public.commercial_risk_channel_sources') as ready");
  if (!schema.ready) return;
  const req = {organizationScope:{organizationId:event.organization_id, legalEntityId:event.legal_entity_id}};
  const {rows} = await client.query(`select recipient_id,user_id,operation_id,template_id,locale,reasons,
      created_at::text as policy_as_of from commercial_risk_channel_sources
    where (organization_id, legal_entity_id, source_kind, event_id) = ($1,$2,$3,$4)`,
  [event.organization_id, event.legal_entity_id, sourceKind, event.id]);
  for (const row of rows) await enqueue(client, req, {
    sourceKind, eventId:event.id, recipientId:row.recipient_id, accountId:row.user_id,
    operationId:row.operation_id, templateId:row.template_id, locale:row.locale, reasons:row.reasons,
    policyAsOf:row.policy_as_of,
  }, commercialRiskKey, commercialRiskChannelLedger);
}

export async function enqueueInvoiceActionChannels(client, req, eventId) {
  const {organizationId, legalEntityId} = req.organizationScope;
  const {rows} = await client.query(`select recipient_id,user_id,operation_id,template_id,locale,reasons,
      accepted_at::text as policy_as_of from invoice_action_channel_sources
    where (organization_id,legal_entity_id,event_id)=($1,$2,$3) order by recipient_id`,
  [organizationId, legalEntityId, eventId]);
  for (const row of rows) {
    await enqueue(client, req, {
      sourceKind:'InvoiceAction', eventId, recipientId:row.recipient_id, accountId:row.user_id,
      operationId:row.operation_id, templateId:row.template_id, locale:row.locale, reasons:row.reasons,
      policyAsOf:row.policy_as_of,
    }, INVOICE_ACTION_REQUIRED, invoiceActionChannelLedger);
  }
}

export function enqueueWorkPeriodChannels(client, req, notice) {
  return enqueue(client, req, { ...notice, sourceKind: 'WorkPeriod' }, notice.eventKey, workPeriodChannelLedger);
}

export function enqueueAssignmentEffectiveChannels(client, req, notice) {
  return enqueue(client, req, {...notice, sourceKind:'AssignmentEffective'}, notice.eventKey, assignmentNoticeChannelLedger);
}

export async function enqueueOverdueApprovalNotices(client, group, id, stage = null) {
  const {rows:[schema]} = await client.query("select to_regclass('public.approval_stage_overdue_channel_sources') as ready");
  if (!schema.ready) return;
  const {rows} = await client.query(`
    select source_kind, organization_id, legal_entity_id, recipient_id, user_id, event_id,
      operation_id, template_id, locale, reasons
    from approval_stage_overdue_channel_sources where (source_group, group_id) = ($1, $2)
      and ($3::int is null or group_stage = $3)
  `, [group, id, stage]);
  for (const row of rows) {
    await enqueueApprovalNoticeChannels(client, {
      organizationScope: {organizationId:row.organization_id, legalEntityId:row.legal_entity_id},
    }, {
      eventKey:approvalStageOverdueKey, sourceKind:row.source_kind, eventId:row.event_id,
      recipientId:row.recipient_id, accountId:row.user_id, operationId:row.operation_id,
      templateId:row.template_id, locale:row.locale, reasons:row.reasons,
    });
  }
}

// This projection is written inside the protected inbox transaction. It
// carries authority and correlation only. The worker supplies external copy
// from the retained channel policy after committing the claim.
async function enqueue(client, req, notice, eventKey, ledger) {
  const availability = await client.query('select to_regclass($1) as ready', [`public.${ledger.deliveries}`]);
  if (!availability.rows[0]?.ready) return;

  const {organizationId, legalEntityId} = req.organizationScope;
  await client.query(`
    with current_policies as (
      select distinct on (channel) id, channel, mode
      from ${ledger.policies}
      where organization_id = $1 and legal_entity_id = $2 and effective_at <= coalesce($12::timestamptz, clock_timestamp())
      ${ledger.eventKeys ? 'and event_key = $3' : ''}
      order by channel, revision desc
    ), recipient as (
      select u.id, e.id as employee_id, pref.email, pref.teams,
        coalesce((select max(generation) from invoice_reviewer_link_changes where account_id = u.id), 0) as generation,
        case when nullif(btrim(e.email), '') is not null
          then digest(jsonb_build_array('Email', e.email)::text, 'sha256') end as email_destination,
        case when link.status = 'Linked' and nullif(btrim(link.teams_user_id), '') is not null
          then digest(jsonb_build_array('Teams', link.provenance_reference, link.teams_user_id, link.teams_tenant_id)::text, 'sha256')
        end as teams_destination
      from users u
      left join employees e on e.id = u.employee_record_id and (e.organization_id, e.legal_entity_id) = ($1, $2)
      left join notification_preferences pref on pref.employee_id = e.id and pref.event_type = $3
      left join teams_user_links link on link.employee_id = e.id
      where u.id = $4
    ), delivery as (
      select p.id as policy_id, p.channel, r.employee_id, r.generation,
        case when p.channel = 'Email' then r.email_destination else r.teams_destination end as destination,
        case
          when p.mode = 'Required' then 'Required'
          when p.channel = 'Email' and r.email or p.channel = 'Teams' and r.teams then 'Enabled'
          else 'SuppressedPreference'
        end as decision
      from current_policies p cross join recipient r where p.mode <> 'Disabled'
    )
    insert into ${ledger.deliveries} (
      organization_id, legal_entity_id, policy_id, channel, source_kind, event_id, in_app_recipient_id,
      account_id, employee_id, link_generation, operation_id, canonical_template_id, canonical_locale,
      recipient_reasons, destination_fingerprint, channel_decision, status, next_attempt_at
    )
    select $1, $2, policy_id, channel, $5, $6, $7, $4, employee_id, generation, $8, $9, $10,
      $11, destination, decision,
      case when decision = 'SuppressedPreference' then 'Suppressed' else 'Pending' end,
      case when decision <> 'SuppressedPreference' then clock_timestamp() end
    from delivery
    on conflict (organization_id, legal_entity_id, event_id, account_id, channel) do nothing
  `, [
    organizationId, legalEntityId, eventKey, notice.accountId,
    notice.sourceKind, notice.eventId, notice.recipientId, notice.operationId,
    String(notice.templateId), notice.locale, notice.reasons, notice.policyAsOf ?? null,
  ]);
}
