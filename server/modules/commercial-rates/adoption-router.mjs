import { Router } from 'express';
import { rateAdoptionAuditValue } from '../approvals/commercial-source-lineage-audit.mjs';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { assertCommercialAuthority } from '../commercial-drafting/service.mjs';
import { lockCommercialLifecycle } from '../commercial-drafting/project-mutation.mjs';
import { authorizeRateCandidate, scopedRateCandidateSource, rateCandidateContext } from './router.mjs';

const uuid = z.string().uuid(),
  kind = z.enum(['billing', 'cost']),
  id = z.string().min(1).max(200),
  date = z.string().date(),
  hash = z.string().regex(/^[a-f0-9]{64}$/),
  reason = z.string().trim().min(3).max(1000);
const command = z
  .object({
    expectedOwnerKey: hash,
    requestId: uuid,
    candidateId: uuid,
    expectedOwnerEventId: uuid,
    approvalId: uuid,
    expectedPolicyId: uuid,
    expectedFinalTransitionId: uuid,
    reason,
  })
  .strict();
const parse = (schema, value) => {
  const p = schema.safeParse(value);
  if (!p.success) throw fail(400, 'ADOPTION_INVALID', 'Provide an explicit reviewed source.');
  return p.data;
};
const fail = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code });
const scope = (r) => [r.organizationScope.organizationId, r.organizationScope.legalEntityId];
const envelope = async (c, r) => {
  const { previewOnly: _previewOnly, ...e } = await rateCandidateContext(c, r);
  return { ...e, authority: 'adopted_source' };
};
const canonical = (x) =>
  JSON.stringify(Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))));
const adoptionProjection = `id,candidate_id as "candidateId",owner_event_id as "ownerEventId",approval_id as "approvalId",policy_id as "policyId",final_transition_id as "finalTransitionId",actor_id as "actorId",active_role as "activeRole",request_id as "requestId",reason,created_at as "createdAt"`;
const candidateProjection = `c.id,c.stream_id as "streamId",c.sequence,c.previous_id as "previousId",c.kind,c.binding_type as "bindingType",c.binding_id as "bindingId",c.effective_from::text as "effectiveFrom",c.effective_to::text as "effectiveTo",c.currency,c.unit,c.amount::text,c.priority,c.request_id as "requestId",c.actor_id as "actorId",c.active_role as "activeRole",c.reason,c.created_at as "createdAt"`;
export const createRateAdoptionRouter = (o) => {
  const router = Router();
  router.use(
    (_r, res, next) => {
      res.set('Cache-Control', 'no-store');
      next();
    },
    o.requireDatabase,
    o.requireAuth,
  );
  const handle = (write, fn) => async (r, res) => {
    let c,
      begun = false;
    try {
      c = await o.pool.connect();
      await c.query(write ? 'begin' : 'begin isolation level repeatable read');
      begun = true;
      if (write) await lockCommercialLifecycle(c,r.organizationScope);
      const out = await fn(c, r);
      await c.query('commit');
      begun = false;
      res.status(write && !out.replayed ? 201 : 200).json(out);
    } catch (e) {
      if (begun) await c.query('rollback').catch(() => {});
      if (e.statusCode) res.status(e.statusCode).json({ code: e.code, error: e.message });
      else if (['CRA01', 'CRA02', '23505', '23514', '40001', '40P01'].includes(e.code))
        res
          .status(409)
          .json({ code: 'ADOPTION_CONFLICT', error: 'Review, source or current authority changed. Reload.' });
      else {
        o.logError?.(e);
        res
          .status(503)
          .json({
            code: 'ADOPTION_UNCONFIRMED',
            error: 'Operation could not be confirmed. Read the original receipt.',
          });
      }
    } finally {
      c?.release();
    }
  };
  const candidate = async (c, r, candidateId, write = false) => {
    const x = (
      await c.query(
        'select * from commercial_rate_candidates where organization_id=$1 and legal_entity_id=$2 and id=$3',
        [...scope(r), candidateId],
      )
    ).rows[0];
    if (!x) throw fail(404, 'ADOPTION_UNAVAILABLE', 'The candidate is unavailable.');
    await authorizeRateCandidate(c, r, x.kind, write);
    if (write && x.kind === 'billing') {
      await c.query(
        "select permission_key from role_permissions where role_name=$1 and permission_key='commercial.contracts.manage' for share",
        [r.user.activeRole],
      );
      await c.query(
        "select permission_key from user_permission_grants where user_id=$1 and permission_key='commercial.contracts.manage' for share",
        [r.user.sub],
      );
      await assertCommercialAuthority(c, r, 'commercial.contracts.manage');
    }
    await scopedRateCandidateSource(c, r, x.kind, x.binding_type, x.binding_id, o, write);
    return x;
  };
  const owned = async (c, r, requestId) =>
    (
      await c.query(
        `select ${adoptionProjection},command from commercial_rate_adoptions where organization_id=$1 and legal_entity_id=$2 and actor_id=$3 and request_id=$4`,
        [...scope(r), r.user.sub, requestId],
      )
    ).rows[0];
  router.get(
    '/candidates/:id',
    handle(false, async (c, r) => {
      parse(z.object({}).strict(), r.query);
      const candidateId = parse(uuid, r.params.id),
        x = await candidate(c, r, candidateId);
      const rows = (
        await c.query(
          `select i.id "approvalId",i.owner_event_id "ownerEventId",i.policy_id "policyId",t.id "finalTransitionId",(commercial_candidate_approval_is_current(i) and 1=(select count(*) from commercial_candidate_approval_instances x where x.organization_id=i.organization_id and x.legal_entity_id=i.legal_entity_id and x.candidate_id=i.candidate_id and x.owner_event_id=i.owner_event_id and x.policy_id=i.policy_id and not exists(select 1 from commercial_candidate_approval_invalidations z where z.instance_id=x.id))) "current",t.sequence,t.decision from commercial_candidate_approval_instances i join lateral(select * from commercial_candidate_approval_transitions where instance_id=i.id order by sequence desc limit 1)t on true join commercial_candidate_approval_policies p on p.id=i.policy_id where i.candidate_id=$1 and i.organization_id=$2 and i.legal_entity_id=$3 and t.decision='Approved' and t.sequence=jsonb_array_length(p.definition->'stages') order by i.created_at desc,i.id desc limit 11`,
          [candidateId, ...scope(r)],
        )
      ).rows;
      const adopted =
        (
          await c.query(
            `select ${adoptionProjection} from commercial_rate_adoptions where organization_id=$1 and legal_entity_id=$2 and candidate_id=$3`,
            [...scope(r), candidateId],
          )
        ).rows[0] ?? null;
      return {
        ...(await envelope(c, r)),
        candidateId,
        kind: x.kind,
        reviews: rows.slice(0, 10),
        truncated: rows.length > 10,
        adoption: adopted,
      };
    }),
  );
  router.get(
    '/receipts/:id',
    handle(false, async (c, r) => {
      parse(z.object({}).strict(), r.query);
      const old = await owned(c, r, parse(uuid, r.params.id));
      if (!old || old.activeRole !== r.user.activeRole)
        throw fail(404, 'ADOPTION_UNCONFIRMED', 'No original receipt is confirmed.');
      const x = await candidate(c, r, old.candidateId);
      delete old.command;
      return { ...(await envelope(c, r)), kind: x.kind, adoption: old };
    }),
  );
  router.post(
    '/adoptions',
    handle(true, async (c, r) => {
      const input = parse(command, r.body),
        { expectedOwnerKey, ...d } = input,
        env = await envelope(c, r);
      if (expectedOwnerKey !== env.ownerKey)
        throw fail(409, 'ADOPTION_CONTEXT_CHANGED', 'Account, role or scope changed.');
      await c.query('select pg_advisory_xact_lock(hashtext($1))', [
        `commercial-adoption-request:${scope(r).join(':')}:${r.user.sub}:${d.requestId}`,
      ]);
      const x = await candidate(c, r, d.candidateId, true);
      const old = await owned(c, r, d.requestId);
      if (old) {
        if (old.activeRole !== r.user.activeRole || canonical(old.command) !== canonical(d))
          throw fail(409, 'ADOPTION_KEY', 'Original request differs.');
        delete old.command;
        return { ...env, kind: x.kind, adoption: old, replayed: true };
      }
      const eventId = randomUUID();
      await c.query("select set_config('workos.commercial_rate_adoption_context',$1,true)", [
        JSON.stringify({
          eventId,
          organizationId: scope(r)[0],
          legalEntityId: scope(r)[1],
          actorId: r.user.sub,
          activeRole: r.user.activeRole,
          operationId: r.operationId,
        }),
      ]);
      const row = (
        await c.query(
          `insert into commercial_rate_adoptions(id,organization_id,legal_entity_id,candidate_id,owner_event_id,approval_id,policy_id,final_transition_id,actor_id,active_role,request_id,command,reason,operation_id)values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14)returning ${adoptionProjection}`,
          [
            eventId,
            ...scope(r),
            d.candidateId,
            d.expectedOwnerEventId,
            d.approvalId,
            d.expectedPolicyId,
            d.expectedFinalTransitionId,
            r.user.sub,
            r.user.activeRole,
            d.requestId,
            JSON.stringify(d),
            d.reason,
            r.operationId,
          ],
        )
      ).rows[0];
      await o.audit(c, r, {
        module: 'Commercial Rate Adoption',
        action: 'Adopt Approved Source',
        entityType: 'CommercialRateAdoption',
        entityId: eventId,
        newValue: await rateAdoptionAuditValue(c, row, scope(r)),
        reason: 'Protected approved source adopted.',
        details: 'Explicit source authority only; no valuation or invoice.',
      });
      return { ...env, kind: x.kind, adoption: row, replayed: false };
    }),
  );
  router.get(
    '/resolve',
    handle(false, async (c, r) => {
      const { includeConflictEvidence, ...q } = parse(
        z
          .object({
            kind,
            sourceId: id,
            includeConflictEvidence: z.literal('1').optional(),
            asOf: date,
            currency: z.string().regex(/^[A-Z]{3}$/),
            unit: z.string().regex(/^[A-Z][A-Z0-9_]{0,39}$/),
          })
          .strict(),
        r.query,
      );
      await authorizeRateCandidate(c, r, q.kind);
      let bindings;
      if (q.kind === 'billing') {
        const e = await scopedRateCandidateSource(c, r, 'billing', 'engagement', q.sourceId, o);
        if (q.asOf < String(e.starts_on).slice(0, 10) || q.asOf > String(e.ends_on).slice(0, 10))
          throw fail(409, 'ADOPTION_SOURCE_DATE', 'The engagement is outside its stored dates.');
        bindings = [
          ['engagement', e.id],
          ['contract', e.contract_id],
        ];
      } else {
        await scopedRateCandidateSource(c, r, 'cost', 'worker', q.sourceId, o);
        bindings = [['worker', q.sourceId]];
      }
      const rows = (
        await c.query(
          `select ${candidateProjection},a.id "adoptionId",a.owner_event_id "ownerEventId",a.approval_id "approvalId",a.policy_id "policyId",a.final_transition_id "finalTransitionId",a.created_at "adoptedAt" from commercial_rate_candidates c join commercial_rate_adoptions a on a.candidate_id=c.id and a.organization_id=c.organization_id and a.legal_entity_id=c.legal_entity_id where c.organization_id=$1 and c.legal_entity_id=$2 and c.kind=$3 and c.effective_from<=$4::date and c.effective_to>=$4::date and c.currency=$5 and c.unit=$6 and ((c.binding_type=$7 and c.binding_id=$8) or (c.binding_type=$9 and c.binding_id=$10)) order by c.priority desc,c.id limit 2`,
          [
            ...scope(r),
            q.kind,
            q.asOf,
            q.currency,
            q.unit,
            bindings[0][0],
            bindings[0][1],
            bindings[1]?.[0] ?? '',
            bindings[1]?.[1] ?? '',
          ],
        )
      ).rows;
      const result = !rows.length
        ? 'missing'
        : rows[1] && rows[0].priority === rows[1].priority
          ? 'conflict'
          : 'source';
      return {
        ...(await envelope(c, r)),
        selection: q,
        result,
        source: result === 'source' ? rows[0] : null,
        ...(includeConflictEvidence && result === 'conflict' && {
          conflict: { priority: rows[0].priority, candidateIds: rows.map((row) => row.id) },
        }),
      };
    }),
  );
  return router;
};
