import assert from 'node:assert/strict';
import {commercialPromptActionStillRequired} from '../../server/modules/notifications/commercial-prompt-authority.mjs';
import {commercialFixture as f} from './commercial-drafting-test.mjs';

export async function seedCommercialPromptEmailPolicy(pool, actorId) {
  await pool.query(`insert into commercial_prompt_channel_policies
    (organization_id,legal_entity_id,event_key,revision,channel,mode,locale,subject,body,actor_id,active_role,reason)
    values ($1,$2,'commercial.approval_required',1,'Email','Required','en','Synthetic commercial prompt',
      'Review the saved proposal in the signed-in workspace.',$3,'Admin','Synthetic commercial prompt fixture')`,
  [f.organizationId, f.legalEntityId, actorId]);
}

export async function assertCommercialPromptIntent(pool, receipt, accountId, sourceKind) {
  assert(receipt, `Expected a retained pre-submission notice for ${sourceKind}`);
  const {rows} = await pool.query('select * from commercial_prompt_channel_deliveries where in_app_recipient_id=$1', [receipt.id]);
  assert.equal(rows.length, 1);
  const [intent] = rows;
  assert.deepEqual([intent.organization_id,intent.legal_entity_id,intent.source_kind,intent.account_id,
    intent.event_id,intent.operation_id,intent.canonical_template_id,intent.canonical_locale,
    intent.recipient_reasons,intent.channel,intent.channel_decision,intent.status],
  [f.organizationId,f.legalEntityId,sourceKind,accountId,receipt.eventId,receipt.operationId,
    `${sourceKind}/${receipt.eventKey}/${receipt.templateVersion}`,receipt.locale,receipt.reasons,'Email','Required','Pending']);
  await assertCommercialPromptCurrent(pool, intent, true);
  return intent;
}

export async function assertCommercialPromptCurrent(pool, intent, current) {
  const client = await pool.connect();
  try {
    await client.query('begin');
    assert.equal(await commercialPromptActionStillRequired(client, intent), current);
  } finally {
    try { await client.query('rollback'); }
    finally { client.release(); }
  }
}
