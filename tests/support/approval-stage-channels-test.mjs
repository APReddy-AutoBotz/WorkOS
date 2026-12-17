import assert from 'node:assert/strict';
import {commercialFixture as f} from './commercial-drafting-test.mjs';

export async function seedRequiredApprovalStageChannels(pool, actorId) {
  await pool.query(`
    insert into approval_stage_channel_policies (
      organization_id, legal_entity_id, event_key, revision, channel, mode, locale, subject, body, actor_id, active_role, reason
    )
    select $1,$2,key,1,'Email','Required','en','Synthetic approval notice',
      'Open the signed-in workspace to review your notice.',$3,'Admin','Synthetic stage delivery rehearsal'
    from (values ('approval.action_required'), ('approval.overdue_or_escalated')) events(key)
  `, [f.organizationId, f.legalEntityId, actorId]);
}

export async function assertApprovalStageIntent(pool, receipt, accountId, sourceKind) {
  assert(receipt, `Expected a retained inbox receipt for ${sourceKind}`);
  const {rows} = await pool.query(`
    select d.source_kind, d.event_id, d.operation_id, d.canonical_template_id, d.canonical_locale,
      d.recipient_reasons, d.account_id, d.channel, d.channel_decision, p.event_key, d.status
    from approval_stage_channel_deliveries d join approval_stage_channel_policies p on p.id=d.policy_id
    where d.in_app_recipient_id=$1 and (d.organization_id,d.legal_entity_id)=($2,$3)
  `, [receipt.id, f.organizationId, f.legalEntityId]);
  assert.deepEqual(rows, [{
    source_kind:sourceKind, event_id:receipt.eventId, operation_id:receipt.operationId,
    canonical_template_id:receipt.templateId ?? `${sourceKind}/${receipt.eventKey}/${receipt.templateVersion}`,
    canonical_locale:receipt.locale, recipient_reasons:receipt.reasons,
    account_id:accountId, channel:'Email', channel_decision:'Required', event_key:receipt.eventKey, status:'Pending',
  }]);
}
