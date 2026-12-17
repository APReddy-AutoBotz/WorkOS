import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { rateCandidateContext } from './router.mjs';
import {enqueueCandidatePromptChannels} from '../notifications/protected-approval-channel-queue.mjs';

const uuid = z.string().uuid();
const sourceFields = { candidateId: uuid, expectedOwnerEventId: uuid, expectedPolicyId: uuid };
const receipt = row => ({
  id: row.id,
  candidateId: row.candidate_id,
  ownerEventId: row.owner_event_id,
  policyId: row.policy_id,
  requestId: row.request_id,
  createdAt: row.created_at,
});
const findReceipt = async (c, r, scope, requestId) => {
  const {rows: [row]} = await c.query(`select * from commercial_approval_prompts
    where (organization_id, legal_entity_id, actor_id, active_role, request_id) = ($1,$2,$3,$4,$5)`,
    [...scope(r), r.user.sub, r.user.activeRole, requestId]);
  return row;
};

export function registerCommercialApprovalPrompts(router, {handle, parse, fence, candidate, scope, ctx, bodyFence, err, audit}) {
  router.post('/prompts', handle(true, async (c, r) => {
    const data = parse(z.object({...bodyFence, ...sourceFields}).strict(), r.body);
    fence(r, data.expectedOwnerKey);
    await candidate(c, r, data.candidateId, true);
    await c.query('select pg_advisory_xact_lock(hashtext($1))', [
      `commercial-approval-prompt:${scope(r).join(':')}:${r.user.sub}:${data.requestId}`,
    ]);
    const old = await findReceipt(c, r, scope, data.requestId);
    if (old) {
      if (old.candidate_id !== data.candidateId || old.owner_event_id !== data.expectedOwnerEventId || old.policy_id !== data.expectedPolicyId)
        throw err(409, 'COMMERCIAL_APPROVAL_KEY', 'Original prompt request differs.');
      return {...await rateCandidateContext(c, r), prompt: receipt(old), replayed: true};
    }
    const id = randomUUID();
    await ctx(c, r);
    const {rows: [row]} = await c.query(`insert into commercial_approval_prompts
      (id, organization_id, legal_entity_id, candidate_id, owner_event_id, policy_id, actor_id, active_role, request_id, operation_id)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning *`,
      [id, ...scope(r), data.candidateId, data.expectedOwnerEventId, data.expectedPolicyId,
        r.user.sub, r.user.activeRole, data.requestId, r.operationId]);
    await enqueueCandidatePromptChannels(c, r, row.id);
    const {rows: [{ready}]} = await c.query(
      "select to_regprocedure('public.commercial_approval_prompt_audit(public.commercial_approval_prompts,boolean)') is not null as ready",
    );
    const newValue = ready
      ? (await c.query(`select commercial_approval_prompt_audit(p,true) as evidence
          from commercial_approval_prompts p where id=$1`, [id])).rows[0].evidence
      : {eventId:id, eventKey:row.event_key, policyClass:row.policy_class};
    await audit(c, r, {
      module: 'Commercial Approval', action: 'Send Commercial Approval Prompt',
      entityType: 'CommercialApprovalPrompt', entityId: id,
      newValue,
      details: 'In-app pre-submission evidence retained for the authorized relationships.',
    });
    return {...await rateCandidateContext(c, r), prompt: receipt(row), replayed: false};
  }));

  router.get('/receipts/prompt/:requestId', handle(false, async (c, r) => {
    parse(z.object({}).strict(), r.query);
    const row = await findReceipt(c, r, scope, parse(uuid, r.params.requestId));
    if (!row) throw err(404, 'COMMERCIAL_APPROVAL_NOT_FOUND', 'Original receipt is unavailable.');
    await candidate(c, r, row.candidate_id);
    return {...await rateCandidateContext(c, r), type: 'prompt', prompt: receipt(row)};
  }));
}

export async function commercialApprovalPromptInboxRows(c, r, {after = null, id = null} = {}) {
  const {rows: [schema]} = await c.query("select to_regclass('public.commercial_approval_prompt_recipients') is not null ready");
  if (!schema.ready) return [];
  const {rows} = await c.query(`select r.id, 'commercial-approval-prompt' as kind, p.id as "eventId",
      p.candidate_id as "candidateId", p.event_key as "eventKey", p.policy_class as "policyClass",
      p.template_version as "templateVersion", p.operation_id as "operationId", p.locale, p.title, p.body,
      array_remove(array[case when r.owner_role is not null then 'commercial_change_owner' end,
        case when r.requester_role is not null then 'requester' end], null) as reasons,
      r.channel_decision as "channelDecision", r.id as "deliveryId", r.delivery_status as "deliveryStatus",
      r.delivered_at as "createdAt", rd.read_at as "readAt"
    from commercial_approval_prompt_recipients r join commercial_approval_prompts p on p.id = r.prompt_id
    join commercial_rate_candidates s on s.id = p.candidate_id
    left join commercial_approval_prompt_reads rd on rd.recipient_id = r.id
    where r.user_id = $1 and (p.organization_id, p.legal_entity_id) = ($2,$3)
      and ($4::uuid is null or r.id > $4) and ($5::uuid is null or r.id = $5)
      and (r.requester_role = $6 or r.owner_role = $6)
      and commercial_approval_inbox_identity_valid($2,$3,s,$1,$6)
    order by r.id limit 21`,
    [r.user.sub, r.organizationScope.organizationId, r.organizationScope.legalEntityId, after, id, r.user.activeRole]);
  return rows;
}
