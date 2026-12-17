import assert from 'node:assert/strict';
import {commercialFixture as scope} from './commercial-drafting-test.mjs';

export const seedApprovalCompletionPolicy = (pool, actorId) => pool.query(`
  insert into approval_completion_channel_policies
    (organization_id,legal_entity_id,event_key,channel,mode,revision,locale,subject,body,actor_id,active_role,reason)
  values($1,$2,'approval.completed','Email','Optional',1,'en','Approval completed',
    'Review the approval in the signed-in workspace.',$3,'Admin','Synthetic completion policy')
  on conflict(organization_id,legal_entity_id,event_key,channel,revision) do nothing
`, [scope.organizationId,scope.legalEntityId,actorId]);

export async function assertApprovalCompletionProjection(pool, kind, sourceId = null) {
  const {rows} = await pool.query(`select d.id,d.channel_decision,d.status,d.attempt_count,
    d.account_id=r.user_id and d.operation_id=r.operation_id and d.event_id=r.event_id
      and d.canonical_template_id=r.template_id and d.canonical_locale=r.locale and d.recipient_reasons=r.reasons as exact
    from approval_completion_channel_sources r
    join approval_completion_channel_policies p on (p.organization_id,p.legal_entity_id)=(r.organization_id,r.legal_entity_id)
      and p.channel='Email' and p.effective_at<=r.created_at
    left join approval_completion_channel_deliveries d on (d.organization_id,d.legal_entity_id,d.source_kind,d.in_app_recipient_id,d.channel)
      =(r.organization_id,r.legal_entity_id,r.source_kind,r.recipient_id,'Email')
    where r.source_kind=$1 and ($2::uuid is null or r.source_id=$2)
  `, [kind,sourceId]);
  assert(rows.length, kind + ' retained at least one policy-covered final approval recipient');
  assert(rows.every(row => row.id && row.exact && row.attempt_count === 0), kind + ' pinned every canonical recipient exactly');
  assert(rows.every(row => row.channel_decision === 'SuppressedPreference' && row.status === 'Suppressed'),
    kind + ' honored the absence of Email opt-in');
}
