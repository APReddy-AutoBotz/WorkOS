import assert from 'node:assert/strict';
import {commercialFixture} from './commercial-drafting-test.mjs';

export async function seedCommercialRiskEmailPolicy(pool, actorId, scope = commercialFixture) {
  await pool.query(`insert into commercial_risk_channel_policies
    (organization_id,legal_entity_id,event_key,revision,channel,mode,locale,subject,body,actor_id,active_role,reason)
    values ($1,$2,'commercial.risk_threshold_breached',1,'Email','Required','en','Synthetic commercial risk notice',
      'Review the retained risk evidence in the signed-in workspace.',$3,'Admin','Synthetic commercial risk fixture')`,
  [scope.organizationId,scope.legalEntityId,actorId]);
}

export async function assertCommercialRiskIntent(pool, sourceKind, receiptId, accountId, eventId, reasons) {
  const {rows} = await pool.query(`select d.source_kind,d.account_id,d.event_id,d.operation_id,d.recipient_reasons,
      d.channel,d.channel_decision,d.status,d.canonical_template_id,d.canonical_locale,
      r.template_id as retained_template_id,r.locale as retained_locale
    from commercial_risk_channel_deliveries d join commercial_risk_channel_sources r on r.recipient_id=d.in_app_recipient_id
      and r.source_kind=d.source_kind and (r.organization_id,r.legal_entity_id)=(d.organization_id,d.legal_entity_id)
    where d.in_app_recipient_id=$1 and d.channel='Email'`, [receiptId]);
  assert.equal(rows.length,1);
  const [intent] = rows;
  assert.deepEqual([intent.source_kind,intent.account_id,intent.event_id,intent.operation_id,intent.recipient_reasons,
    intent.channel,intent.channel_decision,intent.status],
  [sourceKind,accountId,eventId,eventId,reasons,'Email','Required','Pending']);
  assert.equal(intent.canonical_template_id,intent.retained_template_id);
  assert.equal(intent.canonical_locale,intent.retained_locale);
}
