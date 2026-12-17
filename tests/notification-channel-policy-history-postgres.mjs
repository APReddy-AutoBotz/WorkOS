import assert from 'node:assert/strict';
import * as channels from '../server/modules/notifications/protected-approval-channel-queue.mjs';
import {seedCommercialReviewDelegate} from './support/commercial-review-delegation-test.mjs';
import {commercialFixture as scope, migrateCommercialDatabase, withCommercialApi, withCommercialDatabase} from './support/commercial-drafting-test.mjs';
import {seedWorkApproval} from './support/work-approval-test.mjs';

const families = [
  ['protected-approval-channels', channels.protectedApprovalChannelLedger, 'Protected Approval'],
  ['work-period-channels', channels.workPeriodChannelLedger, 'Work Period'],
  ['approval-stage-channels', channels.approvalStageChannelLedger, 'Approval Stage'],
  ['assignment-channels', channels.assignmentNoticeChannelLedger, 'Assignment Notice'],
  ['commercial-prompt-channels', channels.commercialPromptChannelLedger, 'Commercial Prompt'],
  ['commercial-risk-channels', channels.commercialRiskChannelLedger, 'Commercial Risk'],
  ['invoice-action-channels', channels.invoiceActionChannelLedger, 'Invoice Action'],
  ['approval-completion-channels', channels.approvalCompletionChannelLedger, 'Approval Completion'],
  ['invoice-success-channels', channels.invoiceSuccessChannelLedger, 'Invoice Completion'],
];

async function checkRevision(pool, {ledger, eventKey, action}, result, previous, input, actor) {
  assert.equal(result.status, 201, JSON.stringify(result.body));
  const {id} = result.body;
  const {rows:[stored]} = await pool.query(`select id, channel, revision, mode, locale, subject, body, reason,
    effective_at, organization_id, legal_entity_id, actor_id, active_role ${eventKey ? ',event_key' : ''}
    from ${ledger.policies} where id=$1`, [id]);
  const operation = result.response.headers.get('x-operation-id');
  const correlation = result.response.headers.get('x-correlation-id');
  assert.ok(operation && correlation);
  const {rows} = await pool.query(`select * from audit_logs where operation_id=$1 and module='Notifications'`, [operation]);
  assert.equal(rows.length, 1);
  const [receipt] = rows;
  assert.equal(receipt.entity_type, 'NotificationChannelPolicy');
  assert.equal(receipt.entity_id, id);
  assert.equal(receipt.action, action);
  assert.equal(receipt.source, 'Web');
  assert.equal(receipt.correlation_id, correlation);
  assert.ok(Number.isFinite(receipt.created_at.getTime()));
  for (const [expected, persisted, audited] of [
    [actor.id, stored.actor_id, receipt.user_id], [actor.role, stored.active_role, receipt.active_role],
    [scope.organizationId, stored.organization_id, receipt.organization_id],
    [scope.legalEntityId, stored.legal_entity_id, receipt.legal_entity_id], [input.reason, stored.reason, receipt.reason],
  ]) assert.deepEqual([persisted, audited], [expected, expected]);
  const snapshot = {id, channel:stored.channel, revision:stored.revision, mode:stored.mode,
    locale:stored.locale, subject:stored.subject, body:stored.body, reason:stored.reason, effectiveAt:stored.effective_at.toISOString()};
  assert.deepEqual(result.body, snapshot);
  for (const field of ['mode', 'locale', 'subject', 'body', 'reason']) assert.equal(snapshot[field], input[field]);
  assert.equal(snapshot.revision, input.expectedRevision + 1);
  if (eventKey) {
    assert.equal(stored.event_key, eventKey);
    snapshot.eventKey = stored.event_key;
  }
  assert.deepEqual(receipt.new_value, snapshot);
  assert.deepEqual(receipt.old_value, previous);
  return snapshot;
}

const refusedReason = 'Synthetic audit refusal';
await withCommercialDatabase(async ({pool, databaseUrl}) => {
  await migrateCommercialDatabase(pool);
  const {identities} = await seedWorkApproval(pool);
  const reviser = await seedCommercialReviewDelegate(pool, 'Admin', ['notifications.manage', 'settings.manage']);
  await withCommercialApi({databaseUrl, identities}, async ({request}) => {
    const release = await request('/api/organization-setup/module-releases/notifications', {
      method:'PUT', body:{enabled:true, expectedRevision:0, evidence:'Synthetic policy history rehearsal'},
    });
    assert.equal(release.status, 201, JSON.stringify(release.body));
    await pool.query(`alter table audit_logs add constraint synthetic_channel_audit_refusal
      check (module <> 'Notifications' or reason is distinct from 'Synthetic audit refusal')`);
    let savedRevisions = 0;
    for (const [family, ledger, label] of families) {
      for (const eventKey of ledger.eventKeys ?? [null]) {
        const context = {ledger, eventKey, action:'Change ' + label + ' Channel Policy'};
        const path = '/api/notifications/' + family + (eventKey ? '/' + eventKey : '');
        for (const channel of ['Email', 'Teams']) {
          const put = (body, options = {}) => request(path + '/' + channel, {method:'PUT', body, ...options});
          const first = {expectedOrganizationId:scope.organizationId, expectedLegalEntityId:scope.legalEntityId,
            expectedRevision:0, mode:'Optional', locale:'en', subject:'Synthetic initial subject',
            body:'Synthetic initial notice.', reason:'Synthetic initial adoption'};
          assert.equal((await put(first, {identity:identities.correction})).status, 403);
          assert.equal((await put({...first, expectedLegalEntityId:scope.otherLegalEntityId})).status, 409);
          const otherScope = {organizationId:scope.organizationId, legalEntityId:scope.otherLegalEntityId};
          assert.equal((await put({...first, expectedLegalEntityId:otherScope.legalEntityId},
            {identity:reviser, scope:otherScope})).status, 403);
          const created = await checkRevision(pool, context, await put(first), null, first, identities.manager);
          assert.equal(created.channel, channel);
          const update = {...first, expectedRevision:1, mode:'Disabled', locale:'fr', subject:'Synthetic revised subject',
            body:'Synthetic revised notice.', reason:'Synthetic revised adoption'};
          const refused = await put({...update, reason:refusedReason});
          assert.equal(refused.status, 503);
          const latest = await request(path);
          assert.equal(latest.status, 200);
          assert.equal(latest.body.policies.find(policy => policy.channel === channel)?.id, created.id);
          const competing = {...update, reason:'Synthetic concurrent adoption'};
          const attempts = await Promise.all([put(update, {identity:reviser}), put(competing, {identity:reviser})]);
          assert.deepEqual(attempts.map(a => a.status).sort(), [201, 409]);
          const winner = attempts.findIndex(a => a.status === 201);
          const revised = await checkRevision(pool, context, attempts[winner], created,
            [update, competing][winner], reviser);
          assert.equal(revised.channel, channel);
          const {rows:[counts]} = await pool.query(`select count(*)::int as versions,
            (select count(*)::int from audit_logs where entity_type='NotificationChannelPolicy'
              and entity_id=any($4::text[])) as receipts from ${ledger.policies}
            where (organization_id,legal_entity_id,channel)=($1,$2,$3) ${eventKey ? 'and event_key=$5' : ''}`,
          [scope.organizationId, scope.legalEntityId, channel, [created.id, revised.id], ...(eventKey ? [eventKey] : [])]);
          assert.deepEqual(counts, {versions:2, receipts:2});
          savedRevisions += 2;
        }
      }
    }
    const {rows:[total]} = await pool.query("select count(*)::int as receipts from audit_logs where entity_type='NotificationChannelPolicy'");
    assert.equal(total.receipts, savedRevisions);
  });
});
console.log('Verified all nine notification policy routes, both channels and all supported events against persisted revisions, scope, audit refusal and concurrent writes.');
